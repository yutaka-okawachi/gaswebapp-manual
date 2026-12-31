'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execute, validate } = require('./cloud/dataonly');
const { matchDeployment, localManifest, start } = require('./cloud/runner');
const { generate, metadataVersionOnly } = require('./cloud/generate');
const { gasSourceFingerprint, sha256 } = require('./sync/core');
const base = 'a'.repeat(40), candidate = 'b'.repeat(40);
const id = 'aaaa1111-bbbb-cccc-dddd-123456789abc';

test('a search page can only change the committed metadata version to the generated one', () => {
    const old = '1'.repeat(12), next = '2'.repeat(12);
    const page = '  <script src="js/score_metadata.js?v=' + old + '"></script>' + '\n<p>検索</p>\n';
    const expected = page.replace(old, next);
    const accepts = (before, after) => metadataVersionOnly(before, sha256(after), old, next);
    assert(accepts(page, expected));
    for (const other of [page, expected.trim(), expected.replace('検索', '変更'),
        expected.replace(next, '3'.repeat(12)), expected.replace('js/', 'other/')]) {
        assert(!accepts(page, other));
    }
    assert(!accepts(page + page, expected + page));
    assert(!accepts('no script', 'no script'));
    assert(!metadataVersionOnly(page, sha256(page), old, old));
});

