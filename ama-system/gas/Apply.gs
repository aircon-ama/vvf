/**
 * Apply.gs ― 申込フォームのデータ作成と申込受付
 * 参照：Config / Util / KintoneApi / Pricing / Seats / CalendarSync / Mails / Workflow
 */

const FORM_DATA_CACHE_KEY = 'form_data_v4';
const PHOTO_CACHE_KEY = 'form_photos_v1';

/* ===================== フォームに渡すデータ ===================== */

function getFormDataCached_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(FORM_DATA_CACHE_KEY);
  if (hit) return JSON.parse(hit);
  const data = buildFormData_();
  try { cache.put(FORM_DATA_CACHE_KEY, JSON.stringify(data), APP.SCHEDULE_CACHE_SECONDS); } catch (e) { /* 容量超過は無視 */ }
  return data;
}

function clearFormDataCache_() {
  CacheService.getScriptCache().remove(FORM_DATA_CACHE_KEY);
}

function buildFormData_() {
  const today = todayYmd_();
  const schedules = {};
  COURSE_ORDER.forEach(k => { schedules[k] = []; });

  seatTable_(today).forEach(({ event: ev, seat }) => {
    if (ev.accept !== '受付中' || !ev.courseKey || !isOpen_(ev.start, today)) return;
    if (seat.remaining <= 0) return;
    schedules[ev.courseKey].push({
      label: ev.label, venue: ev.venue, start: ev.start, end: ev.end,
      dateLabel: jpRange_(ev.start, ev.end), remaining: seat.remaining, byPlan: seat.byPlan,
    });
  });

  return {
    today,
    courses: COURSE_ORDER.map(k => {
      const c = COURSES[k];
      return { key: k, label: c.label, listPrice: c.listPrice, listLabel: c.listLabel,
        campaign: c.campaign || null, description: c.description, needsPlan: !!c.needsPlan };
    }),
    venues: VENUE_ORDER.map(v => ({ key: v, label: VENUES[v].label })),
    alumniPlans: ALUMNI_PLANS,
    maxHeadcount: APP.MAX_HEADCOUNT,
    rulesUrl: APP.RULES_URL,
    rules: RULES,
    courseLine: COURSE_LINE,
    corpContactUrl: APP.CORP_CONTACT_URL,
    corpMinHeadcount: APP.CORP_MIN_HEADCOUNT,
    senderAddress: APP.SENDER_ADDRESS,
    payDays: APP.PAY_DAYS,
    autoInvoice: autoInvoiceOn_(),
    contactTel: APP.CONTACT_TEL,
    contactMail: APP.REPLY_TO,
    schedules,
    photos: getPhotos_(),
  };
}

function isOpen_(startYmd, todayYmd) {
  return todayYmd < addDaysYmd_(startYmd, -APP.APPLY_CLOSE_DAYS_BEFORE);
}

/**
 * Googleドライブの写真（setupPhotoFolders で作ったフォルダ）
 * フォルダ「トップ画像」→ 一番上の大きな写真、コース名のフォルダ → そのコースの写真
 */
function getPhotos_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(PHOTO_CACHE_KEY);
  if (hit) return JSON.parse(hit);

  const result = { hero: [], courses: {} };
  const rootId = prop_('PHOTO_FOLDER_ID');
  if (rootId) {
    const subs = DriveApp.getFolderById(rootId).getFolders();
    while (subs.hasNext()) {
      const folder = subs.next();
      const urls = [];
      const files = folder.getFiles();
      const list = [];
      while (files.hasNext()) {
        const f = files.next();
        if (String(f.getMimeType()).indexOf('image/') === 0) list.push({ name: f.getName(), id: f.getId() });
      }
      list.sort((a, b) => a.name.localeCompare(b.name));
      list.forEach(x => urls.push(`https://drive.google.com/thumbnail?id=${x.id}&sz=w1600`));
      const name = folder.getName();
      if (name === 'トップ画像') result.hero = urls;
      else if (COURSES[name]) result.courses[name] = urls;
    }
  }
  try { cache.put(PHOTO_CACHE_KEY, JSON.stringify(result), APP.PHOTO_CACHE_SECONDS); } catch (e) { /* 無視 */ }
  return result;
}

/* ===================== 申込受付 ===================== */

