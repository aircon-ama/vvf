/**
 * Util.gs ― 日付・金額・文字の整形（通信しない。Config.gs だけを参照）
 * 日付は 'yyyy-MM-dd' の文字列で扱い、時刻の比較は日本時間に固定して行う（スクリプトのタイムゾーン設定に左右されない）
 */

function prop_(key) {
  return PropertiesService.getScriptProperties().getProperty(key) || '';
}

function setProp_(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, value);
}

/** Date → 日本時間の 'yyyy-MM-dd' */
function ymd_(date) {
  return Utilities.formatDate(date || new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
}

function todayYmd_() {
  return ymd_(new Date());
}

/** 'yyyy-MM-dd' の日本時間 hour 時ちょうどの Date */
function atJst_(ymd, hour) {
  return new Date(`${ymd}T${String(hour || 0).padStart(2, '0')}:00:00+09:00`);
}

function addDaysYmd_(ymd, days) {
  const d = atJst_(ymd, 12);
  d.setTime(d.getTime() + days * 86400000);
  return ymd_(d);
}

/** 日数の差（b − a） */
function diffDays_(aYmd, bYmd) {
  return Math.round((atJst_(bYmd, 12).getTime() - atJst_(aYmd, 12).getTime()) / 86400000);
}

/** '2027-02-13' → '2027年2月13日(土)' */
function jpDate_(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const w = '日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${y}年${m}月${d}日(${w})`;
}

/** 開始〜終了 → '2027年2月13日(土)〜14日(日)' */
function jpRange_(startYmd, endYmd) {
  if (!endYmd || endYmd === startYmd) return jpDate_(startYmd);
  const [, sm] = String(startYmd).split('-').map(Number);
  const [, em, ed] = String(endYmd).split('-').map(Number);
  const w = jpDate_(endYmd).slice(-3);
  return `${jpDate_(startYmd)}〜${sm === em ? '' : em + '月'}${ed}日${w}`;
}

function yen_(n) {
  return Number(n || 0).toLocaleString('ja-JP') + '円';
}

/** 税込（kintoneの消費税計算 ROUND(×0.1) と同じ） */
function withTax_(exTax) {
  return Number(exTax) + Math.round(Number(exTax) * 0.1);
}

function toHalfDigits_(s) {
  return String(s || '').replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0));
}

function digitsOnly_(s) {
  return toHalfDigits_(s).replace(/\D/g, '');
}

function oneSpace_(s) {
  return String(s === null || s === undefined ? '' : s).replace(/[　\s]+/g, ' ').trim();
}

/** ひらがな → カタカナ、空白を1つに */
function toKatakana_(s) {
  return oneSpace_(s).replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

function nowStamp_() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
}

/** kintone の講習種別 → COURSES のキー（法人団体申し込みなど、一般募集でないものは ''） */
function courseKeyOf_(courseType) {
  return COURSE_ORDER.find(k => COURSES[k].courseType === courseType) || '';
}

/** プラン（'2日' / 'それ以上' ＋日数）→ 日数の数字（わからなければ 0） */
function planDaysOf_(plan, planDays) {
  if (plan === PLAN_MORE) return parseInt(toHalfDigits_(planDays), 10) || 0;
  return parseInt(toHalfDigits_(plan), 10) || 0;
}

/** お客様向けの講習名（例：エアコン取付講習（2日間））。日数は kintone のプランから作る */
function courseLabelOf_(courseKey, plan, planDays, fallbackType) {
  const c = COURSES[courseKey];
  const days = planDaysOf_(plan, planDays);
  if (!c) return days ? `${fallbackType}（${days}日間）` : String(fallbackType || '');
  return days ? `${c.name}（${days}日間）` : c.label;
}

function venueLabel_(venue) {
  return (VENUES[venue] && VENUES[venue].label) || venue || '';
}

/** 請求書・領収書の宛名（会社名があれば2行） */
function buildAddressee_(company, name) {
  return company ? `${company}\n${name} 様` : `${name} 様`;
}

/** 請求書の住所（郵便番号か都道府県以降を入力した人だけ。都道府県だけなら空） */
function buildInvoiceAddress_(postalHyphen, pref, street) {
  if (!postalHyphen && !street) return '';
  return [postalHyphen ? `〒${postalHyphen}` : '', `${pref}${streetAfterPref_(pref, street)}`].filter(Boolean).join(' ');
}

/** 都道府県より後の住所（入力の先頭に都道府県が重ねて書かれていれば外す）。kintone の「以降住所（address）」に入れる */
function streetAfterPref_(pref, street) {
  const s = String(street || '').trim();
  return pref && s.indexOf(pref) === 0 ? s.slice(pref.length).trim() : s;
}

/** 文字列の短い指紋（FNV-1a 32bit・16進）。Stripeの重複防止キーを「内容ごと」に分けるために使う */
function hash_(s) {
  let h = 0x811c9dc5;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
