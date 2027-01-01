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
    const ui = { alert: message => { f.stopped = true; f.alert = message; },
        showModalDialog: d => { f.ticket = d.ticket; f.notice = d.notice; } };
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
            return { getResponseCode: () => f.code || 204 };
        } }
    });
    vm.runInContext(fs.readFileSync('src/cloud_sync.js','utf8'), c);
    f.c = c;
    return f;
}
for (const [code, advice] of [[401, /トークン.*Google の再認証は不要/], [403, /起動権限/], [429, /利用制限/]]) {
    test('confirmed refusal ' + code + ' gives specific guidance and requires fresh consent', () => {
        const f = setup(), c = f.c;
        f.code = code;
        for (let i = 0; i < 2; i++) {
            c.showCloudPublish();
            const ticket = f.ticket;
            const response = c.submitCloudDictionary(ticket, true);
            assert.match(response.unsent, advice);
            assert.equal(c.cloudDictionaryStatus().message, response.unsent);
            assert.equal(c.cloudDictionaryStatus().waiting, false);
            assert.throws(() => c.submitCloudDictionary(ticket, true));
            assert.equal(f.sent, i + 1);
        }
        const old = f.inbox.id;
        f.code = 204;
        c.showCloudPublish();
        c.submitCloudDictionary(f.ticket, true);
        assert.notEqual(f.inbox.id, old);
        assert.equal(f.sent, 3);
        assert(c.cloudDictionaryStatus().waiting);
    });
}
for (const stage of ['before', 'after', 'readback']) {
    test('Drive interruption ' + stage + ' cannot send or permanently block a new confirmation', () => {
        const f = setup(), c = f.c;
        c.showCloudPublish();
        c.submitCloudDictionary(f.ticket, true);
        f.ledger = { ...f.inbox, phase: 'complete', updated: Date.now() };
        const get = c.DriveApp.getFileById;
        c.DriveApp.getFileById = key => {
            const file = get(key), write = file.setContent;
            if (key === 'inbox') file.setContent = data => {
                if (stage !== 'before') write(data);
                if (stage === 'readback') c.DriveApp.getFileById = () => { throw Error(); };
                else throw Error();
            };
            return file;
        };
        c.showCloudPublish();
        assert.match(c.submitCloudDictionary(f.ticket, true).unsent, /Drive/);
        c.DriveApp.getFileById = get;
        assert.equal(f.sent, 1);
        assert.match(c.cloudDictionaryStatus().message, /Drive/);
        c.showCloudPublish();
        c.submitCloudDictionary(f.ticket, true);
        assert.equal(f.sent, 2);
        assert(c.cloudDictionaryStatus().waiting);
    });
}
test('refusal never unlocks a changed receipt or a different ledger', () => {
    for (const change of [f => f.inbox.created++, f => f.ledger.phase = 'accepted',
        f => f.ledger.generation++, f => f.user.CLOUD_PENDING = randomUUID()]) {
        const f = setup(), c = f.c;
        c.showCloudPublish();
        f.code = 401;
        c.submitCloudDictionary(f.ticket, true);
        change(f);
        c.showCloudPublish();
        assert.equal(f.ticket, '');
        assert.equal(f.sent, 1);
    }
});
test('an unknown outcome stays locked even after expiry', () => {
    for (const code of [500, 503, 0]) {
        const f = setup(), c = f.c;
        f.code = code;
        f.timeout = !code;
        c.showCloudPublish();
        assert.throws(() => c.submitCloudDictionary(f.ticket, true));
        c.Date = class extends Date { static now() { return f.inbox.expires + 1; } };
        assert.match(c.cloudDictionaryStatus().message, /期限切れ.*再送せず/);
        c.showCloudPublish();
        assert.equal(f.ticket, '');
        assert.equal(f.sent, 1);
    }
});
test('an unpublished closure allows a new request with a new id', () => {
    const f = setup(), c = f.c;
    c.showCloudPublish();
    c.submitCloudDictionary(f.ticket, true);
    f.ledger = { ...f.inbox, phase: 'reconfirm', updated: Date.now() };
    assert.match(c.cloudDictionaryStatus().message, /公開せず.*新しく/);
    c.showCloudPublish();
    c.submitCloudDictionary(f.ticket, true);
    assert.notEqual(f.inbox.id, f.ledger.id);
});
test('only confirmed Pages results use the published version label', () => {
    const f = setup(), c = f.c;
    c.showCloudPublish();
    c.submitCloudDictionary(f.ticket, true);
    for (const phase of ['review', 'push', 'dispatch', 'verifying', 'api', 'notifying', 'complete', 'unchanged']) {
        f.ledger = { ...f.inbox, phase, release: 'a'.repeat(64), updated: Date.now() };
        const { message } = c.cloudDictionaryStatus();
        const published = ['api', 'notifying', 'complete', 'unchanged'].includes(phase);
        assert.equal(message.includes('公開版 aaaaaaaaaa'), published);
        assert.equal(message.includes('候補版 aaaaaaaaaa'), !published);
    }
});
test('Google guidance distinguishes service, permission, temporary failure and version drift', () => {
    const f = setup(), c = f.c;
    c.showCloudPublish();
    c.submitCloudDictionary(f.ticket, true);
    for (const [problem, advice] of [['gasConsent', /GAS読取り用.*再認証/], ['driveConsent', /Drive保存用.*再認証/],
        ['driveAuth', /Drive保存用の認証設定/], ['driveStorage', /Driveの空き容量/],
        ['driveAccess', /Drive保存用.*アクセス権/], ['driveUnknown', /保存先と実行履歴/],
        ['driveTemporary', /Drive保存用.*一時的/], ['driveLimit', /Drive保存用.*利用制限/],
        ['gasAccess', /アクセス権/], ['gasVersion', /GASの版/], ['gasTemporary', /一時的/],
        ['gasLimit', /利用制限/], ['gasSettings', /接続設定/], ['private marker', /公開せず/]]) {
        f.ledger = { ...f.inbox, phase: 'reconfirm', problem, updated: Date.now() };
        const { message } = c.cloudDictionaryStatus();
        assert.match(message, advice);
        assert(!message.includes('private marker'));
        assert.equal(message.includes('再認証'), problem.endsWith('Consent'));
    }
    f.ledger = { ...f.inbox, phase: 'review', issue: true, problem: 'gasVersion', updated: Date.now() };
    assert.match(c.cloudDictionaryStatus().message, /GASの版.*再送せず/);
    c.showCloudPublish();
    assert.equal(f.ticket, '');
});
function openStatus(reply) {
    const timers = [], elements = { publish: { hidden: true }, close: {}, status: {} };
    let calls = 0;
    const run = {
        withFailureHandler(fn) { this.failure = fn; return this; },
        withSuccessHandler(fn) { this.success = fn; return this; },
        cloudDictionaryStatus() { ++calls; if (reply) this.success(reply(calls)); }
    };
    const script = fs.readFileSync('src/cloud_sync_dialog.html', 'utf8').split('<script>')[1].split('</script>')[0];
    vm.runInNewContext(script.replace('<?= ticket ?>', ''), {
        document: { getElementById: key => elements[key] }, google: { script: { run } },
        setTimeout(fn, ms) { const timer = { fn, ms }; timers.push(timer); return timer; },
        clearTimeout(timer) { if (timers.includes(timer)) timers.splice(timers.indexOf(timer), 1); }
    });
    return { timers, elements, run, get calls() { return calls; } };
}
function statusDialog(reply) {
    const view = openStatus(reply), { timers, elements } = view;
    while (timers.length && view.calls < 24) {
        const timer = timers.shift();
        assert.equal(timer.ms, view.calls < 4 ? 5000 : 20000);
        timer.fn();
    }
    assert.equal(timers.length, 0);
    assert(elements.publish.hidden);
    return { calls: view.calls, text: elements.status.textContent };
}

