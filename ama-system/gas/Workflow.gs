/**
 * Workflow.gs ― 申込1件ごとの「今のステータスで、まだやっていない作業」だけを行う
 * 参照：Config / Util / KintoneApi / StripeApi / Pricing / Seats / CalendarSync / Mails
 *
 * 【考え方】
 *   kintoneのボタン（Webhook）と10分ごとのトリガーは、どちらも reconcileById_ を呼ぶだけ。
 *   中では「ステータス」「自動メール 送信済み」「日程変更先」を見て、足りない作業だけを行う。
 *   同じ作業を2回することはなく、Webhookが届かなかった場合も次のトリガーで拾える。
 *   講習種別が「法人団体申し込み」のレコードは、自動処理の対象外（何もしない）。
 *
 * 申込受付       … 申込受付メール（フォーム送信時に送れなかった場合の再送）
 * 入金待ち       … Stripe請求書の発行＋請求書メール → 支払い済みかを確認
 *                  → 支払期限を過ぎたら1回だけ自動で再発行、2回目は担当者に通知
 * 請求書再発行中 … 「請求書を再発行する」が押された：古い請求書を無効にして作り直す → 入金待ちに戻す
 * 入金済         … 入金確認メール（領収書・当日案内・アンケート）→ 1週間前メール → 最終日16時の受講御礼
 * キャンセル     … 範囲（この講習のみ／同じ申込すべて）に応じて、請求書の作り直し or Stripeで返金 → キャンセル完了メール
 * どのステータスでも「日程変更先」が入っていれば、日程を変更して日程変更完了メールを送る
 * どのステータスでも「減らす人数」が入っていれば、人数を減らして請求書の作り直し or 返金 → 人数変更メールを送る
 */

/* ===================== 入口 ===================== */

/** 1件を処理（Webhook・トリガー共通）。処理は1件ずつ順番に行う */
function reconcileById_(id) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(120000)) throw new Error('他の処理が実行中のため、あとで再実行します');
  try {
    const rec = kGetRecord_(APP.APP_APPLICATIONS, id);
    if (isCorporate_(rec)) return;
    try {
      reconcileRecord_(rec);
      const after = kGetRecord_(APP.APP_APPLICATIONS, id);
      if (val_(after, F.error)) kUpdateRecord_(APP.APP_APPLICATIONS, id, toKintone_({ [F.error]: '' }));
    } catch (err) {
      recordError_(kGetRecord_(APP.APP_APPLICATIONS, id), err);
    }
  } finally {
    lock.releaseLock();
  }
}

/**
 * まだ作業が残っていそうな申込をすべて処理（10分ごと）
 * kintone の1日の利用回数を節約するため、一覧の内容と Stripe の状態から「今やることがある申込」だけを1件ずつ読み直す
 * GAS の6分制限で途中終了しないよう、4分30秒を過ぎたら残りは次回（10分後）に回す
 */
function reconcileAll_() {
  const started = Date.now();
  const from = addDaysYmd_(todayYmd_(), -30);
  const sts = [ST.APPLIED, ST.WAIT, ST.REISSUE, ST.PAID, ST.CANCEL].map(s => `"${s}"`).join(',');
  const q = `(${F.status} in (${sts}) and ${F.end} >= "${from}") or (${F.status} in (${sts}) and ${F.no} = "") order by $id asc`;
  const recs = kGetRecords_(APP.APP_APPLICATIONS, q,
    ['$id', F.no, F.status, F.mailSent, F.courseType, F.newEventKey, F.reduceCount, F.actionConfirm, F.start, F.end, F.stripeInvoiceId, F.dueDate, F.error,
      F.application, F.token, F.mailLog]);
  const invoiceStatus = invoiceStatusCache_();
  for (const r of recs) {
    if (Date.now() - started > 270000) { console.log('時間切れのため、残りは次回に処理します'); return; }
    if (!needsWork_(r, invoiceStatus)) continue;
    try {
      reconcileById_(val_(r, '$id'));
    } catch (err) {
      console.error('処理を後回しにしました', val_(r, '$id'), err);
    }
  }
}

/** 請求書の状態を1回の見回りの中で使い回す（同じ請求書を何度も問い合わせない）。問い合わせに失敗したら「変化なし」とみなして次回に回す */
function invoiceStatusCache_() {
  const cache = {};
  return invoiceId => {
    if (cache[invoiceId] === undefined) {
      try {
        cache[invoiceId] = stripeInvoiceStatus_(invoiceId).status;
      } catch (err) {
        console.error('Stripeの請求書の確認に失敗（次回に再確認）', invoiceId, err);
        cache[invoiceId] = 'open';
      }
    }
    return cache[invoiceId];
  };
}

/** 「減らす人数」が入っていて、「実行確認」にチェックがある（お金が動くので両方そろったときだけ処理） */
function wantsReduce_(r) {
  return Number(val_(r, F.reduceCount)) > 0 && (val_(r, F.actionConfirm) || []).indexOf(ACTION_CONFIRM) !== -1;
}

/**
 * 一覧の1件に「今やること」があるか
 * @param {function(string):string} invoiceStatus 請求書ID → Stripeの状態（入金待ちのときだけ使う）
 */
function needsWork_(r, invoiceStatus) {
  if (isCorporate_(r)) return false;
  const st = val_(r, F.status);
  const sent = val_(r, F.mailSent) || [];
  const has = flag => sent.indexOf(flag) !== -1;
  if (st === ST.CANCEL) return !has(MAIL.CANCEL);
  if (!val_(r, F.no)) return true;   // 手入力の申込（管理番号の自動入力がまだ）
  if (val_(r, F.error)) return true;  // エラー表示中 → やり直して、直っていればエラー欄を消す
  if (val_(r, F.newEventKey)) return true;
  if (wantsReduce_(r) && [ST.APPLIED, ST.WAIT, ST.PAID].indexOf(st) !== -1) return true;
  if (st === ST.APPLIED) {
    if (!has(MAIL.APPLIED) || val_(r, F.stripeInvoiceId)) return true;   // 請求書があるのに申込受付のまま＝「請求書を送る」が途中で失敗 → 入金待ちに進める
    return autoInvoiceOn_() && isWebApplication_(r) && String(val_(r, F.mailLog)).indexOf(AUTO_INVOICE_HOLD_MARK_) === -1;
  }
  if (st === ST.REISSUE) return true;
  if (st === ST.PAID) {
    if (!has(MAIL.PAID)) return true;
    const start = val_(r, F.start);
    if (!start) return false;
    const now = new Date();
    if (!has(MAIL.WEEK) && now >= atJst_(addDaysYmd_(start, -APP.WEEK_BEFORE_DAYS), APP.WEEK_BEFORE_HOUR)) return true;
    return now >= atJst_(val_(r, F.end) || start, APP.THANKS_HOUR);   // 受講御礼メール → 受講済（メール済みでもステータスが残っていればやり直す）
  }
  if (st === ST.WAIT) {
    const invoiceId = val_(r, F.stripeInvoiceId);
    if (!invoiceId || !has(MAIL.INVOICE)) return true;
    const due = val_(r, F.dueDate);
    if (due && todayYmd_() > due && !has(MAIL.OVERDUE_NOTICE)) return true;
    return !invoiceStatus || invoiceStatus(invoiceId) !== 'open';   // 支払い済み・無効など、状態が変わったときだけ
  }
  return false;
}

/**
 * 管理番号の続き（SC-00000002 など）。同じ頭文字が2つあれば連番で
 * 番号の大きい順に少しだけ読むので、申込が何万件になっても速さは変わらない
 */
