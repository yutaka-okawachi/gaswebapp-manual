'use strict';
const vm = require('node:vm');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const assert = require('node:assert/strict');
function setup() {
    const owner = 'test-owner';
    const f = { settings: { CLOUD_OWNER: owner, CLOUD_DATA_ONLY: 'enabled', CLOUD_SHEET: 'test-sheet',
        SPREADSHEET_ID: 'test-sheet', CLOUD_INBOX: 'inbox', CLOUD_LEDGER: 'ledger' },
        user: { CLOUD_DISPATCH: 'test-only', CLOUD_EXPIRES: new Date(Date.now() + 86400000).toISOString() },
        inbox: { phase: 'empty', schema: 1 }, ledger: { phase: 'empty', generation: 0, schema: 1 }, sent: 0,
        active: owner, effective: owner, sheet: 'test-sheet', editors: [], shared: false };
    const identity = name => ({ getEmail: () => name });
    const props = o => ({ getProperty: k => o[k] ?? null, setProperty: (k,v) => o[k] = v, deleteProperty: k => delete o[k] });
    const ui = { alert: () => { f.stopped = true; }, showModalDialog: d => f.ticket = d.ticket };
    const c = vm.createContext({
        SpreadsheetApp: { getActiveSpreadsheet: () => ({ getId: () => f.sheet }), getUi: () => ui },
        Session: { getActiveUser: () => identity(f.active), getEffectiveUser: () => identity(f.effective) },
        PropertiesService: { getUserProperties: () => props(f.user), getScriptProperties: () => props(f.settings) },
        LockService: { getUserLock: () => ({ tryLock: () => f.locked = true, releaseLock: () => f.locked = false }) },
        Utilities: { getUuid: randomUUID },
        HtmlService: { createTemplateFromFile: () => ({ evaluate() { return this; }, setWidth() { return this; }, setHeight() { return this; } }) },
        DriveApp: { Access: { PRIVATE: 1 }, getFileById: key => {
            assert(!f.locked);
            return { isTrashed: () => false, getOwner: () => identity(owner), getSharingAccess: () => f.shared ? 2 : 1,
                getEditors: () => f.editors, getViewers: () => [], setContent: v => { f[key] = JSON.parse(v); },
                getBlob: () => ({ getDataAsString: () => JSON.stringify(f[key]) }) };
        } },
        UrlFetchApp: { fetch: (url, options) => {
            assert(!f.locked);
            assert(url.endsWith('/cloud-dataonly.yml/dispatches'));
            assert.deepEqual(JSON.parse(options.payload), { ref: 'main', inputs: { request: f.inbox.id } });
            assert.equal(options.followRedirects, false);
            f.sent++;
            if (f.timeout) throw Error('private detail');
            return { getResponseCode: () => 204 };
        } }
    });
    vm.runInContext(fs.readFileSync('src/cloud_sync.js','utf8'), c);
    f.c = c;
    return f;
}
test('explicit one-use confirmation and result lookup', () => {
    const f = setup(), c = f.c;
    c.showCloudPublish();
    assert(f.ticket && !f.sent);
    c.submitCloudDictionary(f.ticket, true);
    assert.throws(() => c.submitCloudDictionary(f.ticket, true));
    assert(c.cloudDictionaryStatus().waiting);
    c.showCloudPublish();
    assert.equal(f.ticket, '');
    assert.equal(f.sent, 1);
    f.ledger = { ...f.inbox, phase: 'complete', updated: Date.now() };
    assert.match(c.cloudDictionaryStatus().message, /完了/);
    c.showCloudPublish();
    assert(f.ticket);
    c.submitCloudDictionary(f.ticket, false);
    assert.throws(() => c.submitCloudDictionary(f.ticket, true));
    assert.equal(f.sent, 1);
});
test('uncertain response is never replayed or exposed', () => {
    const f = setup();
    f.c.showCloudPublish();
    f.timeout = true;
    assert.throws(() => f.c.submitCloudDictionary(f.ticket,true), /受付未確認/);
    f.c.showCloudPublish();
    assert.equal(f.ticket, '');
    assert.equal(f.sent, 1);
});
for (const mutate of [f => f.active = '', f => f.effective = 'other', f => f.sheet = 'copy', f => f.shared = true,
    f => f.editors = [{getEmail: () => 'new'}], f => f.settings.CLOUD_DATA_ONLY = 'off',
    f => f.user.CLOUD_EXPIRES = 'invalid', f => f.c.SpreadsheetApp.getUi = () => null,
    f => f.user.CLOUD_CONFIRM = JSON.stringify({ ...JSON.parse(f.user.CLOUD_CONFIRM), expires: 0 })]) {
    test('reject changed authorization or expired confirmation', () => {
        const f = setup();
        f.c.showCloudPublish();
        mutate(f);
        assert.throws(() => f.c.submitCloudDictionary(f.ticket, true));
        assert.equal(f.sent, 0);
    });
}
