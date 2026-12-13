const { delay, git, run, request, normalizeText, sha256 } = require('./core');

const workflow = '.github/workflows/normalize-admin-optout.yml';
const validSha = /^[0-9a-f]{40}$/;

function matchingReview(r, sha, branch) {
    return r.event === 'workflow_dispatch' && r.head_sha === sha && r.head_branch === branch &&
        String(r.path).split('@')[0] === workflow && r.name === 'Validate site and sync';
}
function classifyReview(runs, sha, branch) {
    const newest = runs.filter(r => matchingReview(r, sha, branch)).sort((a, b) => b.id - a.id)[0];
    if (!newest || newest.status !== 'completed') return 'pending';
    return newest.conclusion === 'success' ? 'success' : 'failure';
}

async function validateDataCandidate({ slug, credential, commit, base, manifest }, options = {}) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(slug) || !validSha.test(commit) || !validSha.test(base) || !credential)
        throw new Error('検証対象の GitHub リポジトリまたはコミットが不正です。');
    const runGit = options.git || git;
    const remote = options.request || request;
    const readCommit = options.readCommit || (file => run('git', ['show', commit + ':' + file]));
    const pause = options.delay || delay;
    const headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + credential };
    const api = 'https://api.github.com/repos/' + slug;
    const main = async () => (await (await remote(api + '/git/ref/heads/main', { headers, redirect: 'error' })).json()).object?.sha;
    const current = await main();
    // A retry may be checking a commit already on main; it will still verify Pages.
    if (current === commit) return;
    if (current !== base || runGit('rev-list', '--parents', '-n', '1', commit) !== commit + ' ' + base)
        throw new Error('検証中に main が変更されました。公開せず停止します。');

    const releasePath = 'mahler-search-app/release.json';
    const allowed = new Set([...Object.keys(manifest.hashes), releasePath]);
    const diff = runGit('diff', '--name-status', '--no-renames', base, commit).split(/\r?\n/);
    if (diff.some(line => {
        const parts = line.split('\t');
        // Never send source, configuration, newly inserted paths or deleted files in this review flow.
        return parts.length !== 2 || parts[0] !== 'M' || !allowed.has(parts[1]) ||
            !/^(?:(?:en\/)?(?:mahler-search-app\/(?:data\/[^\s]+\.json|[^/]+\.html|js\/[^/]+\.js|css\/[^/]+\.css)|index\.html|license\.html|privacy\.html|robots\.txt)|sitemap\.xml|mahler-search-app\/release\.json)$/.test(parts[1]);
    })) throw new Error('公開用データ以外のファイルが検証候補に含まれています。GitHub へ送信せず停止します。');

    if (JSON.stringify(JSON.parse(readCommit(releasePath))) !== JSON.stringify(manifest))
        throw new Error('検証対象コミットの公開マニフェストが一致しません。');
    for (const line of diff) {
        const file = line.split('\t')[1];
        if (file !== releasePath && sha256(normalizeText(readCommit(file))) !== manifest.hashes[file])
            throw new Error('検証対象コミットの公開ファイルが一致しません。');
    }

    const branch = 'sync-data-review/' + commit;
    const ref = 'refs/heads/' + branch;
    const q = new URLSearchParams({ event: 'workflow_dispatch', head_sha: commit, branch, per_page: '100' });
    const runs = async () => (await (await remote(api + '/actions/runs?' + q, { headers, redirect: 'error' })).json()).workflow_runs || [];
    const before = await runs();
    if (classifyReview(before, commit, branch) === 'success') return;
    const guard = /python3 scripts\/offline-check\.py node scripts\/check-local\.js/;
    if (!guard.test(runGit('show', commit + ':' + workflow))) throw new Error('通信を遮断する GitHub 検証が見つかりません。');
    runGit('push', 'origin', commit + ':' + ref);
    const branchHead = (await (await remote(api + '/git/ref/heads/' + branch, {headers, redirect: 'error'})).json()).object?.sha;
    if (branchHead !== commit) throw new Error('検証ブランチが対象コミットと一致しません。');
    const alreadyRunning = before.some(r => matchingReview(r, commit, branch) && r.status !== 'completed');
    if (!alreadyRunning) await remote(api + '/actions/workflows/normalize-admin-optout.yml/dispatches', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, redirect: 'error',
        body: JSON.stringify({ ref: branch })
    });
    const previousIds = new Set(before.filter(r => r.status === 'completed').map(r => r.id));
    for (let attempt = 0; attempt < (options.attempts ?? 75); attempt++) {
        const state = classifyReview((await runs()).filter(r => !previousIds.has(r.id)), commit, branch);
        if (state === 'failure') throw new Error('GitHub の通信遮断テストが失敗しました。本番には送信していません。');
        if (state === 'success') {
            if (await main() !== base) throw new Error('検証中に main が変更されました。公開せず停止します。');
            return;
        }
        await pause(8000);
    }
    throw new Error('通信遮断テストの結果待ちで停止しました。DataOnly の再実行で確認を再開します。');
}
module.exports = { classifyReview, validateDataCandidate };