for (const slow of [false, true]) for (const failure of [false, true]) {
    test('first lookup shows progress and settles once: slow=' + slow + ' failure=' + failure, () => {
        const view = openStatus(), { elements, timers, run } = view;
        assert.match(elements.status.textContent, /同期結果を確認中/);
        assert.deepEqual(timers.map(t => t.ms), [10000]);
        if (slow) {
            timers.shift().fn();
            assert.match(elements.status.textContent, /時間がかかって.*再送せず.*開き直して/);
        }
        if (failure) run.failure();
        else run.success({ waiting: false, message: '完了' });
        assert.match(elements.status.textContent, failure ? /結果未確認.*再送せず/ : /^完了$/);
        assert.equal(timers.length, 0);
        assert.equal(view.calls, 1);
        assert(elements.publish.hidden);
    });
}

test('polling limit keeps the latest receipt and tells the owner how to check again', () => {
    const result = statusDialog(n => ({ waiting: true, message: '受付 sample　確認中 ' + n }));
    assert.equal(result.calls, 24);
    assert.match(result.text, /自動照会を終了.*再送せず.*「同期結果を確認」を開き直して/);
    assert(result.text.endsWith('受付 sample　確認中 24'));
    const reopened = statusDialog(n => ({ waiting: n < 2, message: '受付 sample　完了' }));
    assert.deepEqual(reopened, { calls: 2, text: '受付 sample　完了' });
});

test('a terminal response on the last poll needs no reopening instruction', () => {
    for (const message of ['完了', '要対応', '変更はありません']) {
        assert.deepEqual(statusDialog(n => ({ waiting: n < 24, message })), { calls: 24, text: message });
    }
});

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
    f => f.c.SpreadsheetApp.getUi = () => null,
    f => f.user.CLOUD_CONFIRM = JSON.stringify({ ...JSON.parse(f.user.CLOUD_CONFIRM), expires: 0 })]) {
    test('reject changed authorization or expired confirmation', () => {
        const f = setup();
        f.c.showCloudPublish();
        mutate(f);
        assert.throws(() => f.c.submitCloudDictionary(f.ticket, true));
        assert.equal(f.sent, 0);
    });
}

