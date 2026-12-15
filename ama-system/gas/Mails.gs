/**
 * Mails.gs ― メール文面の組み立てと送信（参照：Config / Util）
 * 文面を直したいときは、このファイルの各 mail〇〇_ 関数の本文を書き換えるだけでよい。
 * 本文では **太字**　==黄色マーカー==　__下線__　[表示する文字](URL) が使える。
 * 送信時に、装飾付きのHTMLメールと、装飾を外したテキストメールの両方を作って送る（HTMLが見られない環境でも読める）。
 *
 * ctx（Workflow.gs / Apply.gs が作って渡す）
 *   to, nos[], addressee, nameWithSama, invoiceAddress, paymentLabel,
 *   items[{ courseKey, courseLabel, venue, venueLabel, dateLabel, people, alumniPlan, listPrice, discountTotal, exTax, incTax, guideUrl }],
 *   totalEx, totalInc, invoiceUrl, invoicePdf, dueLabel, konbini, receiptUrl, cancelText, formUrl,
 *   reissueReason（'overdue' / 'manual'）, oldDates[], refund{ mode, amount, receiptUrl, bankTransfer }, newInvoice{ url, dueLabel, totalInc, items }
 */

function signature_() {
  const line = '////////////////////////////////////////////';
  return [
    '',
    line,
    'エアコンマートアカデミー（株式会社日昌設備工業）',
    `メール：${APP.REPLY_TO}`,
    `電話　：${APP.CONTACT_TEL}`,
    '',
    '【講習会場の住所】',
    ...SIGNATURE_VENUE_ORDER.map(v => `${VENUES[v].signName}：[${VENUES[v].address}](${VENUES[v].mapUrl})`),
    '',
    'エアコン取付講習と洗浄講習どちらも開催しております。',
    `取付講習HP：${APP.SITE_URL}`,
    `洗浄講習HP：${APP.CLEANING_SITE_URL}`,
    line,
  ].join('\n');
}

function greeting_(ctx) {
  return `${plain_(ctx.addressee)}\n\n`;
}

/**
 * お客様が入力した文字（宛名・住所など）を、装飾記号やリンクとして扱わずにそのまま載せる
 * （例：会社名に「[お支払いはこちら](https://…)」と書かれても、リンクにならない）
 */
function plain_(s) {
  return `\u0001${String(s == null ? '' : s).replace(/[\u0000-\u0002]/g, '')}\u0002`;
}

function itemBlock_(it, withPrice) {
  const lines = [
    `・**${it.courseLabel}**`,
    `　会場：${it.venueLabel}`,
    `　日程：**${it.dateLabel}**`,
    `　人数：${it.people}名`,
  ];
  if (it.alumniPlan) lines.push(`　参加区分：${it.alumniPlan}`);
  if (withPrice) {
    const disc = it.discountTotal ? ` − キャンペーン割引 ${yen_(it.discountTotal)}` : '';
    lines.push(`　受講料：${yen_(it.listPrice)} × ${it.people}名${disc} ＝ ${yen_(it.exTax)}（税抜）／${yen_(it.incTax)}（税込）`);
  }
  return lines.join('\n');
}

function itemsBlock_(ctx, withPrice) {
  return ctx.items.map(it => itemBlock_(it, withPrice)).join('\n\n');
}

/** 見出し（■ 太字） */
function heading_(text, note) {
  return `■ **${text}**${note ? `（${note}）` : ''}`;
}

function urlLines_(items, key, label, note) {
  const lines = items
    .map(it => ({ it, url: it[key] || (COURSES[it.courseKey] || {})[key] || '' }))
    .filter(x => x.url)
    .map(x => `・${x.it.courseLabel}（${x.it.dateLabel}）\n　${x.url}`);
  return lines.length
    ? `■ ==**${label}**==${note ? `（${note}）` : ''}\n${lines.join('\n')}\n`
    : `${heading_(label, note)}\n　準備ができしだい、あらためてお送りします。\n`;
}

