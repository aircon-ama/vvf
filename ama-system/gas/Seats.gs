/**
 * Seats.gs ― 開催日程マスタ（154）と申込（155）から、開催回ごとの申込人数・残席を計算する
 * 参照：Config / Util / KintoneApi
 *
 * プラス1日練習パック（COURSES の needsPlan: true）の席の数え方は ALUMNI_PLANS の seat で決まる
 *   （共通の定員 capacity ／ その中の上限 limitMax ／ 別枠 separateCap）
 */

/** 開催日程マスタの1件 → 扱いやすい形 */
function toEvent_(r) {
  return {
    id: val_(r, '$id'),
    label: val_(r, E.label),
    venue: val_(r, E.venue),
    courseType: val_(r, E.courseType),
    plan: val_(r, E.plan),
    planDays: val_(r, E.planDays),
    corporate: val_(r, E.reception) === RECEPTION.CORPORATE,
    courseKey: val_(r, E.reception) === RECEPTION.CORPORATE ? '' : courseKeyOf_(val_(r, E.courseType)),
    start: val_(r, E.start),
    end: val_(r, E.end) || val_(r, E.start),
    capacity: Number(val_(r, E.capacity)) || 0,
    limitMax: Number(val_(r, E.limitMax)) || 0,
    separateCap: Number(val_(r, E.separateCap)) || 0,
    accept: val_(r, E.accept),
    booked: Number(val_(r, E.booked)) || 0,
    calendarEventId: val_(r, E.calendarId),
    guideUrl: val_(r, E.guideUrl),
  };
}

/** 開催回 → 155に書き込む会場・日程・種別・プラン（申込受付・日程変更で使う） */
function eventFields_(ev) {
  return {
    [F.venue]: ev.venue, [F.start]: ev.start, [F.end]: ev.end,
    [F.courseType]: ev.courseType, [F.plan]: ev.plan, [F.planDays]: ev.planDays || '',
  };
}

/** 開催日程マスタを取得（fromYmd 以降に終わる回） */
function loadEvents_(fromYmd) {
  const q = `${E.end} >= "${fromYmd}" order by ${E.start} asc`;
  return kGetRecords_(APP.APP_EVENTS, q).map(toEvent_);
}

function loadEventByLabel_(label) {
  const recs = kGetRecords_(APP.APP_EVENTS, `${E.label} = "${String(label).replace(/"/g, '\\"')}"`);
  return recs.length ? toEvent_(recs[0]) : null;
}

/** 区分ごとの人数0の入れ物 → { total: 0, A: 0, B: 0, C: 0 } */
function emptyCounts_() {
  const c = { total: 0 };
  ALUMNI_PLANS.forEach(p => { c[p.code] = 0; });
  return c;
}

/** 有効な申込（キャンセル以外）を開催回ごとに集計 → { label: { total, A, B, C } } */
function countBookings_(fromYmd) {
  const q = `${F.status} not in ("${ST.CANCEL}") and ${F.end} >= "${fromYmd}"`;
  const recs = kGetRecords_(APP.APP_APPLICATIONS, q, [F.eventKey, F.people, F.alumniPlan]);
  const map = {};
  recs.forEach(r => {
    const key = val_(r, F.eventKey);
    if (!key) return;
    const n = Math.max(1, parseInt(val_(r, F.people), 10) || 1);
    const m = map[key] || (map[key] = emptyCounts_());
    m.total += n;
    const plan = ALUMNI_PLANS.find(p => p.label === val_(r, F.alumniPlan));
    if (plan) m[plan.code] += n;
  });
  return map;
}

/** 1回分の残席 */
function seatInfo_(ev, counts) {
  const c = counts || emptyCounts_();
  if (ev.corporate) {
    return { booked: c.total, remaining: 0, byPlan: null, counts: c, badge: `（法人団体・${c.total}名）` };
  }
  if (COURSES[ev.courseKey] && COURSES[ev.courseKey].needsPlan) {
    const shared = ALUMNI_PLANS.filter(p => p.seat !== 'separate');
    const separate = ALUMNI_PLANS.filter(p => p.seat === 'separate');
    const sharedUsed = shared.reduce((s, p) => s + c[p.code], 0);
    const sharedLeft = Math.max(0, ev.capacity - sharedUsed);
    const byPlan = {};
    ALUMNI_PLANS.forEach(p => {
      if (p.seat === 'separate') byPlan[p.code] = Math.max(0, ev.separateCap - c[p.code]);
      else if (p.seat === 'sharedLimited') byPlan[p.code] = Math.max(0, Math.min(sharedLeft, ev.limitMax - c[p.code]));
      else byPlan[p.code] = sharedLeft;
    });
    const perPlan = ALUMNI_PLANS.map(p => `${p.code}:${c[p.code]}`).join('/');
    const sepText = separate.map(p => `・${p.code}枠残${byPlan[p.code]}`).join('');
    return { booked: sharedUsed, remaining: Math.max(...ALUMNI_PLANS.map(p => byPlan[p.code])), byPlan, counts: c,
      badge: `（${sharedUsed}/${ev.capacity}名・${perPlan}${sepText}）` };
  }
  const left = Math.max(0, ev.capacity - c.total);
  return { booked: c.total, remaining: left, byPlan: null, counts: c,
    badge: left > 0 ? `（${c.total}/${ev.capacity}名・残${left}）` : `（${c.total}/${ev.capacity}名・満席）` };
}

/** 開催回ごとの残席一覧 [{ event, seat }] */
function seatTable_(fromYmd) {
  const events = loadEvents_(fromYmd);
  const counts = countBookings_(fromYmd);
  return events.map(ev => ({ event: ev, seat: seatInfo_(ev, counts[ev.label]) }));
}

/** 開催日程マスタの「有効申込人数」を最新にする（変わったものだけ） */
function writeBookedToEvents_(rows) {
  const updates = rows
    .filter(r => r.event.booked !== r.seat.booked)
    .map(r => ({ id: r.event.id, record: toKintone_({ [E.booked]: r.seat.booked }) }));
  if (updates.length) kUpdateRecords_(APP.APP_EVENTS, updates);
}
