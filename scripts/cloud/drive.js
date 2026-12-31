'use strict';
const { check, CloudProblem } = require('./dataonly');
const { sha256, delay } = require('../sync/core');
const drive = 'https://www.googleapis.com/drive/v3/files/';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const fields = '?fields=id,shared,ownedByMe,trashed,owners(emailAddress),size,parents,mimeType,version';
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{8,160}$/.test(id);
class UncertainResponse extends CloudProblem {
    constructor() { super('driveTemporary'); }
}

// Never persist Drive's message. A rejected API call alone cannot prove consent expired.
async function driveFailure(response) {
    if (response.status === 401) return new CloudProblem('driveAuth');
    if (response.status === 429) return new CloudProblem('driveLimit');
    if (response.status === 403) {
        let errors;
        try { errors = (await response.json())?.error?.errors; } catch (_) { /* unknown reason */ }
        const reason = Array.isArray(errors) && errors.length === 1 && errors[0]?.reason;
        if (reason === 'storageQuotaExceeded') return new CloudProblem('driveStorage');
        if (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') return new CloudProblem('driveLimit');
        if (reason === 'insufficientFilePermissions' || reason === 'appNotAuthorizedToFile')
            return new CloudProblem('driveAccess');
    }
    return new CloudProblem('driveUnknown');
}
const scopes = {
    store: ['drive.file'],
    gas: ['script.projects.readonly', 'script.deployments.readonly']
};
async function renew(secret, type, send = fetch, pause = delay) {
    check(type === 'gas' || type === 'store');
    const problem = reason => new CloudProblem((type === 'gas' ? 'gas' : 'drive') + reason);
    let config;
    try { config = JSON.parse(secret); } catch (_) { throw problem('Settings'); }
    const { client_id, client_secret, refresh_token } = config || {};
    if (![client_id, client_secret, refresh_token].every(v => typeof v === 'string' && v)) throw problem('Settings');
    // Retry only token renewal, never the operation needing the token.
    for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) await pause(1000);
        let response;
        try {
            response = await send('https://oauth2.googleapis.com/token', {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
                body: new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: 'refresh_token' })
            });
        } catch (_) { continue; }
        if (response.status === 429) throw problem('Limit');
        if (response.status === 408 || response.status >= 500) {
            if (response.headers?.get('retry-after')) break;
            continue;
        }
        let token;
        try { token = await response.json(); } catch (_) { throw problem('Settings'); }
        if (!response.ok) throw problem(token?.error === 'invalid_grant' ? 'Consent' : 'Settings');
        if (token?.token_type !== 'Bearer' || typeof token.access_token !== 'string' || !token.access_token ||
            !Number.isFinite(token.expires_in) || token.expires_in < 300) throw problem('Settings');
        const granted = typeof token.scope === 'string' ? token.scope.split(' ').sort() : [];
        const expected = scopes[type].map(s => 'https://www.googleapis.com/auth/' + s).sort();
        if (JSON.stringify(granted) !== JSON.stringify(expected)) throw problem('Access');
        return { access_token: token.access_token, expiry_date: Date.now() + token.expires_in * 1000 };
    }
    throw problem('Temporary');
}

