const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const act=(id,a)=>{const rr=kt[155].find(r=>V(r,'$id')==String(id));if(/^キャンセル/.test(a))rr.action_confirm={value:['実行する']};if(a==='入金を確認した'&&!V(rr,'deposit_date'))rr.deposit_date={value:'2026-12-10'};kcall('PUT','record/status',{app:155,id:String(id),action:a});drainWebhooks();};
const base={companyName:'',name:'宮良 善輝',kana:'ミヤラ ヨシキ',email:'a@example.com',phone:'09012345678',prefecture:'大阪府',paymentMethod:'銀行振込'};
// 銀行振込で支払い→キャンセル（返金額を手入力 10000）
ctx.submitApplication({...base,submissionToken:'tok-bank0001',courseItems:[{course:'取付講習',eventLabel:L(0),headcount:1}]});
act(1,'請求書を送る');let i=stripe.inv[V(R(1),'stripe_invoice_id')];i.status='paid';i.method='customer_balance';run('everyTenMinutes()');drainWebhooks();
R(1).refund_amount={value:'10000'};act(1,'キャンセルにする（入金後）');
let m=mails.filter(x=>/キャンセル/.test(x.s)).pop();console.log('bank refund',JSON.stringify(stripe.refunds),'| 口座案内:',/口座情報/.test(m.b));
// コンビニで支払い→キャンセル（手作業通知）
ctx.submitApplication({...base,submissionToken:'tok-konb0001',email:'b@example.com',courseItems:[{course:'取付講習',eventLabel:L(0),headcount:1}]});
act(2,'請求書を送る');i=stripe.inv[V(R(2),'stripe_invoice_id')];i.status='paid';i.method='konbini';run('everyTenMinutes()');drainWebhooks();
const n0=mails.length;act(2,'キャンセルにする（入金後）');console.log('konbini:',mails.slice(n0).map(x=>x.s).join(' ; '),'| refunds',stripe.refunds.length);
// 再発行中にもう一度Webhook（二重押し相当）→ 請求書は1回だけ作り直し
ctx.submitApplication({...base,submissionToken:'tok-reis0001',email:'c@example.com',courseItems:[{course:'取付講習',eventLabel:L(0),headcount:1}]});
act(3,'請求書を送る');const before=Object.keys(stripe.inv).length;
kcall('PUT','record/status',{app:155,id:'3',action:'請求書を再発行する'});webhookQueue.push('3');webhookQueue.push('3');drainWebhooks();run('everyTenMinutes()');
console.log('reissue invoices created:',Object.keys(stripe.inv).length-before,'status',V(R(3),'ステータス'),'| reissue mails',mails.filter(x=>/再発行/.test(x.s)&&x.to==='c@example.com').length);
console.log('errors:',kt[155].filter(r=>V(r,'process_error')).map(r=>V(r,'process_error')).join('|')||'なし');
