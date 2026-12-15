/**
 * Pricing.gs ― 料金とキャンペーンの計算（通信しない。Config / Util を参照）
 * フォーム側（FormPage.html）の discountFor と同じルール
 */

/** その申込日にキャンペーン中か */
function campaignActive_(courseKey, applyYmd) {
  const c = COURSES[courseKey] && COURSES[courseKey].campaign;
  if (!c || !(c.discount > 0)) return false;
  if (c.applyFrom && applyYmd < c.applyFrom) return false;
  if (c.applyUntil && applyYmd > c.applyUntil) return false;
  return true;
}

/** 1名あたりの割引額 */
function discountPerPerson_(courseKey, applyYmd) {
  return campaignActive_(courseKey, applyYmd) ? COURSES[courseKey].campaign.discount : 0;
}

/**
 * 申込1コース分の金額
 * @return {{ listPrice, discountTotal, exTax, tax, incTax }}
 */
function priceOf_(listPrice, people, discountTotal) {
  const exTax = Number(listPrice) * Number(people) - Number(discountTotal || 0);
  const incTax = withTax_(exTax);
  return { listPrice: Number(listPrice), discountTotal: Number(discountTotal || 0), exTax, tax: incTax - exTax, incTax };
}
