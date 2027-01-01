'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execute, seal, validate } = require('./cloud/dataonly');
const { capacity, planRetention } = require('./cloud/retention');
const { sha256 } = require('./sync/core');

async function trial(count, sameRelease = false) {
    const files = new Map();
    const f = { ledger: { schema: 1, phase: 'empty', generation: 0 }, archive: [],
        complete: true, exclusive: true, privateFolder: true, pins: { restore: [], pending: [], unknown: [], notices: [] } };
    let time = 1000, main = 'a'.repeat(40);
    const load = async id => files.get(id);
    async function sync(i, fail) {
        const id = f.inbox = randomUUID(), created = time++, sheet = 'fixture-sheet';
        const job = { id, run: String(i), base: main, sheet };
        const request = { schema: 1, phase: 'pending', mode: 'DataOnly', id, created, expires: created + 900000, sheet };
        const release = sha256(String(sameRelease && i > 1 ? 2 : i));
        const candidate = release.slice(0, 40);
        const io = {
            now: () => time++, main: () => main, source: () => 'fixture', inbox: () => request,
            read: () => structuredClone(f.ledger), write: s => {
                validate(s);
                assert(Buffer.byteLength(JSON.stringify(s)) < 65536);
                f.ledger = structuredClone(s);
            },
            acquire: () => Buffer.from('pair-' + i),
            store: b => { files.set('fixture-' + i, b); return 'fixture-' + i; },
            load: key => fail === 'readback' ? Buffer.from('bad') : load(key),
            build: () => ({ candidate, release, policy: sha256('fixture') }),
            review() {}, push: key => { main = key; }, dispatch() {}, find: () => 42, verify() {},
            api() { if (fail === 'api') throw Error('stop'); },
            notify() { if (fail === 'notification') throw Error('stop'); }
        };
        if (fail) return assert.rejects(execute(io, job));
        const outcome = await execute(io, job);
        assert.equal(await execute(io, job), outcome);
        f.archive.push(structuredClone(f.ledger));
    }
    for (let i = 1; i <= count; ++i) await sync(i);
    return { f, files, sync, load, preview: () => planRetention(() => f, load) };
}
test('five newest verified inputs, idempotent after replay, no actual removals', async () => {
    for (const n of [1, 4, 5, 6, 12]) {
        const { f, preview, files } = await trial(n);
        const plan = await preview();
        assert.equal(plan.status, 'preview');
        assert.equal(plan.keep.length, Math.min(n, 5));
        assert.deepEqual(plan.keep, f.ledger.backups.map(x => x.file));
        assert.deepEqual(plan.planned, [...files.keys()].reverse().slice(5));
        assert.deepEqual(await preview(), plan);
        assert.equal(files.size, n);
    }
});
test('earlier publication, recovery, pending, uncertain and notification pins exceed five', async () => {
    const { f, preview, files } = await trial(11, true);
    assert.equal(f.ledger.previous.file, 'fixture-1');
    Object.values(f.pins).forEach((group, i) => group.push('fixture-' + (i + 2)));
    const p = await preview();
    assert.equal(p.keep.length, 10);
    assert.deepEqual(p.planned, ['fixture-6']);
    assert.equal(files.size, 11);
    assert.equal(p.protectedBytes, p.keep.reduce((sum, id) => sum + files.get(id).length, 0));
});
for (const failure of ['readback', 'api', 'notification']) test('no cleanup on ' + failure + ' interruption', async () => {
    const { f, sync, preview, files } = await trial(5);
    const prior = f.ledger.backups;
    await sync(6, failure);
    if (failure !== 'notification') assert.deepEqual(f.ledger.backups, prior);
    assert.equal((await preview()).status, 'stop');
    assert.deepEqual((await preview()).planned, []);
    assert.equal(files.size, 6);
});
for (const [label, change] of [
    ['missing archive', f => f.archive.pop()],
    ['missing receipt inside window', f => f.archive.splice(2, 1)],
    ['incomplete inventory', f => { f.complete = false; }],
    ['another writer', f => { f.exclusive = false; }],
    ['shared folder', f => { f.privateFolder = false; }],
    ['unmapped reference', f => f.pins.restore.push('missing-file')],
    ['new request', f => { f.inbox = randomUUID(); }],
    ['corrupt newest', (_, files) => files.set('fixture-6', Buffer.from('pair-X'))],
    ['missing oldest', (_, files) => files.delete('fixture-1')],
    ['unresolved notice', f => {
        const { checksum, ...body } = f.ledger;
        f.ledger = f.archive[5] = seal({ ...body, notices: { held: 1 } });
    }]
]) test('empty plan on ' + label, async () => {
    const { f, files, preview } = await trial(6);
    change(f, files);
    const plan = await preview();
    assert.equal(plan.status, 'stop');
    assert.deepEqual(plan.planned, []);
});
test('a missing older receipt blocks the plan even outside the current five', async () => {
    const { f, preview } = await trial(10);
    f.archive.splice(1, 1);
    assert.deepEqual((await preview()).planned, []);
});
test('recheck all references after reading every file, including the newest', async () => {
    const { f, load } = await trial(6);
    const p = await planRetention(() => f, id => {
        if (id === 'fixture-1') f.pins.unknown.push(id);
        return load(id);
    });
    assert.deepEqual(p, { status: 'stop', reason: 'changed', planned: [] });
});
test('budget includes sixth temporary generation and overhead, not projected savings', () => {
    const next = 23009546, reserve = 1024 * 1024;
    const budget = { used: 5 * next, next, reserve, limit: 6 * next + reserve };
    assert.equal(budget.used, 115047730);
    assert.equal(capacity(budget).remaining, 0);
    assert.equal(capacity({ ...budget, used: budget.used + 1 }).reason, 'driveStorage');
    assert.equal(capacity({ ...budget, used: budget.used + next }).reason, 'driveStorage');
    for (const value of [-1, NaN, null, undefined, '0', Infinity, 1.5]) {
        assert.equal(capacity({ ...budget, used: value }).reason, 'unknown-space');
    }
    assert.equal(capacity({ ...budget, reserve: 0 }).status, 'stop');
});
