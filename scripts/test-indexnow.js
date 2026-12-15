'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, normalizeText } = require('./sync/core');
const { siteUrl } = require('./site-seo');
const { enqueue, flush, publicPath, changes } = require('./sync/indexnow');
const { isAllowed } = require('./sync/git');

const slug = 'yutaka-okawachi/gaswebapp-manual';
const base = 'a'.repeat(40), commit = 'b'.repeat(40);
const receipt = { indexNowBase: base, commit, baseUrl: siteUrl };
const range = { base, commit };
const app = 'mahler-search-app/';
const list = app + 'dic.html', term = app + 'terms/schleppen.html';
const index = app + 'data/dic_terms_index.json';
const local = file => normalizeText(fs.readFileSync(path.join(root, file), 'utf8'));
const xml = local('sitemap.xml');
const key = '1'.repeat(32);
assert.ok(/^[a-f0-9]{32}$/.test(local('indexnow.txt').trim()), 'Invalid IndexNow verification file');
assert(isAllowed('indexnow.txt') && !isAllowed('another.txt'));
for (const [,url] of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    assert(url.startsWith(siteUrl) && publicPath(url.slice(siteUrl.length)));
}
for (const invalid of [null, 42, 'https://example.net/', '//other', '../en/', 'en/en/', 'en/index.html',
    'scripts/sync/main.js', 'indexnow.txt', 'sitemap.xml', 'robots.txt', 'en/' + app + 'terms/index.html',
    app + 'terms/../x.html', app + 'terms/a%2fb.html', app + 'terms/a\\b.html', list + '?admin=1',
    term + '#target', app + 'data/mahler.json', app + 'terms/' + 'x'.repeat(91) + '.html']) assert(!publicPath(invalid));
const diff = (...files) => () => files.join('\0') + '\0';
const read = (revision, file) => file === 'indexnow.txt' ? key : local(file);
assert.throws(() => changes({ base: '--bad-option', commit }));
assert.deepEqual(changes(range, read, diff('README.md', 'indexnow.txt', 'scripts/sync/main.js')), []);
assert.deepEqual(changes(range, read, diff('sitemap.xml')), []);
assert.deepEqual(changes(range, read, diff('en/index.html', 'index.html')), ['', 'en/']);
assert.deepEqual(changes(range, read, diff('en/' + app + 'data/mahler.json')),
    ['en/' + app + 'mahler.html', 'en/' + app + 'terms_search.html']);
const edit = (file, update) => (rev, name) => rev === commit && name === file ? update(read(rev, name)) : read(rev, name);
const translate = html => html.replace(/(id="term-schleppen"[\s\S]*?<dd class="translation">)/, '$1TEST ');
assert.deepEqual(changes(range, edit(list, translate), diff(list, app + 'data/dic_notes.json')), [list, term]);
if (xml.includes(siteUrl + 'en/' + list)) {
    assert.deepEqual(changes(range, edit('en/' + list, translate), diff('en/' + list)), ['en/' + list, 'en/' + term]);
}
const variant = edit(index, raw => {
    const data = JSON.parse(raw);
    data.schleppen.exampleVariants.push('new-variant');
    return JSON.stringify(data);
});
assert.deepEqual(changes(range, variant, diff(index)), [list, term]);
assert.deepEqual(changes(range, edit(list, html => html.replace('<head>', '<head><!-- layout -->')), diff(list)), [list]);
const rename = edit('sitemap.xml', old => old.replace('<loc>' + siteUrl + term + '</loc>',
    '<loc>' + siteUrl + app + 'terms/test-neu.html</loc><loc>https://example.org/</loc><loc>' + siteUrl + list + '?q=test</loc>'));
assert.deepEqual(changes(range, rename, diff('sitemap.xml')), [term, app + 'terms/test-neu.html']);

