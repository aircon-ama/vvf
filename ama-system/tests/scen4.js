const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const act=(id,a)=>{const rr=kt[155].find(r=>V(r,'$id')==String(id));if(/^キャンセル/.test(a))rr.action_confirm={value:['実行する']};if(a==='入金を確認した'&&!V(rr,'deposit_date'))rr.deposit_date={value:'2026-12-10'};kcall('PUT','record/status',{app:155,id:String(id),action:a});drainWebhooks();};
const p={submissionToken:'tok-red00001',courseItems:[{course:'プラス1日練習パック',eventLabel:L(1),headcount:3,alumniPlan:'B枠（家庭用）'},{course:'取付講習',eventLabel:L(0),headcount:3}],companyName:'',name:'宮良 善輝',kana:'ミヤラ ヨシキ',email:'r@example.com',phone:'09012345678',prefecture:'大阪府',paymentMethod:'銀行振込'};
ctx.submitApplication(p);act(1,'請求書を送る');
const inv0=V(R(1),'stripe_invoice_id');console.log('start',JSON.stringify(stripe.inv[inv0].items.map(x=>x[1])));
// 入金前：練習パックだけ1名減らす
R(2).reduce_count={value:'1'};R(2).action_confirm={value:['実行する']};let n0=mails.length;act(2,'人数を減らす');
console.log('unpaid GD:',V(R(2),'people'),'| old',stripe.inv[inv0].status,'| new items',JSON.stringify(stripe.inv[V(R(1),'stripe_invoice_id')].items.map(x=>x[1])),'| mail',mails.slice(n0).map(m=>m.s).join(';'),'| booked',kt[154].map(r=>V(r,'booked')).slice(0,2).join(','));
// 支払い
const i1=stripe.inv[V(R(1),'stripe_invoice_id')];i1.status='paid';i1.method='card';run('everyTenMinutes()');drainWebhooks();
// 入金後：同じ申込すべてから1名減らす
R(1).reduce_count={value:'1'};R(1).action_confirm={value:['実行する']};R(1).cancel_scope={value:'同じ申込すべて'};n0=mails.length;act(1,'人数を減らす');
console.log('paid ALL: SC',V(R(1),'people'),'GD',V(R(2),'people'),'discount SC',V(R(1),'discount'),'| refunds',JSON.stringify(stripe.refunds),'| mail',mails.slice(n0).map(m=>m.s).join(';'));
console.log(mails.slice(n0)[0].b.split('\n').filter(l=>/→|返金|receipt/.test(l)).join(' / '));
// 全員分はエラー
R(2).reduce_count={value:'2'};R(2).action_confirm={value:['実行する']};R(1).cancel_scope={value:'この講習のみ'};R(2).cancel_scope={value:'この講習のみ'};act(2,'人数を減らす');
console.log('all-people error:',V(R(2),'process_error').slice(17,60));
R(2).reduce_count={value:''};run('everyTenMinutes()');console.log('error cleared:',V(R(2),'process_error')==='');
// チェックなしでは処理されない
R(2).reduce_count={value:'1'};R(2).action_confirm={value:[]};const pp=V(R(2),'people');run('everyTenMinutes()');act(2,'人数を減らす');
console.log('no-confirm untouched:',V(R(2),'people')===pp, 'confirm after reduce cleared:', JSON.stringify(R(1).action_confirm.value));