/** 受講御礼メールの動画（コースごと） */
function videoBlocks_(items) {
  const seen = {};
  const blocks = items
    .map(it => COURSES[it.courseKey] || {})
    .filter(c => c.videoUrl && !seen[c.videoUrl] && (seen[c.videoUrl] = true))
    .map(c => ['////////////////////////////////////////', `**【${c.videoTitle}】**`, c.videoUrl,
      '////////////////////////////////////////'].join('\n'));
  if (!blocks.length) return '';
  return `${heading_('受講者限定の動画', '復習にご活用ください')}\n${blocks.join('\n\n')}\n\n${VIDEO_NOTE}\n\n`;
}

/** 受講御礼メールのレビューのお願い（受講した会場のレビューページだけ） */
function reviewBlock_(items) {
  const venues = VENUE_ORDER.filter(v => items.some(it => it.venue === v) && VENUES[v].reviewUrl);
  if (!venues.length) return '';
  const links = venues.map(v => `▶ **[${VENUES[v].reviewName}](${VENUES[v].reviewUrl})**\n※上記をクリックすると、グーグルページにジャンプします。`);
  return `\n${REVIEW_PS}\n\n${links.join('\n\n')}\n`;
}

function contactLine_() {
  return `ご不明な点は、このメールにご返信いただくか、お電話（**${APP.CONTACT_TEL}**）でお問い合わせください。`;
}

/* ===================== 各メール ===================== */

/** 申込受付（フォーム送信直後） */
function mailApplied_(ctx) {
  return {
    subject: `【受付完了】お申込みありがとうございます｜エアコンマートアカデミー（${ctx.nos.join('・')}）`,
    body: greeting_(ctx) +
      'この度は、エアコンマートアカデミーにお申込みいただき、誠にありがとうございます。\n' +
      '以下の内容で**お申込みを受け付けました。**\n' +
      '__このメールはお申込みの受付のお知らせです。お支払いは、後ほどお送りする請求書メールからお願いいたします。__\n\n' +
      `${heading_('受付番号')}\n==**${ctx.nos.join('、')}**==\n\n` +
      `${heading_('お申込み内容')}\n${itemsBlock_(ctx, true)}\n\n` +
      `${heading_('ご請求予定額')}\n**${yen_(ctx.totalInc)}（税込）**\n\n` +
      `${heading_('請求書・領収書の宛名')}\n${plain_(ctx.addressee)}\n\n` +
      `${heading_('請求書・領収書の住所')}\n${ctx.invoiceAddress ? plain_(ctx.invoiceAddress) : '記載なし'}\n\n` +
      `${heading_('ご希望のお支払い方法')}\n${ctx.paymentLabel}\n\n` +
      `${heading_('今後の流れ')}\n` +
      (ctx.autoInvoice
        ? '1. このあと10分ほどで、**請求書をメールでお送りします。**\n'
        : '1. 担当者が内容を確認のうえ、**請求書をメールでお送りします。**\n') +
      '2. 請求書のページから、**期限までにお支払いください。**\n' +
      '3. ご入金を確認しましたら、領収書と当日のご案内をお送りします。\n\n' +
      (ctx.autoInvoice
        ? '__宛名・住所などに誤りがある場合は、お支払いの前にこのメールへご返信ください。正しい内容で請求書を作り直してお送りします。__\n' +
          '（お支払いの後は、請求書・領収書の宛名を変更できない場合がございます）\n\n'
        : '__宛名・住所などに誤りがある場合は、請求書の発行前にこのメールへご返信ください。__\n\n') +
      contactLine_() + '\n' + signature_(),
  };
}

