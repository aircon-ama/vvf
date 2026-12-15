/**
 * Triggers.gs ― 時間トリガーと初期設定の入口（エディタから実行する関数はここだけ）
 * 参照：Config / Util / KintoneApi / StripeApi / CalendarSync / Workflow / Apply
 *
 * 初回の手順（上から順に実行）
 *   1. setupStripeTaxRate   Stripeに「消費税10%（外税）」を作る
 *   2. setupCalendar        講習日程用のGoogleカレンダーを作る
 *   3. setupPhotoFolders    フォーム用の写真フォルダを作る（URLがログに出る）
 *   4. （任意）setupWebhookKey  Webhook にキーを付けたいときだけ。付けない場合はWebアプリのURLをそのまま登録
 *   5. checkSetup           つながりを確認
 *   6. installTriggers      10分ごと・1時間ごとの自動処理を登録
 *
 * 【安全のため】名前の末尾に _ がない関数は、申込フォームの画面（google.script.run）から誰でも呼べてしまう。
 * そこで、ここの関数は「本物の時間トリガーから呼ばれた」か「エディタでオーナー本人が実行した」ときだけ動くようにしている。
 */

/** 本物の時間トリガーからの呼び出しか（トリガーの固有IDが、このプロジェクトに登録済みのものと一致するか） */
function isRealTrigger_(e) {
  if (!e || !e.triggerUid) return false;
  const uid = String(e.triggerUid);
  return ScriptApp.getProjectTriggers().some(t => t.getUniqueId() === uid);
}

/** エディタでオーナー本人が実行しているか（申込フォームからの呼び出しでは、実行中の人のメールアドレスが取れない） */
function isOwnerInEditor_() {
  const active = Session.getActiveUser().getEmail();
  return !!active && active === Session.getEffectiveUser().getEmail();
}

function requireOwner_() {
  if (!isOwnerInEditor_()) throw new Error('この関数は、GASのエディタからオーナーだけが実行できます');
}

/** 10分ごと：入金確認・1週間前・受講御礼・キャンセル・Webhook取りこぼし */
function everyTenMinutes(e) {
  if (!isRealTrigger_(e) && !isOwnerInEditor_()) return;
  reconcileAll_();
}

/** 1時間ごと：開催日程マスタ → 残席・カレンダー（日程を足したり直したりした分を反映） */
function everyHour(e) {
  if (!isRealTrigger_(e) && !isOwnerInEditor_()) return;
  refreshSchedule_(null);
  clearFormDataCache_();
}