function nextNumbers_(prefixes) {
  const last = {};
  return prefixes.map(p => {
    if (last[p] === undefined) {
      const res = kintoneCall_('GET', 'records', {
        app: APP.APP_APPLICATIONS, fields: [F.no],
        query: `${F.no} like "${p}-" order by ${F.no} desc limit 20`,
      });
      last[p] = (res.records || []).map(r => val_(r, F.no)).filter(v => new RegExp(`^${p}-\\d+$`).test(v))
        .reduce((m, v) => Math.max(m, Number(v.split('-')[1])), 0);
    }
    last[p] += 1;
    return `${p}-${String(last[p]).padStart(8, '0')}`;
  });
}

/**
 * kintone に手で入力した一般の申込（電話受付など）を、フォームからの申込と同じ形にそろえる
 * 管理番号がないレコードだけが対象。開催回から会場・日程・講習種別、講習から単価・キャンペーン割引を入れる
 * 足りない項目があればエラー欄に書いて止める（入力し直せば10分以内に続きを処理）
 */
function completeManualRecord_(rec) {
  if (val_(rec, F.no)) return rec;
  const missing = [];
  const key = val_(rec, F.eventKey);
  if (!key) missing.push('開催回');
  if (!val_(rec, F.name)) missing.push('お客様名');
  if (!val_(rec, F.mail)) missing.push('メールアドレス');
  if (!(Number(val_(rec, F.people)) > 0)) missing.push('申込数');
  if (missing.length) throw new Error(`手入力の申込に足りない項目があります：${missing.join('・')}（入力して保存すると、自動で続きを処理します）`);
  const ev = eventsFor_([rec])[key];
  if (!ev) throw new Error('開催回が開催日程マスタに見つかりません。「開催回」を選び直してください');
  if (ev.corporate) throw new Error('法人団体の開催回です。法人団体の申込は「講習種別＝法人団体申し込み」で登録してください');
  const course = COURSES[ev.courseKey];
  if (!course) throw new Error('開催回の講習種別が正しくありません');
  if (course.needsPlan && !val_(rec, F.alumniPlan)) throw new Error('手入力の申込に足りない項目があります：練習パックの区分');
  const people = Number(val_(rec, F.people));
  const no = nextNumbers_([course.prefix])[0];
  const update = {
    [F.no]: no,
    ...eventFields_(ev),
    [F.listPrice]: val_(rec, F.listPrice) || course.listPrice,
    [F.discount]: val_(rec, F.discount) !== '' ? val_(rec, F.discount) : discountPerPerson_(ev.courseKey, todayYmd_()) * people,
    [F.mailLog]: appendLog_(rec, `手入力の申込を受付（${no}。会場・日程・金額を自動で入力）`),
    // kintone の「再利用」でホームページの申込を写して作った場合も、手入力として扱う（請求書を自動で送らない）
    [F.token]: '',
  };
  if (!val_(rec, F.addressee)) update[F.addressee] = buildAddressee_(val_(rec, F.company), val_(rec, F.name));
  kUpdateRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'), toKintone_(update));
  if (autoInvoiceOn_()) {
    // 手入力の申込は請求書を自動で送らない（担当者が内容を確かめてから「請求書を送る」を押す）。通知に失敗しても受付は続ける
    try {
      notifyAdmin_(`手入力の申込：請求書は手動で送ってください（${no}）`,
        `電話などで手入力された申込を受け付けました（${no}・${val_(rec, F.name)} 様）。\n` +
        'ホームページからの申込ではないため、請求書は自動では送りません。内容を確認して「請求書を送る」を押してください。\n' +
        recordUrl_(APP.APP_APPLICATIONS, val_(rec, '$id')));
    } catch (err) {
      console.error('手入力の申込の通知に失敗', err);
    }
  }
  return kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'));
}

/** 法人団体申し込み（自動化の対象外） */
function isCorporate_(rec) {
  return val_(rec, F.courseType) === CORPORATE_COURSE_TYPE;
}

/* ===================== 本体 ===================== */

function reconcileRecord_(rec) {
  rec = completeManualRecord_(rec);
  const st = val_(rec, F.status);
  if (st === ST.APPLIED) return onApplied_(rec);
  if (st === ST.WAIT) return onWaiting_(rec);
  if (st === ST.REISSUE) return onReissue_(rec);
  if (st === ST.PAID) return onPaid_(rec);
  if (st === ST.CANCEL) return onCancel_(rec);
}

/** 申込受付（「キャンセルを取り消す」は2026/12/10に廃止。キャンセルは取り消さず、再申込で対応） */
function onApplied_(rec) {
  if (val_(rec, F.newEventKey)) {
    changeSchedule_(rec);
    rec = kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  }
  if (wantsReduce_(rec)) {
    reduceHeadcount_(rec);
    rec = kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  }
  if (!hasMail_(rec, MAIL.APPLIED)) {
    const group = loadGroup_(rec).filter(r => !hasMail_(r, MAIL.APPLIED) && val_(r, F.status) !== ST.CANCEL);
    sendAndMark_(group, MAIL.APPLIED, mailApplied_(buildCtx_(group)));
    rec = kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  }
  if (val_(rec, F.stripeInvoiceId)) {
    // 請求書は作ったのに、ステータスを進める途中で止まった（複数講習の申込の2件目など）→ 入金待ちに進める
    runActionIfStill_(val_(rec, '$id'), ACTION.INVOICE, ST.APPLIED);
    return;
  }
  if (canAutoInvoice_(rec)) {
    const hold = autoInvoiceHold_(rec);
    if (!hold) autoInvoice_(rec);
    else if (hold.notify) holdAutoInvoice_(rec, hold.reason);
  }
}

/* ===================== 請求書の自動送信 ===================== */

/** 請求書の自動送信がオンか（Config の AUTO_INVOICE。スクリプトプロパティ AUTO_INVOICE＝off で止まる） */
function autoInvoiceOn_() {
  const p = String(prop_('AUTO_INVOICE') || '').trim().toLowerCase();
  if (!p) return APP.AUTO_INVOICE === true;
  return p === 'on' || p === 'true' || p === '1';   // それ以外（「オフ」「停止」など想定外の値）は、安全のため止める
}

/** 自動送信を保留した申込の印（作業ログに残す。見回りで同じ申込を何度も読まないため） */
const AUTO_INVOICE_HOLD_MARK_ = '【請求書の自動送信を保留】';

/** ホームページのフォームからの申込か（電話などで kintone に手入力した申込は対象外＝人が「請求書を送る」を押す） */
function isWebApplication_(rec) {
  return val_(rec, F.application) === APP.WEB_APPLICATION && !!val_(rec, F.token);
}

/** 自動で請求書を送ってよい申込か（申込受付メール済み・請求書なし・日程変更や人数変更の合図なし） */
function canAutoInvoice_(rec) {
  return autoInvoiceOn_() && isWebApplication_(rec)
    && val_(rec, F.status) === ST.APPLIED && hasMail_(rec, MAIL.APPLIED)
    && !val_(rec, F.stripeInvoiceId) && !val_(rec, F.newEventKey) && !wantsReduce_(rec);
}

/**
 * 自動で送る前の確認。送ってよければ null
 *   { notify:false } … 同じ申込に日程変更・人数変更・キャンセルの操作中やエラーがある → 何もせず、片付いた後の見回りで送る
 *   { notify:true }  … 講習日が今日以前・開催回が中止 → 送らずに担当者へ1回だけ知らせる（人が判断）
 */
