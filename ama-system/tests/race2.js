const L=i=>V(kt[154][i],'event_label');
const p={submissionToken:'tok-race0001',courseItems:[{course:'プラス1日練習パック',eventLabel:L(1),headcount:1,alumniPlan:'A枠（取付）'},{course:'取付講習',eventLabel:L(0),headcount:1}],companyName:'',name:'宮良 善輝',kana:'ミヤラ ヨシキ',email:'y_miyara@nissho-sk.co.jp',phone:'09012345678',prefecture:'大阪府',paymentMethod:'銀行振込'};
ctx.submitApplication(p);
kcall('PUT','record/status',{app:155,id:'1',action:'請求書を送る'});
kcall('PUT','record/status',{app:155,id:'2',action:'請求書を送る'});
drainWebhooks();
console.log('race: 請求書メール数', mails.filter(m=>/【請求書/.test(m.s)).length, '請求書数', Object.keys(stripe.inv).length);
