// scen13：2026/12/15 v22 レビュー指摘の修正確認（請求書の自動送信の安全装置）
const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const tick=()=>{NOW=new RealDate(NOW.getTime()+600e3);run('everyTenMinutes({triggerUid:"trig-real"})');drainWebhooks();};
const lastId=()=>V(kt[155][kt[155].length-1],'$id');
const base=(tok,email,items,extra)=>Object.assign({submissionToken:tok,courseItems:items,companyName:'',name:'テスト 太郎',kana:'テスト タロウ',email,phone:'09012345678',prefecture:'大阪府',postalCode:'5800043',streetAddress:'松原市阿保2-122-4',paymentMethod:'銀行振込',agreeTerms:true},extra||{});
const invFor=id=>Object.values(stripe.inv).filter(i=>i.items.some(x=>x[0].indexOf(V(R(id),'management_no'))!==-1));
const mailsTo=(to,re)=>mails.filter(m=>m.to===to&&re.test(m.s));
const adminCount=re=>mails.filter(m=>re.test(m.s)).length;
let ok=true;const check=(name,cond,info)=>{console.log((cond?'OK  ':'NG  ')+name+(info?'  '+info:''));if(!cond)ok=false;};

// 1) 自動送信を止めている間にたまった申込 → 講習の後・中止の回は、再開しても送らずに担当者へ1回だけ通知
props.AUTO_INVOICE='off';
ctx.submitApplication(base('tok-v23s0001','s1@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
const s1=lastId();
ctx.submitApplication(base('tok-v23s0005','s5@example.com',[{course:'取付講習',eventLabel:L(3),headcount:1}]));
const s5=lastId();
kt[154][3].accept_status={value:'中止'};
tick();
NOW=new RealDate('2027-03-05T01:00:00Z');   // 埼玉 3/1 の講習が終わった後
props.AUTO_INVOICE='on';
const h0=adminCount(/自動で送りませんでした/);
tick();
check('1 講習の後の申込には送らない',V(R(s1),'ステータス')==='申込受付'&&!V(R(s1),'stripe_invoice_id')&&mailsTo('s1@example.com',/請求書/).length===0);
check('1 中止の回の申込には送らない',V(R(s5),'ステータス')==='申込受付'&&!V(R(s5),'stripe_invoice_id')&&mailsTo('s5@example.com',/請求書/).length===0);
check('1 担当者へ1件ずつ通知',adminCount(/自動で送りませんでした/)-h0===2,String(adminCount(/自動で送りませんでした/)-h0));
const k0=kCalls.n;tick();tick();
check('1 見回りを重ねても通知は増えない',adminCount(/自動で送りませんでした/)-h0===2);
check('1 保留した申込は見回りで読み直さない',kCalls.n-k0<=2,'kintone '+(kCalls.n-k0)+' 回');
kt[154][3].accept_status={value:'受付中'};
NOW=new RealDate('2026-12-09T05:00:00Z');

// 2) AUTO_INVOICE に想定外の値（「オフ」など）→ 止まる
props.AUTO_INVOICE='オフ';
ctx.submitApplication(base('tok-v23s0002','s2@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
const s2=lastId();tick();
check('2 「オフ」でも止まる',V(R(s2),'ステータス')==='申込受付'&&mailsTo('s2@example.com',/請求書/).length===0);
check('2 完了画面の返事も「自動で送らない」',ctx.submitApplication(base('tok-v23s0012','s12@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}])).autoInvoice===false);
delete props.AUTO_INVOICE;
tick();
check('2 プロパティを消すと再開（Configの既定＝オン）',V(R(s2),'ステータス')==='入金待ち'&&mailsTo('s2@example.com',/請求書/).length===1);

// 3) 同じ申込の片方に「人数を減らす」の合図 → 片付いてから、正しい人数で1枚だけ送る
ctx.submitApplication(base('tok-v23s0003','s3@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:3},{course:'プラス1日練習パック',eventLabel:L(1),headcount:3,alumniPlan:'B枠（家庭用）'}]));
const s3b=lastId(),s3a=String(Number(s3b)-1);
R(s3b).reduce_count={value:'1'};R(s3b).action_confirm={value:['実行する']};
tick();tick();
const inv3=invFor(s3a);
check('3 請求書は1枚だけ（無効にした請求書なし）',inv3.length===1&&inv3[0].status==='open',inv3.map(i=>i.status).join(','));
check('3 減らした後の人数で請求',inv3[0]&&inv3[0].items.some(x=>/2名/.test(x[0])),inv3[0]&&inv3[0].items.map(x=>x[0].replace(/^.*／/,'')).join(','));

// 4) kintone の「再利用」で作った手入力の申込 → 自動では送らない
const src=R(s2);
kcall('POST','records',{app:155,records:[{event_key:{value:L(2)},people:{value:'1'},name:{value:'電話 次郎'},mail:{value:'s4@example.com'},course_type:{value:''},application:{value:V(src,'application')},submission_token:{value:V(src,'submission_token')},ステータス:{value:'申込受付'}}]});
const s4=lastId();
const n4=adminCount(/手入力の申込/);
tick();tick();
check('4 再利用の手入力は自動で送らない',V(R(s4),'ステータス')==='申込受付'&&mailsTo('s4@example.com',/請求書/).length===0);
check('4 担当者に手入力の通知（1回）',adminCount(/手入力の申込/)-n4===1);

// 5) 複数講習の2件目だけ「請求書を送る」が失敗 → 次の見回りで入金待ちに進み、支払えば2件とも入金済
ctx.submitApplication(base('tok-v23s0006','s6@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1},{course:'プラス1日練習パック',eventLabel:L(1),headcount:1,alumniPlan:'B枠（家庭用）'}]));
const s6b=lastId(),s6a=String(Number(s6b)-1);
const orig=kcall;let failOnce=true;
kcall=function(m,p,b){if(p==='record/status'&&String(b.id)===s6b&&failOnce){failOnce=false;throw new Error('simulated kintone 500');}return orig(m,p,b);};
tick();kcall=orig;
tick();
check('5 2件目も入金待ちに進む',V(R(s6a),'ステータス')==='入金待ち'&&V(R(s6b),'ステータス')==='入金待ち',V(R(s6a),'ステータス')+'/'+V(R(s6b),'ステータス'));
stripe.inv[V(R(s6a),'stripe_invoice_id')].status='paid';
tick();
check('5 支払い後は2件とも入金済',V(R(s6a),'ステータス')==='入金済'&&V(R(s6b),'ステータス')==='入金済');
check('5 請求書メールは1通',mailsTo('s6@example.com',/【請求書/).length===1,String(mailsTo('s6@example.com',/【請求書/).length));

// 6) 1件だけ止める：「実行確認」にチェックがある間は送らない。外すと送る
ctx.submitApplication(base('tok-v23s0007','s7@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}],{note:'請求書は待ってください'}));
const s7=lastId();
R(s7).action_confirm={value:['実行する']};
tick();tick();
check('6 チェックがある間は送らない',V(R(s7),'ステータス')==='申込受付'&&mailsTo('s7@example.com',/請求書/).length===0);
R(s7).action_confirm={value:[]};
tick();
check('6 チェックを外すと送る',V(R(s7),'ステータス')==='入金待ち'&&mailsTo('s7@example.com',/請求書/).length===1);

// 7) 文言：運営通知・お客様メール
const adm=mails.filter(m=>/新しい申込/.test(m.s)).pop();
check('7 運営通知は「自動で送ります・押さないで」',/自動でお客様に送られます/.test(adm.b)&&/押さないでください/.test(adm.b)&&!/問題なければ「請求書を送る」を押して/.test(adm.b));
const ack=mailsTo('s7@example.com',/【受付完了】/)[0];
check('7 受付メールの件名が用件から始まる',!!ack,ack&&ack.s);
check('7 受付メール「お支払いの前に」',ack&&/お支払いの前に/.test(ack.b));
const invm=mailsTo('s7@example.com',/【請求書】/)[0];
check('7 請求書メールに宛名・住所と「お支払いの前に」',invm&&/請求書・領収書の宛名/.test(invm.b)&&/松原市阿保/.test(invm.b)&&/お支払いの前に/.test(invm.b));

console.log(ok?'\n全項目OK':'\nNGあり');
