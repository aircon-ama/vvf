/**
 * Config.gs ― 設定値だけを置くファイル（関数なし・他ファイルを参照しない）
 *
 * 【ファイルの依存方向：上から下へ一方通行。下のファイルは上のファイルだけを呼ぶ】
 *   1. Config.gs        設定値
 *   2. Util.gs          日付・金額・文字の整形
 *   3. KintoneApi.gs    kintoneとの通信
 *   4. StripeApi.gs     Stripeとの通信
 *   5. Pricing.gs       料金・キャンペーン計算
 *   6. Seats.gs         開催日程マスタ（154）と申込（155）から残席を計算
 *   7. CalendarSync.gs  開催日程マスタ → Googleカレンダー
 *   8. Mails.gs         メール文面と送信
 *   9. Workflow.gs      ステータスごとの自動処理（請求書・入金確認・各メール・キャンセル）
 *  10. Apply.gs         申込フォームの受付
 *  11. WebApp.gs        画面配信・kintone Webhook の入口
 *  12. Triggers.gs      時間トリガー・初期設定の入口
 *
 * GASは全ファイルが同じ空間に読み込まれ、読み込み順は決まっていない。
 * そのため「関数の外（ファイル直下）で別ファイルの定数を参照する」書き方は禁止。参照は関数の中だけで行う。
 *
 * 秘密情報はコードに書かず「プロジェクトの設定 → スクリプト プロパティ」に保存する：
 *   KINTONE_TOKEN_EVENTS        アプリ154（開催日程マスタ）のAPIトークン（閲覧・編集）
 *   KINTONE_TOKEN_APPLICATIONS  アプリ155（講座管理用）のAPIトークン（閲覧・追加・編集）
 *   STRIPE_SECRET_KEY           テスト中は sk_test_...
 *   STRIPE_TAX_RATE_ID          setupStripeTaxRate を実行すると自動で入る
 *   CALENDAR_ID                 setupCalendar を実行すると自動で入る
 *   PHOTO_FOLDER_ID             setupPhotoFolders を実行すると自動で入る
 *   WEBHOOK_KEY                 setupWebhookKey を実行すると自動で入る
 *   ADMIN_TO                    （任意）運営への通知先を一時的に変えたいときだけ。テスト中は宮良さんのアドレスを入れる
 */

const APP = {
  KINTONE_DOMAIN: 'nisshosetsubi.cybozu.com',
  APP_EVENTS: 154,          // 開催日程マスタ（宮良テスト）
  APP_APPLICATIONS: 155,    // 講座管理用（宮良テスト）

  SENDER_NAME: 'エアコンマートアカデミー',
  REPLY_TO: 'a_m_academy@nissho-sk.co.jp',
  ADMIN_TO: 'a_m_academy@nissho-sk.co.jp', // 運営への通知先（本番）。スクリプトプロパティ ADMIN_TO があればそちらを優先（テスト中は宮良さん）
  SENDER_ADDRESS: 'airconmartacademy@gmail.com', // お客様へのメールの送信元（完了画面の「迷惑メールフォルダ」の案内に表示するだけ）
  CONTACT_TEL: '0120-711-997',
  SITE_URL: 'https://aircon-ama.com/',                    // 取付講習HP
  CLEANING_SITE_URL: 'https://cleaning.aircon-ama.com/',   // 洗浄講習HP
  ACADEMY_URL: 'https://aircon-ama.com/academy',           // アカデミー紹介ページ（受講御礼メールに載せる）
  RULES_URL: 'https://aircon-ama.com/rules',
  // 法人（4名以上）のお問い合わせ先。講習の系統（取付／洗浄）ごと
  CORP_CONTACT_URL: { install: 'https://aircon-ama.com/contact', cleaning: 'https://cleaning.aircon-ama.com/contact/' },
  CORP_MIN_HEADCOUNT: 4,       // この人数以上を選んだら、法人プランのお問い合わせを案内する（申込自体はできる）
  MAX_APPLY_PER_EMAIL_PER_DAY: 2, // 同じメールアドレスからの申込は1日この件数まで（いたずら対策）
  CALENDAR_NAME: 'AMA講習日程（テスト）', // setupCalendar で作るカレンダーの名前（本番切り替え時に「AMA講習日程」へ）
  FORM_URL: '',                // HPの申込ページのURL（空ならこのWebアプリのURL）。受講御礼メールのプラス1日練習パック案内に使う

  AUTO_INVOICE: true,          // ホームページからの申込は、申込受付の後の見回り（10分以内）で請求書を自動で送る。止めるときはスクリプトプロパティ AUTO_INVOICE に off
  WEB_APPLICATION: 'ホームページ（ダイレクト申込）', // フォームからの申込の「申込方法」。これ以外（電話などの手入力）は請求書を人が送る
  PAY_DAYS: 7,                 // 支払期限：請求書を送った日から7日（ただし講習開始日の前日まで）
  KONBINI_WITHIN_DAYS: 3,      // 講習開始日の3日前からコンビニ払いを追加（それまではカード・銀行振込のみ）
  WEEK_BEFORE_DAYS: 7,         // 1週間前メール：開始日の7日前
  WEEK_BEFORE_HOUR: 10,        //   …の10:00以降
  THANKS_HOUR: 16,             // 受講御礼メール：最終日の16:00以降
  MAX_HEADCOUNT: 10,           // フォームで選べる最大人数
  APPLY_CLOSE_DAYS_BEFORE: 0,  // 開始日の何日前まで申込可能か（0＝前日まで）

  STRIPE_API_VERSION: '2024-06-20',
  SCHEDULE_CACHE_SECONDS: 120,
  PHOTO_CACHE_SECONDS: 600,
};

