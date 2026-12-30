// The bound spreadsheet owns the inbox. Only the runner writes the ledger.
function cloudEnabled_() {
  return PropertiesService.getScriptProperties().getProperty('CLOUD_DATA_ONLY') === 'enabled';
}

function cloudRequire_(value) {
  if (!value) throw Error('同期の権限・設定または前回の結果を確認してください。再送はしていません。');
}

function cloudContext_() {
  const props = PropertiesService.getScriptProperties();
  const owner = props.getProperty('CLOUD_OWNER');
  const sheet = SpreadsheetApp.getActiveSpreadsheet();
  const ui = SpreadsheetApp.getUi();
  const id = props.getProperty('CLOUD_SHEET');
  cloudRequire_(cloudEnabled_() && ui && id && sheet && id === sheet.getId() &&
    id === props.getProperty('SPREADSHEET_ID') && owner &&
    Session.getActiveUser().getEmail() === owner && Session.getEffectiveUser().getEmail() === owner);
  const file = key => {
    const f = DriveApp.getFileById(key);
    cloudRequire_(!f.isTrashed() && f.getOwner().getEmail() === owner &&
      f.getSharingAccess() === DriveApp.Access.PRIVATE &&
      f.getEditors().concat(f.getViewers()).every(user => user.getEmail() === owner));
    return f;
  };
  file(id);
  const inbox = props.getProperty('CLOUD_INBOX'), ledger = props.getProperty('CLOUD_LEDGER');
  cloudRequire_(inbox && ledger && inbox !== ledger && id !== inbox && id !== ledger);
  return { ui, owner, id, inbox, ledger, file, user: PropertiesService.getUserProperties() };
}

function cloudLocked_(fn) {
  const lock = LockService.getUserLock();
  cloudRequire_(lock.tryLock(3000));
  try { return fn(); } finally { lock.releaseLock(); }
}

function cloudRead_(c) {
  const read = id => JSON.parse(c.file(id).getBlob().getDataAsString('UTF-8'));
  const request = read(c.inbox), state = read(c.ledger);
  const latest = c.user.getProperty('CLOUD_PENDING');
  const initial = request.phase === 'empty' && state.phase === 'empty' && !latest && state.generation === 0;
  const done = ['complete', 'unchanged'].includes(state.phase) && state.id === request.id &&
    state.id === latest && state.sheet === c.id && request.sheet === c.id;
  cloudRequire_(request.schema === 1 && state.schema === 1);
  return { ready: initial || done, request, state, latest };
}

function cloudExpiry_(user) {
  const days = Math.floor((Date.parse(user.getProperty('CLOUD_EXPIRES')) - Date.now()) / 86400000);
  cloudRequire_(Number.isFinite(days) && days >= 0 && user.getProperty('CLOUD_DISPATCH'));
  return days <= 30 ? (days <= 7 ? '要更新　' : '') + '起動用の認証期限まで残り' + days + '日です。' : '';
}

function cloudDialog_(publish) {
  const ui = SpreadsheetApp.getUi();
  if (!cloudEnabled_()) return ui.alert('クラウド同期は未設定です。従来の同期方法をご確認ください。');
  try {
    const c = cloudContext_(), template = HtmlService.createTemplateFromFile('cloud_sync_dialog');
    template.ticket = '';
    template.notice = '';
    if (publish && cloudRead_(c).ready) {
      template.notice = cloudExpiry_(c.user);
      const nonce = Utilities.getUuid();
      cloudLocked_(() => c.user.setProperty('CLOUD_CONFIRM', JSON.stringify({
        nonce, owner: c.owner, sheet: c.id, expires: Date.now() + 180000,
        previous: c.user.getProperty('CLOUD_PENDING')
      })));
      template.ticket = nonce;
    }
    ui.showModalDialog(template.evaluate().setWidth(470).setHeight(330), 'データ同期');
  } catch (_) { ui.alert('所有者・共有・認証期限・受付記録を確認してください。送信していません。'); }
}

function showCloudPublish() { cloudDialog_(true); }
function showCloudStatus() { cloudDialog_(false); }

function submitCloudDictionary(ticket, confirm) {
  try {
    const c = cloudContext_();
    const id = Utilities.getUuid();
    if (confirm === true) {
      cloudExpiry_(c.user);
      cloudRequire_(cloudRead_(c).ready);
    }
    cloudLocked_(() => {
      const saved = JSON.parse(c.user.getProperty('CLOUD_CONFIRM') || '{}');
      cloudRequire_(typeof ticket === 'string' && ticket && saved.nonce === ticket &&
        saved.sheet === c.id && saved.owner === c.owner && saved.expires > Date.now() &&
        saved.previous === c.user.getProperty('CLOUD_PENDING'));
      c.user.deleteProperty('CLOUD_CONFIRM');
      if (confirm === true) c.user.setProperty('CLOUD_PENDING', id);
    });
    if (confirm !== true) return;
    const now = Date.now();
    const request = { schema: 1, mode: 'DataOnly', phase: 'pending', id, sheet: c.id,
      created: now, expires: now + 15 * 60000 };
    c.file(c.inbox).setContent(JSON.stringify(request));
    const check = cloudRead_(cloudContext_());
    cloudRequire_(check.latest === id && JSON.stringify(check.request) === JSON.stringify(request));
    const res = UrlFetchApp.fetch(
      'https://api.github.com/repos/yutaka-okawachi/gaswebapp-manual/actions/workflows/cloud-dataonly.yml/dispatches',
      { method: 'post', followRedirects: false, muteHttpExceptions: true, contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + c.user.getProperty('CLOUD_DISPATCH') },
        payload: JSON.stringify({ ref: 'main', inputs: { request: id } }) });
    cloudRequire_([200, 204].includes(res.getResponseCode()));
    return '依頼を送信しました。画面は閉じて構いません。';
  } catch (_) { throw Error('受付未確認です。再送せず「同期結果を確認」を開いてください。'); }
}

function cloudDictionaryStatus() {
  try {
    const c = cloudContext_();
    const { request, state, latest, ready } = cloudRead_(c);
    if (!latest && ready) return { message: 'まだ同期していません。' };
    cloudRequire_(latest && latest === request.id && request.sheet === c.id);
    const number = '受付 ' + latest.slice(0, 8) + '　';
    if (state.id !== latest) {
      const waiting = request.expires > Date.now();
      return { waiting, message: number + (waiting ? '受付を確認中です。' : '受付期限切れです。再送せず管理者に確認してください。') };
    }
    cloudRequire_(state.sheet === c.id);
    const labels = { accepted: '取得中', stored: '生成中', review: '候補を検査中', push: '反映を確認中',
      dispatch: '配信を照会中', verifying: '配信を確認中', api: '公開内容を確認済み・APIを確認中',
      complete: '公開と検査が完了しました。', unchanged: '変更はありません。再公開していません。' };
    cloudRequire_(Object.prototype.hasOwnProperty.call(labels, state.phase));
    const issue = state.issue || (!ready && Date.now() - state.updated > 90 * 60000);
    const version = /^[0-9a-f]{64}$/.test(state.release) ? '　公開版 ' + state.release.slice(0, 10) : '';
    const date = new Date(state.updated).toISOString();
    return { waiting: !ready && !issue, message: number + labels[state.phase] + version + '\n' + date +
      (issue ? '\n要対応。再送せず管理者に確認してください。' : '') };
  } catch (_) { throw Error('同期状態を確認できません。再送しないでください。'); }
}
