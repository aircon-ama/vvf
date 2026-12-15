/**
 * CalendarSync.gs ― 開催日程マスタ（154）→ Googleカレンダー（一方通行）
 * 参照：Config / Util / KintoneApi / Seats
 *
 * 社内向けに、短い文字で3種類の予定を作る（スマホで開かずに読めるように）
 *   ① 講習の予定（終日）  例：大阪：取付(家庭用)　　色＝会場ごと
 *   ② 申込人数の予定（終日・同じ期間） 例：申込5名　キャンセルが出れば減る　色＝オレンジ
 *   ③ 事前準備（時間指定 14:00〜18:00）講習が続く期間の初日の前日　例：埼玉：事前準備
 *
 * このプログラムが作った予定は、説明欄の1行目（開催回：／人数：／準備：）で見分ける。
 * 宮良さんが手で入れる予定（講師名・法人団体など）は説明欄にこの印がないので、一切触らない。
 * タイトルは毎回マスタから作り直す。マスタから消えた開催回の予定は、1時間ごとの全件更新のときに消す。
 */

const CALENDAR_MARK = '開催回：';     // ① 講習
const CALENDAR_MARK_COUNT = '人数：'; // ② 申込人数
const CALENDAR_MARK_PREP = '準備：';  // ③ 事前準備
const CAL_SHORT_COURSE = {
  '取付講習': '取付(家庭用)',
  '家庭用洗浄講習': '洗浄(家庭用)',
  '業務用洗浄講習': '洗浄(業務用)',
  'プラス1日練習パック': '練習パック',
};
const CAL_COLOR = {           // Googleカレンダーの色番号
  '大阪校': '10',             // バジル（緑）
  '埼玉校': '7',              // ピーコック（青）
  count: '6',                 // ミカン（オレンジ）
  prep: '8',                  // グラファイト（灰）
  stopped: '8',               // 中止
};
const PREP_HOURS = { from: '14:00', to: '18:00' };
const CAL_CREATE_MAX = 15;        // 1回の更新で新しく作る予定の上限
const CAL_CREATE_WAIT_MS = 1500;   // 作るたびに少し待つ

/** 社内向けの短い会場名（大阪校 → 大阪） */
function venueShort_(venue) {
  return String(venue || '').replace(/校$/, '');
}

function eventTitle_(ev) {
  const course = CAL_SHORT_COURSE[ev.courseKey || courseKeyOf_(ev.courseType)] || ev.courseType || '';
  const head = (ev.accept === '中止' ? '【中止】' : '') + (ev.corporate ? '【法人】' : '');
  return `${head}${venueShort_(ev.venue)}：${course}`;
}

function countTitle_(seat) {
  return `申込${seat.counts.total}名${seat.remaining <= 0 ? '（満席）' : ''}`;
}

/**
 * 残席を計算して、マスタの人数とカレンダーを更新する
 * @param {string[]|null} onlyLabels 指定した開催回だけ更新（null なら全部）
 */
function refreshSchedule_(onlyLabels) {
  const rows = seatTable_(addDaysYmd_(todayYmd_(), -3));
  const targets = onlyLabels ? rows.filter(r => onlyLabels.indexOf(r.event.label) !== -1) : rows;
  writeBookedToEvents_(targets);
  syncCalendar_(targets, !onlyLabels);
  return rows;
}

/** 欲しい予定の一覧 { key（説明欄1行目）: { title, color, allDay, start, end, description } } */
function desiredCalendarItems_(rows, withPrep) {
  const want = {};
  rows.forEach(({ event: ev, seat }) => {
    const start = new Date(`${ev.start}T00:00:00+09:00`);
    const end = new Date(`${addDaysYmd_(ev.end || ev.start, 1)}T00:00:00+09:00`);
    const stopped = ev.accept === '中止';
    const kintone = `kintone：${recordUrl_(APP.APP_EVENTS, ev.id)}`;
    want[CALENDAR_MARK + ev.label] = {
      title: eventTitle_(ev), color: stopped ? CAL_COLOR.stopped : (CAL_COLOR[ev.venue] || CAL_COLOR.prep),
      allDay: true, start, end, description: `${CALENDAR_MARK}${ev.label}\n定員：${ev.capacity}名\n${kintone}`,
    };
    if (!stopped && !ev.corporate) {   // 法人団体の人数は宮良さんが手で書く
      want[CALENDAR_MARK_COUNT + ev.label] = {
        title: countTitle_(seat), color: CAL_COLOR.count,
        allDay: true, start, end, description: `${CALENDAR_MARK_COUNT}${ev.label}\n${kintone}`,
      };
    }
  });
  if (withPrep) prepItems_(rows).forEach(p => { want[p.key] = p; });
  return want;
}

