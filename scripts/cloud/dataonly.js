'use strict';
const { sha256 } = require('../sync/core');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const sha = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
const terminal = ['complete', 'unchanged', 'reconfirm'];
const backupCount = 5;
const phases = ['accepted', 'stored', 'review', 'push', 'dispatch', 'verifying', 'api', 'notifying', ...terminal];
const check = condition => { if (!condition) throw Error('cloud check failed'); };
const seal = value => ({ ...value, checksum: sha256(JSON.stringify(value)) });

class CloudProblem extends Error {
    constructor(code) {
        super('Cloud operation stopped');
        check(/^(?:gas|drive)(?:Consent|Access|Temporary|Limit|Settings)$|^gasVersion$|^drive(?:Auth|Storage|Unknown)$/.test(code));
        this.code = code;
    }
}

// Older in-flight records kept the latest success in previous alone.
function history(state, next) {
    const latest = state.success || state.previous || null;
    const success = next || latest;
    const previous = [latest, state.previous].find(item => item && item.release !== success.release);
    // Only API-verified acquisitions enter the window. Keep the last distinct
    // release independently, even through many unchanged acquisitions.
    const backups = [];
    for (const record of [success, ...(state.backups || []), latest, state.previous]) {
        if (record && !backups.some(item => item.file === record.file)) backups.push(record);
    }
    return { success, previous: previous || null, backups: backups.slice(0, backupCount) };
}

function validate(record) {
    check(record.schema === 1 && Number.isSafeInteger(record.generation));
    if (record.generation === 0) {
        check(record.phase === 'empty' && Object.keys(record).length === 3);
        return;
    }
    const { checksum, ...content } = record;
    check(record.generation > 0 && checksum === seal(content).checksum && phases.includes(record.phase) &&
        uuid.test(record.id) && sha.test(record.base) && record.mode === 'DataOnly');
}

// One runner group, one writer. The inbox is read-only here. Never treat Drive as a lock.
async function execute(io, job) {
    const { id, run, sheet, base } = job;
    check(typeof id === 'string' && uuid.test(id) && typeof run === 'string' && /^[1-9]\d*$/.test(run) &&
        sheet && sha.test(base));
    const request = await io.inbox();
    check(request.schema === 1 && request.mode === 'DataOnly' && request.id === id &&
        request.phase === 'pending' && request.sheet === sheet &&
        Object.keys(request).sort().join() === 'created,expires,id,mode,phase,schema,sheet' &&
        Number.isSafeInteger(request.created) && request.expires === request.created + 900000);
    let s = await io.read();
    validate(s);
    let confirmingWrite = false;
    const current = async () => {
        check(JSON.stringify(await io.inbox()) === JSON.stringify(request));
        check(JSON.stringify(await io.read()) === JSON.stringify(s));
    };
    async function save(phase, change = {}, fresh = false) {
        await current();
        const { checksum, ...prior } = s;
        const next = seal({ ...(fresh ? {} : prior), schema: 1, mode: 'DataOnly', id, sheet, run,
            base, phase, generation: s.generation + 1, updated: io.now(), issue: false, problem: null, ...change });
        validate(next);
        confirmingWrite = true;
        await io.write(next);
        check(JSON.stringify(await io.read()) === JSON.stringify(next));
        s = next;
        confirmingWrite = false;
    }
    async function closeUnpublished(problem = null) {
        check(await io.main() === base);
        await save('reconfirm', { candidate: base, ...history(s), problem });
        return s.phase;
    }
    if (s.id !== id) {
        check(s.phase === 'empty' || (terminal.includes(s.phase) && s.sheet === sheet &&
            s.candidate === base && request.created > s.updated));
        check(request.created <= io.now() && await io.main() === base);
        // Persist intent before the first read. An interrupted read cannot be repeated.
        await save('accepted', { started: io.now(), ...history(s),
            notices: s.notices || null, attempts: 1 }, true);
    } else {
        check(s.sheet === sheet && s.base === base && s.run === run);
        if (terminal.includes(s.phase)) return s.phase;
        if (s.phase === 'accepted') return closeUnpublished();
        await save(s.phase, { attempts: s.attempts + 1 });
    }

    async function checkSource(expected) {
        if (await io.source() !== expected) throw new CloudProblem('gasVersion');
    }
    async function guard(expected) {
        await current();
        check(await io.main() === expected);
        await checkSource(s.source);
    }
    async function finishNotices() {
        await guard(s.candidate);
        await io.notify(s, async notices => {
            await guard(s.candidate);
            await save('notifying', { notices, noticePrepared: true });
        });
        await save(s.candidate === base ? 'unchanged' : 'complete');
        return s.phase;
    }
    try {
        if (s.phase === 'notifying') return await finishNotices();
        if (s.phase === 'accepted') {
            check(await io.main() === base && io.now() < request.expires);
            const source = await io.source();
            check(io.now() < request.expires);
            const bytes = await io.acquire(id);
            check(Buffer.isBuffer(bytes) && bytes.length);
            await checkSource(source);
            const file = await io.store(bytes);
            const input = sha256(bytes);
            check(sha256(await io.load(file)) === input);
            await save('stored', { input, file, source, size: bytes.length, acquired: io.now() });
        }
        const bytes = await io.load(s.file);
        check(bytes.length === s.size && sha256(bytes) === s.input);
        const { candidate, release, policy } = await io.build(bytes, s);
        check(sha.test(candidate) && digest.test(release) && digest.test(policy));
        if (s.phase === 'stored') {
            await guard(base);
            await save(candidate === base ? 'verifying' : 'review', { candidate, release, policy });
        }
        check(candidate === s.candidate && release === s.release && policy === s.policy);
        if (s.phase === 'review') {
            await guard(base);
            await io.review(candidate);
            await save('push');
        }
        if (s.phase === 'push') {
            if (await io.main() !== candidate) {
                await guard(base);
                await io.push(candidate);
            }
            await guard(candidate);
            await save('dispatch');
        }
        if (s.phase === 'dispatch') {
            await guard(candidate);
            // Write intent before the POST. A timeout is never permission for another POST.
            if (!s.intent) {
                await save('dispatch', { intent: io.now() });
                await io.dispatch(candidate, id);
            }
            const deployment = await io.find(candidate, id);
            check(Number.isSafeInteger(deployment) && deployment > 0);
            await save('verifying', { deployment });
        }
        if (s.phase === 'verifying') {
            await guard(candidate);
            await io.verify(candidate, s.deployment);
            await save('api');
        }
        check(s.phase === 'api');
        await guard(candidate);
        await io.api();
        await guard(candidate);
        await save('notifying', {
            apiVerified: io.now(), ...history(s, { id, file: s.file, input: s.input, size: s.size,
                acquired: s.acquired, candidate, release, policy, source: s.source })
        });
        return await finishNotices();
    } catch (error) {
        // Never persist exception text, URLs, response bodies or sheet contents.
        // A diagnostic write must not race a previously unconfirmed ledger change.
        if (!confirmingWrite) {
            try {
                const problem = error instanceof CloudProblem ? error.code : null;
                if (s.phase === 'accepted') await closeUnpublished(problem);
                else await save(s.phase, { issue: true, problem });
            } catch (_) { /* read back on resume */ }
        }
        throw Error('DataOnly stopped');
    }
}
module.exports = { check, execute, seal, validate, CloudProblem, backupCount };