/** 請求書の再発行理由ごとの書き出し */
const REISSUE_INTRO_ = {
  overdue: 'お支払い期限を過ぎておりましたので、**ご請求書を再発行いたしました。**\n' +
    '__以前お送りした請求書は無効となりました。__こちらの新しい請求書からお支払いください。\n\n',
  manual: 'ご依頼いただいた内容で、**ご請求書を再発行いたしました。**\n' +
    '__以前お送りした請求書は無効となりましたので、破棄していただきますようお願いいたします。__\n\n',
  partial: '一部の講習のお支払いを確認いたしましたので、**残りの講習分のご請求書を作り直しました。**\n' +
    '__以前お送りした請求書は無効となりました。__こちらの新しい請求書からお支払いください。\n\n',
  recovered: 'お手続きの都合により、**ご請求書を作り直しました。**\n' +
    '__以前お送りした請求書は無効となりました。__こちらの新しい請求書からお支払いください。\n\n',
};

/** Stripe からも同じ請求書メールが届くことのお知らせ */
const STRIPE_DUPLICATE_NOTE_ =
  '※決済代行会社（Stripe）からも、同じ内容の請求書メールが届きます。\n' +
  '　本メールは、お客様に念のため弊社からもお送りしているもので、決済代行会社からの請求書と同様の内容です。\n\n';

/** 請求書送付（「請求書を送る」を押したとき／再発行のとき） */
function mailInvoice_(ctx) {
  const methods = ctx.konbini ? 'クレジットカード・銀行振込・コンビニ払い' : 'クレジットカード・銀行振込';
  const intro = REISSUE_INTRO_[ctx.reissueReason] || '';
  return {
    subject: `${intro ? '【請求書・再発行】' : '【請求書】'}お支払いのお願い｜エアコンマートアカデミー（${ctx.nos.join('・')}）`,
    body: greeting_(ctx) +
      intro +
      (intro ? '' : 'お申込みいただいた講習の**ご請求書**をお送りします。\n') +
      '下のお支払いページから、お支払い方法をお選びください。\n\n' +
      STRIPE_DUPLICATE_NOTE_ +
      `■ ==**お支払いページ**==（請求書の確認・ダウンロードもこちら）\n${ctx.invoiceUrl}\n\n` +
      (ctx.invoicePdf ? `${heading_('請求書PDF')}\n${ctx.invoicePdf}\n\n` : '') +
      `${heading_('ご請求額')}\n**${yen_(ctx.totalInc)}（税込）**\n\n` +
      `${heading_('お支払い期限')}\n==**${ctx.dueLabel}**==\n` +
      '__お支払い期限までに、お手続きをお願いいたします。__\n\n' +
      `${heading_('お支払い方法')}\n${methods}\n` +
      '　※銀行振込の振込先は、お支払いページに表示される**お客様専用の口座**です。振込手数料はご負担ください。\n\n' +
      `${heading_('お申込み内容')}\n${itemsBlock_(ctx, true)}\n\n` +
      `${heading_('請求書・領収書の宛名')}\n${plain_(ctx.addressee)}\n` +
      `${heading_('請求書・領収書の住所')}\n${ctx.invoiceAddress ? plain_(ctx.invoiceAddress) : '記載なし'}\n` +
      '__宛名・住所に誤りがある場合は、お支払いの前にこのメールへご返信ください。正しい内容で作り直してお送りします。__\n\n' +
      'ご入金を確認しましたら、領収書と当日のご案内をメールでお送りします。\n\n' +
      contactLine_() + '\n' + signature_(),
  };
}

/** 入金確認（Stripeで支払い完了／宮良さんの手動確認） */
function mailPaid_(ctx) {
  return {
    subject: `【入金確認】ご入金ありがとうございます｜エアコンマートアカデミー（${ctx.nos.join('・')}）`,
    body: greeting_(ctx) +
      '**ご入金を確認いたしました。**誠にありがとうございます。\n' +
      '当日のご案内と、受講前アンケートをお送りします。\n\n' +
      (ctx.receiptUrl ? `${heading_('領収書')}\n${ctx.receiptUrl}\n\n` : '') +
      `${heading_('受講内容')}\n${itemsBlock_(ctx, false)}\n\n` +
      urlLines_(ctx.items, 'guideUrl', '当日のご案内', '会場・持ち物など') + '\n' +
      urlLines_(ctx.items, 'surveyUrl', '受講前アンケート', '受講日までにご回答ください') + '\n' +
      '__当日のご案内は、受講日までに必ずご確認ください。__\n' +
      '講習の1週間前にも、あらためてご案内をお送りします。\n\n' +
      contactLine_() + '\n' + signature_(),
  };
}

