'use strict';
// Read-only rehearsal. There is deliberately no Drive mutation or cleanup adapter.
const { check, validate, backupCount } = require('./dataonly');
const { sha256 } = require('../sync/core');
const amount = n => Number.isSafeInteger(n) && n >= 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fileId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{8,160}$/.test(id);
const stopped = reason => ({ status: 'stop', reason, planned: [] });

// Never budget for a future cleanup. Count existing trash and other usage in used.
function capacity({ limit, used, next, reserve }) {
    if (![limit, used, next, reserve].every(amount) || !next || reserve < 65536 ||
        next > 128 * 1024 * 1024) return stopped('unknown-space');
    if (limit - used - reserve < next) return stopped('driveStorage');
    return { status: 'ok', remaining: limit - used - reserve - next };
}


// Test-only GET providers. Never convert Drive's int64 strings to floating point.
async function driveBudget(about, page, expected, next, reserve) {
    try {
        const { storageQuota: q } = await about('storageQuota(limit,usage,usageInDrive,usageInDriveTrash)');
        const number = x => {
            check(typeof x === 'string' && /^(0|[1-9]\d{0,18})$/.test(x) && BigInt(x) < 2n ** 63n);
            return BigInt(x);
        };
        const limit = number(q.limit), used = number(q.usage);
        const drive = number(q.usageInDrive);
        check(number(q.usageInDriveTrash) <= drive && drive <= used);
        check(capacity({ limit: Number.MAX_SAFE_INTEGER, used: 0, next, reserve }).status === 'ok');
        check(Array.isArray(expected) && expected.every(fileId) && new Set(expected).size === expected.length);
        const found = new Set(), tokens = new Set();
        let token;
        do {
            check(!tokens.has(token) && tokens.size < 1000);
            tokens.add(token);
            const result = await page(token);
            check(result.incompleteSearch === false && Array.isArray(result.files));
            for (const file of result.files) {
                check(fileId(file.id) && !found.has(file.id) && file.ownedByMe === true &&
                    file.shared === false && file.trashed === false);
                found.add(file.id);
            }
            token = result.nextPageToken;
            check(token === undefined || (typeof token === 'string' && token.length > 0 && token.length <= 4096));
        } while (token);
        check(found.size === expected.length && expected.every(id => found.has(id)));
        const left = limit - used - BigInt(next) - BigInt(reserve);
        return left >= 0n ? { status: 'ok', remaining: String(left) } : stopped('driveStorage');
    } catch (_) { return stopped('inventory-or-quota'); }
}

const fingerprint = x => sha256(JSON.stringify(x));
function target(record) {
    return { file: record.file, hash: record.input, size: record.size, generation: record.generation };
}

// The private audit store and the mock service receipts are independent. A
// missing file, timeout, or deletion plan is never a completion receipt.
function audit(snapshot) {
    const { archive, journal, receipts, live } = snapshot;
    check(Array.isArray(journal) && Array.isArray(receipts) && Array.isArray(live) &&
        live.every(fileId) && new Set(live).size === live.length);
    const retired = new Set();
    let pending = null, previous = null, acknowledged = 0;
    for (const { checksum, ...entry } of journal) {
        check(checksum === fingerprint(entry) && entry.previous === previous);
        const { status, item, plan, at } = entry;
        if (status === 'planned') {
            const i = archive.findIndex(r => r.file === item.file);
            const j = archive.findIndex(r => r.generation === at);
            check(!pending && !retired.has(item.file) && i >= 0 && j >= i + backupCount &&
                same(item, target(archive[i])) && plan === fingerprint({ item, at, previous }));
            pending = entry;
        } else {
            check(pending && plan === pending.plan && at === pending.at && same(item, pending.item));
            if (status === 'unknown') {
                check(pending.status === 'planned');
                pending = entry;
            } else {
                check(status === 'completed' || status === 'cancelled');
                const proof = receipts[acknowledged++];
                check(pending.status === 'unknown' && same(proof, { plan, item, status }));
                if (status === 'completed') retired.add(item.file);
                pending = null;
            }
        }
        previous = checksum;
    }
    check(receipts.length === acknowledged);
    const active = archive.map(r => r.file).filter(id => !retired.has(id));
    check(active.length === live.length && same(active.sort(), [...live].sort()));
    return { retired, pending, previous };
}

