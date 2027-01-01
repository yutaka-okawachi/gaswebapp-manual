'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { storage, renew } = require('./cloud/drive');
const folder = 'test-folder', inbox = 'test-inbox', ledger = 'test-ledger', file = 'test-input';
const owner = 'fixture';
function service() {
    const f = { bytes: Buffer.alloc(0), version: 1, data: '{}', puts: 0, writes: 0, lag: 0,
        url: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture' };
    f.io = storage({ folder, inbox, ledger, owner }, () => ({ access_token: 'fixture' }), async (url, opts) => {
        assert.equal(opts.redirect, 'manual');
        if (opts.method === 'POST') return new Response(null, { headers: { location: f.url } });
        if (opts.method === 'PUT') {
            f.puts++;
            if (f.denied) return new Response(null, { status: 403 });
            if (f.puts === 1) {
                f.bytes = opts.body;
                throw Error('connection lost after first chunk');
            }
            if (f.puts === 2) {
                assert.equal(opts.body.length, 0);
                return new Response(null, { status: 308, headers: { range: 'bytes=0-' + (f.bytes.length - 1) } });
            }
            f.bytes = Buffer.concat([f.bytes, opts.body]);
            if (f.damage) f.bytes[0] ^= 1;
            return Response.json({ id: file });
        }
        const target = new URL(url), id = target.pathname.split('/').at(-1);
        if (opts.method === 'PATCH') {
            assert.equal(id, ledger);
            f.writes++;
            if (f.denied) return new Response(null, { status: 403 });
            if (f.before) throw Error('disconnected before update');
            f.version++;
            f.data = f.corrupt ? '{"other":1}' : opts.body;
            if (f.shareAfter) f.shared = folder;
            if (f.lost) throw Error('disconnected after update');
            if (f.serverError) return new Response(null, { status: 503 });
            return Response.json({});
        }
        if (id === ledger && f.writes && f.transient) {
            f.transient = false;
            throw Error('temporary read interruption');
        }
        const bytes = id === file ? f.bytes : Buffer.from(f.data);
        if (target.searchParams.has('alt')) return new Response(bytes);
        return Response.json({ id, shared: id === f.shared, ownedByMe: true, trashed: false,
            owners: [{ emailAddress: owner }], version: String(id === ledger && f.writes && f.lag-- > 0
                ? f.version - 1 : f.version), size: bytes.length, parents: [folder],
            mimeType: id === folder ? 'application/vnd.google-apps.folder' : 'application/json' });
    }, async () => {});
    return f;
}
test('private notice journal uses resumable storage and verifies all 1800 paths', async () => {
    const f = service();
    f.puts = 2;
    const paths = Array.from({ length: 1800 }, (_, n) => 'mahler-search-app/terms/fixture-' + n + '.html');
    const bytes = Buffer.from(JSON.stringify({ schema: 1, paths, held: [] }));
    assert(bytes.length > 65536);
    const id = await f.io.storeNotices(bytes);
    assert.deepEqual(await f.io.load(id), bytes);
    assert.deepEqual(JSON.parse(await f.io.load(id)).paths, paths);
    f.shared = folder;
    await assert.rejects(f.io.load(id));
    assert.equal(f.writes, 0);
});
test('resume interrupted upload with range check, then read back', async () => {
    const f = service(), bytes = Buffer.alloc(5500000, 42);
    assert.equal(await f.io.store(bytes), file);
    assert.deepEqual(await f.io.load(file), bytes);
    assert.equal(f.puts, 3);
});
test('tamper, shared parent and redirect are rejected', async () => {
    const f = service();
    f.damage = true;
    await assert.rejects(f.io.store(Buffer.alloc(5000000)));
    f.shared = folder;
    await assert.rejects(f.io.read());
    f.shared = file;
    await assert.rejects(f.io.load(file));
    f.url = 'https://example.invalid/upload/drive/v3/files?upload_id=test';
    await assert.rejects(f.io.store(Buffer.alloc(10)));
    assert.equal(f.puts, 3);
});
test('only the observed ledger generation can advance', async () => {
    const f = service();
    await f.io.read();
    f.version++;
    await assert.rejects(f.io.write({ step: 1 }));
    assert.equal(f.writes, 0);
    await f.io.read();
    await f.io.write({ step: 2 });
    assert.deepEqual(await f.io.read(), { step: 2 });
});
test('renew once after a transient failure without replaying a write', async () => {
    const auth = JSON.stringify({client_id: 'test', client_secret: 'test', refresh_token: 'test'});
    for (const lost of [false, true]) {
        let calls = 0;
        const waits = [];
        const token = await renew(auth, 'store', async () => {
            if (++calls === 1) {
                if (lost) throw Error('connection lost');
                return new Response(null, { status: 503 });
            }
            return Response.json({ scope: 'https://www.googleapis.com/auth/drive.file',
                token_type: 'Bearer', expires_in: 3600, access_token: 'test' });
        }, ms => waits.push(ms));
        assert.equal(token.access_token, 'test');
        assert.equal(calls, 2);
        assert.deepEqual(waits, [1000]);
    }
});
for (const [status, detail, code, calls] of [
    [400, { error: 'invalid_grant' }, 'gasConsent', 1],
    [401, { error: 'invalid_client' }, 'gasSettings', 1],
    [429, {}, 'gasLimit', 1], [503, {}, 'gasTemporary', 2],
    [503, { wait: true }, 'gasTemporary', 1],
    [200, { scope: 'partial', token_type: 'Bearer', expires_in: 3600, access_token: 'test' }, 'gasAccess', 1]
]) {
    test('safe Google reason ' + code + ' after ' + calls + ' attempt(s)', async () => {
        const auth = JSON.stringify({client_id: 'test', client_secret: 'test', refresh_token: 'test'});
        let attempts = 0;
        await assert.rejects(renew(auth, 'gas', async () => {
            attempts++;
            return Response.json({ ...detail, error_description: 'private marker' }, {
                status, headers: detail.wait ? { 'Retry-After': '120' } : {}
            });
        }, () => {}), err => err.code === code && !err.message.includes('private marker'));
        assert.equal(attempts, calls);
    });
}
test('retain the Drive consent reason if renewal fails during upload', async () => {
    const auth = JSON.stringify({client_id: 'test', client_secret: 'test', refresh_token: 'test'});
    let calls = 0, uploads = 0;
    const io = storage({ folder, inbox, ledger, owner }, async () => {
        if (++calls < 3) return { access_token: 'test' };
        return renew(auth, 'store', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
    }, async (url, options) => {
        if (options.method === 'GET') return Response.json({ id: folder, shared: false, ownedByMe: true,
            trashed: false, owners: [{ emailAddress: owner }], version: '1', mimeType: 'application/vnd.google-apps.folder' });
        if (options.method === 'PUT') uploads++;
        return new Response(null, { headers: { location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=test' } });
    });
    await assert.rejects(io.store(Buffer.from('fixture')), { code: 'driveConsent' });
    assert.equal(uploads, 0);
    assert.equal(calls, 3);
});
test('refuse broader Drive scope', async () => {
    const auth = JSON.stringify({client_id: 'test', client_secret: 'test', refresh_token: 'test'});
    const reply = scope => async () => Response.json({ scope: 'https://www.googleapis.com/auth/' + scope,
        token_type: 'Bearer', expires_in: 3600, access_token: 'test' });
    await assert.rejects(renew(auth, 'store', reply('drive')));
    assert.equal((await renew(auth, 'store', reply('drive.file'))).access_token, 'test');
});
for (const scenario of [{ lost: true }, { serverError: true }, { transient: true }, { lag: 2 }]) {
    test('confirm a committed ledger by GET only: ' + Object.keys(scenario)[0], async () => {
        const f = Object.assign(service(), scenario);
        await f.io.read();
        await f.io.write({ generation: 2 });
        await assert.rejects(f.io.write({ generation: 3 }));
        assert.deepEqual(await f.io.read(), { generation: 2 });
        assert.equal(f.writes, 1);
    });
}
for (const scenario of [{ before: true }, { corrupt: true }, { shareAfter: true }, { denied: true }, { lag: 9 }]) {
    test('stop when confirmation is unsafe: ' + Object.keys(scenario)[0], async () => {
        const f = Object.assign(service(), scenario);
        await f.io.read();
        await assert.rejects(f.io.write({ generation: 2 }));
        await assert.rejects(f.io.write({ generation: 2 }));
        assert.equal(f.writes, 1);
    });
}
test('permission denial does not probe the upload again', async () => {
    const f = service();
    f.denied = true;
    await assert.rejects(f.io.store(Buffer.alloc(10)));
    assert.equal(f.puts, 1);
});

for (const [status, reason, code] of [
    [401, 'authError', 'driveAuth'], [403, 'storageQuotaExceeded', 'driveStorage'],
    [403, 'insufficientFilePermissions', 'driveAccess'], [403, 'appNotAuthorizedToFile', 'driveAccess'],
    [403, 'userRateLimitExceeded', 'driveLimit'], [403, 'rateLimitExceeded', 'driveLimit'],
    [429, null, 'driveLimit'], [403, 'private marker', 'driveUnknown'], [403, null, 'driveUnknown'],
    [404, null, 'driveUnknown'], [408, null, 'driveTemporary'], [503, null, 'driveTemporary'],
    [0, null, 'driveTemporary']
]) {
    test('classify failed Drive upload without replay: ' + status + ' ' + reason, async () => {
        const lengths = [];
        const io = storage({ folder, inbox, ledger, owner }, () => ({ access_token: 'fixture' }), async (url, opts) => {
            if (opts.method === 'GET') return Response.json({ id: folder, shared: false, trashed: false,
                ownedByMe: true, owners: [{ emailAddress: owner }], version: '1', mimeType: 'application/vnd.google-apps.folder' });
            if (opts.method === 'POST') return new Response(null, { headers: {
                location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture'
            } });
            lengths.push(opts.body.length);
            if (!status) throw Error('private marker');
            return reason ? Response.json({ error: { errors: [{ reason }], message: 'private marker' } }, { status })
                : new Response('private marker', { status });
        }, async () => {});
        await assert.rejects(io.store(Buffer.alloc(10)), err => err.code === code &&
            !err.message.includes('private marker') && !JSON.stringify(err).includes('private marker'));
        assert.deepEqual(lengths, code === 'driveTemporary' ? [10, 0] : [10]);
    });
}