for (const kind of ['expired', 'invalid', 'missing']) {
    test('identify unsent GitHub request at confirmation and submission: ' + kind, () => {
        const f = setup(), c = f.c;
        c.showCloudPublish();
        const ticket = f.ticket;
        if (kind === 'missing') delete f.user.CLOUD_DISPATCH;
        else f.user.CLOUD_EXPIRES = kind === 'invalid' ? 'invalid' : new Date(0).toISOString();
        const result = c.submitCloudDictionary(ticket, true);
        assert.match(result.unsent, /今回は未送信.*GitHub Actions.*更新/);
        assert(!result.unsent.includes('test-only'));
        assert.equal(f.user.CLOUD_PENDING, undefined);
        assert.equal(f.inbox.phase, 'empty');
        assert.equal(f.sent, 0);
        assert.match(c.cloudDictionaryStatus().message, /未送信.*\nまだ同期/);
        assert.throws(() => c.submitCloudDictionary(ticket, true));
        assert.equal(c.showCloudPublish(), result.unsent);
        assert.equal(f.alert, result.unsent);
        assert(!f.user.CLOUD_CONFIRM);
    });
}

test('distinguish last receipt from an unsent request and clear the warning on recovery', () => {
    const f = setup(), c = f.c;
    c.showCloudPublish();
    c.submitCloudDictionary(f.ticket, true);
    f.ledger = { ...f.inbox, phase: 'complete', updated: Date.now() };
    const previous = f.inbox.id;
    c.showCloudPublish();
    f.user.CLOUD_EXPIRES = new Date(0).toISOString();
    assert.match(c.submitCloudDictionary(f.ticket, true).unsent, /有効期限が切れました/);
    assert.equal(f.inbox.id, previous);
    assert.equal(f.sent, 1);
    assert.match(c.cloudDictionaryStatus().message, /未送信.*\n前回の結果.*完了/);
    for (const days of [30, 7]) {
        f.user.CLOUD_EXPIRES = new Date(Date.now() + days * 86400000 + 60000).toISOString();
        c.showCloudPublish();
        assert(f.notice.includes('残り' + days + '日'));
        assert.equal(f.notice.includes('要更新'), days === 7);
    }
    assert.match(c.cloudDictionaryStatus().message, /前回の結果/);
    c.submitCloudDictionary(f.ticket, true);
    assert.equal(f.sent, 2);
    assert(!c.cloudDictionaryStatus().message.includes('前回'));
    assert(c.cloudDictionaryStatus().waiting);
});

test('web, admin, execution and trigger paths never consume an active sheet confirmation', () => {
    const f = setup(), c = f.c;
    f.settings.GAS_SECRET_TOKEN = 'fixture';
    c.Logger = { log() {} };
    c.ContentService = { MimeType: { JSON: 'json' },
        createTextOutput: text => ({ text, setMimeType() { return this; } }) };
    for (const file of ['mahler_server', 'web_trigger', 'notes_entry_guard', 'setup_credentials']) {
        vm.runInContext(fs.readFileSync('src/' + file + '.js', 'utf8'), c);
    }
    c.showCloudPublish();
    assert(f.ticket);
    const confirmation = f.user.CLOUD_CONFIRM;
    const prior = JSON.stringify(f.inbox);
    const submitted = { ticket: f.ticket, confirm: true, token: 'fixture' };
    for (const action of ['submitCloudDictionary', 'showCloudPublish', 'DataOnly', 'Auto', 'Recover']) {
        for (const name of ['action', 'function']) {
            const data = { ...submitted, [name]: action };
            const post = payload => JSON.parse(c.doPost({ postData: { contents: JSON.stringify(payload) } }).text);
            assert.equal(post(data).error, 'Unknown action');
            assert.equal(post({ ...data, token: '' }).error, 'Unauthorized');
            assert.equal(JSON.parse(c.doGet({ parameter: data }).text).error, 'Unknown action');
        }
    }
    const event = { ...submitted, triggerUid: 'fixture' };
    c.onEdit(event);
    c.addSheetRowNavigationMenu_ = () => {};
    const menu = { addItem() { return this; }, addSeparator() { return this; }, addToUi() {} };
    c.SpreadsheetApp.getUi().createMenu = () => menu;
    c.onOpen(event);
    assert.throws(() => c.submitCloudDictionary(event, true));
    assert.throws(() => c.submitCloudDictionary(randomUUID(), true));
    const original = c.SpreadsheetApp.getActiveSpreadsheet;
    c.SpreadsheetApp.getActiveSpreadsheet = () => null;
    assert.throws(() => c.submitCloudDictionary(f.ticket, true));
    c.SpreadsheetApp.getActiveSpreadsheet = original;
    assert.equal(f.sent, 0);
    assert.equal(JSON.stringify(f.inbox), prior);
    assert.equal(f.user.CLOUD_CONFIRM, confirmation);
    c.submitCloudDictionary(f.ticket, true);
    assert.equal(f.sent, 1);
});