function storage(config, auth, send = fetch, pause = delay) {
    const { folder, inbox, ledger, owner } = config;
    check([folder, inbox, ledger].every(validId) && new Set([folder, inbox, ledger]).size === 3 && owner);
    async function call(url, method = 'GET', body, headers = {}) {
        const token = await auth();
        let r;
        try {
            r = await send(url, { method, body, signal: AbortSignal.timeout(90000), redirect: 'manual',
                headers: { ...headers, Authorization: 'Bearer ' + token.access_token } });
        } catch (_) { throw new UncertainResponse(); }
        if (r.status === 408 || r.status >= 500) throw new UncertainResponse();
        if (!r.ok && !(method === 'PUT' && r.status === 308)) throw await driveFailure(r);
        return r;
    }
    async function inspect(id) {
        check(validId(id));
        const f = await (await call(drive + id + fields)).json();
        check(f.id === id && f.shared === false && f.ownedByMe === true && f.trashed === false &&
            f.owners?.length === 1 && f.owners[0].emailAddress === owner && f.version);
        if (id === folder) check(f.mimeType === 'application/vnd.google-apps.folder');
        else check(f.mimeType === 'application/json' && f.parents?.length === 1 && f.parents[0] === folder &&
            Number(f.size) > 0 && Number(f.size) <= ([ledger, inbox].includes(id) ? 65536 : 128 * 1024 * 1024));
        return f;
    }
    async function read(id) {
        await inspect(folder);
        const f = await inspect(id);
        const bytes = Buffer.from(await (await call(drive + id + '?alt=media')).arrayBuffer());
        check(bytes.length === Number(f.size) && (await inspect(id)).version === f.version);
        await inspect(folder);
        return bytes;
    }
    async function create(name, bytes) {
        await inspect(folder);
        check(bytes.length > 0 && bytes.length <= 128 * 1024 * 1024);
        const start = await call(upload + '?uploadType=resumable', 'POST',
            JSON.stringify({ name, parents: [folder], mimeType: 'application/json' }),
            { 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'application/json',
                'X-Upload-Content-Length': String(bytes.length) });
        const url = new URL(start.headers.get('location'));
        check(url.origin === 'https://www.googleapis.com' && url.pathname === '/upload/drive/v3/files' &&
            !url.username && !url.password && url.searchParams.has('upload_id'));
        let pos = 0, probe = false;
        for (let i = 0; i < 64; i++) {
            const end = Math.min(pos + 4 * 1024 * 1024, bytes.length);
            let r;
            try {
                r = await call(url.href, 'PUT', probe ? Buffer.alloc(0) : bytes.subarray(pos, end),
                    { 'Content-Type': 'application/json', 'Content-Range': 'bytes ' +
                        (probe ? '*' : pos + '-' + (end - 1)) + '/' + bytes.length });
            } catch (err) {
                if (!(err instanceof UncertainResponse) || probe) throw err;
                await pause(1500);
                probe = true;
                continue;
            }
            if (r.ok) {
                const { id } = await r.json();
                check(validId(id) && ![folder, inbox, ledger].includes(id));
                check(sha256(await read(id)) === sha256(bytes));
                return id;
            }
            const range = r.headers.get('range');
            const match = /^bytes=0-(\d+)$/.exec(range);
            check(match || !range);
            const next = match ? Number(match[1]) + 1 : 0;
            check(next >= pos && next <= end && next < bytes.length && (probe || next > pos));
            pos = next;
            probe = false;
        }
        throw new CloudProblem('driveTemporary');
    }
    let revision;
    async function confirmLedger(body, before) {
        // GET only. Never replay the mutation. Stop immediately on sharing, permission or content drift.
        for (const wait of [0, 1500, 4500]) {
            if (wait) await pause(wait);
            try {
                const observed = await inspect(ledger);
                if (observed.version === before) continue;
                check(BigInt(observed.version) > BigInt(before));
                check((await read(ledger)).toString() === body);
                check((await inspect(ledger)).version === observed.version);
                return;
            } catch (err) {
                if (!(err instanceof UncertainResponse)) throw err;
            }
        }
        throw Error('Drive ledger update unconfirmed');
    }
    return {
        inbox: async () => JSON.parse(await read(inbox)),
        read: async () => {
            revision = undefined;
            const f = await inspect(ledger);
            const result = JSON.parse(await read(ledger));
            check((await inspect(ledger)).version === f.version);
            revision = f.version;
            return result;
        },
        write: async state => {
            const before = revision;
            revision = undefined;
            await inspect(folder);
            check(before && (await inspect(ledger)).version === before);
            const body = JSON.stringify(state);
            check(Buffer.byteLength(body) < 65536);
            try {
                await call(upload + '/' + ledger + '?uploadType=media', 'PATCH', body, { 'Content-Type': 'application/json' });
            } catch (err) {
                if (!(err instanceof UncertainResponse)) throw err;
            }
            await confirmLedger(body, before);
        },
        store: bytes => create('input-' + sha256(bytes) + '.json', bytes),
        storeNotices: bytes => create('indexnow-' + sha256(bytes) + '.json', bytes),
        load: id => { check(![folder, ledger, inbox].includes(id)); return read(id); }
    };
}
module.exports = { storage, renew };
