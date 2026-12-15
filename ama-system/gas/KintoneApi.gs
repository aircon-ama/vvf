/**
 * KintoneApi.gs ― kintone REST API との通信だけを行う（Config / Util を参照）
 * 申込（155）は開催日程マスタ（154）をルックアップするので、2つのトークンを並べて送る
 */

function kintoneTokens_() {
  const tokens = [prop_('KINTONE_TOKEN_APPLICATIONS'), prop_('KINTONE_TOKEN_EVENTS')].filter(Boolean);
  if (!tokens.length) throw new Error('kintoneのAPIトークンがスクリプトプロパティに登録されていません');
  return tokens.join(',');
}

function kintoneCall_(method, path, body) {
  const headers = { 'X-Cybozu-API-Token': kintoneTokens_() };
  let httpMethod = method;
  if (method === 'GET') { // GETもJSON本文で送れるよう、POST＋メソッド上書きにする
    headers['X-HTTP-Method-Override'] = 'GET';
    httpMethod = 'post';
  }
  const res = UrlFetchApp.fetch(`https://${APP.KINTONE_DOMAIN}/k/v1/${path}.json`, {
    method: httpMethod.toLowerCase(),
    contentType: 'application/json',
    headers,
    payload: JSON.stringify(body || {}),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code !== 200) {
    let msg = text;
    try {
      const j = JSON.parse(text);
      msg = j.message + (j.errors ? ' ' + JSON.stringify(j.errors) : '');
    } catch (e) { /* そのまま */ }
    throw new Error(`kintone ${method} ${path} 失敗（${code}）：${String(msg).slice(0, 500)}`);
  }
  return JSON.parse(text);
}

/** 条件に合うレコードを全件取得（500件ずつ） */
function kGetRecords_(app, query, fields) {
  const all = [];
  const PAGE = 500;
  for (let offset = 0; offset < 10000; offset += PAGE) {
    const q = `${query || ''} limit ${PAGE} offset ${offset}`.trim();
    const body = { app, query: q };
    if (fields) body.fields = fields;
    const recs = kintoneCall_('GET', 'records', body).records || [];
    Array.prototype.push.apply(all, recs);
    if (recs.length < PAGE) break;
  }
  return all;
}

function kGetRecord_(app, id) {
  return kintoneCall_('GET', 'record', { app, id }).record;
}

/** 一括登録（最大100件・全件成功か全件失敗）→ 登録されたIDの配列 */
function kAddRecords_(app, records) {
  if (records.length > 100) throw new Error('一度に登録できるのは100件までです');
  return kintoneCall_('POST', 'records', { app, records }).ids;
}

/** updates: [{ id, record }] */
function kUpdateRecords_(app, updates) {
  for (let i = 0; i < updates.length; i += 100) {
    kintoneCall_('PUT', 'records', { app, records: updates.slice(i, i + 100) });
  }
}

function kUpdateRecord_(app, id, record) {
  kintoneCall_('PUT', 'record', { app, id, record });
}

/** プロセス管理のアクションを実行（ステータスを進める） */
function kRunAction_(app, id, action) {
  kintoneCall_('PUT', 'record/status', { app, id, action });
}

/** レコードの値を取り出す */
function val_(rec, code) {
  return rec && rec[code] ? rec[code].value : '';
}

/** { code: value } → kintoneの登録形式 { code: { value } } */
function toKintone_(obj) {
  const out = {};
  Object.keys(obj).forEach(code => {
    const v = obj[code];
    out[code] = { value: Array.isArray(v) ? v : (v === null || v === undefined ? '' : String(v)) };
  });
  return out;
}

function recordUrl_(app, id) {
  return `https://${APP.KINTONE_DOMAIN}/k/${app}/show#record=${id}`;
}