function fixture() {
    const job = { id, base, sheet: 'owner-copy', run: '111' };
    const inbox = { schema: 1, id, sheet: job.sheet, mode: 'DataOnly', phase: 'pending', created: 1, expires: 900001 };
    const f = { inbox, job, main: base, clock: 100, data: Buffer.from('private fixture'), candidate,
        ledger: { schema: 1, phase: 'empty', generation: 0 }, calls: [] };
    const io = {
        read: () => structuredClone(f.ledger), inbox: () => structuredClone(inbox), now: () => f.clock++,
        main: () => f.main, source: () => 'test version',
        acquire: () => f.data, store: () => 'generation-1', load: () => f.data,
        write: state => {
            validate(state);
            assert(!JSON.stringify(state).includes('private fixture'));
            f.ledger = structuredClone(state);
        },
        build: () => ({ candidate: f.candidate, policy: '0'.repeat(64), release: '1'.repeat(64) }),
        review: () => {}, push: sha => { f.main = sha; },
        dispatch: () => { f.sent = true; }, find: () => f.sent ? 1111 : undefined,
        verify: () => {}, api: () => {}, notify: () => null
    };
    f.io = io;
    f.resume = (fail = '') => execute(Object.fromEntries(Object.entries(io).map(([name, fn]) =>
        [name, name === 'now' ? fn : async (...args) => {
            f.calls.push(name);
            const res = await fn(...args);
            if (fail === name) throw Error('interruption');
            return res;
        }])), job);
    f.count = name => f.calls.filter(c => c === name).length;
    return f;
}
test('same release is never published twice, even after a delayed duplicate', async () => {
    const f = fixture();
    assert.equal(await f.resume(), 'complete');
    assert.equal(await f.resume(), 'complete');
    for (const key of ['acquire','push','dispatch','verify','api']) assert.equal(f.count(key), 1);
    f.job.run = '222';
    await assert.rejects(f.resume());
});
test('same tree skips both pushes and release, preserves previous receipt', async () => {
    const f = fixture();
    await f.resume();
    const success = f.ledger.success;
    f.job.id = f.inbox.id = id.replace('aaaa','bbbb');
    f.job.run = '222';
    f.inbox.created = f.clock++;
    f.inbox.expires = f.inbox.created + 900000;
    f.job.base = f.main;
    assert.equal(await f.resume(), 'unchanged');
    assert.deepEqual(f.ledger.previous, success);
    for (const key of ['review','push','dispatch']) assert.equal(f.count(key), 1);
    assert.equal(f.count('verify'), 2);
});
for (const step of ['source', 'acquire', 'store', 'load']) {
    test('stop before verified storage at ' + step + ' until a fresh confirmation', async () => {
        const f = fixture();
        await f.resume();
        const success = f.ledger.success;
        const next = key => {
            f.job.id = f.inbox.id = id.replace('aaaa', key);
            f.job.base = f.main;
            f.inbox.created = f.clock++;
            f.inbox.expires = f.inbox.created + 900000;
        };
        next('bbbb');
        f.job.run = '222';
        await assert.rejects(f.resume(step));
        const reads = f.count('acquire');
        f.data = Buffer.from('changed after interruption');
        assert.equal(await f.resume(), 'reconfirm');
        f.clock = f.inbox.expires + 1;
        assert.equal(await f.resume(), 'reconfirm');
        assert.equal(f.count('acquire'), reads);
        assert.deepEqual(f.ledger.success, success);
        assert.equal(f.count('build'), 1);
        next('cccc');
        f.job.run = '333';
        assert.equal(await f.resume(), 'unchanged');
        assert.deepEqual(f.ledger.previous, success);
        assert.equal(f.ledger.success.input, sha256(f.data));
        assert.equal(f.count('acquire'), reads + 1);
    });
}
test('an expired first start closes without reading and accepts a new receipt', async () => {
    const f = fixture();
    f.clock = f.inbox.expires;
    await assert.rejects(f.resume());
    assert.equal(await f.resume(), 'reconfirm');
    assert.equal(f.count('acquire'), 0);
    f.job.id = f.inbox.id = id.replace('aaaa','bbbb');
    f.job.run = '222';
    f.inbox.created = f.clock++;
    f.inbox.expires = f.inbox.created + 900000;
    assert.equal(await f.resume(), 'complete');
    assert.equal(f.count('dispatch'), 1);
});
for (const step of ['build', 'review', 'push', 'dispatch', 'verify', 'api']) {
    test('resume after interruption at ' + step, async () => {
        const f = fixture();
        await assert.rejects(f.resume(step));
        assert(f.ledger.issue);
        assert.equal(await f.resume(), 'complete');
        assert.equal(f.count('push'), 1);
        assert.equal(f.count('dispatch'), 1);
        assert.equal(f.count('acquire'), 1);
        if (step === 'api') assert.equal(f.count('verify'), 1);
    });
}
for (const phase of ['accepted', 'stored', 'review', 'push', 'dispatch', 'dispatch-intent', 'verifying', 'api', 'notifying', 'complete']) {
    for (const applied of [false, true]) {
        test('ledger disconnect at ' + phase + (applied ? ' after persistence' : ' before persistence'), async () => {
            const f = fixture(), write = f.io.write;
            let uncertain = false;
            f.io.write = s => {
                const key = s.phase === 'dispatch' && s.intent ? 'dispatch-intent' : s.phase;
                if (key !== phase) return write(s);
                uncertain = true;
                if (applied) write(s);
                throw Error('lost response');
            };
            await assert.rejects(f.resume());
            assert(uncertain);
            assert.equal(f.calls.at(-1), 'write');
            f.io.write = write;
            if ((applied && phase === 'accepted') || (!applied && phase === 'stored')) {
                const reads = f.count('acquire');
                f.clock = f.inbox.expires + 1;
                assert.equal(await f.resume(), 'reconfirm');
                assert.equal(f.count('acquire'), reads);
                assert.equal(f.count('push') + f.count('dispatch'), 0);
                validate(f.ledger);
                return;
            } else if (applied && phase === 'dispatch-intent') {
                await assert.rejects(f.resume());
                assert.equal(f.count('dispatch'), 0);
                assert.equal(f.ledger.phase, 'dispatch');
            } else {
                assert.equal(await f.resume(), 'complete');
                assert.equal(f.count('dispatch'), 1);
            }
            assert.equal(f.count('push'), 1);
            validate(f.ledger);
        });
    }
}
test('unknown dispatch never repeats a POST', async () => {
    const f = fixture();
    f.io.dispatch = () => { throw Error('timeout'); };
    await assert.rejects(f.resume());
    await assert.rejects(f.resume());
    assert.equal(f.count('dispatch'), 1);
    assert.equal(f.count('api'), 0);
});
for (const mutate of [f => f.inbox.mode = 'Auto', f => f.inbox.sheet = 'copy', f => f.inbox.allowRemoval = true,
    f => f.clock = f.inbox.expires, f => f.job.run = '', f => f.main = candidate, f => f.inbox.id = 'wrong']) {
    test('reject untrusted or expired input before acquisition', async () => {
        const f = fixture();
        mutate(f);
        await assert.rejects(f.resume());
        assert.equal(f.count('acquire'), 0);
    });
}
for (const mutate of [f => f.data = Buffer.from('tamper'), f => f.main = '9'.repeat(40),
    f => f.ledger.phase = 'complete', f => f.candidate = base, f => f.io.source = () => 'other',
    f => f.job.run = '999', f => f.inbox.id = f.job.id = id.replace('aaaa','bbbb')]) {
    test('stop on drift before publishing', async () => {
        const f = fixture();
        await assert.rejects(f.resume('review'));
        mutate(f);
        await assert.rejects(f.resume());
        assert.equal(f.count('push'), 0);
    });
}
test('exact child, owner and GAS checks', async () => {
    const r = { id: 99, head_sha: candidate, head_branch: 'main', actor: { login: 'github-actions[bot]' },
        event: 'workflow_dispatch', path: '.github/workflows/normalize-admin-optout.yml', display_title: 'DataOnly ' + id };
    assert.equal(matchDeployment([r], candidate, id), 99);
    assert.equal(matchDeployment([r], base, id), undefined);
    assert.equal(matchDeployment([{ ...r, head_branch: 'other' }], candidate, id), undefined);
    assert.throws(() => matchDeployment([r,r], candidate, id));
    await assert.rejects(start({}));
    assert(localManifest().some(file => file.name === 'cloud_sync'));
    assert.throws(() => generate({ sourceHash: gasSourceFingerprint(), requestId: id }, id, Date.now()), /形式/);
});
