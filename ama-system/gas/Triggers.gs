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
 */

/** 10分ごと：入金確認・1週間前・受講御礼・キャンセル・Webhook取りこぼし */
function everyTenMinutes() {
  reconcileAll_();
}

/** 1時間ごと：開催日程マスタ → 残席・カレンダー（日程を足したり直したりした分を反映） */
function everyHour() {
  refreshSchedule_(null);
  clearFormDataCache_();
}

function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (['everyTenMinutes', 'everyHour'].indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('everyTenMinutes').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('everyHour').timeBased().everyHours(1).create();
  console.log('トリガーを登録しました');
}

function setupStripeTaxRate() {
  if (prop_('STRIPE_TAX_RATE_ID')) { console.log('登録済み：' + prop_('STRIPE_TAX_RATE_ID')); return; }
  const r = stripeCall_('POST', 'tax_rates', {
    display_name: '消費税', percentage: 10, inclusive: 'false', country: 'JP', jurisdiction: 'JP', description: '消費税10%（外税）',
  });
  setProp_('STRIPE_TAX_RATE_ID', r.id);
  console.log('作成しました：' + r.id);
}

function setupCalendar() {
  if (prop_('CALENDAR_ID')) { console.log('登録済み：' + prop_('CALENDAR_ID')); return; }
  const cal = CalendarApp.createCalendar('AMA講習日程（テスト）', { timeZone: 'Asia/Tokyo', color: CalendarApp.Color.BLUE });
  setProp_('CALENDAR_ID', cal.getId());
  refreshSchedule_(null);
  console.log('作成して日程を書き込みました：' + cal.getId());
}

function setupPhotoFolders() {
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
  if (!prop_('WEBHOOK_KEY')) setProp_('WEBHOOK_KEY', Utilities.getUuid().replace(/-/g, ''));
  console.log('kintone Webhook に登録するURL：\n' + ScriptApp.getService().getUrl() + '?key=' + prop_('WEBHOOK_KEY'));
}

function checkSetup() {
  ['KINTONE_TOKEN_EVENTS', 'KINTONE_TOKEN_APPLICATIONS', 'STRIPE_SECRET_KEY', 'STRIPE_TAX_RATE_ID', 'CALENDAR_ID', 'PHOTO_FOLDER_ID', 'WEBHOOK_KEY']
    .forEach(k => console.log(`${k}：${prop_(k) ? 'OK' : '未設定'}`));
  console.log('開催日程マスタ：' + loadEvents_(todayYmd_()).length + '件');
  console.log('申込：' + kGetRecords_(APP.APP_APPLICATIONS, 'order by $id desc', ['$id']).length + '件');
  console.log('Stripe：' + (stripeCall_('GET', 'balance', {}).livemode ? '本番モード（注意）' : 'テストモード'));
}
