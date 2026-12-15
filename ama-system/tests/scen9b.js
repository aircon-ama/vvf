const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
kcall('POST','records',{app:155,records:[{event_key:{value:L(0)},people:{value:'1'},name:{value:'手動 次郎'},ステータス:{value:'申込受付'}}]});
const id=kt[155][kt[155].length-1].$id.value;let n0=mails.length;
run('everyTenMinutes()');console.log('missing mail err:',V(R(id),'process_error').slice(17,80));
try{kcall('PUT','record/status',{app:155,id:String(id),action:'請求書を送る'});drainWebhooks();}catch(e){}
console.log('after invoice press:',V(R(id),'ステータス'),'| inv',V(R(id),'stripe_invoice_id')||'なし','| customer mails',mails.slice(n0).filter(m=>!/AMA自動処理/.test(m.s)).length);
R(id).mail={value:'j@example.com'};run('everyTenMinutes()');console.log('fixed:',V(R(id),'management_no'),V(R(id),'process_error')===''?'エラー解消':V(R(id),'process_error'),'| inv',V(R(id),'stripe_invoice_id'));
