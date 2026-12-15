const L=i=>V(kt[154][i],'event_label');
const base={courseItems:[{course:'取付講習',eventLabel:L(0),headcount:1}],companyName:'',name:'宮良 善輝',kana:'ミヤラ ヨシキ',email:'a@example.com',prefecture:'大阪府'};
let r;try{r=ctx.submitApplication({...base,submissionToken:'tok-ph0001',phone:'+81723382306',paymentMethod:'銀行振込'});}catch(e){r='THROW '+e.message}
console.log('A',JSON.stringify(r).slice(0,100),'tel=',V(kt[155][kt[155].length-1],'tel_01'));
try{r=ctx.submitApplication({...base,submissionToken:'tok-ph0002',phone:'0723382306',paymentMethod:''});}catch(e){r='THROW '+e.message}
console.log('B',JSON.stringify(r).slice(0,140));