async function testQueue() {
    let state = { lastSuccess: { commit } }, stored, replies = [], keyText = key;
    const save = () => { stored = structuredClone(state); };
    const posted = [], logs = [];
    let gets = 0;
    const capture = message => logs.push(message);
    const log = { success: capture, warn: capture, info: capture };
    const fetchImpl = async (url, options) => {
        assert.equal(options.redirect, 'error');
        assert.ok(options.signal);
        if (!options.method) {
            gets++;
            assert.equal(url, siteUrl + 'indexnow.txt');
            return new Response(keyText);
        }
        assert.equal(url, 'https://api.indexnow.org/indexnow');
        assert.equal(options.method, 'POST');
        assert.match(options.headers['Content-Type'], /^application\/json/);
        const body = JSON.parse(options.body);
        assert.deepEqual(Object.keys(body).sort(), ['host','key','keyLocation','urlList']);
        assert.equal(body.host, 'yutaka-okawachi.github.io');
        assert.equal(body.keyLocation, siteUrl + 'indexnow.txt');
        assert.equal(body.key, key);
        assert(body.urlList.length > 0 && body.urlList.length <= 10000);
        posted.push(body.urlList);
        const status = replies.shift();
        if (status === 'timeout') throw Error('timeout ' + key);
        return new Response('untrusted response', { status, headers: status === 429 ? { 'Retry-After': '60' } : {} });
    };
    const options = { fetchImpl, read, log, diff: diff('index.html','en/index.html') };
    const send = (overrides = {}) => flush(state, save, slug, siteUrl, { ...options, ...overrides });
    enqueue(state, receipt, 'other/fork');
    enqueue(state, { ...receipt, baseUrl: 'https://example.org/' }, slug);
    enqueue(state, { ...receipt, indexNowBase: commit }, slug);
    enqueue(state, { commit, baseUrl: siteUrl }, slug);
    assert(!state.indexNow);
    enqueue(state, receipt, slug);
    await send({ diff: diff('manuals/README.md') });
    assert(!stored.indexNow && gets === 0);
    enqueue(state, receipt, slug);
    save();
    state = structuredClone(stored);
    await flush(state, save, slug, 'https://example.org/', options);
    assert.equal(gets, 0);
    keyText = 'bad';
    await send();
    assert.equal(posted.length, 0);
    assert.deepEqual(stored.indexNow.paths, ['', 'en/']);
    keyText = key;
    replies = ['timeout', 403, 422, 429, 202];
    for (let attempt = 0; attempt < 4; attempt++) {
        state = structuredClone(stored);
        if (!attempt) enqueue(state, receipt, slug); // Coalesce retry + identical new change.
        await send();
        assert.deepEqual(posted.at(-1), [siteUrl, siteUrl + 'en/']);
        assert.deepEqual(stored.indexNow.paths, ['', 'en/']);
    }
    assert(stored.indexNow.retryAt > Date.now());
    const count = gets;
    await send();
    assert.equal(gets, count);
    state.indexNow.retryAt = Date.now() - 1;
    await send();
    assert(!stored.indexNow && logs.at(-1).includes('202') && logs.at(-1).includes('確認待ち'));
    await send();
    assert.equal(posted.length, 5);
    assert(!logs.join('').includes(key) && !logs.join('').includes('untrusted response'));

    state.indexNow = { paths: Array.from({length: 10001}, (_, i) => app + 'terms/s' + i + '.html') };
    replies = [200, 503, 200];
    await send();
    assert.equal(posted.at(-2).length, 10000);
    assert.deepEqual(stored.indexNow.paths, [app + 'terms/s10000.html']);
    state = structuredClone(stored);
    await send();
    assert.deepEqual(posted.at(-1), [siteUrl + app + 'terms/s10000.html']);
    assert(!stored.indexNow && logs.at(-1).includes('200'));
    const prior = gets;
    state.indexNow = { paths: [term + '?q=test'] };
    await send();
    assert.equal(gets, prior);
    state.indexNow = { ranges: [range] };
    save();
    await send({ diff: () => { throw Error('unavailable history'); } });
    assert.deepEqual(stored.indexNow.ranges, [range]);
    assert.equal(gets, prior);
}
testQueue().then(() => console.log('IndexNow: bilingual deltas, deletions, allowlist, key, batching and durable retry OK'))
    .catch(error => { console.error(error); process.exitCode = 1; });