/**
 * 会場（kintoneの選択肢 → お客様向けの表記と住所）
 *   signName  … メール署名での表記
 *   reviewUrl … Googleマップのレビューページ（受講御礼メールで、受講した会場の分だけ載せる。空なら載せない）
 */
const VENUES = {
  '大阪校': {
    label: '大阪松原校', signName: '大阪松原校',
    address: '大阪府松原市阿保2丁目122-4 日昌ビル5F',
    mapUrl: 'https://www.google.com/maps/place/%E3%82%A8%E3%82%A2%E3%82%B3%E3%83%B3%E3%83%9E%E3%83%BC%E3%83%88%E3%82%A2%E3%82%AB%E3%83%87%E3%83%9F%E3%83%BC%E5%A4%A7%E9%98%AA%E6%A0%A1/@34.5836837,135.5540732,3a,75y,266.27h,90t/data=!3m7!1e1!3m5!1sPS0bjZIM2zRQeHw7-pi36w!2e0!6shttps:%2F%2Fstreetviewpixels-pa.googleapis.com%2Fv1%2Fthumbnail%3Fcb_client%3Dmaps_sv.tactile%26w%3D900%26h%3D600%26pitch%3D0%26panoid%3DPS0bjZIM2zRQeHw7-pi36w%26yaw%3D266.26776!7i16384!8i8192!4m7!3m6!1s0x6000d9a6d1244bd3:0x8d57e64827e12f9a!8m2!3d34.5836771!4d135.5539387!10e5!16s%2Fg%2F11ys9flvhv?entry=ttu&g_ep=EgoyMDI2MDUxMC4wIKXMDSoASAFQAw%3D%3D',
    reviewName: 'エアコンマートアカデミー大阪校 Googleマップレビューページ',
    reviewUrl: 'https://maps.app.goo.gl/A6YAUME9equvNGn1A',
  },
  '埼玉校': {
    label: 'さいたま大宮校', signName: '埼玉大宮校',
    address: '埼玉県さいたま市大宮区浅間町1丁目131-1',
    mapUrl: 'https://www.google.com/maps/place/%E3%82%A8%E3%82%A2%E3%82%B3%E3%83%B3%E3%83%9E%E3%83%BC%E3%83%88%E3%82%A2%E3%82%AB%E3%83%87%E3%83%9F%E3%83%BC%E5%9F%BC%E7%8E%89%E5%A4%A7%E5%AE%AE%E6%A0%A1/data=!4m2!3m1!1s0x0:0xb301bf385900c4ca?sa=X&ved=1t:2428&ictx=111',
    reviewName: 'エアコンマートアカデミー埼玉校 Googleマップレビューページ',
    reviewUrl: 'https://maps.app.goo.gl/ArUwP7QEZyei2mkdA',
  },
};
const VENUE_ORDER = ['大阪校', '埼玉校'];
const SIGNATURE_VENUE_ORDER = ['埼玉校', '大阪校'];   // 署名に住所を載せる順

