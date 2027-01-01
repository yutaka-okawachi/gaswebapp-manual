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
        // No plan survives a failed readback, even for a file outside the window.
        let protectedBytes = 0;
        const planned = [];
        for (const ref of newest) {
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

module.exports = { capacity, planRetention };
