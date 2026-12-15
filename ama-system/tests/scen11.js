// scen11：2026/12/15 住所が抜ける不具合の修正確認（v21）
// kintone の invoice_address は「〒＋郵便番号＋都道府県＋以降住所(address)」の計算式。GAS が address に書かないと住所が抜ける
const L=i=>V(kt[154][i],'event_label');const R=id=>kt[155].find(r=>V(r,'$id')==String(id));
const press=(id,a)=>{kcall('PUT','record/status',{app:155,id:String(id),action:a});drainWebhooks();};
const lastId=()=>V(kt[155][kt[155].length-1],'$id');
let ok=true;const check=(name,cond,info)=>{console.log((cond?'OK  ':'NG  ')+name+(info?'  '+info:''));if(!cond)ok=false;};
const base=(tok,email,extra)=>Object.assign({submissionToken:tok,courseItems:[{course:'家庭用洗浄講習',eventLabel:L(2),headcount:3}],companyName:'テストテスト株式会社',name:'テスト テスト',kana:'テスト テスト',email,phone:'09012345678',prefecture:'大阪府',paymentMethod:'銀行振込',agreeTerms:true},extra);

// A) 郵便番号＋以降住所あり
const nA=mails.length;
ctx.submitApplication(base('tok-addr0001','addr1@example.com',{postalCode:'580-0043',streetAddress:'松原市阿保, 2-122-4, 日昌ビル2F'}));
const a=lastId();
check('A kintoneの以降住所(address)に書く',V(R(a),'address')==='松原市阿保, 2-122-4, 日昌ビル2F',V(R(a),'address'));
check('A kintoneの請求先住所が全文',V(R(a),'invoice_address')==='〒5800043 大阪府松原市阿保, 2-122-4, 日昌ビル2F',V(R(a),'invoice_address'));
check('A 申込受付メールに住所が全文',mails.slice(nA).some(m=>m.to==='addr1@example.com'&&m.b.indexOf('大阪府松原市阿保, 2-122-4, 日昌ビル2F')!==-1));
press(a,'請求書を送る');
const inv=stripe.inv[V(R(a),'stripe_invoice_id')];
check('A Stripe請求書の欄外に住所が全文',inv&&/住所：〒5800043 大阪府松原市阿保, 2-122-4, 日昌ビル2F/.test(inv.footer||''),inv&&inv.footer);

// B) 以降住所の先頭に都道府県を重ねて書いた → 二重にしない
ctx.submitApplication(base('tok-addr0002','addr2@example.com',{postalCode:'5800043',streetAddress:'大阪府松原市阿保2-122-4'}));
const b=lastId();
check('B 都道府県を重ねない',V(R(b),'invoice_address')==='〒5800043 大阪府松原市阿保2-122-4',V(R(b),'invoice_address'));

// C) 都道府県だけ（郵便番号・以降住所なし）→ これまでどおり「大阪府」
ctx.submitApplication(base('tok-addr0003','addr3@example.com',{}));
const c=lastId();
check('C 以降住所なしは空のまま',V(R(c),'address')==='',JSON.stringify(V(R(c),'address')));

console.log(ok?'\n全項目OK':'\nNGあり');
if(!ok)process.exitCode=1;
