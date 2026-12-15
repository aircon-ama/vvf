// scen10：2026/12 レビュー指摘の修正確認（お金のバグ3件・いたずら対策・管理用関数の保護・請求書が分かれた申込）
const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const press=(id,a)=>{const rr=R(id);if(/^キャンセル/.test(a))rr.action_confirm={value:['実行する']};kcall('PUT','record/status',{app:155,id:String(id),action:a});drainWebhooks();};
const tick=()=>{NOW=new RealDate(NOW.getTime()+600e3);run('everyTenMinutes({triggerUid:"trig-real"})');drainWebhooks();};
const base=(tok,email,items)=>({submissionToken:tok,courseItems:items,companyName:'',name:'山田 太郎',kana:'ヤマダ タロウ',email,phone:'09012345678',prefecture:'大阪府',paymentMethod:'クレジットカード'});
const lastId=()=>V(kt[155][kt[155].length-1],'$id');
const payOnStripe=id=>{const inv=stripe.inv[V(R(id),'stripe_invoice_id')];inv.status='paid';inv.method='card';return inv;};
const total=inv=>Math.round(inv.items.reduce((s,x)=>s+x[1],0)*1.1);
let ok=true;const check=(name,cond,info)=>{console.log((cond?'OK  ':'NG  ')+name+(info?'  '+info:''));if(!cond)ok=false;};

// A) 人数を減らした後のキャンセルで、残りが返金される（指摘①）
ctx.submitApplication(base('tok-a0000001','a@example.com',[{course:'取付講習',eventLabel:L(0),headcount:3}]));
const a=lastId();press(a,'請求書を送る');const invA=payOnStripe(a);tick();
R(a).reduce_count={value:'1'};R(a).action_confirm={value:['実行する']};press(a,'人数を減らす');
R(a).cancel_scope={value:'この講習のみ'};const nA=mails.length;press(a,'キャンセルにする（入金後）');tick();
const refA=stripe.refunds.filter(x=>x[0]===invA.id).map(x=>x[1]);
check('A 人数減→キャンセルで残額を返金',refA.length===2&&refA[0]+refA[1]===total(invA),JSON.stringify(refA)+' 支払 '+total(invA));
check('A キャンセルメールの返金額が実際と一致',mails.slice(nA).some(m=>/キャンセル/.test(m.s)&&m.b.indexOf((total(invA)-refA[0]).toLocaleString())!==-1));
tick();tick();
check('A やり直しても二重に返金しない',stripe.refunds.filter(x=>x[0]===invA.id).length===2);

// B) 作り直しの途中でStripeが失敗 → 次の見回りで支払える請求書に戻る（指摘②）
ctx.submitApplication(base('tok-b0000001','b@example.com',[{course:'取付講習',eventLabel:L(0),headcount:1}]));
const b=lastId();press(b,'請求書を送る');
stripe.fail=(m,u)=>m==='post'&&/\/v1\/invoices$/.test(u);
R(b).new_event_key={value:L(3)};press(b,'日程を変更する');
stripe.fail=null;
check('B 失敗直後は無効な請求書',stripe.inv[V(R(b),'stripe_invoice_id')].status==='void');
tick();
const invB=stripe.inv[V(R(b),'stripe_invoice_id')];
check('B 見回りで新しい請求書（支払える状態）を作り直し',invB.status==='open'&&/2027年3月13日/.test(invB.items[0][0]),invB.id+' '+invB.status);
check('B お客様に作り直しの請求書メール',mails.some(m=>m.to==='b@example.com'&&/再発行/.test(m.s)&&m.b.indexOf(invB.id)!==-1));
check('B 担当者にも通知',mails.some(m=>/請求書を作り直しました/.test(m.s)));
check('B 支払える請求書は1枚だけ',Object.values(stripe.inv).filter(i=>i.status==='open'&&i.items.some(x=>/\(?SC-\d+\)?/.test(x[0])&&x[0].indexOf(V(R(b),'management_no'))!==-1)).length===1);
check('B エラー表示が消えている',!V(R(b),'process_error'));

// C) 同じ分のうちに再発行しても、新しい請求書（支払える）を送る（指摘③）
ctx.submitApplication(base('tok-c0000001','c@example.com',[{course:'取付講習',eventLabel:L(3),headcount:1}]));
const c=lastId();press(c,'請求書を送る');const firstC=V(R(c),'stripe_invoice_id');
press(c,'請求書を再発行する');
const invC=V(R(c),'stripe_invoice_id');const mc=mails.filter(m=>m.to==='c@example.com'&&/再発行/.test(m.s)).pop();
check('C 同じ分の再発行で新しい請求書',invC!==firstC&&stripe.inv[invC].status==='open'&&stripe.inv[firstC].status==='void',firstC+'→'+invC);
check('C メールのURLが新しい請求書',mc&&mc.b.indexOf('invoice.stripe.com/'+invC)!==-1&&!V(R(c),'process_error'));