/**
 * コース（一般募集。申込フォームに出るもの）
 *   courseType       … kintone（154・155）の「講習種別」と一致させる。コースの判定はこれだけで行う
 *   name / plan      … メールなどに出す名前と、標準の日数（kintoneの「プラン」）。表示は「name（N日間）」になる
 *   prefix           … 管理番号の頭文字（SC-00000001 など）
 *   campaign         … 申込日で判定（applyFrom 空欄＝公開した瞬間から／applyUntil 空欄＝終了日なし）
 *   guideUrl         … 当日案内のURL（開催日程マスタの「当日案内URL」が空のときに使う）
 *   surveyUrl        … 受講前アンケート
 *   videoUrl         … 受講者限定動画（受講御礼メールに載せる）
 *   videoTitle       … 受講御礼メールの動画の見出し
 *   needsPlan        … true のコースは、参加区分（A/B/C枠）を選ぶ（プラス1日練習パック）
 *   description      … フォームの「詳細」に出す説明（自由に書き換え可）
 *
 *   ※ コースの判定は必ずこのキー（'プラス1日練習パック' など）や needsPlan で行い、
 *     表示名（label）では判定しない。表示名を変えてもプログラムに影響が出ないようにするため。
 */
const COURSES = {
  '取付講習': {
    label: 'エアコン取付講習（2日間）', name: 'エアコン取付講習', courseType: 'エアコン取付講習', plan: '2日', prefix: 'SC',
    listPrice: 79800, listLabel: '定価',
    campaign: {
      discount: 10000, applyFrom: '', applyUntil: '2027-06-30',
      text: '2027年6月30日（水）までのお申込みで、定価79,800円（税抜）から10,000円OFF',
    },
    description: 'ルームエアコンの取付を、2日間の座学と実技で学ぶ講習です。',
    guideUrl: '', surveyUrl: '',
    videoTitle: 'エアコン取付動画', videoUrl: 'https://youtu.be/B4I4L8ddTqk',
  },
  '家庭用洗浄講習': {
    label: '家庭用エアコン洗浄講習（1日間）', name: '家庭用エアコン洗浄講習', courseType: 'エアコン洗浄講習（家庭用）', plan: '1日', prefix: 'XC',
    listPrice: 59800, listLabel: '定価',
    description: '家庭用エアコンの分解洗浄を、1日で学ぶ講習です。',
    guideUrl: '', surveyUrl: '',
    videoTitle: '家庭用エアコン洗浄動画', videoUrl: 'https://youtu.be/5mWtdJrctA0',
  },
  '業務用洗浄講習': {
    label: '業務用エアコン洗浄講習（1日間）', name: '業務用エアコン洗浄講習', courseType: 'エアコン洗浄講習（業務用）', plan: '1日', prefix: 'XC',
    listPrice: 64800, listLabel: '定価',
    description: '業務用エアコンの洗浄を、1日で学ぶ講習です。',
    guideUrl: '', surveyUrl: '',
    videoTitle: '業務用エアコン洗浄動画（天カセ）', videoUrl: 'https://youtu.be/3LzzAQEElHI',
  },
  'プラス1日練習パック': {
    label: 'プラス1日練習パック（1日間）', name: 'プラス1日練習パック', courseType: 'プラス1日練習パック', plan: '1日', prefix: 'GD',
    listPrice: 14800, listLabel: '定価', needsPlan: true,
    description: '受講を終えた方が、もう1日じっくり実技を練習できるパックです。お弁当の無料配布はありません。',
    guideUrl: '', surveyUrl: '', videoTitle: '', videoUrl: '',
  },
};
const COURSE_ORDER = ['取付講習', '家庭用洗浄講習', '業務用洗浄講習', 'プラス1日練習パック'];

/**
 * 講習の系統（取付／洗浄）ごとの規約。申込フォームの同意チェックの横に表示する
 * 系統の決め方：取付講習＝取付、家庭用・業務用洗浄＝洗浄、練習パックはA枠＝取付・B/C枠＝洗浄（練習パックは ALUMNI_PLANS の line を使う）
 */