function autoInvoiceHold_(rec) {
  const group = loadGroup_(rec).filter(r =>
    [ST.APPLIED, ST.WAIT].indexOf(val_(r, F.status)) !== -1 && !val_(r, F.stripeInvoiceId));
  const busy = group.some(r => val_(r, F.newEventKey) || wantsReduce_(r) || val_(r, F.error)
    || (val_(r, F.actionConfirm) || []).indexOf(ACTION_CONFIRM) !== -1);
  if (busy) return { notify: false };
  const today = todayYmd_();
  const started = group.filter(r => !val_(r, F.start) || val_(r, F.start) <= today);
  if (started.length) {
    return { notify: true, reason: `講習日が今日以前です（${started.map(r => `${val_(r, F.no)}：${val_(r, F.start) || '日程なし'}`).join('、')}）` };
  }
  const evs = eventsFor_(group);
  const stopped = group.filter(r => { const ev = evs[val_(r, F.eventKey)]; return ev && ev.accept === '中止'; });
  if (stopped.length) return { notify: true, reason: `開催回が中止になっています（${stopped.map(r => val_(r, F.no)).join('、')}）` };
  return null;
}

/** 自動送信を保留して、担当者に1回だけ知らせる（作業ログの印で1回にする） */
function holdAutoInvoice_(rec, reason) {
  if (String(val_(rec, F.mailLog)).indexOf(AUTO_INVOICE_HOLD_MARK_) !== -1) return;
  const nos = loadGroup_(rec).map(r => val_(r, F.no)).join('・');
  notifyAdmin_(`請求書を自動で送りませんでした：${nos}`,
    `${reason}。\nホームページからの申込ですが、請求書は自動では送っていません。\n` +
    'お客様に確認のうえ、日程変更・キャンセル、または「請求書を送る」で対応してください（この申込は、日程を変更しても自動では送りません）。\n' +
    recordUrl_(APP.APP_APPLICATIONS, val_(rec, '$id')));
  kUpdateRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'), toKintone_({ [F.mailLog]: appendLog_(rec, `${AUTO_INVOICE_HOLD_MARK_}${reason}`) }));
}

/**
 * 「請求書を送る」を自動で押して、そのまま請求書を作って送る（人が押したときと同じ処理）
 * 押した後に請求書づくりで止まっても、「入金待ち・請求書なし」として次の見回りで作り直す
 */
function autoInvoice_(rec) {
  const id = val_(rec, '$id');
  runActionIfStill_(id, ACTION.INVOICE, ST.APPLIED);
  const fresh = kGetRecord_(APP.APP_APPLICATIONS, id);
  if (val_(fresh, F.status) === ST.WAIT && !val_(fresh, F.stripeInvoiceId)) issueInvoice_(fresh);
}

/** 入金待ち */
function onWaiting_(rec) {
  if (!val_(rec, F.stripeInvoiceId)) {
    issueInvoice_(rec);
    return;
  }
  if (val_(rec, F.newEventKey)) {
    changeSchedule_(rec);
    return;
  }
  if (wantsReduce_(rec)) {
    reduceHeadcount_(rec);
    return;
  }
  if (!hasMail_(rec, MAIL.INVOICE)) {
    const group = sameInvoice_(rec).filter(r => !hasMail_(r, MAIL.INVOICE));
    sendAndMark_(group, MAIL.INVOICE, mailInvoice_(invoiceCtx_(group, val_(rec, F.invoiceUrl), '')));
  }
  const s = checkPayment_(rec);
  if (s.status === 'open') handleOverdue_(rec, s);
  else if (s.status === 'void') recoverVoidInvoice_(rec);
}

/**
 * 入金待ちなのに請求書が「無効」になっている
 * （請求書の作り直しで、古い請求書を無効にした直後に通信エラーなどで止まった場合など）
 * → 同じ内容で請求書を作り直してお客様に送り、担当者にも知らせる（支払えない請求書のまま放置しない）
 * 重複防止キーは「無効になった請求書ID＋内容」なので、止まる前に新しい請求書ができていればそれを使う（二重に作らない）
 */