function installTriggers() {
  requireOwner_();
  ScriptApp.getProjectTriggers().forEach(t => {
    if (['everyTenMinutes', 'everyHour'].indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('everyTenMinutes').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('everyHour').timeBased().everyHours(1).create();
  console.log('トリガーを登録しました');
}

/**
 * Stripeの税率。登録済みでも、今のキー（テスト／本番）で使えるかを確かめ、使えなければ作り直す
 * （テスト用の税率IDのまま本番キーに替えると、請求書が全件作れなくなるため）
 */
function setupStripeTaxRate() {
  requireOwner_();
  const current = prop_('STRIPE_TAX_RATE_ID');
  if (current) {
    try {
      const t = stripeCall_('GET', `tax_rates/${current}`, {});
      if (t.active) { console.log(`登録済み（${t.livemode ? '本番' : 'テスト'}）：${current}`); return; }
    } catch (err) {
      console.log('登録済みの税率が今のキーでは使えないため、作り直します：' + current);
    }
  }
  const r = stripeCall_('POST', 'tax_rates', {
    display_name: '消費税', percentage: 10, inclusive: 'false', country: 'JP', jurisdiction: 'JP', description: '消費税10%（外税）',
  });
  setProp_('STRIPE_TAX_RATE_ID', r.id);
  console.log('作成しました：' + r.id);
}

function setupCalendar() {
  requireOwner_();
  if (prop_('CALENDAR_ID')) { console.log('登録済み：' + prop_('CALENDAR_ID') + '（本番用に新しく作るときは、スクリプトプロパティ CALENDAR_ID を消してから実行）'); return; }
  const cal = CalendarApp.createCalendar(APP.CALENDAR_NAME, { timeZone: 'Asia/Tokyo', color: CalendarApp.Color.BLUE });
  setProp_('CALENDAR_ID', cal.getId());
  refreshSchedule_(null);
  console.log('作成して日程を書き込みました：' + cal.getId());
}

function setupPhotoFolders() {
  requireOwner_();
  let root;
  if (prop_('PHOTO_FOLDER_ID')) {
    root = DriveApp.getFolderById(prop_('PHOTO_FOLDER_ID'));
  } else {
    root = DriveApp.createFolder('AMA申込フォーム写真');
    root.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    setProp_('PHOTO_FOLDER_ID', root.getId());
  }
  ['トップ画像'].concat(COURSE_ORDER).forEach(name => {
    if (!root.getFoldersByName(name).hasNext()) root.createFolder(name);
  });
  console.log('写真フォルダ：' + root.getUrl());
}

function setupWebhookKey() {
  requireOwner_();
  if (!prop_('WEBHOOK_KEY')) setProp_('WEBHOOK_KEY', Utilities.getUuid().replace(/-/g, ''));
  console.log('kintone Webhook に登録するURL：\n' + ScriptApp.getService().getUrl() + '?key=' + prop_('WEBHOOK_KEY'));
}

function checkSetup() {
  requireOwner_();
  ['KINTONE_TOKEN_EVENTS', 'KINTONE_TOKEN_APPLICATIONS', 'STRIPE_SECRET_KEY', 'STRIPE_TAX_RATE_ID', 'CALENDAR_ID', 'PHOTO_FOLDER_ID', 'WEBHOOK_KEY']
    .forEach(k => console.log(`${k}：${prop_(k) ? 'OK' : '未設定'}`));
  console.log('請求書の自動送信：' + (autoInvoiceOn_() ? 'オン（ホームページからの申込）' : 'オフ') + (prop_('AUTO_INVOICE') ? `（スクリプトプロパティ AUTO_INVOICE＝${prop_('AUTO_INVOICE')}）` : ''));
  if (autoInvoiceOn_()) {
    // オンにすると、次の見回りで請求書が自動で送られる申込（本番切り替え・再開の前に確認する）
    const waiting = kGetRecords_(APP.APP_APPLICATIONS, `${F.status} in ("${ST.APPLIED}") order by $id asc`, ['$id', F.no, F.application, F.token, F.stripeInvoiceId, F.start])
      .filter(r => isWebApplication_(r) && !val_(r, F.stripeInvoiceId));
    console.log(`次の見回りで請求書を自動で送る候補：${waiting.length}件` + (waiting.length ? `（${waiting.map(r => `${val_(r, F.no)} 講習${val_(r, F.start)}`).join('、')}）` : ''));
  }
  console.log('運営への通知先：' + (prop_('ADMIN_TO') || APP.ADMIN_TO) + (prop_('ADMIN_TO') ? '（スクリプトプロパティ ADMIN_TO で上書き中）' : ''));
  console.log('開催日程マスタ：' + loadEvents_(todayYmd_()).length + '件');
  console.log('申込：' + kGetRecords_(APP.APP_APPLICATIONS, 'order by $id desc', ['$id']).length + '件');
  const live = stripeCall_('GET', 'balance', {}).livemode;
  console.log('Stripe：' + (live ? '本番モード（注意）' : 'テストモード'));
  try {
    const t = stripeCall_('GET', `tax_rates/${prop_('STRIPE_TAX_RATE_ID')}`, {});
    console.log(`Stripeの税率：${t.active && t.livemode === live ? 'OK' : '今のキーと合っていません → setupStripeTaxRate を実行'}`);
  } catch (err) {
    console.log('Stripeの税率：今のキーでは使えません → setupStripeTaxRate を実行');
  }
  if (live) {
    // 本番キーなのに、テストの請求書が付いた進行中の申込が残っていると、10分ごとにエラーになる
    const sts = [ST.WAIT, ST.REISSUE, ST.PAID].map(s => `"${s}"`).join(',');
    const active = kGetRecords_(APP.APP_APPLICATIONS, `${F.status} in (${sts}) order by $id asc`, ['$id', F.no, F.stripeInvoiceId]);
    const stale = active.filter(r => {
      const id = val_(r, F.stripeInvoiceId);
      if (!id) return false;
      try { stripeInvoiceStatus_(id); return false; } catch (err) { return true; }
    });
    console.log(stale.length
      ? `注意：本番のStripeに見つからない請求書が付いた申込が${stale.length}件あります（テストデータ）：${stale.map(r => val_(r, F.no)).join('、')}`
      : '進行中の申込の請求書：OK');
    if (String(APP.CALENDAR_NAME).indexOf('テスト') !== -1) console.log('注意：Config.gs の CALENDAR_NAME が「テスト」のままです');
  }
}
