const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
kcall('POST','records',{app:155,records:[{event_key:{value:L(0)},people:{value:'2'},name:{value:'手動 太郎'},mail:{value:'m@example.com'},course_type:{value:''},ステータス:{value:'申込受付'}}]});
const id=kt[155][kt[155].length-1].$id.value;let n0=mails.length;
try{run('everyTenMinutes()');}catch(e){console.log('ERR',e.message)}
console.log('after 10min:',mails.slice(n0).map(m=>m.s).join(' ; '),'| err',V(R(id),'process_error'));
n0=mails.length;try{kcall('PUT','record/status',{app:155,id:String(id),action:'請求書を送る'});drainWebhooks();}catch(e){console.log('ERR',e.message)}
console.log('invoice:',V(R(id),'ステータス'),mails.slice(n0).map(m=>m.s).join(' ; '),'| err',V(R(id),'process_error'),'| inv',JSON.stringify((stripe.inv[V(R(id),'stripe_invoice_id')]||{}).items));
run('everyHour()');console.log('booked',V(kt[154][0],'booked'));