function submitApplication_(payload) {
  const app = normalizeApplication_(payload);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('ただいま申込が集中しています。少し時間をおいて、もう一度「申し込む」を押してください。');
  }
  let created;
  let mailSent = true;
  try {
    // 同じ送信の再送（通信エラー後の押し直しなど）→ 登録済みの内容を返す
    const dup = kGetRecords_(APP.APP_APPLICATIONS, `${F.token} = "${app.token}" order by $id asc`);
    if (dup.length) return responseFrom_(app, dup, true);
    checkDailyLimit_(app.email);

    const rows = seatTable_(todayYmd_());
    app.items.forEach(item => {
      const row = rows.find(r => r.event.label === item.eventLabel);
      if (!row || row.event.accept !== '受付中' || row.event.courseKey !== item.course || !isOpen_(row.event.start, todayYmd_())) {
        throw new Error(`${COURSES[item.course].label}の選択日程は受付を終了しました。ページを再読み込みして選び直してください。`);
      }
      const plan = item.alumniPlan ? ALUMNI_PLANS.find(p => p.label === item.alumniPlan) : null;
      const left = plan && row.seat.byPlan ? row.seat.byPlan[plan.code] : row.seat.remaining;
      if (item.headcount > left) {
        throw new Error(left <= 0
          ? `${COURSES[item.course].label}（${venueLabel_(row.event.venue)} ${jpRange_(row.event.start, row.event.end)}）は満席になりました。「戻る」から別の日程をお選びください。`
          : `${COURSES[item.course].label}（${venueLabel_(row.event.venue)} ${jpRange_(row.event.start, row.event.end)}）の残席は${left}名です。「戻る」から人数か日程を変更してください。`);
      }
      item.event = row.event;
    });

    const nos = nextNumbers_(app.items.map(i => COURSES[i.course].prefix));
    const groupId = app.items.length > 1 ? nos[0] : '';
    const records = app.items.map((item, i) => toKintone_({
      [F.no]: nos[i],
      [F.groupId]: groupId,
      [F.eventKey]: item.eventLabel,         // 開催回（ルックアップ）。会場・日程・種別・プランはここで書き込む
      ...eventFields_(item.event),
      [F.people]: item.headcount,
      [F.listPrice]: COURSES[item.course].listPrice,
      [F.discount]: item.discountTotal,
      [F.alumniPlan]: item.alumniPlan,
      [F.name]: app.name,
      [F.kana]: app.kana.replace(/ /g, ''),
      [F.company]: app.company,
      [F.mail]: app.email,
      [F.tel]: digitsOnly_(app.phone),
      [F.postCode]: digitsOnly_(app.postal),
      [F.pref]: app.pref,
      [F.street]: app.street,   // invoice_address は kintone 側で「〒＋郵便番号＋都道府県＋以降住所」から自動計算される
      [F.addressee]: app.addressee,
      [F.payment]: app.payment,
      [F.application]: APP.WEB_APPLICATION,
      [F.receipt]: '必要',
      [F.invoiceHonorific]: '様',
      [F.receiptHonorific]: '様',
      [F.note]: app.note,
      [F.token]: app.token,
    }));
    const ids = kAddRecords_(APP.APP_APPLICATIONS, records);
    countDailyApply_(app.email);
    created = kGetRecords_(APP.APP_APPLICATIONS, `$id in (${ids.join(',')}) order by $id asc`);
    clearFormDataCache_();
    // 申込受付メールはロックの中で送る（10分ごとの見回りが「まだ送っていない」と見て二重に送るのを防ぐ）。失敗しても申込は成立させる
    try {
      sendAndMark_(created, MAIL.APPLIED, mailApplied_(buildCtx_(created)));
    } catch (err) {
      mailSent = false;
      console.error('申込受付メール失敗', err);
    }
  } finally {
    lock.releaseLock();
  }

  // ここから先は失敗しても申込は成立させる
  try {
    notifyAdmin_(`新しい申込：${created.map(r => val_(r, F.no)).join('・')} ${app.company || app.name}`, adminNewApplicationBody_(app, created));
  } catch (err) { console.error('運営通知失敗', err); }
  try {
    refreshSchedule_(created.map(r => val_(r, F.eventKey)));
  } catch (err) { console.error('残席・カレンダー更新失敗', err); }

  return responseFrom_(app, created, mailSent);
}

/**
 * 運営（事務員）向け「新しい申込」通知の本文
 * お客様の入力内容をそのまま並べ、最後に kintone のレコードURLと次にやることを書く
 */
