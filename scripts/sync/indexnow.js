'use strict';
// Only public, canonical paths from verified releases are eligible. Never read a working
// copy (it may already contain the next edit) or send search parameters or credentials.
const { git, run, normalizeText, sha256 } = require('./core');
const { siteUrl, pagePaths, affectedPages } = require('../site-seo');
const { parseEntries, shell } = require('../term-pages');
const logger = require('./logger');

const endpoint = 'https://api.indexnow.org/indexnow';
const keyFile = 'indexnow.txt';
const host = new URL(siteUrl).hostname;
const production = (slug, baseUrl) => slug === 'yutaka-okawachi/gaswebapp-manual' && baseUrl === siteUrl;
const validCommit = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const termPath = /^mahler-search-app\/terms\/(?!index\.html$)[a-z0-9][a-z0-9-]{0,89}\.html$/;
const batchSize = 10000;
const proofTimeoutMs = 30_000;
const submitTimeoutMs = 60_000;

// Only these fixed descriptions and numeric HTTP statuses may appear in a warning.
// A fetch exception can include URLs, the request body or local connection details.
const connectionErrors = new Map([
    ['ENOTFOUND', 'DNS名前解決の失敗'], ['EAI_AGAIN', 'DNS名前解決の一時的な失敗'],
    ['ETIMEDOUT', '通信タイムアウト'], ['UND_ERR_CONNECT_TIMEOUT', '接続タイムアウト'],
    ['UND_ERR_HEADERS_TIMEOUT', '応答タイムアウト'], ['UND_ERR_BODY_TIMEOUT', '受信タイムアウト'],
    ['ECONNREFUSED', '接続拒否'], ['ECONNRESET', '接続切断'], ['UND_ERR_SOCKET', '接続切断'],
    ['ENETUNREACH', 'ネットワークに到達できません'], ['EHOSTUNREACH', '接続先に到達できません'],
    ['CERT_HAS_EXPIRED', '証明書の期限切れ'], ['ERR_TLS_CERT_ALTNAME_INVALID', '証明書の名前不一致'],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', '証明書の検証失敗'],
    ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', '証明書の検証失敗'],
    ['SELF_SIGNED_CERT_IN_CHAIN', '証明書の検証失敗'], ['DEPTH_ZERO_SELF_SIGNED_CERT', '証明書の検証失敗']
]);

function connectionReason(error, signal) {
    if (signal.aborted || error?.name === 'TimeoutError') return '通信タイムアウト';
    const cause = error?.cause || error;
    // Node can wrap failed IPv4 and IPv6 attempts in one AggregateError.
    const attempts = Array.isArray(cause?.errors) ? cause.errors : [];
    for (const failure of [cause, ...attempts]) {
        const code = failure?.code;
        if (connectionErrors.has(code)) return connectionErrors.get(code) + '（' + code + '）';
    }
    if (error?.name === 'AbortError') return '通信の中断';
    return '通信エラー（詳細不明）';
}

class RequestFailure extends Error {}

function publicPath(file) {
    if (typeof file !== 'string') return false;
    const logical = file.startsWith('en/') ? file.slice(3) : file;
    return pagePaths.includes(logical) || termPath.test(logical);
}

function sitemapPaths(xml) {
    const paths = new Set();
    for (const [, url] of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
        if (!url.startsWith(siteUrl)) continue;
        const file = url.slice(siteUrl.length);
        if (publicPath(file)) paths.add(file);
    }
    if (!paths.has('') || !paths.has('mahler-search-app/dic.html')) throw Error('Invalid sitemap');
    return paths;
}

function readCommit(commit, file) {
    if (!validCommit(commit)) throw Error('Invalid commit');
    return normalizeText(run('git', ['show', commit + ':' + file]));
}

// Compare the part readers see for each term, including variants, cross-references
// and cited abbreviations. A common header or a moved letter anchor is not a new definition.
function termDigests(read, commit, prefix) {
    const html = read(commit, prefix + 'dic.html');
    const forms = JSON.parse(read(commit, prefix + 'data/dic_terms_index.json'));
    const entries = parseEntries(html);
    const lang = prefix.startsWith('en/') ? 'en' : 'ja';
    const { entryDetails } = shell({ lang, html, entries, forms, prefix });
    const hashes = new Map();
    for (const entry of entries.values()) {
        const { content } = entryDetails(entry);
        hashes.set(prefix + 'terms/' + entry.file, sha256(content.replace(/<dt id="letter-(?:[A-Z]|OTHER)">/, '<dt>')));
    }
    return hashes;
}

function changes({ base, commit }, read = readCommit, diff = git) {
    if (!validCommit(base) || !validCommit(commit)) throw Error('Invalid range');
    const files = diff('diff', '--name-only', '--no-renames', '-z', base, commit, '--').split('\0').filter(Boolean);
    const pages = affectedPages(files);
    if (!pages.size && !files.includes('sitemap.xml')) return [];
    const before = sitemapPaths(read(base, 'sitemap.xml'));
    const after = sitemapPaths(read(commit, 'sitemap.xml'));
    const paths = new Set();
    for (const file of before) if (!after.has(file)) paths.add(file);
    for (const file of after) if (!before.has(file) || pages.has(file)) paths.add(file);
    for (const prefix of ['mahler-search-app/', 'en/mahler-search-app/']) {
        const list = prefix + 'dic.html';
        if (!pages.has(list) || !before.has(list) || !after.has(list)) continue;
        const previous = termDigests(read, base, prefix);
        for (const [file, hash] of termDigests(read, commit, prefix)) {
            if (after.has(file) && previous.get(file) !== hash) paths.add(file);
        }
    }
    return [...paths].sort();
}

