const L=i=>V(kt[154][i],'event_label');
ctx.submitApplication({submissionToken:'tok-adm1',courseItems:[{course:'取付講習',eventLabel:L(0),headcount:2},{course:'プラス1日練習パック',eventLabel:L(1),headcount:1,alumniPlan:'B枠（家庭用）'}],companyName:'株式会社テスト',name:'宮良 善輝',kana:'ミヤラ ヨシキ',email:'a@example.com',phone:'+81723382306',prefecture:'大阪府',postalCode:'5800043',streetAddress:'松原市阿保2-122-4',paymentMethod:'クレジットカード',note:'2名で受講します'});
const m=mails.filter(x=>/新しい申込/.test(x.s)).pop();console.log(m.s);console.log(m.b);