/** 講習1週間前 */
function mailWeekBefore_(ctx) {
  return {
    subject: `【1週間前】講習のご案内（${ctx.items[0].dateLabel}）｜エアコンマートアカデミー`,
    body: greeting_(ctx) +
      `==**受講日（${ctx.items[0].dateLabel}）まで1週間となりました。**==\n` +
      '当日のご案内をあらためてお送りします。\n\n' +
      `${heading_('受講内容')}\n${itemsBlock_(ctx, false)}\n\n` +
      urlLines_(ctx.items, 'guideUrl', '当日のご案内', '会場・持ち物など') + '\n' +
      urlLines_(ctx.items, 'surveyUrl', '受講前アンケート', 'まだの方はご回答ください') + '\n' +
      '__会場の場所と持ち物を、事前にご確認ください。__\n' +
      '当日お会いできるのを楽しみにしております。\n\n' +
      contactLine_() + '\n' + signature_(),
  };
}

/** 日程変更完了（入金確認メールをもとにした案内） */
function mailScheduleChanged_(ctx) {
  const invoice = ctx.invoiceUrl
    ? `■ ==**お支払いページ**==（日程変更にあわせて請求書を作り直しました）\n${ctx.invoiceUrl}\n` +
      `お支払い期限：==**${ctx.dueLabel}**==\n__以前お送りした請求書は無効となりました。__\n\n`
    : '';
  return {
    subject: `【日程変更】日程の変更が完了しました｜エアコンマートアカデミー（${ctx.nos.join('・')}）`,
    body: greeting_(ctx) +
      'ご依頼いただいた**受講日程の変更が完了しました。**\n' +
      '新しい日程での当日のご案内をお送りします。\n\n' +
      (ctx.oldDates && ctx.oldDates.length ? `${heading_('変更前の日程')}\n${ctx.oldDates.join('\n')}\n\n` : '') +
      `■ ==**変更後の受講内容**==\n${itemsBlock_(ctx, false)}\n\n` +
      invoice +
      (ctx.receiptUrl ? `${heading_('領収書')}\n${ctx.receiptUrl}\n\n` : '') +
      urlLines_(ctx.items, 'guideUrl', '当日のご案内', '会場・持ち物など') + '\n' +
      urlLines_(ctx.items, 'surveyUrl', '受講前アンケート', 'まだの方はご回答ください') + '\n' +
      '__新しい日程の会場と持ち物を、あらためてご確認ください。__\n' +
      '講習の1週間前にも、あらためてご案内をお送りします。\n\n' +
      contactLine_() + '\n' + signature_(),
  };
}

/** 受講最終日16時（受講御礼） */
function mailThanks_(ctx) {
  const onlyPracticePack = ctx.items.every(it => COURSES[it.courseKey] && COURSES[it.courseKey].needsPlan);
  return {
    subject: '【御礼】ご受講ありがとうございました｜エアコンマートアカデミー',
    body: greeting_(ctx) +
      '本日は**ご受講いただき、誠にありがとうございました。**\n\n' +
      videoBlocks_(ctx.items) +
      `${heading_('エアコンマートアカデミーのご紹介')}\n${ACADEMY_INTRO}\n${APP.ACADEMY_URL}\n\n` +
      (onlyPracticePack ? '' : `${heading_('プラス1日練習パックのご案内')}\n${PRACTICE_PACK_GUIDE}\n${ctx.formUrl}\n\n`) +
      `${THANKS_FOLLOWUP}\n\n` +
      '今後とも、エアコンマートアカデミーをよろしくお願いいたします。\n\n' +
      contactLine_() + '\n' +
      reviewBlock_(ctx.items) +
      signature_(),
  };
}

