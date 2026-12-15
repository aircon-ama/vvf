// scen12：2026/12/15 請求書の自動送信（v22）
// ホームページからの申込 → 次の見回り（10分以内）で請求書を自動送信。手入力の申込は送らずに担当者へ通知。AUTO_INVOICE＝off で止まる
const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const tick=()=>{NOW=new RealDate(NOW.getTime()+600e3);run('everyTenMinutes({triggerUid:"trig-real"})');drainWebhooks();};
const lastId=()=>V(kt[155][kt[155].length-1],'$id');
let ok=true;const check=(name,cond,info)=>{console.log((cond?'OK  ':'NG  ')+name+(info?'  '+info:''));if(!cond)ok=false;};
const base=(tok,email,items)=>({submissionToken:tok,courseItems:items,companyName:'テストテスト株式会社',name:'テスト テスト',kana:'テスト テスト',email,phone:'09012345678',prefecture:'大阪府',postalCode:'5800043',streetAddress:'松原市阿保2-122-4',paymentMethod:'銀行振込',agreeTerms:true});
const invoicesFor=ids=>Object.values(stripe.inv).filter(i=>ids.some(id=>i.items.some(x=>x[0].indexOf(V(R(id),'management_no'))!==-1)));
const mailsTo=(to,re)=>mails.filter(m=>m.to===to&&re.test(m.s));

// A) ホームページからの申込（2講習）→ 見回りで1枚の請求書を自動送信
ctx.submitApplication(base('tok-auto0001','auto1@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:3},{course:'プラス1日練習パック',eventLabel:L(1),headcount:3,alumniPlan:'B枠（家庭用）'}]));
const a2=Number(lastId()),a1=a2-1;
check('A 申込直後はまだ申込受付・請求書なし',V(R(a1),'ステータス')==='申込受付'&&!V(R(a1),'stripe_invoice_id'));
tick();
check('A 見回り後は2件とも入金待ち',V(R(a1),'ステータス')==='入金待ち'&&V(R(a2),'ステータス')==='入金待ち',V(R(a1),'ステータス')+'/'+V(R(a2),'ステータス'));
check('A 2件で同じ請求書1枚',V(R(a1),'stripe_invoice_id')&&V(R(a1),'stripe_invoice_id')===V(R(a2),'stripe_invoice_id')&&invoicesFor([a1,a2]).length===1);
check('A 請求書の金額が2講習分',invoicesFor([a1,a2])[0]&&invoicesFor([a1,a2])[0].items.length===2);
check('A 請求書メールは1通',mailsTo('auto1@example.com',/請求書/).length===1,String(mailsTo('auto1@example.com',/請求書/).length));
check('A 申込受付メールは「10分ほどで請求書」の文言',mailsTo('auto1@example.com',/受付完了/).some(m=>m.b.indexOf('このあと10分ほどで')!==-1&&m.b.indexOf('担当者が内容を確認')===-1));
check('A 申込受付メールは1通のまま',mailsTo('auto1@example.com',/受付完了/).length===1);
check('A 送信済みに請求書送付',(R(a1).mail_sent.value||[]).includes('請求書送付')&&(R(a2).mail_sent.value||[]).includes('請求書送付'));
check('A エラーなし',!V(R(a1),'process_error')&&!V(R(a2),'process_error'));
tick();tick();
check('A 見回りを重ねても請求書は増えない',invoicesFor([a1,a2]).length===1&&mailsTo('auto1@example.com',/請求書/).length===1);

// B) 手入力の申込（電話受付など）→ 自動では送らず、担当者に1回だけ通知
const nAdminB=mails.filter(m=>/手入力の申込/.test(m.s)).length;
kcall('POST','records',{app:155,records:[{event_key:{value:L(2)},people:{value:'1'},name:{value:'電話 花子'},mail:{value:'tel@example.com'},course_type:{value:''},application:{value:'電話'},ステータス:{value:'申込受付'}}]});
const b=lastId();
tick();
check('B 手入力は管理番号だけ付いて申込受付のまま',!!V(R(b),'management_no')&&V(R(b),'ステータス')==='申込受付'&&!V(R(b),'stripe_invoice_id'),V(R(b),'management_no')+' '+V(R(b),'ステータス'));
tick();tick();
const adminB=mails.filter(m=>/手入力の申込/.test(m.s)).length-nAdminB;
check('B 担当者への通知は1回だけ',adminB===1,String(adminB));
check('B 手入力の申込受付メールは「担当者が確認」の文言',mailsTo('tel@example.com',/受付完了/).some(m=>m.b.indexOf('担当者が内容を確認')!==-1),String(mailsTo('tel@example.com',/受付完了/).length)+'通');
check('B 請求書メールは送らない',mailsTo('tel@example.com',/請求書/).length===0);
// 人が「請求書を送る」を押せば、これまでどおり送れる
kcall('PUT','record/status',{app:155,id:String(b),action:'請求書を送る'});drainWebhooks();
check('B 人が押せば請求書を送る',V(R(b),'ステータス')==='入金待ち'&&mailsTo('tel@example.com',/請求書/).length===1);

// C) AUTO_INVOICE＝off → 自動では送らない（人が押す運用に戻る）
props.AUTO_INVOICE='off';
ctx.submitApplication(base('tok-auto0003','auto3@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
const c=lastId();
tick();tick();
check('C オフのときの申込受付メールは「担当者が確認」の文言',mailsTo('auto3@example.com',/受付完了/).some(m=>m.b.indexOf('担当者が内容を確認')!==-1));
check('C オフのときは申込受付のまま',V(R(c),'ステータス')==='申込受付'&&!V(R(c),'stripe_invoice_id'));
props.AUTO_INVOICE='on';
tick();
check('C オンに戻すと次の見回りで送る',V(R(c),'ステータス')==='入金待ち'&&mailsTo('auto3@example.com',/請求書/).length===1);
delete props.AUTO_INVOICE;

// D) 自動送信の途中で Stripe が失敗 → 次の見回りで作り直し（請求書は1枚だけ）
ctx.submitApplication(base('tok-auto0004','auto4@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
const d=lastId();
stripe.fail=(m,u)=>m==='post'&&/\/v1\/invoices$/.test(u);
tick();
stripe.fail=null;
check('D 失敗直後は入金待ち・請求書なし（またはエラー表示）',!V(R(d),'stripe_invoice_id'),V(R(d),'ステータス'));
tick();
check('D 次の見回りで請求書を作って送る',!!V(R(d),'stripe_invoice_id')&&invoicesFor([d]).length===1&&mailsTo('auto4@example.com',/請求書/).length===1);
check('D エラー表示が消えている',!V(R(d),'process_error'));

// E) 見回りの前に日程変更の合図が入っている → 先に日程変更、その後で請求書
ctx.submitApplication(base('tok-auto0005','auto5@example.com',[{course:'取付講習',eventLabel:L(0),headcount:1}]));
const e=lastId();
R(e).new_event_key={value:L(3)};
tick();tick();
const invE=invoicesFor([e]);
check('E 日程変更してから請求書（変更後の日程で1枚）',V(R(e),'event_key')===L(3)&&V(R(e),'ステータス')==='入金待ち'&&invE.length===1&&/2027年3月13日/.test(invE[0].items[0][0]),V(R(e),'event_key')+' '+(invE[0]&&invE[0].items[0][0]));

console.log(ok?'\n全項目OK':'\nNGあり');
if(!ok)process.exitCode=1;