// D) お客様の入力がメールのリンク・装飾にならない（指摘⑤）
ctx.submitApplication(Object.assign(base('tok-d0000001','d@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]),{companyName:'[お支払いはこちら](https://evil.example/pay)',name:'**至急** 確認'}));
const md=mails.find(m=>m.to==='d@example.com');
check('D 入力されたリンクがリンクにならない',md.h.indexOf('href="https://evil.example')===-1&&md.h.indexOf('[お支払いはこちら](https://evil.example/pay)')!==-1);
check('D 入力された ** が太字にならない',md.h.indexOf('<strong>至急</strong>')===-1);
check('D 請求書メールに「Stripeからも届く」一文',(()=>{const id=lastId();press(id,'請求書を送る');const m=mails.filter(x=>x.to==='d@example.com').pop();return /決済代行会社（Stripe）からも/.test(m.b);})());

// E) 同じメールアドレスは1日2件まで
run('APP.MAX_APPLY_PER_EMAIL_PER_DAY=2');
const tryApply=p=>{try{ctx.submitApplication(p);return 'ok';}catch(e){return e.message;}};
const e1=tryApply(base('tok-e0000001','E@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
const e2=tryApply(base('tok-e0000002','e@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
const e2b=tryApply(base('tok-e0000002','e@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));   // 同じ送信の押し直しは数えない
const e3=tryApply(base('tok-e0000003','e@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
const e4=tryApply(base('tok-e0000004','f@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
check('E 2件までOK・押し直しは数えない',e1==='ok'&&e2==='ok'&&e2b==='ok');
check('E 3件目は断る（大文字小文字は同じ扱い）',/1日2件まで/.test(e3),e3.slice(0,30));
check('E 別のアドレスはOK',e4==='ok');
NOW=new RealDate(NOW.getTime()+86400e3);
check('E 翌日はまた申し込める',tryApply(base('tok-e0000005','e@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]))==='ok');
check('E 前日の記録は消える',Object.keys(props).filter(k=>/^APPLY_COUNT_/.test(k)).length===1);
run('APP.MAX_APPLY_PER_EMAIL_PER_DAY=99');

// F) 規約に同意していない／ボット除けの隠し欄に入力がある → 受け付けない
check('F 同意なしは受け付けない',/利用規約への同意/.test(tryApply(Object.assign(base('tok-f0000001','g@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]),{agreeTerms:false}))));
check('F 隠し欄に入力があれば受け付けない',/不正/.test(tryApply(Object.assign(base('tok-f0000002','g@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]),{website:'http://spam'}))));

// G) 管理用の関数は、フォームの画面（匿名）からは動かない
sessionUser.active='';
ctx.submitApplication(base('tok-g0000001','h@example.com',[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1}]));
const g=lastId();press(g,'請求書を送る');payOnStripe(g);
run('everyTenMinutes()');run('everyTenMinutes({triggerUid:"fake"})');
check('G 匿名からの10分処理は何もしない',V(R(g),'ステータス')==='入金待ち');
let threw='';try{run('installTriggers()');}catch(e){threw=e.message;}
check('G 匿名からの設定関数は拒否',/オーナー/.test(threw));
run('everyTenMinutes({triggerUid:"trig-real"})');drainWebhooks();
check('G 本物のトリガーなら動く',V(R(g),'ステータス')==='入金済');
sessionUser.active='owner@example.com';

// H) 請求書が分かれた申込（一部だけ手動入金）→ 人数を減らす・同じ申込すべてキャンセル（指摘⑧⑪）
ctx.submitApplication(base('tok-h0000001','i@example.com',[{course:'取付講習',eventLabel:L(3),headcount:2},{course:'プラス1日練習パック',eventLabel:L(1),headcount:2,alumniPlan:'B枠（家庭用）'}]));
const hs=kt[155].slice(-2).map(r=>V(r,'$id'));const [hSC,hGD]=hs;
press(hSC,'請求書を送る');
R(hGD).deposit_date={value:'2026-12-10'};press(hGD,'入金を確認した');   // 練習パックだけ現金で入金 → 取付は請求書を作り直し
const invH=payOnStripe(hSC);tick();
check('H 請求書が分かれた',V(R(hSC),'stripe_invoice_id')!==V(R(hGD),'stripe_invoice_id')&&V(R(hSC),'ステータス')==='入金済');
R(hGD).reduce_count={value:'1'};R(hGD).action_confirm={value:['実行する']};const nH=mails.length;press(hGD,'人数を減らす');
check('H 手動入金分の人数減は担当者に手作業返金を依頼',mails.slice(nH).some(m=>/返金は手作業/.test(m.s)));
R(hSC).cancel_scope={value:'同じ申込すべて'};const nH2=mails.length;press(hSC,'キャンセルにする（入金後）');tick();
check('H 同じ申込すべて：Stripe分は自動返金',stripe.refunds.some(x=>x[0]===invH.id&&x[1]===total(invH)));
check('H 同じ申込すべて：手動入金分は担当者に通知',mails.slice(nH2).some(m=>/返金は手作業/.test(m.s)&&/GD-/.test(m.s)));
check('H 両方キャンセル',V(R(hSC),'ステータス')==='キャンセル'&&V(R(hGD),'ステータス')==='キャンセル');

// I) 見回りは、やることがない申込を読み直さない（kintoneの回数節約）
const before=kCalls.n;tick();const idle=kCalls.n-before;
check('I 何もない見回りのkintone呼び出しが少ない',idle<=3,'呼び出し '+idle+' 回');

console.log(ok?'\n全項目OK':'\nNGあり');