/** 人数変更（一部の人だけのキャンセル） */
function mailHeadcountReduced_(ctx) {
  const r = ctx.refund;
  let money;
  if (r && r.mode === 'auto') {
    money = `減った人数分の受講料、**${yen_(r.amount)}（税込）の返金手続きを行いました。**\n` +
      (r.bankTransfer
        ? 'お支払いが銀行振込のため、**Stripe（決済代行会社）から返金先の口座情報をご入力いただくメール**が届きます。ご入力いただいた口座へ返金されます。'
        : 'お支払いに使われたカードなどへ返金されます。ご利用明細への反映まで、お時間がかかる場合がございます。');
  } else if (r && r.mode === 'manual') {
    money = `減った人数分の受講料、**${yen_(r.amount)}（税込）を返金いたします。**\n返金の手続きが完了しましたら、あらためてご連絡いたします。`;
  } else if (ctx.newInvoice) {
    money = '**ご請求を、変更後の人数分に変更いたしました。**下の新しい請求書からお支払いください。';
  } else {
    money = 'ご請求は、変更後の人数分でお送りします。';
  }
  const ni = ctx.newInvoice;
  const newInvoice = ni
    ? `■ ==**新しいお支払いページ**==（変更後の人数分）\n${ni.url}\n` +
      `ご請求額：**${yen_(ni.totalInc)}（税込）**　お支払い期限：==**${ni.dueLabel}**==\n` +
      '__以前お送りした請求書は無効となりました。__\n\n'
    : '';
  return {
    subject: `【人数変更】人数の変更（一部キャンセル）を承りました｜エアコンマートアカデミー（${ctx.nos.join('・')}）`,
    body: greeting_(ctx) +
      '以下のとおり、**受講人数の変更（一部キャンセル）を承りました。**\n\n' +
      `■ ==**変更した人数**==\n${ctx.reducedLines.join('\n')}\n\n` +
      `${heading_('ご請求・返金について')}\n${money}\n\n` +
      (r && r.receiptUrl ? `${heading_('返金後の領収書')}\n${r.receiptUrl}\n\n` : '') +
      newInvoice +
      `${heading_('変更後の受講内容')}\n${itemsBlock_(ctx, true)}\n\n` +
      contactLine_() + '\n' + signature_(),
  };
}

/** キャンセル完了 */
function mailCancel_(ctx) {
  const r = ctx.refund;
  let money;
  if (ctx.cancelText) {
    money = ctx.cancelText;
  } else if (r && r.mode === 'auto') {
    money = `お支払いいただいた受講料のうち、**${yen_(r.amount)}（税込）の返金手続きを行いました。**\n` +
      (r.bankTransfer
        ? 'お支払いが銀行振込のため、**Stripe（決済代行会社）から返金先の口座情報をご入力いただくメール**が届きます。ご入力いただいた口座へ返金されます。'
        : 'お支払いに使われたカードなどへ返金されます。ご利用明細への反映まで、お時間がかかる場合がございます。');
  } else if (r && r.mode === 'manual') {
    money = `お支払いいただいた受講料のうち、**${yen_(r.amount)}（税込）を返金いたします。**\n返金の手続きが完了しましたら、あらためてご連絡いたします。`;
  } else if (ctx.newInvoice) {
    money = '**ご請求を、キャンセル後の講習分に変更いたしました。**下の新しい請求書からお支払いください。';
  } else {
    money = '**お支払い前のため、ご請求は取り消しました。**お支払いの必要はございません。';
  }
  const ni = ctx.newInvoice;
  const newInvoice = ni
    ? `■ ==**新しいお支払いページ**==（キャンセル後の講習分）\n${ni.url}\n` +
      `ご請求額：**${yen_(ni.totalInc)}（税込）**　お支払い期限：==**${ni.dueLabel}**==\n` +
      '__以前お送りした請求書は無効となりました。__\n\n' +
      `${heading_('引き続きご受講いただく講習')}\n${ni.items.map(it => itemBlock_(it, true)).join('\n\n')}\n\n`
    : '';
  return {
    subject: `【キャンセル】キャンセルを承りました｜エアコンマートアカデミー（${ctx.nos.join('・')}）`,
    body: greeting_(ctx) +
      '以下のお申込みの**キャンセルを承りました。**\n\n' +
      `${heading_('キャンセルした内容')}\n${itemsBlock_(ctx, false)}\n\n` +
      `${heading_('ご請求・返金について')}\n${money}\n\n` +
      (r && r.receiptUrl ? `${heading_('返金後の領収書')}\n${r.receiptUrl}\n\n` : '') +
      newInvoice +
      'またの機会にお会いできるのを楽しみにしております。\n\n' +
      contactLine_() + '\n' + signature_(),
  };
}

