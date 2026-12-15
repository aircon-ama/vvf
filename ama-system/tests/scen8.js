const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const act=(id,a)=>{const rr=R(id);if(/^キャンセル/.test(a))rr.action_confirm={value:['実行する']};kcall('PUT','record/status',{app:155,id:String(id),action:a});drainWebhooks();};
const live=()=>Object.values(calEvents).filter(e=>!e.deleted);
const showC=t=>console.log(t,'\n '+live().map(e=>`${e.t} [${e.c}] ${e.allDay?'終日':'時間'} ${new Date(e.s.getTime()+9*3600e3).toISOString().slice(0,16)}`).sort().join('\n '));
// 手入力の講師予定
ctx.CalendarApp.getCalendarById('x').createAllDayEvent('多田・宮良',new Date('2027-02-13T00:00:00+09:00'),new Date('2027-02-15T00:00:00+09:00'),{});
run('everyHour()');showC('全件更新後');
ctx.submitApplication({submissionToken:'tok-cal1',courseItems:[{course:'取付講習',eventLabel:L(0),headcount:2}],companyName:'',name:'宮良 善輝',kana:'ミヤラ ヨシキ',email:'a@example.com',phone:'0723382306',prefecture:'大阪府',paymentMethod:'銀行振込'});
showC('申込後（取付2名）');
const id=kt[155][kt[155].length-1].$id.value; R(id).cancel_scope={value:'この講習のみ'};act(id,'キャンセルにする（請求前）');
showC('キャンセル後');
run('everyHour()');run('everyHour()');console.log('2回更新後の件数',live().length);
