'use strict';
const { check } = require('./dataonly');
const { sha256 } = require('../sync/core');
const indexNow = require('../sync/indexnow');

// Immutable private path list. The small ledger advances a cursor only after
// acknowledgement. A surviving send intent is never evidence of rejection.
async function restore(ref, drive) {
    if (!ref) return { held: [], queue: null };
    if (!ref.file) {
        // Pre-journal receipts stored an inline IndexNow queue.
        check(Array.isArray(ref.paths) || Array.isArray(ref.ranges));
        return { held: [], queue: structuredClone(ref) };
    }
    const bytes = await drive.load(ref.file);
    check(bytes.length === ref.size && sha256(bytes) === ref.hash);
    const { schema, paths, held } = JSON.parse(bytes);
    check(schema === 1 && Array.isArray(paths) && Array.isArray(held) &&
        paths.every(indexNow.publicPath) && held.every(indexNow.publicPath));
    const { offset, pending, sending, retryAt } = ref;
    check([offset, pending, sending, retryAt].every(x => Number.isSafeInteger(x) && x >= 0) &&
        pending + offset === paths.length && sending <= pending && ref.held === held.length);
    held.push(...paths.slice(offset, offset + sending));
    return { held, queue: { paths: paths.slice(offset + sending), retryAt } };
}

async function notify(state, checkpoint, drive, slug, baseUrl, options = {}) {
    let ref = state.notices;
    // A completed batch need not be re-created if only the final write failed.
    if (state.noticePrepared && (!ref || !ref.pending)) return;
    const { held, queue } = await restore(ref, drive);
    const work = { indexNow: queue, lastSuccess: { commit: state.candidate } };
    if (!state.noticePrepared) {
        indexNow.enqueue(work, { indexNowBase: state.base, commit: state.candidate, baseUrl }, slug);
    }
    if (!work.indexNow) return;

    async function record(event, count) {
        const paths = work.indexNow?.paths || [];
        const retryAt = work.indexNow?.retryAt || 0;
        if (event === 'prepared') {
            if (!paths.length && !held.length) ref = null;
            else {
                const bytes = Buffer.from(JSON.stringify({ schema: 1, paths, held }));
                const hash = sha256(bytes);
                if (ref?.hash !== hash || ref.offset || ref.sending) {
                    const file = await drive.storeNotices(bytes);
                    check(file && sha256(await drive.load(file)) === hash);
                    ref = { file, hash, size: bytes.length, pending: paths.length, held: held.length,
                        offset: 0, sending: 0, retryAt };
                }
            }
        } else if (event === 'sending') {
            check(!ref.sending && count > 0 && count <= ref.pending);
            ref = { ...ref, sending: count };
        } else if (event === 'deferred') {
            check(Number.isSafeInteger(retryAt) && retryAt > 0);
            ref = { ...ref, sending: 0, retryAt };
        } else {
            check(event === 'accepted' && ref.sending === count && ref.pending - count === paths.length);
            ref = paths.length || ref.held ? { ...ref, sending: 0, retryAt: 0,
                offset: ref.offset + count, pending: paths.length } : null;
        }
        await checkpoint(ref);
    }
    await indexNow.flush(work, () => {}, slug, baseUrl, { ...options, held, checkpoint: record });
}

module.exports = { notify };
