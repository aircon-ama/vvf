const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const act=(id,a)=>{const rr=kt[155].find(r=>V(r,'$id')==String(id));if(/^キャンセル/.test(a))rr.action_confirm={value:['実行する']};if(a==='入金を確認した'&&!V(rr,'deposit_date'))rr.deposit_date={value:'2026-12-10'};kcall('PUT','record/status',{app:155,id:String(id),action:a});drainWebhooks();};
const p={submissionToken:'tok-man00001',courseItems:[{course:'プラス1日練習パック',eventLabel:L(1),headcount:1,alumniPlan:'B枠（家庭用）'},{course:'取付講習',eventLabel:L(0),headcount:1}],companyName:'',name:'宮良 善輝',kana:'ミヤラ ヨシキ',email:'r@example.com',phone:'09012345678',prefecture:'大阪府',paymentMethod:'銀行振込'};
ctx.submitApplication(p);act(1,'請求書を送る');
const inv0=V(R(1),'stripe_invoice_id');
let n0=mails.length;act(2,'入金を確認した');
console.log('A GD',V(R(2),'ステータス'),V(R(2),'deposit_date')!=='','| old',stripe.inv[inv0].status,'| SC inv new?',V(R(1),'stripe_invoice_id')!==inv0,'items',JSON.stringify(stripe.inv[V(R(1),'stripe_invoice_id')].items.map(x=>x[1])),'| GD inv',V(R(2),'stripe_invoice_id')===inv0);
console.log('  mails:',mails.slice(n0).map(m=>m.to+':'+m.s).join(' ; '));
// GDキャンセル（手動入金済）→ 手作業返金の通知
R(2).cancel_scope={value:'この講習のみ'};n0=mails.length;act(2,'キャンセルにする（入金後）');
console.log('B cancel GD mails:',mails.slice(n0).map(m=>m.to+':'+m.s).join(' ; '));
console.log('  SC still',V(R(1),'ステータス'),'inv status',stripe.inv[V(R(1),'stripe_invoice_id')].status);
// SC をカードで支払い
const i1=stripe.inv[V(R(1),'stripe_invoice_id')];i1.status='paid';i1.method='card';n0=mails.length;run('everyTenMinutes()');drainWebhooks();
console.log('C SC',V(R(1),'ステータス'),'mails',mails.slice(n0).map(m=>m.s).join(';'));