function adminNewApplicationBody_(app, created) {
  const ctx = buildCtx_(created);
  const circled = '①②③④⑤⑥⑦⑧⑨⑩';
  const courseLines = ctx.items.map((it, i) =>
    `■ ${circled[i] || `(${i + 1})`}ご希望の受講講習：${it.courseLabel}／${it.venueLabel}：${it.dateLabel}／${it.people}名` +
    (it.alumniPlan ? `／参加区分：${it.alumniPlan}` : ''));
  const address = app.invoiceAddress || app.pref;
  const lines = [
    autoInvoiceOn_()
      ? '受講のお申し込みがありました。この申込は、10分以内に請求書が自動でお客様に送られます。'
      : '受講のお申し込みがありました。内容をご確認の上、請求書の発行をお願いします。',
    '',
    `■ お名前：${app.name}`,
    `■ フリガナ：${app.kana}`,
    ...(app.company ? [`■ 会社名・屋号：${app.company}`] : []),
    `■ メールアドレス：${app.email}`,
    `■ 電話番号：${digitsOnly_(app.phone)}`,
    `■ ご住所：${address}`,
    ...courseLines,
    `■ ご請求予定額：${yen_(ctx.totalInc)}（税込）`,
    `■ お支払い方法のご希望：${app.payment}`,
    `■ ご質問など：${app.note ? '\n' + app.note : ''}`,
    '--',
    'このメールはエアコンマートアカデミーの受講申込フォームから送信されました。',
    `送信日時：${Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy年M月d日 H:mm')}`,
    '',
    '',
    '担当者は以下のURLから申込内容を確認して請求書を発行してください。',
    '',
    created.map(r => `${val_(r, F.no)}　${val_(r, F.eventKey)}　${val_(r, F.people)}名\n${recordUrl_(APP.APP_APPLICATIONS, val_(r, '$id'))}`).join('\n\n'),
    '',
    autoInvoiceOn_()
      ? '「請求書を送る」は押さないでください（自動で送ります）。\n' +
        '送る前に止めたい場合は、10分以内にこの申込の「実行確認」にチェックを入れて保存してください（チェックがある間は自動で送りません）。'
      : '内容を確認して、問題なければ「請求書を送る」を押してください。',
  ];
  return lines.join('\n');
}


/* ===================== いたずら対策：同じメールアドレスは1日N件まで ===================== */

/** 今日の申込件数（メールアドレスごと）。スクリプトプロパティに日付ごとに保存し、前日以前の分は消す */
function dailyApplyKey_() {
  return 'APPLY_COUNT_' + todayYmd_().replace(/-/g, '');
}

function dailyApplyCounts_() {
  try { return JSON.parse(prop_(dailyApplyKey_()) || '{}'); } catch (e) { return {}; }
}

function checkDailyLimit_(email) {
  const n = dailyApplyCounts_()[String(email).toLowerCase()] || 0;
  if (n >= APP.MAX_APPLY_PER_EMAIL_PER_DAY) {
    throw new Error(`同じメールアドレスからのお申込みは、1日${APP.MAX_APPLY_PER_EMAIL_PER_DAY}件までとさせていただいております。` +
      `追加のお申込みは、お電話（${APP.CONTACT_TEL}）またはメール（${APP.REPLY_TO}）でご連絡ください。`);
  }
}

function countDailyApply_(email) {
  try {
    const key = dailyApplyKey_();
    const counts = dailyApplyCounts_();
    const e = String(email).toLowerCase();
    counts[e] = (counts[e] || 0) + 1;
    const props = PropertiesService.getScriptProperties();
    props.getKeys().filter(k => k.indexOf('APPLY_COUNT_') === 0 && k !== key).forEach(k => props.deleteProperty(k));
    setProp_(key, JSON.stringify(counts));
  } catch (err) {
    console.error('申込件数の記録に失敗（申込は受け付け済み）', err);
  }
}

function responseFrom_(app, recs, mailSent) {
  const items = recs.map(r => itemFromRecord_(r, null));
  return {
    ok: true,
    nos: recs.map(r => val_(r, F.no)),
    items,
    addressee: app.addressee,
    invoiceAddress: app.invoiceAddress,
    nameWithSama: `${app.name} 様`,
    email: app.email,
    payment: app.payment,
    totalExTax: items.reduce((s, i) => s + i.exTax, 0),
    totalIncTax: items.reduce((s, i) => s + i.incTax, 0),
    mailSent,
    autoInvoice: autoInvoiceOn_(),   // 完了画面の「このあと10分ほどで請求書」は、受け付けた時点の設定で出す
  };
}