// Simulate a durable write before action. Return a new JSON journal only.
// Reconcile an unknown operation with a separate final receipt and a full relist.
async function checkpoint(inventory, load, file, status, proof = null) {
    const snapshot = structuredClone(await inventory());
    const { journal, ledger, archive, live, receipts } = snapshot;
    const item = target(archive.find(r => r.file === file));
    check(['planned', 'unknown', 'completed', 'cancelled'].includes(status));
    const last = journal.at(-1);
    const previous = last?.checksum || null, at = ledger.generation;
    const plan = status === 'planned' ? fingerprint({ item, at, previous }) : last?.plan;
    const entry = { status, plan, item, at, previous };
    const next = [...journal, { ...entry, checksum: fingerprint(entry) }];
    if (status === 'planned' || status === 'unknown') {
        const view = { ...snapshot, journal: status === 'planned' ? journal : journal.slice(0, -1) };
        const preview = await planRetention(() => view, load);
        check(preview.status === 'preview' && preview.planned.includes(file) && !proof);
        audit({ ...snapshot, journal: next });
    } else {
        check(live.includes(file) === (status === 'cancelled'));
        const view = { ...snapshot, journal: next, receipts: [...receipts, proof] };
        check((await planRetention(() => view, load)).status === 'preview');
    }
    check(same(snapshot, await inventory()));
    return { journal: next, receipts: proof ? [...receipts, structuredClone(proof)] : receipts };
}

// inventory supplies the complete private scope, including older confirmed records
// indexed by the terminal receipt. Never infer ownership from a filename or date.
async function planRetention(inventory, load) {
    try {
        const first = structuredClone(await inventory());
        const { ledger, archive, pins, complete, exclusive, privateFolder, inbox } = first;
        validate(ledger);
        if (complete !== true || exclusive !== true || privateFolder !== true ||
            !['complete', 'unchanged'].includes(ledger.phase) || ledger.issue ||
            inbox !== ledger.id || ledger.notices != null) return stopped('unresolved');
        check(Array.isArray(archive) && archive.length && Array.isArray(ledger.backups));
        const files = new Map(), ids = new Set();
        let last = 0;
        for (const record of archive) {
            validate(record);
            const ref = record.success;
            check(['complete', 'unchanged'].includes(record.phase) && !record.issue &&
                record.sheet === ledger.sheet && record.generation > last &&
                record.id === ref.id && !ids.has(record.id) && fileId(ref.file) && !files.has(ref.file) &&
                amount(ref.size) && ref.size > 0 && ref.size <= 128 * 1024 * 1024 &&
                Number.isSafeInteger(record.apiVerified) && record.apiVerified >= ref.acquired &&
                ['file', 'size', 'input', 'candidate', 'source', 'policy', 'release', 'acquired']
                    .every(k => ref[k] != null && ref[k] === record[k]));
            last = record.generation;
            ids.add(ref.id);
            files.set(ref.file, ref);
            // A gap can hide an older restore dependency even when today's
            // window looks complete. Require the window at every transition.
            const window = [...files.values()].slice(-backupCount).reverse();
            check(same(window, record.backups));
        }
        check(same(archive.at(-1), ledger));
        const newest = [...files.values()].reverse();
        check(same(newest.slice(0, backupCount), ledger.backups));
        const distinct = newest.find(r => r.release !== ledger.success.release);
        check(same(distinct || null, ledger.previous));
        const keep = new Set(ledger.backups.map(r => r.file));
        if (distinct) keep.add(distinct.file);
        for (const group of ['restore', 'pending', 'unknown', 'notices']) {
            check(Array.isArray(pins[group]));
            for (const id of pins[group]) {
                check(files.has(id));
                keep.add(id);
            }
        }
        const { pending, retired } = audit(first);
        if (pending) return stopped('reconcile');
        for (const id of retired) check(!keep.has(id));
        // No plan survives a failed readback, even for a file outside the window.
        let protectedBytes = 0;
        const planned = [];
        for (const ref of newest) {
            if (retired.has(ref.file)) continue;
            const bytes = await load(ref.file);
            check(Buffer.isBuffer(bytes) && bytes.length === ref.size && sha256(bytes) === ref.input);
            if (keep.has(ref.file)) protectedBytes += ref.size;
            else planned.push(ref.file);
        }
        check(amount(protectedBytes));
        if (!same(first, await inventory())) return stopped('changed');
        return { status: 'preview', generation: last, keep: [...keep], protectedBytes, planned };
    } catch (_) {
        return stopped('unverified');
    }
}

module.exports = { capacity, driveBudget, planRetention, checkpoint };
