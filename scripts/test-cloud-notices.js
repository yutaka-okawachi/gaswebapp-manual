'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { notify } = require('./cloud/notices');
const { siteUrl } = require('./site-seo');
const slug = 'yutaka-okawachi/gaswebapp-manual';

function fixture(count) {
    const base = 'a'.repeat(40), candidate = 'b'.repeat(40), files = new Map();
    const f = { state: { base, candidate }, requests: [], files, replies: [] };
    const drive = {
        storeNotices: bytes => { const id = 'journal-' + files.size; files.set(id, bytes); return id; },
        load: id => files.get(id)
    };
    const key = 'a'.repeat(32);
    const options = {
        diff: () => 'sitemap.xml',
        read: (commit, file) => {
            if (file === 'indexnow.txt') return key;
            const pages = ['', 'mahler-search-app/dic.html'];
            if (commit === candidate) {
                for (let i = 0; i < count; i++) pages.push('mahler-search-app/terms/sample-' + i + '.html');
            }
            return pages.map(p => '<loc>' + siteUrl + p + '</loc>').join('');
        },
        log: { info() {}, success() {}, warn() {} },
        fetchImpl: async (url, init) => {
            if (init.method !== 'POST') return new Response(key);
            const batch = JSON.parse(init.body).urlList;
            f.requests.push(batch);
            const status = f.replies.shift() ?? 202;
            if (status === 'lost') throw Error('lost response');
            return new Response(null, { status, headers: status === 429 ? { 'Retry-After': '120' } : {} });
        }
    };
    const checkpoint = ref => {
        assert(JSON.stringify(ref).length < 1024);
        if (f.interrupt && f.interrupt(ref)) throw Error('lost checkpoint');
        f.state = { ...f.state, noticePrepared: true, notices: structuredClone(ref) };
    };
    f.run = () => notify(f.state, checkpoint, drive, slug, siteUrl, options);
    f.next = () => { f.state = { base: candidate, candidate, notices: f.state.notices }; };
    return f;
}

test('private large queue survives rate limiting, including the next unchanged release', async () => {
    const f = fixture(1800);
    f.replies.push(429);
    await f.run();
    const ref = f.state.notices;
    assert(ref.size > 65536 && ref.retryAt > Date.now());
    assert.equal(ref.pending, 1800);
    assert.equal(ref.sending, 0);
    assert(!JSON.stringify(ref).includes('terms/'));
    f.next();
    await f.run();
    assert.equal(f.requests.length, 1);
    assert.equal(f.state.notices.retryAt, ref.retryAt);
    f.next();
    f.state.notices.retryAt = 1;
    await f.run();
    assert.equal(f.requests.length, 2);
    assert.deepEqual(f.requests[0], f.requests[1]);
    assert.equal(f.state.notices, null);
});

test('do not send anything if the intent cannot be committed', async () => {
    const f = fixture(3);
    f.interrupt = ref => ref?.sending;
    await assert.rejects(f.run(), /lost checkpoint/);
    assert.equal(f.requests.length, 0);
    f.interrupt = null;
    await f.run();
    assert.equal(f.requests.length, 1);
});

test('acknowledgement lost before cursor save never repeats the POST', async () => {
    const f = fixture(2);
    f.interrupt = ref => !ref;
    await assert.rejects(f.run(), /lost checkpoint/);
    assert.equal(f.state.notices.sending, 2);
    f.interrupt = null;
    await f.run();
    assert.equal(f.state.notices.held, 2);
    f.next();
    await f.run();
    assert.equal(f.requests.length, 1);
});

test('uncertain first batch is held and remaining paths can still be sent', async () => {
    const f = fixture(10003);
    f.replies.push('lost');
    await f.run();
    assert.equal(f.state.notices.sending, 10000);
    f.next();
    await f.run();
    assert.equal(f.state.notices.held, 10000);
    assert.equal(f.state.notices.pending, 0);
    assert.deepEqual(f.requests.map(x => x.length), [10000, 3]);
    assert.equal(new Set(f.requests.flat()).size, 10003);
});

test('a later limited batch does not reset an acknowledged cursor', async () => {
    const f = fixture(10001);
    f.replies.push(200, 429);
    await f.run();
    assert.equal(f.state.notices.offset, 10000);
    assert.equal(f.state.notices.pending, 1);
    f.next();
    await f.run();
    assert.equal(f.requests.length, 2);
    f.state.notices.retryAt = 1;
    f.next();
    await f.run();
    assert.deepEqual(f.requests.map(x => x.length), [10000, 1, 1]);
    assert.deepEqual(f.requests[1], f.requests[2]);
});

test('altered private list blocks delivery', async () => {
    const f = fixture(3);
    f.replies.push(429);
    await f.run();
    f.next();
    f.files.get(f.state.notices.file)[0] ^= 1;
    await assert.rejects(f.run());
    assert.equal(f.requests.length, 1);
});

test('old inline pending list is migrated without ignoring the wait deadline', async () => {
    const f = fixture(0);
    f.state.notices = { paths: ['privacy.html'], ranges: [], retryAt: Date.now() + 60000 };
    await f.run();
    assert.equal(f.requests.length, 0);
    assert.equal(f.state.notices.pending, 1);
    assert(f.files.has(f.state.notices.file));
});
