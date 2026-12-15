const fs=require('fs'),vm=require('vm');
let NOW=new Date('2026-12-09T05:00:00Z');
const RealDate=Date;
class FakeDate extends RealDate{constructor(...a){a.length?super(...a):super(NOW.getTime())} static now(){return NOW.getTime()}}
const kt={154:[],155:[]};let nextId={154:1,155:1};
const mails=[],calEvents={},stripe={inv:{},cust:{},seq:1};const props={KINTONE_TOKEN_EVENTS:'a',KINTONE_TOKEN_APPLICATIONS:'b',STRIPE_SECRET_KEY:'sk_test',STRIPE_TAX_RATE_ID:'txr_1',CALENDAR_ID:'cal1',WEBHOOK_KEY:'k'};
const V=(r,c)=>r[c]?r[c].value:'';
function evalQuery(app,q){
  q=q.replace(/\s+limit \d+( offset \d+)?$/,'');let order=null;
  const om=q.match(/order by (\S+) (asc|desc)$/);if(om){order=om;q=q.replace(/\s*order by .*$/,'');}
  const all=kt[app].slice();
  const groups=q.trim()&&/\) or \(/.test(q)?q.trim().replace(/^\(|\)$/g,'').split(') or ('):[q];
  const hit=new Set();let recs;
  groups.forEach(g=>{recs=all.slice();
  if(g.trim()) g.split(' and ').forEach(cl=>{cl=cl.trim();let m;
    if(m=cl.match(/^(\S+) not in \((.*)\)$/)){const vals=JSON.parse('['+m[2]+']');recs=recs.filter(r=>!vals.includes(V(r,m[1])));}
    else if(m=cl.match(/^(\S+) in \((.*)\)$/)){const vals=JSON.parse('['+m[2]+']').map(String);recs=recs.filter(r=>vals.includes(String(V(r,m[1]))));}
    else if(m=cl.match(/^(\S+) like "(.*)"$/)){recs=recs.filter(r=>String(V(r,m[1])).includes(m[2]));}
    else if(m=cl.match(/^(\S+) (>=|=|!=) "(.*)"$/)){recs=recs.filter(r=>{const x=String(V(r,m[1]));return m[2]==='='?x===m[3]:m[2]==='!='?x!==m[3]:x>=m[3];});}
    else throw new Error('unknown clause '+cl);});
  recs.forEach(r=>hit.add(r));});
  recs=all.filter(r=>hit.has(r));
  if(order){const f=order[1];recs.sort((a,b)=>{const x=V(a,f),y=V(b,f);const c=(f==='$id'?Number(x)-Number(y):String(x).localeCompare(String(y)));return order[2]==='desc'?-c:c;});}
  return recs;
}
function calc154(r){r.event_label={value:(V(r,'reception_type')==='法人団体'?'【法人】':'')+V(r,'venue')+'｜'+V(r,'start_date')+'｜'+V(r,'course_type')+'（'+(V(r,'plan')==='それ以上'?V(r,'plan_days')+'日':V(r,'plan'))+'）'};}
function calc155(r){const ex=Number(V(r,'list_price'))*Number(V(r,'people'))-Number(V(r,'discount')||0);r.all_price={value:String(ex+Math.round(ex*0.1))};/* kintoneの計算式と同じ：IF(invoice_address_ch="",IF(post_code="","","〒"&post_code&" ")&prefectures&address,invoice_address_ch) */r.invoice_address={value:V(r,'invoice_address_ch')?V(r,'invoice_address_ch'):(V(r,'post_code')?'〒'+V(r,'post_code')+' ':'')+(V(r,'prefectures')||'')+(V(r,'address')||'')};}
function lookup(r){for(const k of ['event_key','new_event_key']){if(V(r,k)&&!kt[154].find(e=>V(e,'event_label')===V(r,k)))throw new Error('lookup fail '+V(r,k));}}
const SAME=['日程を変更する','人数を減らす'];const ACTIONS={'請求書を再発行する':['入金待ち','請求書再発行中'],'再発行を完了（自動）':['請求書再発行中','入金待ち'],'キャンセルにする（再発行中）':['請求書再発行中','キャンセル'],'請求書を送る':['申込受付','入金待ち'],'入金を確認した':['入金待ち','入金済'],'受講が完了した':['入金済','受講済'],'キャンセルにする':['入金待ち','キャンセル'],'キャンセルにする（入金後）':['入金済','キャンセル'],'キャンセルにする（請求前）':['申込受付','キャンセル'],'キャンセルを取り消す':['キャンセル','申込受付']};
const webhookQueue=[];const kCalls={n:0};
const sessionUser={active:'owner@example.com',effective:'owner@example.com'};   // 既定は「エディタでオーナーが実行」
function kcall(method,path,body){
  const app=body.app;
  if(path==='records'&&method==='GET')return{records:JSON.parse(JSON.stringify(evalQuery(app,body.query)))};
  if(path==='record'&&method==='GET')return{record:JSON.parse(JSON.stringify(kt[app].find(r=>V(r,'$id')==String(body.id))))};
  if(path==='records'&&method==='POST'){const ids=body.records.map(rec=>{const id=String(nextId[app]++);const r=Object.assign({},rec,{'$id':{value:id}});if(app===155){r['ステータス']={value:'申込受付'};if(!r.mail_sent)r.mail_sent={value:[]};lookup(r);calc155(r);}else{calc154(r);}kt[app].push(r);return id;});return{ids};}
  const upd=(id,rec)=>{const r=kt[app].find(x=>V(x,'$id')==String(id));Object.assign(r,JSON.parse(JSON.stringify(rec)));if(app===155){lookup(r);calc155(r);}else calc154(r);};
  if(path==='records'&&method==='PUT'){body.records.forEach(u=>upd(u.id,u.record));return{};}
  if(path==='record'&&method==='PUT'){upd(body.id,body.record);return{};}
  if(path==='record/status'){const r=kt[app].find(x=>V(x,'$id')==String(body.id));if(SAME.includes(body.action)){if(!['申込受付','入金待ち','入金済'].includes(V(r,'ステータス')))throw new Error('bad same action');webhookQueue.push(body.id);return{};}const a=ACTIONS[body.action];if(!a)throw new Error('no action '+body.action);if(/^キャンセル/.test(body.action)&&!((r.action_confirm||{}).value||[]).includes('実行する'))throw new Error('COND action_confirm '+body.action);if(body.action==='入金を確認した'&&!V(r,'deposit_date'))throw new Error('COND deposit_date');if(V(r,'ステータス')!==a[0])throw new Error('bad action '+body.action+' from '+V(r,'ステータス'));r['ステータス'].value=a[1];webhookQueue.push(body.id);return{};}
  throw new Error('unmocked '+method+' '+path);
}
let m0;
const idem={};stripe.fail=null;
function stripeHandler(method,url,payload,key){
  // 本物のStripeと同じく、同じ重複防止キーなら前回の結果を返す（内容が違えばエラー）
  if(key&&idem[key]){if(idem[key].payload!==payload)throw new Error('Keys for idempotent requests can only be used with the same parameters');return idem[key].out;}
  if(stripe.fail&&stripe.fail(method,url)){throw new Error('simulated network failure '+url);}
  const out=stripeHandler0(method,url,payload);if(key)idem[key]={payload,out};return out;
}
function stripeHandler0(method,url,payload){
  const path=url.replace('https://api.stripe.com/v1/','').split('?')[0];const P=new URLSearchParams(payload||url.split('?')[1]||'');
  if(path==='customers'&&method==='get')return{data:Object.values(stripe.cust).filter(c=>c.email===P.get('email'))};
  if(path==='customers'){const id='cus_'+stripe.seq++;stripe.cust[id]={id,email:P.get('email'),name:P.get('name')};return{id};}
  if(path==='invoices'&&method==='post'){const id='in_'+stripe.seq++;stripe.inv[id]={id,created:Math.floor(NOW/1000),status:'draft',items:[],types:P.getAll('payment_settings[payment_method_types][0]').concat(P.getAll('payment_settings[payment_method_types][1]'),P.getAll('payment_settings[payment_method_types][2]')),due:P.get('due_date'),footer:P.get('footer')};return stripe.inv[id];}
  if(path==='invoiceitems'){stripe.inv[P.get('invoice')].items.push([P.get('description'),Number(P.get('amount'))]);return{};}
  let m;
  if(m=path.match(/^invoices\/(\w+)\/finalize$/)){const i=stripe.inv[m[1]];i.status='open';return{id:i.id,hosted_invoice_url:'https://invoice.stripe.com/'+i.id,invoice_pdf:'https://pdf/'+i.id};}
  if(m=path.match(/^invoices\/(\w+)\/void$/)){if(stripe.inv[m[1]].status!=='open')throw new Error('void non-open');stripe.inv[m[1]].status='void';return{};}
  if(m=path.match(/^invoices\/(\w+)\/pay$/)){stripe.inv[m[1]].status='paid';stripe.inv[m[1]].oob=true;return{};}
  if(m=path.match(/^invoices\/(\w+)$/)){const i=stripe.inv[m[1]];const tot=i.items.reduce((s,x)=>s+x[1],0);const paid=i.status==='paid';
    return{status:i.status,created:i.created,amount_paid:paid?Math.round(tot*1.1):(i.partial||0),paid_out_of_band:!!i.oob,payment_intent:paid&&!i.oob?'pi_'+i.id:null,hosted_invoice_url:'https://invoice.stripe.com/'+i.id,status_transitions:{paid_at:i.paidAt||null},
      charge:paid&&!i.oob?{id:'ch_'+i.id,amount_refunded:i.refunded||0,receipt_url:'https://receipt/'+i.id,payment_method_details:{type:i.method||'card'}}:null};}
  if(path==='refunds'&&method==='get'){return{data:(stripe.refundObjs||[]).filter(r=>r.payment_intent===P.get('payment_intent')).slice().reverse()};}
  if(m0=path.match(/^tax_rates\/(\w+)$/)){if(m0[1]!=='txr_1')throw new Error('no such tax rate');return{id:'txr_1',active:true,livemode:false};}
  if(path==='refunds'){const inv=stripe.inv[P.get('payment_intent').replace('pi_','')];if(P.get('reason')!=='requested_by_customer')throw new Error('reason');inv.refunded=(inv.refunded||0)+Number(P.get('amount'));stripe.refunds=(stripe.refunds||[]);stripe.refunds.push([inv.id,Number(P.get('amount'))]);const md={};for(const [k,v] of P.entries()){const mm=k.match(/^metadata\[(.+)\]$/);if(mm)md[mm[1]]=v;}const id='re_'+stripe.seq++;(stripe.refundObjs=stripe.refundObjs||[]).push({id,payment_intent:P.get('payment_intent'),amount:Number(P.get('amount')),status:'succeeded',metadata:md});return{id,status:'succeeded'};}
  if(m=path.match(/^charges\/(\w+)$/)){return{receipt_url:'https://receipt/'+m[1].replace('ch_','')+'?refunded'};}
  throw new Error('stripe unmocked '+method+' '+path);
}
const ctx={console:{log:()=>{},error:(...a)=>console.log('  [error]',...a.map(String))},Date:FakeDate,JSON,Math,
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]||null,setProperty:(k,v)=>props[k]=v,getKeys:()=>Object.keys(props),deleteProperty:k=>{delete props[k];}})},
  Session:{getActiveUser:()=>({getEmail:()=>sessionUser.active}),getEffectiveUser:()=>({getEmail:()=>sessionUser.effective})},
  CacheService:{getScriptCache:()=>({get:()=>null,put:()=>{},remove:()=>{}})},
  LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
  Utilities:{formatDate:(d,tz,f)=>{const j=new RealDate(d.getTime()+9*3600e3);const p=n=>String(n).padStart(2,'0');const map={yyyy:j.getUTCFullYear(),MM:p(j.getUTCMonth()+1),dd:p(j.getUTCDate()),HH:p(j.getUTCHours()),mm:p(j.getUTCMinutes()),M:j.getUTCMonth()+1,d:j.getUTCDate(),H:j.getUTCHours()};return f.replace(/yyyy|MM|dd|HH|mm|M|d|H/g,t=>map[t]);},getUuid:()=>'uuid-'+Math.random().toString(36).slice(2),sleep:()=>{}},
  UrlFetchApp:{fetch:(url,opt)=>{let out;if(url.includes('cybozu')){kCalls.n++;const path=url.match(/k\/v1\/(.*)\.json/)[1];const method=opt.headers['X-HTTP-Method-Override']||opt.method.toUpperCase();out=kcall(method,path,JSON.parse(opt.payload));}else out=stripeHandler(opt.method,url,opt.payload,opt.headers&&opt.headers['Idempotency-Key']);return{getResponseCode:()=>200,getContentText:()=>JSON.stringify(out)};}},
  GmailApp:{sendEmail:(to,s,b,o)=>mails.push({to,s,b,h:o&&o.htmlBody})},
  ScriptApp:{getService:()=>({getUrl:()=>'https://script.google.com/exec'}),getProjectTriggers:()=>[{getUniqueId:()=>'trig-real',getHandlerFunction:()=>'everyTenMinutes'}]},
  CalendarApp:{getCalendarById:()=>{const mk=(t,s,e,o,allDay)=>{const id='ev'+Object.keys(calEvents).length;const ev={t,s,e,allDay,c:'',d:(o&&o.description)||'',getDescription(){return this.d},setDescription(x){this.d=x},deleteEvent(){this.deleted=true},getId:()=>id,getTitle(){return this.t},setTitle(x){this.t=x},getColor(){return this.c},setColor(x){this.c=x},isAllDayEvent(){return this.allDay},getAllDayStartDate(){return this.s},getAllDayEndDate(){return this.e},setAllDayDates(a,b){this.s=a;this.e=b;this.allDay=true},getStartTime(){return this.s},getEndTime(){return this.e},setTime(a,b){this.s=a;this.e=b}};calEvents[id]=ev;return ev;};return {getEventById:id=>(calEvents[id]&&!calEvents[id].deleted)?calEvents[id]:null,getEvents:(a,b)=>Object.values(calEvents).filter(x=>!x.deleted&&x.s<b&&x.e>a),createAllDayEvent:(t,s,e,o)=>mk(t,s,e,o,true),createEvent:(t,s,e,o)=>mk(t,s,e,o,false)};}},
  DriveApp:{},ContentService:{createTextOutput:t=>t},HtmlService:{},
};
vm.createContext(ctx);
for(const f of ['Triggers','WebApp','Apply','Workflow','Mails','CalendarSync','Seats','Pricing','StripeApi','KintoneApi','Util','Config'])vm.runInContext(fs.readFileSync(`${process.env.GAS_DIR||__dirname+"/../gas"}/${f}.gs`,'utf8'),ctx);
const run=s=>vm.runInContext(s,ctx);
run('APP.MAX_APPLY_PER_EMAIL_PER_DAY=99');   // 既存シナリオは同じアドレスで何件も申し込むので、件数制限は専用シナリオで確かめる
// 既存シナリオはフォームの「同意」チェックなしで送っているので、ここで付ける（同意なしの拒否は専用シナリオで確かめる）
const _submit=ctx.submitApplication;ctx.submitApplication=p=>_submit(Object.assign({agreeTerms:true},p));
// seed 154
const ev=(venue,ct,plan,s,e,cap,a,c,rc)=>({venue,course_type:ct,plan,plan_days:'',reception_type:rc||'一般募集',start_date:s,end_date:e,capacity:String(cap),alumni_gyomu_max:a||'',alumni_toritsuke_cap:c||'',accept_status:'受付中',booked:'0',calendar_event_id:'',guide_url:''});
const seed=[ev('大阪校','エアコン取付講習','2日','2027-02-13','2027-02-14',8),ev('大阪校','プラス1日練習パック','1日','2027-02-17','2027-02-17',8,'6','2'),ev('埼玉校','エアコン洗浄講習（家庭用）','1日','2027-03-01','2027-03-01',10),
  ev('大阪校','エアコン取付講習','2日','2027-03-13','2027-03-14',8),ev('大阪校','エアコン取付講習','それ以上','2027-04-01','2027-04-05',20,'','','法人団体')];
seed[4].plan_days='5';
kcall('POST','records',{app:154,records:seed.map(o=>{const r={};for(const k in o)r[k]={value:o[k]};return r;})});
kt[154][0].guide_url={value:'https://onedrive/guide-osaka'};kt[154][3].guide_url={value:'https://onedrive/guide-osaka-mar'};

const drainWebhooks=()=>{while(webhookQueue.length){const id=webhookQueue.shift();run(`doPost({parameter:{key:'k'},postData:{contents:JSON.stringify({app:{id:155},record:{$id:{value:'${id}'}}})}})`);}};
const show=t=>{console.log('\n== '+t);kt[155].forEach(r=>console.log(`  #${V(r,'$id')} ${V(r,'management_no')} ${V(r,'ステータス')} mails=[${V(r,'mail_sent')}] inv=${V(r,'stripe_invoice_id')} err=${V(r,'process_error')}`));};
const newMails=(()=>{let n=0;return()=>{const m=mails.slice(n);n=mails.length;m.forEach(x=>console.log('  ✉',x.to,'|',x.s));return m;}})();