/** 入力チェックと金額の計算（ブラウザから届いた金額は使わない） */
function normalizeApplication_(p) {
  if (!p || typeof p !== 'object') throw new Error('送信内容が不正です。ページを再読み込みしてください。');
  const s = (v, max) => oneSpace_(v).slice(0, max);

  const company = s(p.companyName, 100);
  const name = s(p.name, 50);
  const kana = toKatakana_(p.kana).slice(0, 50);
  const email = String(p.email || '').trim().slice(0, 254);
  const phone = toHalfDigits_(p.phone).trim().replace(/^\+?\s*81[\s-]*(\(0\)[\s-]*)?/, '0')   // +81 … → 0 …
    .replace(/[ー－‐―−]/g, '-').replace(/[^\d-]/g, '');
  const pref = s(p.prefecture, 10);
  const postalDigits = digitsOnly_(p.postalCode).slice(0, 7);
  const street = s(p.streetAddress, 200);
  const payment = String(p.paymentMethod || '');
  const note = String(p.note || '').trim().slice(0, 2000);

  const errors = [];
  if (!/^\S+ \S+$/.test(name)) errors.push('お名前（姓・名）');
  if (!/^[ァ-ヴー・]+ [ァ-ヴー・]+$/.test(kana)) errors.push('フリガナ（セイ・メイ）');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('メールアドレス');
  if (!/^0\d{9,10}$/.test(phone.replace(/-/g, ''))) errors.push('電話番号');
  if (!pref) errors.push('都道府県');
  if (postalDigits && postalDigits.length !== 7) errors.push('郵便番号');
  if (['銀行振込', 'クレジットカード'].indexOf(payment) === -1) errors.push('お支払い方法');
  if (p.agreeTerms !== true) errors.push('利用規約への同意');
  if (String(p.website || '')) throw new Error('送信内容が不正です。ページを再読み込みしてください。');   // ボット除けの隠し欄（人には見えない）

  const raw = Array.isArray(p.courseItems) ? p.courseItems : [];
  if (!raw.length || raw.length > COURSE_ORDER.length) errors.push('ご希望のコース');

  const today = todayYmd_();
  const seen = {};
  const items = [];
  raw.forEach(ri => {
    const course = String(ri && ri.course || '');
    if (!COURSES[course] || seen[course]) { errors.push('ご希望のコース'); return; }
    seen[course] = true;
    const headcount = parseInt(ri.headcount, 10);
    const needsPlan = !!COURSES[course].needsPlan;
    const alumniPlan = needsPlan ? String(ri.alumniPlan || '') : '';
    if (!ri.eventLabel) { errors.push(`${COURSES[course].label}（日程）`); return; }
    if (!(headcount >= 1 && headcount <= APP.MAX_HEADCOUNT)) { errors.push(`${COURSES[course].label}（人数）`); return; }
    if (needsPlan && !ALUMNI_PLANS.some(x => x.label === alumniPlan)) { errors.push(`${COURSES[course].label}（参加区分）`); return; }
    const discountTotal = discountPerPerson_(course, today) * headcount;
    items.push({
      course, eventLabel: String(ri.eventLabel), headcount, alumniPlan, discountTotal,
      exTax: COURSES[course].listPrice * headcount - discountTotal,
    });
  });
  if (errors.length) throw new Error('入力内容に不備があります：' + Array.from(new Set(errors)).join('、'));

  items.sort((a, b) => COURSE_ORDER.indexOf(a.course) - COURSE_ORDER.indexOf(b.course));
  const totalEx = items.reduce((sum, i) => sum + i.exTax, 0);
  if (p.expectedTotalExTax !== undefined && Number(p.expectedTotalExTax) !== totalEx) {
    throw new Error('キャンペーン期間の終了などにより金額が変わりました。お手数ですがページを再読み込みして、もう一度お申込みください。');
  }

  const postalHyphen = postalDigits ? `${postalDigits.slice(0, 3)}-${postalDigits.slice(3)}` : '';
  const token = /^[A-Za-z0-9-]{8,64}$/.test(String(p.submissionToken || '')) ? String(p.submissionToken) : Utilities.getUuid();

  return {
    token, items, company, name, kana, email, phone, pref, payment, note,
    postal: postalHyphen,
    street: streetAfterPref_(pref, street),
    addressee: buildAddressee_(company, name),
    invoiceAddress: buildInvoiceAddress_(postalHyphen, pref, street),
  };
}