const RULES = {
  install: { title: '取付講習', links: [
    { label: '利用規約', url: 'https://aircon-ama.com/rules' },
    { label: '特定商取引法に基づく表記', url: 'https://aircon-ama.com/trade' },
  ] },
  cleaning: { title: '洗浄講習', links: [
    { label: '利用規約', url: 'https://cleaning.aircon-ama.com/agreement/' },
  ] },
};
/** コース → 系統（練習パックは参加区分で決まるので null） */
const COURSE_LINE = { '取付講習': 'install', '家庭用洗浄講習': 'cleaning', '業務用洗浄講習': 'cleaning', 'プラス1日練習パック': null };

/**
 * 法人団体の申込（自動化の対象外。kintoneで手入力・手作業で運用する）
 *   155「講習種別」がこの値のレコードは、自動処理（メール・請求書・残席・返金）を一切行わない
 *   154「受付区分」が法人団体の開催回は、申込フォームに出さず、残席も数えない（カレンダーには【法人】として出す）
 */
const CORPORATE_COURSE_TYPE = '法人団体申し込み';
const RECEPTION = { GENERAL: '一般募集', CORPORATE: '法人団体' };

/** kintone「プラン」の選択肢。「それ以上」のときは「日数（それ以上の場合）」に数字を入れる */
const PLAN_MORE = 'それ以上';

/**
 * プラス1日練習パックの参加区分（label は kintone の選択肢と完全一致させる。並び順＝フォームの表示順）
 * seat … 席の数え方（コースに付いたルールなので、枠の記号を入れ替えてもここは変えない）
 *   'separate'      … 共通の定員とは別の席（154「取付の別枠」alumni_toritsuke_cap）
 *   'shared'        … 共通の定員（154「定員」capacity）を使う
 *   'sharedLimited' … 共通の定員を使い、さらに上限あり（154「業務用の上限」alumni_gyomu_max）
 */
const ALUMNI_PLANS = [
  { code: 'A', label: 'A枠（取付）', note: '取付講習を修了（予定含む）', seat: 'separate', line: 'install' },
  { code: 'B', label: 'B枠（家庭用）', note: '家庭用洗浄講習を修了（予定含む）', seat: 'shared', line: 'cleaning' },
  { code: 'C', label: 'C枠（業務用）', note: '業務用洗浄講習を修了（予定含む）', seat: 'sharedLimited', line: 'cleaning' },
];

/** 受講御礼メールに載せるプラス1日練習パックの案内（練習パック以外の受講者向け） */
const PRACTICE_PACK_GUIDE =
  '受講を終えた方は「プラス1日練習パック」（1日・14,800円（税抜））で、もう1日じっくり実技を練習できます。\n' +
  '日程とお申込みは、下のフォームからどうぞ（お弁当の無料配布はありません）。';

/*
 * ここから下のメール用の文章では、次の書き方で強調できる（Mails.gs が変換する）
 *   **太字**　==黄色マーカー==　__下線__　[表示する文字](URL)
 */

/** 受講御礼メールの動画の後に添える文章 */
const VIDEO_NOTE =
  '==本限定動画と教科書の内容は同じものでございます。==\n' +
  '動画を見ながら、教科書で要点のご確認をしていただけると幸いです。\n\n' +
  '**よろしければチャンネル登録お願いします。**';

/** 受講御礼メールのアカデミー紹介（ACADEMY_URL と一緒に載せる） */
const ACADEMY_INTRO =
  'エアコンマートアカデミーでは、エアコン取付講習・エアコン洗浄講習のほかにも、\n' +
  '運営会社の日昌設備工業とともに、エアコンの販売・設置・買取などさまざまな取り組みを行っております。\n' +
  '__ほかの講習や取り組みも、ぜひ一度ご覧ください。__';

/** 受講御礼メールの結び（今後の情報発信） */
const THANKS_FOLLOWUP = '重ねて、今後の受講生への情報発信がありました際には\n追ってご連絡させていただければと思います。';

/** 受講御礼メールの追伸（レビューのお願い。リンクは受講した会場の分だけ付ける） */
const REVIEW_PS =
  'PS\n' +
  'もしよろしければ、**講習のご感想をレビューとしてお寄せいただけますと大変励みになります。**\n' +
  '今後の講習改善にも活かしてまいりますので、ご協力いただけましたら幸いです。\n' +
  '※レビューは良い面、悪い面含めて、本音で記載いただいて構いません。';

