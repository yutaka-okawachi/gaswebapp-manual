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
  cloudRequire_(request.schema === 1 && state.schema === 1);
  const empty = state.phase === 'empty' && state.generation === 0;
  const terminal = ['complete', 'unchanged', 'reconfirm'].includes(state.phase) && state.sheet === c.id;
  const initial = request.phase === 'empty' && empty && !latest;
  const done = terminal && latest && state.id === latest && request.id === latest && request.sheet === c.id;
  const note = JSON.parse(c.user.getProperty('CLOUD_NOT_SENT') || '{}');
  const ledger = JSON.stringify([state.id, state.generation, state.phase, state.checksum]);
  const receipt = JSON.stringify(request);
  const reason = latest && note.id === latest && note.sheet === c.id && note.inbox === c.inbox &&
    note.ledger === ledger && (empty || terminal) && (receipt === note.before || receipt === note.after) &&
    [401, 403, 429, 'drive'].includes(note.reason) ? note.reason : null;
  return { ready: Boolean(initial || done || reason), request, state, latest, reason, ledger, receipt };
}

function cloudNotSent_(reason) {
  const help = {
    drive: '受付の保存を確認できず、起動依頼を送りませんでした。Drive の状態を確認してください。',
    401: 'GitHub が起動用の認証を拒否しました。起動用トークンと有効期限を更新してください。Google の再認証は不要です。',
    403: 'GitHub が起動を拒否しました。起動権限と利用制限を確認してください。',
    429: 'GitHub の利用制限に達しました。制限が解除されるまでお待ちください。'
  };
  return '今回は未送信です。' + help[reason] + '解決後に改めて公開内容を確認してください。';
}

function cloudExpiry_(user) {
  const remaining = Date.parse(user.getProperty('CLOUD_EXPIRES')) - Date.now();
  const reason = !Number.isFinite(remaining) ? '有効期限を確認できません' :
    remaining <= 0 ? '有効期限が切れました' : !user.getProperty('CLOUD_DISPATCH') ? '設定がありません' : '';
  if (reason) return { unsent: '今回は未送信です。GitHub Actions 起動用認証の' + reason +
    '。起動用トークンと有効期限を更新してください。Google の再認証は不要です。' };
  const days = Math.floor(remaining / 86400000);
  return { notice: days <= 30 ? (days <= 7 ? '要更新　' : '') + 'GitHub Actions 起動用の認証期限まで残り' +
    (days ? days + '日' : '1日未満') + 'です。' : '' };
}

function cloudDialog_(publish) {
  const ui = SpreadsheetApp.getUi();
  if (!cloudEnabled_()) return ui.alert('クラウド同期は未設定です。従来の同期方法をご確認ください。');
  try {
    const c = cloudContext_(), template = HtmlService.createTemplateFromFile('cloud_sync_dialog');
    template.ticket = '';
    template.notice = '';
    const current = publish && cloudRead_(c);
    if (current && current.ready) {
      const nonce = Utilities.getUuid();
      const expiry = cloudLocked_(() => {
        cloudRequire_(current.latest === c.user.getProperty('CLOUD_PENDING'));
        const auth = cloudExpiry_(c.user);
        if (auth.unsent) {
          c.user.deleteProperty('CLOUD_CONFIRM');
          c.user.setProperty('CLOUD_UNSENT', current.latest || 'initial');
        } else {
          c.user.setProperty('CLOUD_CONFIRM', JSON.stringify({
            nonce, owner: c.owner, sheet: c.id, expires: Date.now() + 180000, previous: current.latest
          }));
        }
        return auth;
      });
      if (expiry.unsent) {
        ui.alert(expiry.unsent);
        return expiry.unsent;
      }
      template.notice = expiry.notice;
      template.ticket = nonce;
    }
    ui.showModalDialog(template.evaluate().setWidth(470).setHeight(330), 'データ同期');
  } catch (_) { ui.alert('所有者・共有・認証期限・受付記録を確認してください。送信していません。'); }
}

function showCloudPublish() { return cloudDialog_(true); }
function showCloudStatus() { cloudDialog_(false); }

function submitCloudDictionary(ticket, confirm) {
  try {
    const c = cloudContext_();
    const id = Utilities.getUuid();
    const prior = confirm === true && cloudRead_(c);
    if (confirm === true) cloudRequire_(prior.ready);
    const blocked = cloudLocked_(() => {
      const saved = JSON.parse(c.user.getProperty('CLOUD_CONFIRM') || '{}');
      cloudRequire_(typeof ticket === 'string' && ticket && saved.nonce === ticket &&
        saved.sheet === c.id && saved.owner === c.owner && saved.expires > Date.now() &&
        saved.previous === c.user.getProperty('CLOUD_PENDING'));
      c.user.deleteProperty('CLOUD_CONFIRM');
      if (confirm === true) {
        cloudRequire_(prior.latest === saved.previous);
        const auth = cloudExpiry_(c.user);
        if (auth.unsent) {
          c.user.setProperty('CLOUD_UNSENT', saved.previous || 'initial');
          return auth;
        }
        c.user.deleteProperty('CLOUD_UNSENT');
        c.user.setProperty('CLOUD_PENDING', id);
      }
    });
    if (blocked) return blocked;
    if (confirm !== true) return;
    const now = Date.now();
    const request = { schema: 1, mode: 'DataOnly', phase: 'pending', id, sheet: c.id,
      created: now, expires: now + 15 * 60000 };
    const after = JSON.stringify(request);
    const notSent = reason => cloudLocked_(() => {
      cloudRequire_(id === c.user.getProperty('CLOUD_PENDING'));
      c.user.setProperty('CLOUD_NOT_SENT', JSON.stringify({ id, sheet: c.id, inbox: c.inbox,
        ledger: prior.ledger, before: prior.receipt, after, reason }));
      return { unsent: cloudNotSent_(reason) };
    });
    try {
      c.file(c.inbox).setContent(after);
      const check = cloudRead_(cloudContext_());
      cloudRequire_(check.latest === id && check.receipt === after && check.ledger === prior.ledger);
      c.user.deleteProperty('CLOUD_NOT_SENT');
    } catch (_) { return notSent('drive'); }
    // An exception during POST leaves the result unknown. Never unlock on a timeout.
    const res = UrlFetchApp.fetch(
      'https://api.github.com/repos/yutaka-okawachi/gaswebapp-manual/actions/workflows/cloud-dataonly.yml/dispatches',
      { method: 'post', followRedirects: false, muteHttpExceptions: true, contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + c.user.getProperty('CLOUD_DISPATCH') },
        payload: JSON.stringify({ ref: 'main', inputs: { request: id } }) });
    const code = res.getResponseCode();
    if ([401, 403, 429].includes(code)) return notSent(code);
    cloudRequire_([200, 204].includes(code));
    return '依頼を送信しました。画面は閉じて構いません。';
  } catch (_) { throw Error('受付未確認です。再送せず「同期結果を確認」を開いてください。'); }
}

