
const L=i=>V(kt[154][i],'event_label');
const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const act=(id,a)=>{const rr=kt[155].find(r=>V(r,'$id')==String(id));if(/^キャンセル/.test(a))rr.action_confirm={value:['実行する']};if(a==='入金を確認した'&&!V(rr,'deposit_date'))rr.deposit_date={value:'2026-12-10'};kcall('PUT','record/status',{app:155,id:String(id),action:a});drainWebhooks();};
console.log('labels:',kt[154].map(r=>V(r,'event_label')).join(' / '));
// ---- 1) 申込：取付2名＋練習パック1名
const p={submissionToken:'tok-aaaaaaaa',courseItems:[{course:'プラス1日練習パック',eventLabel:L(1),headcount:1,alumniPlan:'A枠（取付）'},{course:'取付講習',eventLabel:L(0),headcount:2}],companyName:'株式会社テスト',name:'宮良 善輝',kana:'みやら よしき',email:'y_miyara@nissho-sk.co.jp',phone:'090-1234-5678',prefecture:'大阪府',postalCode:'580-0001',streetAddress:'松原市1-2-3',paymentMethod:'銀行振込',note:'',expectedTotalExTax:79800*2-20000+14800};
const res=ctx.submitApplication(p);console.log('submit:',res.nos.join(),res.totalIncTax);
console.log('  155 copied:',kt[155].map(r=>[V(r,'course_type'),V(r,'plan'),V(r,'venue'),V(r,'date_01')].join('/')).join(' | '));
try{ctx.submitApplication({...p,submissionToken:'tok-corp0001',courseItems:[{course:'取付講習',eventLabel:L(4),headcount:1}],expectedTotalExTax:69800});}catch(e){console.log('  法人日程はフォーム不可→',e.message.slice(0,30));}
show('申込直後');newMails();
// ---- 2) 請求書を送る（#2=取付）
act(2,'請求書を送る');show('請求書');newMails();
const inv1=V(R(1),'stripe_invoice_id');console.log('  due',V(R(1),'payment__deadline'));
// ---- 3) 期限切れ1回目 → 自動再発行
NOW=new RealDate('2026-12-17T01:00:00Z');run('everyTenMinutes()');drainWebhooks();show('期限切れ1回目(12/17)');let m=newMails();
console.log('  old',stripe.inv[inv1].status,'new',V(R(1),'stripe_invoice_id'),'due',V(R(1),'payment__deadline'),'| subj',m.map(x=>x.s).join(' ; '));
// ---- 4) 期限切れ2回目 → 担当者通知のみ
NOW=new RealDate('2026-12-25T01:00:00Z');run('everyTenMinutes()');show('期限切れ2回目(12/25)');m=newMails();
run('everyTenMinutes()');console.log('  2回目のあとはメールなし:',newMails().length===0);
// ---- 5) 宛名変更→請求書を再発行する（発行から3日以上→期限リセット）
R(1).addressee={value:'株式会社テスト2\n宮良 善輝 様'};R(2).addressee={value:'株式会社テスト2\n宮良 善輝 様'};
const invB=V(R(1),'stripe_invoice_id');
act(1,'請求書を再発行する');show('手動再発行');m=newMails();
console.log('  old',stripe.inv[invB].status,'new',V(R(1),'stripe_invoice_id'),'due',V(R(1),'payment__deadline'),'|',m.map(x=>x.s).join(' ; '));
console.log('  再発行本文に無効の文言:',/以前お送りした請求書は無効/.test(m[0].b));
// ---- 6) 日程変更（入金待ち）：取付 2/13 → 3/13
R(1).new_event_key={value:L(3)};const invC=V(R(1),'stripe_invoice_id');act(1,'日程を変更する');show('日程変更（入金待ち）');m=newMails();
console.log('  #1',V(R(1),'event_key'),V(R(1),'date_01'),'new_event_key=',V(R(1),'new_event_key'),'| old inv',stripe.inv[invC].status,'| subj',m.map(x=>x.s).join(' ; '));
console.log('  日程変更メールに新請求書:',/お支払いページ/.test(m[0].b),'変更前:',/変更前の日程/.test(m[0].b));
// 別講習への変更は不可
R(2).new_event_key={value:L(3)};act(2,'日程を変更する');show('練習パック→取付日程（不可）');newMails();
R(2).new_event_key={value:''};run('everyTenMinutes()');newMails();console.log('  エラー消えた:',V(R(2),'process_error')==='');
// ---- 7) 支払い（カード）
const invD=stripe.inv[V(R(1),'stripe_invoice_id')];invD.status='paid';invD.paidAt=Math.floor(NOW/1000);invD.method='card';
run('everyTenMinutes()');drainWebhooks();show('入金後');m=newMails();
// ---- 8) 入金後に一部キャンセル（練習パックのみ、返金自動）
act(2,'キャンセルにする（入金後）');show('練習パックのみキャンセル');m=newMails();
console.log('  refunds',JSON.stringify(stripe.refunds),'| 本文',m[0].b.split('\n').filter(l=>/返金|receipt/.test(l)).join(' / '));
// ---- 9) 入金後の日程変更（取付 3/13 → 2/13 に戻す）
R(1).new_event_key={value:L(0)};act(1,'日程を変更する');show('入金後の日程変更');m=newMails();
console.log('  領収書入り:',/receipt/.test(m[0].b),'event',V(R(1),'event_key'));
// ---- 10) 新しい申込（グループ・未払い）で一部キャンセル → 残りの請求書を作り直し → 全部キャンセル
const r2=ctx.submitApplication({...p,submissionToken:'tok-cccccccc',courseItems:[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:1},{course:'取付講習',eventLabel:L(0),headcount:1}],companyName:'',expectedTotalExTax:59800+69800});
newMails();act(3,'請求書を送る');newMails();
const invE=V(R(3),'stripe_invoice_id');
act(3,'キャンセルにする');show('#3のみキャンセル（未払い）');m=newMails();
console.log('  old',stripe.inv[invE].status,'#4 new inv',V(R(4),'stripe_invoice_id'),'items',JSON.stringify(stripe.inv[V(R(4),'stripe_invoice_id')].items),'| 本文に新請求書',/新しいお支払いページ/.test(m[0].b));
// 全部キャンセル（範囲＝同じ申込すべて）を #4 で
R(4).cancel_scope={value:'同じ申込すべて'};const invF=V(R(4),'stripe_invoice_id');act(4,'キャンセルにする');show('#4 同じ申込すべて');m=newMails();
console.log('  inv',stripe.inv[invF].status,'mails',m.length);
// ---- 11) 法人団体申し込みは何もしない
kcall('POST','records',{app:155,records:[{management_no:{value:'HJ-1'},course_type:{value:'法人団体申し込み'},plan:{value:'それ以上'},plan_days:{value:'5'},venue:{value:'大阪校'},date_01:{value:'2027-04-01'},date_02:{value:'2027-04-05'},list_price:{value:'500000'},people:{value:'1'},discount:{value:'0'},mail:{value:'corp@example.com'},event_key:{value:L(4)}}]});
act(5,'請求書を送る');run('everyTenMinutes()');show('法人団体');console.log('  法人メール数',newMails().length,'inv',V(R(5),'stripe_invoice_id')||'(なし)');
// ---- 12) 開催回の削除 → カレンダーから消える／空の開催名は自動で入る
run('everyHour()');const before=Object.values(calEvents).filter(e=>!e.deleted).length;
const del=kt[154].splice(2,1)[0];kcall('POST','records',{app:154,records:[{venue:{value:'埼玉校'},course_type:{value:'エアコン洗浄講習（業務用）'},plan:{value:'1日'},plan_days:{value:''},reception_type:{value:'一般募集'},start_date:{value:'2027-05-01'},end_date:{value:'2027-05-01'},capacity:{value:'6'},accept_status:{value:'受付中'},booked:{value:'0'},calendar_event_id:{value:''},guide_url:{value:''}}]});
run('everyHour()');
console.log('  削除前',before,'→ 削除後(新規1件追加)',Object.values(calEvents).filter(e=>!e.deleted).length,'| 削除した回の予定:',!Object.values(calEvents).some(e=>!e.deleted&&e.d.indexOf(V(del,'event_label'))>=0),'| 新しい開催名:',V(kt[154][kt[154].length-1],'event_label'));
console.log('  カレンダー:',Object.values(calEvents).filter(e=>!e.deleted).map(e=>e.t).join(' / '));
console.log('\nエラーの残り:',kt[155].filter(r=>V(r,'process_error')).map(r=>V(r,'$id')+':'+V(r,'process_error')).join(' | ')||'なし');
fs.writeFileSync(require('os').tmpdir()+'/mails2.json',JSON.stringify(mails,null,1));