/* ===================== 送信 ===================== */

function sendMail_(to, mail) {
  const r = renderMail_(mail.body);
  GmailApp.sendEmail(to, mail.subject, r.text, { name: APP.SENDER_NAME, replyTo: APP.REPLY_TO, htmlBody: r.html });
}

/* ===================== 装飾の変換 ===================== */

const MAIL_PLAIN_RE_ = /\u0001([^\u0001\u0002]*)\u0002/g;
const MAIL_LINK_RE_ = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
const MAIL_URL_RE_ = /https?:\/\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'*+,;=%]+/g;

function mailEsc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 本文（装飾記号つき）→ { text: 記号を外したテキスト, html: 装飾したHTML } */
function renderMail_(body) {
  // URLは装飾記号の対象にしないよう、いったん目印に置き換えてから戻す
  const textParts = [];
  const htmlParts = [];
  const hold = (arr, v) => `\u0000${arr.push(v) - 1}\u0000`;
  const back = (str, arr) => str.replace(/\u0000(\d+)\u0000/g, (m, i) => arr[Number(i)]);
  const strip = str => str.replace(/\*\*|==|__/g, '');

  // お客様の入力（plain_ で囲んだ部分）は、装飾もリンクもしない
  let text = String(body)
    .replace(MAIL_PLAIN_RE_, (m, raw) => hold(textParts, raw))
    .replace(MAIL_LINK_RE_, (m, label, url) => `${label}\n${hold(textParts, url)}`)
    .replace(MAIL_URL_RE_, url => hold(textParts, url));
  text = back(strip(text), textParts);

  let html = String(body)
    .replace(MAIL_PLAIN_RE_, (m, raw) => hold(htmlParts, mailEsc_(raw)))
    .replace(MAIL_LINK_RE_, (m, label, url) => hold(htmlParts, `<a href="${mailEsc_(url)}">${mailEsc_(strip(label))}</a>`))
    .replace(MAIL_URL_RE_, url => hold(htmlParts, `<a href="${mailEsc_(url)}">${mailEsc_(url)}</a>`));
  html = mailEsc_(html)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/==(.+?)==/g, '<span style="background-color:#fff3a3;">$1</span>')
    .replace(/__(.+?)__/g, '<u>$1</u>');
  html = back(html, htmlParts).replace(/\n/g, '<br>\n');
  html = `<div style="font-family:'Hiragino Kaku Gothic ProN','Meiryo',sans-serif;font-size:14px;line-height:1.8;color:#1b2430;">${html}</div>`;
  return { text, html };
}

/** 運営への通知（スクリプトプロパティ ADMIN_TO があればそちら＝テスト中の宛先） */
function notifyAdmin_(subject, body) {
  GmailApp.sendEmail(prop_('ADMIN_TO') || APP.ADMIN_TO, `【AMA自動処理】${subject}`, body, { name: 'AMA申込システム' });
}