// The public ownership proof is scoped to /gaswebapp-manual/, not the host root.
// Compare the actual file with the verified commit before sending a batch.
async function proof(commit, request, read) {
    const key = read(commit, keyFile).trim();
    if (!/^[0-9a-f]{32}$/.test(key)) throw Error('Invalid ownership file');
    const keyLocation = siteUrl + keyFile;
    await request(keyLocation, {}, proofTimeoutMs, key);
    return { key, keyLocation };
}

function enqueue(state, receipt, slug) {
    // Older receipts have no baseline. Never replay the entire site on first use.
    const { indexNowBase: base, commit, baseUrl } = receipt;
    if (!production(slug, baseUrl) || !validCommit(base) || !validCommit(commit) || base === commit) return;
    const queue = state.indexNow || {};
    state.indexNow = { ...queue, ranges: [...(Array.isArray(queue.ranges) ? queue.ranges : []), { base, commit }] };
}

async function flush(state, save, slug, baseUrl, options = {}) {
    if (!state.indexNow || !production(slug, baseUrl)) return;
    const { fetchImpl = fetch, read = readCommit, diff = git, log = logger } = options;
    const queue = state.indexNow;
    let step = '公開差分の確認';
    // The cloud journal must be durable before POST. A failed checkpoint is
    // not a network failure and must never be swallowed as a deferred notice.
    let saving = false, prepared = false;
    async function checkpoint(event, count) {
        if (!options.checkpoint) return save();
        saving = true;
        await options.checkpoint(event, count);
        saving = false;
    }
    async function request(url, init, timeoutMs, expectedKey) {
        const signal = AbortSignal.timeout(timeoutMs);
        const start = performance.now();
        const failure = reason => new RequestFailure(reason + '，経過 ' +
            ((performance.now() - start) / 1000).toFixed(1) + ' 秒，上限 ' + timeoutMs / 1000 +
            ' 秒，保留 ' + queue.paths.length + ' 件');
        let response, receivedKey;
        try {
            response = await fetchImpl(url, { ...init, redirect: 'error', signal });
            if (expectedKey !== undefined && response.status === 200) receivedKey = (await response.text()).trim();
        } catch (error) {
            throw failure(connectionReason(error, signal));
        }
        const status = response.status;
        if (status !== 200 && !(init.method === 'POST' && status === 202)) {
            const retry = response.headers?.get('retry-after');
            const at = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
            if (options.checkpoint && init.method === 'POST' && status !== 429) {
                // No proof of non-delivery. Leave this batch in doubt.
                throw failure('受付未確認');
            }
            if (Number.isFinite(at) || status === 429) {
                queue.retryAt = Number.isFinite(at) ? at : Date.now() + 60000;
                await checkpoint('deferred');
            }
            throw failure(Number.isInteger(status) ? 'HTTP ' + status : 'HTTP応答が不正');
        }
        if (expectedKey !== receivedKey) throw failure('公開確認ファイルの内容が不一致');
        return status;
    }
    try {
        const pending = new Set(queue.paths || []);
        for (const range of queue.ranges || []) {
            for (const file of changes(range, read, diff)) pending.add(file);
        }
        if (![...pending].every(publicPath)) throw Error('Invalid queue');
        for (const file of options.held || []) pending.delete(file);
        if (!pending.size) {
            delete state.indexNow;
            await checkpoint('prepared');
            prepared = true;
            log.info('IndexNow：通知対象の変更はありません．');
            return;
        }
        queue.paths = [...pending];
        queue.ranges = [];
        step = '未送信分の保存';
        await checkpoint('prepared');
        prepared = true;
        if (queue.retryAt > Date.now()) {
            log.warn('IndexNow：再試行の待機中です．未送信 ' + queue.paths.length + ' 件は次回の同期で確認します．');
            return;
        }
        step = '公開確認ファイルの照合';
        const ownership = await proof(state.lastSuccess.commit, request, read);
        while (queue.paths.length) {
            const urlList = queue.paths.slice(0, batchSize).map(file => siteUrl + file);
            if (options.checkpoint) await checkpoint('sending', urlList.length);
            step = '通知先との通信';
            const status = await request(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
                body: JSON.stringify({ host, ...ownership, urlList })
            }, submitTimeoutMs);
            step = '受付結果の保存';
            queue.paths.splice(0, urlList.length);
            delete queue.retryAt;
            if (!queue.paths.length) delete state.indexNow;
            await checkpoint('accepted', urlList.length);
            log.success('IndexNow：' + urlList.length + ' 件受付（HTTP ' + status +
                (status === 202 ? '，所有権確認待ち' : '') + '）．');
        }
    } catch (error) {
        if (options.checkpoint && (saving || !prepared)) throw error;
        // Never print the key, the request, a server response or a raw network error.
        const detail = error instanceof RequestFailure ? '（' + error.message + '）' : '';
        log.warn('IndexNow：' + step + 'で通知を保留しました' + detail + '．サイトは公開済みです．次回の同期で再試行します．');
    }
}

module.exports = { enqueue, flush, changes, publicPath };