/** アプリ155のステータス・アクション名（kintoneのプロセス管理と完全一致） */
const ST = { APPLIED: '申込受付', WAIT: '入金待ち', REISSUE: '請求書再発行中', PAID: '入金済', DONE: '受講済', CANCEL: 'キャンセル' };
const ACTION = {
  INVOICE: '請求書を送る', PAID: '入金を確認した',
  DONE: '受講が完了した',     // GAS専用。kintone側の表示条件を「自動メール 送信済み に 受講御礼 を含む」にして、人の画面には出さない
  REISSUE: '請求書を再発行する', REISSUE_DONE: '再発行を完了（自動）',
  CHANGE: '日程を変更する',   // 申込受付・入金待ち・入金済で押せる（ステータスは変わらない。「日程変更先」を見て処理する）
  REDUCE: '人数を減らす',     // 同上（「減らす人数」を見て処理する）
};
/** キャンセルのボタン名（今のステータスごと）。「同じ申込すべて」のとき、ほかの講習もこれで止める */
const CANCEL_ACTION_BY_STATUS = {
  '申込受付': 'キャンセルにする（請求前）', '入金待ち': 'キャンセルにする', '請求書再発行中': 'キャンセルにする（再発行中）', '入金済': 'キャンセルにする（入金後）',
};
/** 155「キャンセル範囲」の選択肢 */
const CANCEL_SCOPE = { ONE: 'この講習のみ', ALL: '同じ申込すべて' };
/** 「実行確認」チェックボックスの値（キャンセル・取り消し・人数を減らすの押し間違い防止） */
const ACTION_CONFIRM = '実行する';

/** 「自動メール 送信済み」チェックボックスの選択肢 */
const MAIL = {
  APPLIED: '申込受付', INVOICE: '請求書送付', PAID: '入金確認', WEEK: '1週間前', THANKS: '受講御礼', CANCEL: 'キャンセル完了',
  OVERDUE_REISSUE: '期限切れ再発行', OVERDUE_NOTICE: '期限切れ（担当者確認）',
};

/** アプリ155のフィールドコード */
const F = {
  no: 'management_no', groupId: 'group_id', status: 'ステータス', eventKey: 'event_key',
  courseType: 'course_type', plan: 'plan', planDays: 'plan_days', venue: 'venue', start: 'date_01', end: 'date_02',
  newEventKey: 'new_event_key', cancelScope: 'cancel_scope', refundId: 'stripe_refund_id', reduceCount: 'reduce_count', actionConfirm: 'action_confirm',
  people: 'people', listPrice: 'list_price', discount: 'discount', allPrice: 'all_price', alumniPlan: 'alumni_plan',
  name: 'name', kana: 'name_furigana', company: 'company', mail: 'mail', tel: 'tel_01',
  postCode: 'post_code', pref: 'prefectures', addressee: 'addressee',
  street: 'address',                  // 以降住所（都道府県より後）。kintone の invoice_address は「〒＋郵便番号＋都道府県＋address」の計算式なので、ここに書かないと住所が抜ける
  invoiceAddress: 'invoice_address',  // kintone側の自動計算（GASからの書き込みは計算結果で上書きされる）。読むだけ
  payment: 'payment', application: 'application', receipt: 'receipt',
  invoiceHonorific: 'invoice_honorifics', receiptHonorific: 'receipt_honorific',
  note: 'customer_note', token: 'submission_token',
  stripeInvoiceId: 'stripe_invoice_id', invoiceUrl: 'credit_link', receiptUrl: 'receipt_url',
  dueDate: 'payment__deadline', depositDate: 'deposit_date',
  refund: 'refund_amount', cancelText: 'cancel_mail_text',
  mailSent: 'mail_sent', mailLog: 'mail_log', error: 'process_error',
};

/** アプリ154のフィールドコード */
const E = {
  label: 'event_label', venue: 'venue', courseType: 'course_type', plan: 'plan', planDays: 'plan_days', reception: 'reception_type',
  start: 'start_date', end: 'end_date', capacity: 'capacity', booked: 'booked',
  limitMax: 'alumni_gyomu_max', separateCap: 'alumni_toritsuke_cap', accept: 'accept_status',
  calendarId: 'calendar_event_id', guideUrl: 'guide_url',
};
