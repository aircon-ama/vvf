/**
 * WebApp.gs ― 外からの入口（画面配信・フォーム送信・kintone Webhook）
 * 参照：Config / Util / Workflow / Apply（ほかのファイルからここは呼ばない）
 */

/** 申込フォームを表示 */
function doGet() {
  const template = HtmlService.createTemplateFromFile('FormPage');
  let data;
  try {
    data = getFormDataCached_();
  } catch (err) {
    console.error('フォームデータの取得に失敗', err);
    data = { loadError: true };
  }
  template.formDataJson = JSON.stringify(data).replace(/</g, '\\u003c');
  return template.evaluate()
    .setTitle('受講申込 | エアコンマートアカデミー')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** フォームの「申し込む」（google.script.run から呼ばれる） */
function submitApplication(payload) {
  return submitApplication_(payload);
}

/**
 * kintone Webhook（アプリ155「プロセス管理のステータス更新」）
 * 届いた内容は「どのレコードか」しか使わず、中身は必ずkintoneから読み直すので、
 * 第三者が送ってきても、10分後に行われる処理が早まるだけで害はない。
 * さらに守りたい場合は setupWebhookKey を実行し、表示された ?key= 付きURLに登録し直す（キーがあれば照合する）。
 */
function doPost(e) {
  const ok = ContentService.createTextOutput('ok');
  const key = prop_('WEBHOOK_KEY');
  if (!e || (key && (!e.parameter || e.parameter.key !== key))) return ok;
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return ok; }
  if (!body || String(body.app && body.app.id) !== String(APP.APP_APPLICATIONS) || !body.record) return ok;
  try {
    reconcileById_(body.record.$id.value);
  } catch (err) {
    console.error('Webhook処理を後回しにしました（10分ごとの処理で再実行）', err);
  }
  return ok;
}