function recoverVoidInvoice_(rec) {
  const oldId = val_(rec, F.stripeInvoiceId);
  const group = sameInvoice_(rec).filter(r => [ST.WAIT, ST.REISSUE].indexOf(val_(r, F.status)) !== -1);
  let due = val_(rec, F.dueDate);
  if (!due || due < todayYmd_()) due = dueFor_(earliestStart_(group));
  const created = createInvoiceFor_(group, due, oldId);
  const fresh = group.map(r => kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')));
  const ctx = invoiceCtx_(fresh, created.hostedUrl, created.pdfUrl);
  ctx.reissueReason = 'recovered';
  ctx.konbini = created.allowKonbini;
  sendWithLog_(fresh, mailInvoice_(ctx), `無効になっていた請求書（${oldId}）を作り直し`);
  notifyAdmin_(`請求書を作り直しました：${fresh.map(r => val_(r, F.no)).join('・')}`,
    `入金待ちの請求書（${oldId}）が無効になっていたため、同じ内容で作り直してお客様に送りました（新しい請求書：${created.id}）。\n` +
    '自動処理の途中で止まった場合に起きます。Stripeの画面で請求書を無効にした場合は、今後はkintoneの「キャンセル」をお使いください。\n' +
    recordUrl_(APP.APP_APPLICATIONS, val_(rec, '$id')));
}

/** 請求書再発行中（宮良さんが「請求書を再発行する」を押した）：宛名・住所などを直した内容で作り直す */
function onReissue_(rec) {
  const id = val_(rec, '$id');
  const invoiceId = val_(rec, F.stripeInvoiceId);
  const group = sameInvoice_(rec).filter(r => [ST.WAIT, ST.REISSUE].indexOf(val_(r, F.status)) !== -1);
  const backToWaiting = () => group.filter(r => val_(r, F.status) === ST.REISSUE)
    .forEach(r => runActionIfStill_(val_(r, '$id'), ACTION.REISSUE_DONE, ST.REISSUE));

  if (!invoiceId) { backToWaiting(); return; }   // 請求書がまだない → 入金待ちに戻すと自動で発行される
  const s = stripeInvoiceStatus_(invoiceId);
  if (s.status !== 'open') {                     // すでに支払い済みなど → 作り直さない
    backToWaiting();
    if (s.status === 'paid') notifyAdmin_(`再発行しませんでした：${val_(rec, F.no)}`, `請求書はすでに支払い済みのため、再発行していません。\n${recordUrl_(APP.APP_APPLICATIONS, id)}`);
    return;
  }

  // 支払期限：元の期限のまま。ただし請求書の発行日から3日以上たっていたら、今日から数え直す
  const earliest = earliestStart_(group);
  let due = val_(rec, F.dueDate);
  if (!due || due < todayYmd_() || (s.createdYmd && diffDays_(s.createdYmd, todayYmd_()) >= 3)) due = dueFor_(earliest);

  const created = replaceInvoice_(group, invoiceId, s, due);
  backToWaiting();
  const fresh = group.map(r => kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')));
  const ctx = invoiceCtx_(fresh, created.hostedUrl, created.pdfUrl);
  ctx.reissueReason = 'manual';
  sendWithLog_(fresh, mailInvoice_(ctx), '請求書を再発行（宛名・住所などの変更）');
}

/** 入金済 */
function onPaid_(rec) {
  if (val_(rec, F.newEventKey)) {
    changeSchedule_(rec);
    rec = kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  }
  if (wantsReduce_(rec)) {
    reduceHeadcount_(rec);
    rec = kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  }
  const now = new Date();
  const start = val_(rec, F.start);
  const end = val_(rec, F.end) || start;

  if (!hasMail_(rec, MAIL.PAID)) {
    const invoiceId = val_(rec, F.stripeInvoiceId);
    settleManualPayment_(rec);
    const group = loadGroup_(rec).filter(r =>
      val_(r, F.status) === ST.PAID && !hasMail_(r, MAIL.PAID) && val_(r, F.stripeInvoiceId) === invoiceId);
    sendAndMark_(group, MAIL.PAID, mailPaid_(buildCtx_(group, { receiptUrl: val_(rec, F.receiptUrl) })));
    rec = kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  }

  const weekMoment = atJst_(addDaysYmd_(start, -APP.WEEK_BEFORE_DAYS), APP.WEEK_BEFORE_HOUR);
  if (!hasMail_(rec, MAIL.WEEK) && now >= weekMoment) {
    const deposit = val_(rec, F.depositDate);
    const coveredByPaidMail = deposit && deposit >= addDaysYmd_(start, -APP.WEEK_BEFORE_DAYS);
    if (coveredByPaidMail || now >= atJst_(start, 0)) {
      markMail_([rec], MAIL.WEEK, '1週間前メールは省略（入金確認メールで当日案内を送付済み）');
    } else {
      sendAndMark_([rec], MAIL.WEEK, mailWeekBefore_(buildCtx_([rec])));
    }
    rec = kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  }

  if (now >= atJst_(end, APP.THANKS_HOUR)) {
    // 受講御礼メールの「送信済み」が入ってから「受講が完了した」を押す（kintone側のボタンはこの印があるときだけ出る＝人には押せない）
    if (!hasMail_(rec, MAIL.THANKS)) sendAndMark_([rec], MAIL.THANKS, mailThanks_(buildCtx_([rec])));
    runActionIfStill_(val_(rec, '$id'), ACTION.DONE, ST.PAID);
  }
}

/** キャンセル */
function onCancel_(rec) {
  if ((val_(rec, F.actionConfirm) || []).length) {   // 次の操作でもう一度チェックしてもらう
    kUpdateRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'), toKintone_({ [F.actionConfirm]: [] }));
  }
  if (hasMail_(rec, MAIL.CANCEL)) return;
  const id = val_(rec, '$id');

  // 「同じ申込すべて」なら、同じ申込のほかの講習もキャンセルにして、まとめて処理する
  if (val_(rec, F.cancelScope) === CANCEL_SCOPE.ALL) {
    loadGroup_(rec).forEach(r => {
      const st = val_(r, F.status);
      if (val_(r, '$id') === id || !CANCEL_ACTION_BY_STATUS[st]) return;
      // キャンセルボタンは「実行確認」チェックが条件なので、同じ申込のほかの講習にもチェックを入れてから押す
      kUpdateRecord_(APP.APP_APPLICATIONS, val_(r, '$id'), toKintone_({ [F.actionConfirm]: [ACTION_CONFIRM] }));
      runActionIfStill_(val_(r, '$id'), CANCEL_ACTION_BY_STATUS[st], st);
    });
  }
  const targets = loadGroup_(rec).filter(r =>
    val_(r, F.status) === ST.CANCEL && !hasMail_(r, MAIL.CANCEL) &&
    (val_(r, '$id') === id || val_(rec, F.cancelScope) === CANCEL_SCOPE.ALL));
  const targetIds = targets.map(r => val_(r, '$id'));

  // キャンセルする講習が載っている請求書ごとに処理する（一部だけ手動で入金確認した後などは、請求書が分かれている）
  const groups = groupByInvoice_(targets).map(g => Object.assign(g, { s: g.invoiceId ? stripeInvoiceStatus_(g.invoiceId) : null }));
  const refundGroups = groups.filter(g => (g.s && g.s.status === 'paid') || (!(g.s && g.s.status === 'open') && g.recs.some(r => val_(r, F.depositDate))));
  if (val_(rec, F.refund) !== '' && refundGroups.length > 1) {
    throw new Error('「返金額」の指定は、返金する請求書が1枚のときだけ使えます。「返金額」を空にする（全額返金）か、講習ごとに「この講習のみ」でキャンセルしてください');
  }
  const refunds = [];
  let newInvoice = null;
  groups.forEach(g => {
    if (g.s && g.s.status === 'open') {
      newInvoice = cancelUnpaid_(g.recs[0], g.recs, targetIds, g.invoiceId, g.s) || newInvoice;
    } else if (g.s && g.s.status === 'paid') {
      refunds.push(refundPaid_(rec, g.recs, g.s));
    } else {
      // 請求書なし・無効（Stripeを通さず手動で入金確認した講習）→ 返金は手作業（担当者に通知）
      const manualPaid = g.recs.filter(r => val_(r, F.depositDate));
      if (manualPaid.length) refunds.push(refundAmount_(rec, manualPaid, { outOfBand: true }, cancelRefundAmount_(rec, manualPaid), '', 'cancel'));
    }
  });
  const refund = mergeRefunds_(refunds.filter(Boolean));

  sendAndMark_(targets, MAIL.CANCEL, mailCancel_(buildCtx_(targets, {
    refund, newInvoice, cancelText: val_(rec, F.cancelText),
  })));
  refreshSchedule_(targets.map(r => val_(r, F.eventKey)).filter(Boolean));
}

/** 未払いのキャンセル：残る講習があれば、その分だけの請求書に作り直す。なければ請求書を無効にする */
function cancelUnpaid_(rec, onInvoice, targetIds, invoiceId, s) {
  const remaining = sameInvoice_(rec).filter(r =>
    targetIds.indexOf(val_(r, '$id')) === -1 && [ST.CANCEL, ST.DONE].indexOf(val_(r, F.status)) === -1);
  if (!remaining.length) {
    if (s.amountPaid > 0) {
      notifyAdmin_(`請求書を無効にできません：${val_(rec, F.no)}`,
        `一部入金済み（${yen_(s.amountPaid)}）の請求書（${invoiceId}）のため、自動では無効にしていません。Stripeで確認してください。\n${recordUrl_(APP.APP_APPLICATIONS, val_(rec, '$id'))}`);
    } else {
      stripeVoidInvoice_(invoiceId);
    }
    return null;
  }
  let due = val_(rec, F.dueDate);
  if (!due || due < todayYmd_()) due = dueFor_(earliestStart_(remaining));
  const created = replaceInvoice_(remaining, invoiceId, s, due);
  const fresh = remaining.map(r => kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')));
  markMail_(fresh, MAIL.INVOICE, '一部キャンセルのため請求書を作り直し（キャンセル完了メールで送付）');
  const items = fresh.map(r => itemFromRecord_(r, null));
  return { url: created.hostedUrl, dueLabel: jpDate_(due), totalInc: items.reduce((t, i) => t + i.incTax, 0), items };
}

/**
 * 入金済みのキャンセル：Stripeで返金する（理由は常に「お客様からの申し出」）
 * 返金額 … キャンセルしたレコードの「返金額」が入っていればその額、空欄ならキャンセルした講習の総額（税込）
 * Stripeで返金できない支払い（コンビニ払い・Stripe以外の入金）は担当者に通知して手作業にする
 */
function refundPaid_(rec, onInvoice, s) {
  const amount = cancelRefundAmount_(rec, onInvoice);
  const ids = onInvoice.map(x => val_(x, '$id'));
  // すでにこのキャンセルの返金をしていれば（返金の後で止まって、やり直している場合）、もう一度は返金しない。
  // 判定は Stripe 側の記録（metadata.kind＝cancel）で行う。「人数を減らす」の返金（kind＝reduce）はキャンセルの返金とは別に数える
  if (!s.outOfBand && s.paymentIntentId && s.methodType !== 'konbini') {
    const prior = stripeListRefunds_(s.paymentIntentId).find(x =>
      x.metadata.kind === 'cancel' && x.metadata.kintone_ids === ids.join(',') && ['failed', 'canceled'].indexOf(x.status) === -1);
    if (prior) return { mode: 'auto', amount: prior.amount, receiptUrl: s.chargeId ? stripeChargeReceiptUrl_(s.chargeId) : '', bankTransfer: s.methodType === 'customer_balance' };
  }
  return refundAmount_(rec, onInvoice, s, amount, `ama-refund-${ids.join('-')}`, 'cancel');
}

/** キャンセルの返金額：押したレコードの「返金額」が入っていればその額、空欄なら対象講習の総額（税込・人数を減らした後の金額） */
function cancelRefundAmount_(rec, recs) {
  const typed = val_(rec, F.refund);
  return typed !== '' ? Number(typed) : recs.reduce((t, r) => t + (Number(val_(r, F.allPrice)) || 0), 0);
}

/** 請求書IDごとに分ける（請求書なしは invoiceId が空の組） → [{ invoiceId, recs }]（並び順は最初に出てきた順） */
function groupByInvoice_(recs) {
  const groups = [];
  recs.forEach(r => {
    const invoiceId = val_(r, F.stripeInvoiceId);
    let g = groups.find(x => x.invoiceId === invoiceId);
    if (!g) { g = { invoiceId, recs: [] }; groups.push(g); }
    g.recs.push(r);
  });
  return groups;
}

/** 返金結果をまとめる（請求書が複数のとき）。1つでも手作業があれば「手作業」の案内にする */
function mergeRefunds_(list) {
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  return {
    mode: list.some(x => x.mode === 'manual') ? 'manual' : 'auto',
    amount: list.reduce((t, x) => t + (Number(x.amount) || 0), 0),
    receiptUrl: (list.find(x => x.receiptUrl) || {}).receiptUrl || '',
    bankTransfer: list.some(x => x.bankTransfer),
  };
}

/**
 * Stripeで amount 円を返金して、レコードに返金IDを記録する（返金できない支払いは担当者に通知）
 * @param {string} kind 'cancel'（キャンセル）／'reduce'（人数を減らす）。Stripeの返金の metadata に残し、二重返金の判定に使う
 */
function refundAmount_(rec, onInvoice, s, amount, idemKey, kind) {
  const nos = onInvoice.map(r => val_(r, F.no)).join('・');
  const url = recordUrl_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  if (!(amount > 0)) return null;

  if (s.outOfBand || !s.paymentIntentId || s.methodType === 'konbini') {
    const why = s.methodType === 'konbini' ? 'コンビニ払いはStripeで返金できません' : 'Stripe以外で入金された申込です';
    notifyAdmin_(`返金は手作業です：${nos}`, `${why}。${yen_(amount)}（税込）を手作業で返金してください。\n${url}`);
    return { mode: 'manual', amount };
  }
  const refundable = s.amountPaid - s.amountRefunded;
  if (amount > refundable) {
    notifyAdmin_(`返金額を調整しました：${nos}`, `返金額 ${yen_(amount)} が返金できる残額 ${yen_(refundable)} を超えていたため、残額を返金しました。\n${url}`);
    amount = refundable;
  }
  if (!(amount > 0)) return null;

  const r = stripeCreateRefund_(s.paymentIntentId, amount, {
    kintone_nos: nos, kintone_ids: onInvoice.map(x => val_(x, '$id')).join(','), kind, reason_note: 'お客様からの申し出',
  }, idemKey);
  const kindLabel = kind === 'reduce' ? '人数変更' : 'キャンセル';
  kUpdateRecords_(APP.APP_APPLICATIONS, onInvoice.map(x => ({
    id: val_(x, '$id'),
    record: toKintone_({ [F.refundId]: r.id, [F.mailLog]: appendLog_(x, `Stripeで返金（${kindLabel}）${yen_(amount)}（${r.id}）`) }),
  })));
  return { mode: 'auto', amount, receiptUrl: s.chargeId ? stripeChargeReceiptUrl_(s.chargeId) : '', bankTransfer: s.methodType === 'customer_balance' };
}

/* ===================== 人数を減らす ===================== */

/**
 * 「減らす人数」の分だけ人数を減らす（一部の人だけのキャンセル）
 *   範囲が「同じ申込すべて」なら、同じ申込の講習すべてから同じ人数を減らす
 *   申込受付 … 人数を直すだけ／入金待ち … 新しい人数で請求書を作り直す／入金済 … 減らした分をStripeで返金
 * 金額は1名あたりで計算（キャンペーン割引も1名分ずつ減らす）。全員のキャンセルはキャンセルボタンで行う
 */
function reduceHeadcount_(rec) {
  const id = val_(rec, '$id');
  const n = parseInt(toHalfDigits_(val_(rec, F.reduceCount)), 10) || 0;
  const st = val_(rec, F.status);
  const fail = msg => { throw new Error(`人数を減らせません：${msg}（「減らす人数」を直すか、空にしてください）`); };
  const targets = val_(rec, F.cancelScope) === CANCEL_SCOPE.ALL
    ? loadGroup_(rec).filter(r => val_(r, F.status) === st)
    : [kGetRecord_(APP.APP_APPLICATIONS, id)];

  const plan = targets.map(r => {
    const people = Number(val_(r, F.people)) || 1;
    if (n >= people) fail(`${val_(r, F.no)} は${people}名のため、${n}名は減らせません（全員の場合はキャンセルボタン）`);
    const after = people - n;
    const disc = Number(val_(r, F.discount)) || 0;
    const newDisc = Math.round(disc / people * after);
    const before = priceOf_(val_(r, F.listPrice), people, disc);
    const now = priceOf_(val_(r, F.listPrice), after, newDisc);
    return { r, people, after, newDisc, refund: before.incTax - now.incTax };
  });
  const lines = plan.map(x => `・${courseLabelOf_(courseKeyOf_(val_(x.r, F.courseType)), val_(x.r, F.plan), val_(x.r, F.planDays), val_(x.r, F.courseType))}（${jpRange_(val_(x.r, F.start), val_(x.r, F.end) || val_(x.r, F.start))}）：${x.people}名 → ${x.after}名`);

  // 入金済みは先に返金（同じ内容の返金は Stripe の重複防止キーで1回だけ）
  // 請求書ごとに返金する。Stripeで払われていない分（手動で入金確認・請求書が無効）は担当者に手作業を依頼
  let refund = null;
  const invoiceId = val_(rec, F.stripeInvoiceId);
  const s = invoiceId ? stripeInvoiceStatus_(invoiceId) : null;
  if (st === ST.PAID) {
    const results = groupByInvoice_(plan.map(x => x.r)).map(g => {
      const part = plan.filter(x => g.recs.indexOf(x.r) !== -1);
      const amount = part.reduce((t, x) => t + x.refund, 0);
      const gs = g.invoiceId === invoiceId ? s : (g.invoiceId ? stripeInvoiceStatus_(g.invoiceId) : null);
      if (gs && gs.status === 'paid') {
        const key = `ama-reduce-${part.map(x => `${val_(x.r, '$id')}x${x.people}to${x.after}`).join('-')}`;
        return refundAmount_(rec, g.recs, gs, amount, key, 'reduce');
      }
      return refundAmount_(rec, g.recs, { outOfBand: true }, amount, '', 'reduce');
    });
    refund = mergeRefunds_(results.filter(Boolean));
  }

  kUpdateRecords_(APP.APP_APPLICATIONS, plan.map(x => ({
    id: val_(x.r, '$id'),
    record: toKintone_({
      [F.people]: x.after, [F.discount]: x.newDisc, [F.reduceCount]: '', [F.actionConfirm]: [],
      [F.mailLog]: appendLog_(kGetRecord_(APP.APP_APPLICATIONS, val_(x.r, '$id')), `人数変更：${x.people}名 → ${x.after}名`),
    }),
  })));
  if (val_(rec, F.reduceCount) && plan.every(x => val_(x.r, '$id') !== id)) {
    kUpdateRecord_(APP.APP_APPLICATIONS, id, toKintone_({ [F.reduceCount]: '', [F.actionConfirm]: [] }));
  }

  // 入金待ちは、新しい人数で請求書を作り直す（支払期限はそのまま）
  let newInvoice = null;
  if (st === ST.WAIT && s && s.status === 'open') {
    const group = sameInvoice_(rec).filter(r => [ST.WAIT, ST.REISSUE].indexOf(val_(r, F.status)) !== -1);
    let due = val_(rec, F.dueDate);
    if (!due || due < todayYmd_()) due = dueFor_(earliestStart_(group));
    const fresh0 = group.map(r => kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')));
    const created = replaceInvoice_(fresh0, invoiceId, s, due);
    const items = fresh0.map(r => itemFromRecord_(r, null));
    newInvoice = { url: created.hostedUrl, dueLabel: jpDate_(due), totalInc: items.reduce((t, i) => t + i.incTax, 0), items };
  }

  const fresh = plan.map(x => kGetRecord_(APP.APP_APPLICATIONS, val_(x.r, '$id')));
  sendWithLog_(fresh, mailHeadcountReduced_(buildCtx_(fresh, { reducedLines: lines, refund, newInvoice })), '人数変更メール送信');
  refreshSchedule_(fresh.map(r => val_(r, F.eventKey)).filter(Boolean));
}

/* ===================== 日程変更 ===================== */

/**
 * 「日程変更先」に入っている開催回へ変更する（同じ講習の別日程だけ）
 * 入金待ちで請求書が未払いなら、新しい日程で請求書を作り直す（支払期限はそのまま）
 */
function changeSchedule_(rec) {
  const id = val_(rec, '$id');
  const newKey = val_(rec, F.newEventKey);
  const oldKey = val_(rec, F.eventKey);
  const fail = msg => { throw new Error(`日程を変更できません：${msg}（「日程変更先」を選び直すか、空にしてください）`); };

  if (newKey === oldKey) {
    kUpdateRecord_(APP.APP_APPLICATIONS, id, toKintone_({ [F.newEventKey]: '' }));
    return;
  }
  const ev = loadEventByLabel_(newKey);
  if (!ev) fail('開催回が見つかりません');
  if (ev.corporate || ev.courseKey !== courseKeyOf_(val_(rec, F.courseType))) fail('同じ講習の開催回だけ選べます');
  if (ev.accept === '中止') fail('中止の開催回です');
  if (ev.start <= todayYmd_()) fail('すでに始まっている開催回です');
  const seat = seatInfo_(ev, countBookings_(todayYmd_())[ev.label]);
  const plan = ALUMNI_PLANS.find(p => p.label === val_(rec, F.alumniPlan));
  const left = plan && seat.byPlan ? seat.byPlan[plan.code] : seat.remaining;
  const people = Number(val_(rec, F.people)) || 1;
  if (people > left) fail(`残席が足りません（残り${left}名）`);

  const oldDate = `${venueLabel_(val_(rec, F.venue))}　${jpRange_(val_(rec, F.start), val_(rec, F.end) || val_(rec, F.start))}`;
  const st = val_(rec, F.status);
  let sent = (val_(rec, F.mailSent) || []).filter(m => [MAIL.WEEK, MAIL.THANKS].indexOf(m) === -1);
  // 新しい日程がすでに1週間を切っていて入金済みなら、このメールで当日案内を送るので1週間前メールは省く
  if (st === ST.PAID && todayYmd_() >= addDaysYmd_(ev.start, -APP.WEEK_BEFORE_DAYS)) sent = sent.concat([MAIL.WEEK]);
  kUpdateRecord_(APP.APP_APPLICATIONS, id, toKintone_(Object.assign(eventFields_(ev), {
    [F.eventKey]: newKey, [F.newEventKey]: '', [F.mailSent]: sent,
    [F.mailLog]: appendLog_(rec, `日程変更：${oldKey} → ${newKey}`),
  })));

  let fresh = kGetRecord_(APP.APP_APPLICATIONS, id);
  const extra = { oldDates: [oldDate] };
  const invoiceId = val_(fresh, F.stripeInvoiceId);
  if (st === ST.WAIT && invoiceId) {
    const s = stripeInvoiceStatus_(invoiceId);
    if (s.status === 'open') {
      const group = sameInvoice_(fresh).filter(r => val_(r, F.status) === ST.WAIT);
      let due = val_(fresh, F.dueDate);
      if (!due || due < todayYmd_()) due = dueFor_(earliestStart_(group));
      const created = replaceInvoice_(group, invoiceId, s, due);
      Object.assign(extra, { invoiceUrl: created.hostedUrl, dueLabel: jpDate_(due) });
      fresh = kGetRecord_(APP.APP_APPLICATIONS, id);
    }
  }
  if (st === ST.PAID) extra.receiptUrl = val_(fresh, F.receiptUrl);
  sendWithLog_([fresh], mailScheduleChanged_(buildCtx_([fresh], extra)), '日程変更完了メール送信');
  refreshSchedule_([oldKey, newKey].filter(Boolean));
}

/* ===================== Stripe ===================== */

/** 支払期限：今日から PAY_DAYS 日後。ただし講習開始日の前日まで（前日が今日より前なら今日） */
function dueFor_(earliestStart) {
  const today = todayYmd_();
  let due = addDaysYmd_(today, APP.PAY_DAYS);
  const dayBefore = addDaysYmd_(earliestStart, -1);
  if (dayBefore < due) due = dayBefore < today ? today : dayBefore;
  return due;
}

function earliestStart_(recs) {
  return recs.map(r => val_(r, F.start)).filter(Boolean).sort()[0] || todayYmd_();
}

/**
 * 請求書を作って、kintoneに請求書ID・URL・支払期限を記録する（メールは送らない）
 * @param {string=} replacesId 作り直すときの元の請求書ID（重複防止キーに入れる。初回発行は空）
 *   重複防止キー＝申込ID＋元の請求書ID＋内容の指紋。
 *   → 途中で止まってやり直したときは同じ請求書が返り（二重に作らない）、内容や元の請求書が違えば必ず新しく作る
 */
function createInvoiceFor_(recs, due, replacesId) {
  const evs = eventsFor_(recs);
  const items = recs.map(r => itemFromRecord_(r, evs));
  const r0 = recs[0];
  const allowKonbini = diffDays_(todayYmd_(), earliestStart_(recs)) <= APP.KONBINI_WITHIN_DAYS;

  recs.forEach((r, i) => {   // 金額や日程が入っていない申込に請求書を出さない
    if (!val_(r, F.no) || !val_(r, F.start) || !(items[i].incTax > 0)) {
      throw new Error(`請求書を作れません：${val_(r, F.no) || '管理番号なし'} の金額・日程が入っていません`);
    }
  });
  const lines = [];
  items.forEach((it, i) => {
    const no = val_(recs[i], F.no);
    lines.push({ description: `${it.courseLabel}／${it.venueLabel} ${it.dateLabel}／${it.people}名（${no}）`, amount: it.listPrice * it.people });
    if (it.discountTotal) lines.push({ description: `キャンペーン割引（${it.courseLabel}）`, amount: -it.discountTotal });
  });

  const company = val_(r0, F.company);
  const name = val_(r0, F.name);
  const footer = `宛名：${val_(r0, F.addressee).replace(/\n/g, ' ')}` + (val_(r0, F.invoiceAddress) ? `\n住所：${val_(r0, F.invoiceAddress)}` : '');
  const ids = recs.map(r => val_(r, '$id')).join('-');
  const customerId = stripeFindOrCreateCustomer_(val_(r0, F.mail), company ? `${company} ${name} 様` : `${name} 様`,
    { kintone_group: val_(r0, F.groupId) || val_(r0, F.no) });

  const inv = stripeCreateFinalizedInvoice_({
    customerId,
    lines,
    dueUnix: Math.floor(atJst_(due, 23).getTime() / 1000) + 59 * 60,
    allowKonbini,
    metadata: { kintone_nos: recs.map(r => val_(r, F.no)).join(','), kintone_ids: recs.map(r => val_(r, '$id')).join(',') },
    footer,
    idemKey: `ama-${ids}-${replacesId || 'new'}-${hash_(JSON.stringify([val_(r0, F.mail), lines, due, allowKonbini, footer]))}`,
  });

  kUpdateRecords_(APP.APP_APPLICATIONS, recs.map(r => ({
    id: val_(r, '$id'),
    record: toKintone_({ [F.stripeInvoiceId]: inv.id, [F.invoiceUrl]: inv.hostedUrl, [F.dueDate]: due }),
  })));
  return Object.assign({ allowKonbini }, inv);
}

/** 古い請求書を無効にして、recs の分だけの新しい請求書を作る（一部入金済みなら止めて通知） */
function replaceInvoice_(recs, oldInvoiceId, s, due) {
  if (s.amountPaid > 0) {
    throw new Error(`一部入金済み（${yen_(s.amountPaid)}）の請求書（${oldInvoiceId}）のため、自動では作り直せません。Stripeで確認してください`);
  }
  // 先に古い請求書を無効にする（お客様が払える請求書を2枚にしない）。
  // この後で止まっても、次の見回りで recoverVoidInvoice_ が同じ内容で作り直す
  stripeVoidInvoice_(oldInvoiceId);
  return createInvoiceFor_(recs, due, oldInvoiceId);
}

/** 同じグループで、まだ請求書のない申込をまとめて1枚の請求書にする */
function issueInvoice_(rec) {
  const group = loadGroup_(rec).filter(r =>
    [ST.APPLIED, ST.WAIT].indexOf(val_(r, F.status)) !== -1 && !val_(r, F.stripeInvoiceId));
  const due = dueFor_(earliestStart_(group));
  const inv = createInvoiceFor_(group, due);
  // 同じグループで「申込受付」のままの申込も入金待ちへ（このとき届くWebhookは、請求書が付いているので何もしない）
  group.filter(r => val_(r, F.status) === ST.APPLIED)
    .forEach(r => runActionIfStill_(val_(r, '$id'), ACTION.INVOICE, ST.APPLIED));

  const fresh = group.map(r => kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')));
  const ctx = invoiceCtx_(fresh, inv.hostedUrl, inv.pdfUrl);
  ctx.konbini = inv.allowKonbini;
  ctx.dueLabel = jpDate_(due);
  sendAndMark_(fresh, MAIL.INVOICE, mailInvoice_(ctx));
}

function invoiceCtx_(recs, hostedUrl, pdfUrl) {
  const due = val_(recs[0], F.dueDate);
  return buildCtx_(recs, {
    invoiceUrl: hostedUrl,
    invoicePdf: pdfUrl,
    dueLabel: due ? jpDate_(due) : '',
    konbini: diffDays_(todayYmd_(), earliestStart_(recs)) <= APP.KONBINI_WITHIN_DAYS,
  });
}

/** Stripeで支払い済みなら、同じ請求書の申込をすべて入金済にして入金確認メールを送る。請求書の状態を返す */
function checkPayment_(rec) {
  const invoiceId = val_(rec, F.stripeInvoiceId);
  const s = stripeInvoiceStatus_(invoiceId);
  if (s.status !== 'paid') return s;

  const method = { card: 'クレジットカード', customer_balance: '銀行振込', konbini: 'コンビニ決済' }[s.methodType] || '';
  const group = sameInvoice_(rec).filter(r => val_(r, F.status) === ST.WAIT);
  group.forEach(r => {
    const update = { [F.depositDate]: s.paidYmd || todayYmd_(), [F.receiptUrl]: s.receiptUrl };
    if (method) update[F.payment] = method;
    kUpdateRecord_(APP.APP_APPLICATIONS, val_(r, '$id'), toKintone_(update));
    runActionIfStill_(val_(r, '$id'), ACTION.PAID, ST.WAIT);
  });
  const fresh = group.map(r => kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')));
  if (fresh.length) {
    sendAndMark_(fresh, MAIL.PAID, mailPaid_(buildCtx_(fresh, { receiptUrl: s.receiptUrl })));
  }
  return s;
}

/**
 * 支払期限切れ
 *   1回目 … 古い請求書を無効にして、同じ内容の請求書を自動で再発行（期限は今日から PAY_DAYS 日・講習前日まで）
 *   2回目 … 自動では何もせず担当者に通知（入金の意思があれば、今の請求書から払ってもらう）
 *   講習が近すぎて再発行できないときも担当者に通知
 */
function handleOverdue_(rec, s) {
  const due = val_(rec, F.dueDate);
  if (!due || todayYmd_() <= due) return;
  if (hasMail_(rec, MAIL.OVERDUE_NOTICE)) return;
  const group = sameInvoice_(rec).filter(r => val_(r, F.status) === ST.WAIT);
  const url = recordUrl_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  const nos = group.map(r => val_(r, F.no)).join('・');
  const notice = reason => {
    notifyAdmin_(`支払期限切れ（担当者確認）：${nos}`,
      `${reason}\n\n` +
      'お客様に入金の意思を確認し、意思があれば今の請求書（下のURL）からお支払いいただくようご案内ください。\n' +
      'もう一度送ってほしいと言われた場合は、Stripeの画面から同じ請求書を再送信するだけにしてください（kintoneの操作は不要です）。\n' +
      `入金の見込みがなければ、kintoneでキャンセルにしてください。\n\n請求書：${val_(rec, F.invoiceUrl)}\n${url}`);
    markMail_(group, MAIL.OVERDUE_NOTICE, '支払期限切れ：担当者に確認を依頼');
  };

  if (hasMail_(rec, MAIL.OVERDUE_REISSUE)) {
    notice(`再発行した請求書の支払期限（${jpDate_(due)}）も過ぎました。自動の再発行はここまでです。`);
    return;
  }
  const newDue = dueFor_(earliestStart_(group));
  if (newDue <= todayYmd_()) {
    notice(`支払期限（${jpDate_(due)}）を過ぎましたが、講習が近いため自動では再発行していません。`);
    return;
  }
  const created = replaceInvoice_(group, val_(rec, F.stripeInvoiceId), s, newDue);
  const fresh = group.map(r => kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')));
  markMail_(fresh, MAIL.OVERDUE_REISSUE, `支払期限切れのため請求書を自動で再発行（新しい期限 ${newDue}）`);
  const ctx = invoiceCtx_(fresh, created.hostedUrl, created.pdfUrl);
  ctx.reissueReason = 'overdue';
  ctx.konbini = created.allowKonbini;
  sendWithLog_(fresh, mailInvoice_(ctx), '再発行した請求書のメール送信');
}

/**
 * 宮良さんが手動で「入金を確認した」を押した場合（Stripeを通さない振込など）
 * 入金日が空なら今日を入れ、同じ請求書の申込がすべて入金済なら Stripe の請求書を「支払い済み（Stripe外）」にする
 * → お客様が後から Stripe で二重に支払うことを防ぐ
 */
function settleManualPayment_(rec) {
  if (!val_(rec, F.depositDate)) {
    kUpdateRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'), toKintone_({ [F.depositDate]: todayYmd_() }));
  }
  const invoiceId = val_(rec, F.stripeInvoiceId);
  if (!invoiceId) return;
  const others = sameInvoice_(rec).filter(r =>
    val_(r, '$id') !== val_(rec, '$id') && [ST.WAIT, ST.REISSUE].indexOf(val_(r, F.status)) !== -1);
  if (others.length) { splitManualPayment_(rec, others, invoiceId); return; }
  if (stripeInvoiceStatus_(invoiceId).status === 'open') stripeMarkPaidOutOfBand_(invoiceId);
}

/**
 * 同じ請求書のうち一部の講習だけ手動で「入金を確認した」場合
 * → 残りの講習だけで請求書を作り直して送る（お客様が元の請求書で全額払ってしまうのを防ぐ）
 */
function splitManualPayment_(rec, others, invoiceId) {
  const s = stripeInvoiceStatus_(invoiceId);
  if (s.status !== 'open') return;
  const url = recordUrl_(APP.APP_APPLICATIONS, val_(rec, '$id'));
  if (s.amountPaid > 0) {
    notifyAdmin_(`請求書を作り直せません：${val_(rec, F.no)}`,
      `一部だけ入金確認されましたが、請求書（${invoiceId}）に一部入金があるため自動では作り直していません。Stripeで確認してください。\n${url}`);
    return;
  }
  let due = val_(rec, F.dueDate);
  if (!due || due < todayYmd_()) due = dueFor_(earliestStart_(others));
  const created = replaceInvoice_(others, invoiceId, s, due);
  kUpdateRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'), toKintone_({
    [F.mailLog]: appendLog_(rec, '一部だけ手動で入金確認 → 残りの講習で請求書を作り直し'),
  }));
  const fresh = others.map(r => kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')));
  const ctx = invoiceCtx_(fresh, created.hostedUrl, created.pdfUrl);
  ctx.reissueReason = 'partial';
  ctx.konbini = created.allowKonbini;
  sendWithLog_(fresh, mailInvoice_(ctx), '一部入金確認のため請求書を作り直し');
}

/* ===================== 部品 ===================== */

/**
 * ステータスを進める。ただし同時に宮良さんが同じ操作をして、すでに進んでいた場合は何もしない
 * （kintoneは「ほかのユーザーがステータスを変更した」と400を返すため、そのときだけ読み直して確認する）
 */
function runActionIfStill_(id, action, expectedStatus) {
  try {
    kRunAction_(APP.APP_APPLICATIONS, id, action);
  } catch (err) {
    if (val_(kGetRecord_(APP.APP_APPLICATIONS, id), F.status) === expectedStatus) throw err;
  }
}

function hasMail_(rec, flag) {
  return (val_(rec, F.mailSent) || []).indexOf(flag) !== -1;
}

function appendLog_(rec, text) {
  const prev = val_(rec, F.mailLog);
  return (prev ? prev + '\n' : '') + `${nowStamp_()} ${text}`;
}

/** メールを送ってから、送信済みの印と記録を付ける */
function sendAndMark_(recs, flag, mail) {
  if (!recs.length) return;
  sendMail_(val_(recs[0], F.mail), mail);
  markMail_(recs, flag, `${flag}メール送信「${mail.subject}」`);
}

/** 送信済みの印を使わないメール（再発行・日程変更など、何度でも起こりうるもの）を送って記録だけ付ける */
function sendWithLog_(recs, mail, logText) {
  if (!recs.length) return;
  sendMail_(val_(recs[0], F.mail), mail);
  kUpdateRecords_(APP.APP_APPLICATIONS, recs.map(r => ({
    id: val_(r, '$id'),
    record: toKintone_({ [F.mailLog]: appendLog_(kGetRecord_(APP.APP_APPLICATIONS, val_(r, '$id')), `${logText}「${mail.subject}」`) }),
  })));
}

function markMail_(recs, flag, logText) {
  kUpdateRecords_(APP.APP_APPLICATIONS, recs.map(r => {
    const sent = val_(r, F.mailSent) || [];
    return {
      id: val_(r, '$id'),
      record: toKintone_({
        [F.mailSent]: sent.indexOf(flag) === -1 ? sent.concat([flag]) : sent,
        [F.mailLog]: appendLog_(r, logText),
      }),
    };
  }));
}

function recordError_(rec, err) {
  const id = val_(rec, '$id');
  const msg = String(err && err.message ? err.message : err);
  console.error('自動処理エラー', id, msg);
  if (val_(rec, F.error).indexOf(msg) !== -1) return; // 同じエラーは繰り返し通知しない
  try {
    kUpdateRecord_(APP.APP_APPLICATIONS, id, toKintone_({ [F.error]: `${nowStamp_()} ${msg}` }));
  } catch (e) { /* 記録できなくても通知は送る */ }
  notifyAdmin_(`エラー：${val_(rec, F.no)}`, `${msg}\n\n${recordUrl_(APP.APP_APPLICATIONS, id)}`);
}

/** 同じ申込グループ（グループIDが空なら自分だけ） */
function loadGroup_(rec) {
  const gid = val_(rec, F.groupId);
  if (!gid) return [kGetRecord_(APP.APP_APPLICATIONS, val_(rec, '$id'))];
  return kGetRecords_(APP.APP_APPLICATIONS, `${F.groupId} = "${gid}" order by $id asc`);
}

/** 同じStripe請求書の申込 */
function sameInvoice_(rec) {
  const inv = val_(rec, F.stripeInvoiceId);
  if (!inv) return [rec];
  return kGetRecords_(APP.APP_APPLICATIONS, `${F.stripeInvoiceId} = "${inv}" order by $id asc`);
}

/** 申込に対応する開催回 → { label: event } */
function eventsFor_(recs) {
  const labels = recs.map(r => val_(r, F.eventKey)).filter(Boolean);
  if (!labels.length) return {};
  const q = `${E.label} in (${labels.map(l => `"${l.replace(/"/g, '\\"')}"`).join(',')})`;
  const map = {};
  kGetRecords_(APP.APP_EVENTS, q).map(toEvent_).forEach(ev => { map[ev.label] = ev; });
  return map;
}

/** 155の1件 → メール用の1コース分 */
function itemFromRecord_(r, evs) {
  const courseKey = courseKeyOf_(val_(r, F.courseType));
  const ev = evs ? evs[val_(r, F.eventKey)] : null;
  const people = Number(val_(r, F.people)) || 1;
  const p = priceOf_(val_(r, F.listPrice), people, val_(r, F.discount));
  const start = val_(r, F.start);
  return {
    courseKey,
    courseLabel: courseLabelOf_(courseKey, val_(r, F.plan), val_(r, F.planDays), val_(r, F.courseType)),
    venue: val_(r, F.venue),
    venueLabel: venueLabel_(val_(r, F.venue)),
    dateLabel: jpRange_(start, val_(r, F.end) || start),
    start,
    people,
    alumniPlan: val_(r, F.alumniPlan),
    listPrice: p.listPrice,
    discountTotal: p.discountTotal,
    exTax: p.exTax,
    incTax: p.incTax,
    guideUrl: ev ? ev.guideUrl : '',
  };
}

function buildCtx_(recs, extra) {
  const r0 = recs[0];
  const evs = eventsFor_(recs);
  const items = recs.map(r => itemFromRecord_(r, evs));
  return Object.assign({
    to: val_(r0, F.mail),
    nos: recs.map(r => val_(r, F.no)),
    addressee: val_(r0, F.addressee) || buildAddressee_(val_(r0, F.company), val_(r0, F.name)),
    nameWithSama: `${val_(r0, F.name)} 様`,
    invoiceAddress: val_(r0, F.invoiceAddress),
    paymentLabel: val_(r0, F.payment),
    items,
    totalEx: items.reduce((s, i) => s + i.exTax, 0),
    totalInc: items.reduce((s, i) => s + i.incTax, 0),
    formUrl: APP.FORM_URL || ScriptApp.getService().getUrl(),
    autoInvoice: autoInvoiceOn_() && isWebApplication_(r0),   // 請求書を自動で送る申込か（申込受付メールの「今後の流れ」の文言が変わる）
  }, extra || {});
}