function cloudProblemHelp_(code) {
  if (code === 'driveStorage') return 'Google Driveの空き容量が不足しています。保存先の空き容量を確保してください。';
  if (code === 'driveAuth') return 'Driveへの接続が認証で拒否されました。管理者がDrive保存用の認証設定を確認してください。';
  if (code === 'driveUnknown') return 'Driveの処理に失敗しました。管理者が保存先と実行履歴を確認してください。';
  if (code === 'gasVersion') return 'GASの版が一致しません。管理者が編集版・固定公開版と同期元の版を照合してください。';
  if (typeof code !== 'string') return '';
  const match = /^(gas|drive)(Consent|Access|Temporary|Limit|Settings)$/.exec(code);
  if (!match) return '';
  const target = match[1] === 'gas' ? 'GAS読取り用' : 'Drive保存用';
  const help = {
    Consent: 'のGoogle認証が失効しました。この連携だけを再認証してください。',
    Access: 'のGoogleアクセス権を確認できません。管理者が対象と権限を確認してください。',
    Temporary: 'のGoogle接続で一時的な障害が発生しました。しばらくお待ちください。',
    Limit: 'のGoogle利用制限に達しました。制限が解除されるまでお待ちください。',
    Settings: 'のGoogle連携を確認できません。管理者が接続設定を確認してください。'
  };
  return target + help[match[2]];
}

function cloudDictionaryStatus() {
  try {
    const c = cloudContext_();
    const { request, state, latest, ready, reason } = cloudRead_(c);
    const unsent = ready && c.user.getProperty('CLOUD_UNSENT') === (latest || 'initial');
    const prefix = unsent ? (cloudExpiry_(c.user).unsent || '直前の操作では送信していません。') + '\n' : '';
    if (reason) return { waiting: false, message: prefix + cloudNotSent_(reason) };
    if (!latest && ready) return { message: prefix + 'まだ同期していません。' };
    cloudRequire_(latest && latest === request.id && request.sheet === c.id);
    const number = prefix + (unsent ? '前回の結果　' : '') + '受付 ' + latest.slice(0, 8) + '　';
    if (state.id !== latest) {
      const waiting = request.expires > Date.now();
      return { waiting, message: number + (waiting ? '受付を確認中です。' : '受付期限切れです。再送せず管理者に確認してください。') };
    }
    cloudRequire_(state.sheet === c.id);
    const help = cloudProblemHelp_(state.problem);
    const labels = { accepted: '取得中', stored: '生成中', review: '候補を検査中', push: '反映を確認中',
      dispatch: '配信を照会中', verifying: '配信を確認中', api: '公開内容を確認済み・APIを確認中',
      notifying: '公開とAPI検査は完了しました。検索エンジンへの通知を確認中です。',
      reconfirm: '入力を確定できず、公開せずに終了しました。' + (help ? '\n' + help + '\n解決後に' : '') +
        '最新の内容を確認し、新しく公開を依頼してください。',
      complete: '公開と検査が完了しました。', unchanged: '変更はありません。再公開していません。' };
    cloudRequire_(Object.prototype.hasOwnProperty.call(labels, state.phase));
    const issue = state.issue || (!ready && Date.now() - state.updated > 90 * 60000);
    const verified = ['api', 'notifying', 'complete', 'unchanged'].includes(state.phase);
    const candidate = ['review', 'push', 'dispatch', 'verifying'].includes(state.phase);
    const version = (verified || candidate) && typeof state.release === 'string' && /^[0-9a-f]{64}$/.test(state.release)
      ? (verified ? '　公開版 ' : '　候補版 ') + state.release.slice(0, 10) : '';
    const date = new Date(state.updated).toISOString();
    const notices = state.notices || {};
    const extra = (notices.held || (ready && notices.sending) ? '\n検索エンジンへの通知に受付未確認分があります。自動再送せず保留します。' : '') +
      (ready && notices.pending > (notices.sending || 0) ? '\n検索エンジンへの通知は一部保留中です。次回以降の同期で確認します。' : '');
    return { waiting: !ready && !issue, message: number + labels[state.phase] + version + '\n' + date + extra +
      (issue ? '\n要対応。' + help + '再送せず管理者に確認してください。' : '') };
  } catch (_) { throw Error('同期状態を確認できません。再送しないでください。'); }
}