/** 会場ごとに、講習が続く期間（前の講習の翌日までに次が始まる）の初日の前日に事前準備を入れる */
function prepItems_(rows) {
  const byVenue = {};
  rows.forEach(({ event: ev }) => {
    if (ev.accept === '中止') return;
    (byVenue[ev.venue] = byVenue[ev.venue] || []).push(ev);
  });
  const items = [];
  Object.keys(byVenue).forEach(venue => {
    const evs = byVenue[venue].slice().sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    let blockEnd = '';
    evs.forEach(ev => {
      const end = ev.end || ev.start;
      if (blockEnd && ev.start <= addDaysYmd_(blockEnd, 1)) {   // 前の講習の続き
        if (end > blockEnd) blockEnd = end;
        return;
      }
      blockEnd = end;
      const day = addDaysYmd_(ev.start, -1);
      if (day < addDaysYmd_(todayYmd_(), -3)) return;     // 過ぎた分は作らない（読み込み範囲の外）
      items.push({
        key: `${CALENDAR_MARK_PREP}${venue}｜${day}`,
        title: `${venueShort_(venue)}：事前準備`, color: CAL_COLOR.prep, allDay: false,
        start: new Date(`${day}T${PREP_HOURS.from}:00+09:00`), end: new Date(`${day}T${PREP_HOURS.to}:00+09:00`),
        description: `${CALENDAR_MARK_PREP}${venue}｜${day}`,
      });
    });
  });
  return items;
}

function calendarKey_(e) {
  const first = String(e.getDescription() || '').split('\n')[0];
  return [CALENDAR_MARK, CALENDAR_MARK_COUNT, CALENDAR_MARK_PREP].some(m => first.indexOf(m) === 0) ? first : '';
}

/**
 * @param rows 更新する開催回
 * @param full true（1時間ごとの全件更新）なら事前準備も作り直し、いらなくなった予定を消す
 */
function syncCalendar_(rows, full) {
  const calId = prop_('CALENDAR_ID');
  if (!calId || !rows.length && !full) return;
  const cal = CalendarApp.getCalendarById(calId);
  if (!cal) throw new Error('Googleカレンダーが見つかりません：' + calId);

  const want = desiredCalendarItems_(rows, full);
  // 今ある予定（このプログラムが作ったものだけ）を、説明欄1行目で引けるようにする
  const from = new Date(`${addDaysYmd_(todayYmd_(), -4)}T00:00:00+09:00`);
  const lastEnd = rows.reduce((m, r) => ((r.event.end || r.event.start) > m ? (r.event.end || r.event.start) : m), todayYmd_());
  const to = new Date(`${addDaysYmd_(full ? addDaysYmd_(todayYmd_(), 1100) : lastEnd, 2)}T00:00:00+09:00`);
  const have = {};
  cal.getEvents(from, to).forEach(e => {
    const key = calendarKey_(e);
    if (!key) return;                                   // 手で入れた予定は触らない
    if (have[key]) { e.deleteEvent(); return; }         // 同じ予定が2つあれば1つにする
    have[key] = e;
  });

  // Googleカレンダーは短時間にたくさん作ると止められるので、1回に作るのは少しずつ（残りは次の更新で作る）
  let created = 0;
  let stopCreating = false;
  Object.keys(want).forEach(key => {
    const w = want[key];
    let e = have[key];
    if (!e) {
      if (stopCreating || created >= CAL_CREATE_MAX) return;
      try {
        e = w.allDay
          ? cal.createAllDayEvent(w.title, w.start, w.end, { description: w.description })
          : cal.createEvent(w.title, w.start, w.end, { description: w.description });
        e.setColor(w.color);
        created++;
        Utilities.sleep(CAL_CREATE_WAIT_MS);
      } catch (err) {
        stopCreating = true;   // 作りすぎで止められた → 残りは次の更新で
        console.warn('カレンダーの予定作成を次回に回します', key, err);
      }
      return;
    }
    if (e.getTitle() !== w.title) e.setTitle(w.title);
    if (String(e.getColor() || '') !== w.color) e.setColor(w.color);
    if (w.allDay) {
      if (!e.isAllDayEvent() || e.getAllDayStartDate().getTime() !== w.start.getTime() ||
          e.getAllDayEndDate().getTime() !== w.end.getTime()) e.setAllDayDates(w.start, w.end);
    } else if (e.getStartTime().getTime() !== w.start.getTime() || e.getEndTime().getTime() !== w.end.getTime()) {
      e.setTime(w.start, w.end);
    }
    if (e.getDescription() !== w.description) e.setDescription(w.description);
  });

  // 全件更新のときだけ、マスタにない開催回の予定・いらなくなった事前準備を消す
  if (full) {
    Object.keys(have).forEach(key => {
      if (want[key]) return;
      const e = have[key];
      const startedAt = e.isAllDayEvent() ? e.getAllDayStartDate() : e.getStartTime();
      if (startedAt < new Date(`${addDaysYmd_(todayYmd_(), -3)}T00:00:00+09:00`)) return; // 読み込み範囲より前は触らない
      e.deleteEvent();
    });
  }
}
