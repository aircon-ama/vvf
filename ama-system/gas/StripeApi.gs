/**
 * StripeApi.gs ― Stripe API との通信だけを行う（Config / Util を参照）
 * APIバージョンを固定（請求書から領収書URLを取り出す書き方が、バージョンで変わるため）
 */

function stripeCall_(method, path, params, idempotencyKey) {
  const key = prop_('STRIPE_SECRET_KEY');
  if (!key) throw new Error('STRIPE_SECRET_KEY がスクリプトプロパティに登録されていません');
  const query = encodeStripeParams_(params || {});
  const opt = {
    method: method.toLowerCase(),
    headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': APP.STRIPE_API_VERSION },
    muteHttpExceptions: true,
  };
  let url = 'https://api.stripe.com/v1/' + path;
  if (method === 'GET') {
    if (query) url += '?' + query;
  } else {
    opt.contentType = 'application/x-www-form-urlencoded';
    opt.payload = query;
    if (idempotencyKey) opt.headers['Idempotency-Key'] = idempotencyKey;
  }
  const res = UrlFetchApp.fetch(url, opt);
  const json = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() >= 300) {
    throw new Error(`Stripe ${method} ${path} 失敗：${json.error ? json.error.message : res.getResponseCode()}`);
  }
  return json;
}

/** {a:{b:1}, c:[x,y]} → a[b]=1&c[0]=x&c[1]=y */
function encodeStripeParams_(obj, prefix) {
  const parts = [];
  Object.keys(obj).forEach(k => {
    const v = obj[k];
    if (v === undefined || v === null || v === '') return;
    const name = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') {
      const inner = encodeStripeParams_(v, name);
      if (inner) parts.push(inner);
    } else {
      parts.push(encodeURIComponent(name) + '=' + encodeURIComponent(String(v)));
    }
  });
  return parts.join('&');
}

function stripeFindOrCreateCustomer_(email, name, metadata) {
  const found = stripeCall_('GET', 'customers', { email, limit: 1 });
  if (found.data && found.data.length) return found.data[0].id;
  return stripeCall_('POST', 'customers', { email, name, metadata, preferred_locales: ['ja'] }).id;
}

/**
 * 請求書を作って確定する
 * @param {Object} p { customerId, lines:[{description, amount}], dueUnix, allowKonbini, metadata, idemKey, footer }
 * @return {{ id, hostedUrl, pdfUrl }}
 */
function stripeCreateFinalizedInvoice_(p) {
  const taxRate = prop_('STRIPE_TAX_RATE_ID');
  if (!taxRate) throw new Error('STRIPE_TAX_RATE_ID が未設定です（初期設定のStripe税率作成を実行してください）');

  const types = ['card', 'customer_balance'];
  if (p.allowKonbini) types.push('konbini');

  const inv = stripeCall_('POST', 'invoices', {
    customer: p.customerId,
    collection_method: 'send_invoice',
    due_date: p.dueUnix,
    auto_advance: 'false',
    pending_invoice_items_behavior: 'exclude',
    default_tax_rates: [taxRate],
    payment_settings: {
      payment_method_types: types,
      payment_method_options: {
        customer_balance: { funding_type: 'bank_transfer', bank_transfer: { type: 'jp_bank_transfer' } },
      },
    },
    metadata: p.metadata,
    footer: p.footer,
  }, p.idemKey + '-inv');

  p.lines.forEach((line, i) => {
    stripeCall_('POST', 'invoiceitems', {
      customer: p.customerId,
      invoice: inv.id,
      currency: 'jpy',
      amount: line.amount,
      description: line.description,
    }, `${p.idemKey}-item-${i}`);
  });

  const fin = stripeCall_('POST', `invoices/${inv.id}/finalize`, { auto_advance: 'false' }, p.idemKey + '-fin');
  return { id: fin.id, hostedUrl: fin.hosted_invoice_url, pdfUrl: fin.invoice_pdf };
}

/**
 * 請求書の状態
 * @return {{ status, paidYmd, createdYmd, receiptUrl, methodType, amountPaid, chargeId, paymentIntentId, amountRefunded, outOfBand }}
 */
function stripeInvoiceStatus_(invoiceId) {
  const inv = stripeCall_('GET', `invoices/${invoiceId}`, { 'expand[]': 'charge' });
  const charge = inv.charge && typeof inv.charge === 'object' ? inv.charge : null;
  const paidAt = inv.status_transitions && inv.status_transitions.paid_at;
  return {
    status: inv.status, // draft / open / paid / void / uncollectible
    paidYmd: paidAt ? ymd_(new Date(paidAt * 1000)) : '',
    createdYmd: inv.created ? ymd_(new Date(inv.created * 1000)) : '',
    receiptUrl: (charge && charge.receipt_url) || inv.hosted_invoice_url || '',
    methodType: charge && charge.payment_method_details ? charge.payment_method_details.type : '',
    amountPaid: Number(inv.amount_paid) || 0,
    chargeId: charge ? charge.id : '',
    paymentIntentId: typeof inv.payment_intent === 'string' ? inv.payment_intent : (inv.payment_intent && inv.payment_intent.id) || '',
    amountRefunded: charge ? Number(charge.amount_refunded) || 0 : 0,
    outOfBand: !!inv.paid_out_of_band,
  };
}

/**
 * 返金する（理由は常に「お客様からの申し出」）
 * 銀行振込で払われた分は、Stripeがお客様に口座情報の入力をメールで依頼する
 * @return {{ id, status }}
 */
function stripeCreateRefund_(paymentIntentId, amount, metadata, idemKey) {
  const r = stripeCall_('POST', 'refunds', {
    payment_intent: paymentIntentId, amount, reason: 'requested_by_customer', metadata,
  }, idemKey || undefined);
  return { id: r.id, status: r.status };
}

/** 支払いの領収書URL（返金後は返金の内容も載る） */
function stripeChargeReceiptUrl_(chargeId) {
  return stripeCall_('GET', `charges/${chargeId}`, {}).receipt_url || '';
}

/**
 * 支払い（PaymentIntent）についた返金の一覧（新しい順・最大100件）
 * キャンセルの返金がすでに行われたかを、Stripe側の記録（metadata.kind）で確かめるために使う
 * @return {Array<{ id, amount, status, metadata }>}
 */
function stripeListRefunds_(paymentIntentId) {
  const r = stripeCall_('GET', 'refunds', { payment_intent: paymentIntentId, limit: 100 });
  return (r.data || []).map(x => ({ id: x.id, amount: Number(x.amount) || 0, status: x.status, metadata: x.metadata || {} }));
}

function stripeVoidInvoice_(invoiceId) {
  return stripeCall_('POST', `invoices/${invoiceId}/void`, {});
}

/** Stripe以外で入金済みの請求書を「支払い済み」にする（二重払い防止） */
function stripeMarkPaidOutOfBand_(invoiceId) {
  return stripeCall_('POST', `invoices/${invoiceId}/pay`, { paid_out_of_band: 'true' });
}
