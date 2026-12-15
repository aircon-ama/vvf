// 依存チェック（構文解析版）。使い方：cd tests && npm install && node deps2.js ../gas
// deps.py は「//」を含むURLや正規表現の中の引用符で定義を読み落とすため、こちらを正とする
const fs=require('fs'),path=require('path');const acorn=(()=>{try{return require('acorn');}catch(e){return require('/opt/node-tools/node_modules/acorn');}})();
const gas=process.argv[2];
const order=['Config','Util','KintoneApi','StripeApi','Pricing','Seats','CalendarSync','Mails','Workflow','Apply','WebApp','Triggers'];
const defs={},asts={};
for(const n of order){const src=fs.readFileSync(path.join(gas,n+'.gs'),'utf8');const ast=acorn.parse(src,{ecmaVersion:2022});asts[n]=ast;
 for(const st of ast.body){if(st.type==='FunctionDeclaration')defs[st.id.name]={file:n,kind:'fn'};else if(st.type==='VariableDeclaration')st.declarations.forEach(d=>{defs[d.id.name]={file:n,kind:'const'};});}}
function walk(node,cb,parent,key){if(!node||typeof node.type!=='string')return;cb(node,parent,key);for(const k of Object.keys(node)){const v=node[k];if(Array.isArray(v))v.forEach(c=>c&&typeof c.type==='string'&&walk(c,cb,node,k));else if(v&&typeof v.type==='string')walk(v,cb,node,k);}}
const isRef=(n,p,k)=>n.type==='Identifier'&&!(p&&p.type==='MemberExpression'&&k==='property'&&!p.computed)&&!(p&&p.type==='Property'&&k==='key'&&!p.computed&&!p.shorthand)&&!(p&&(p.type==='FunctionDeclaration'||p.type==='FunctionExpression')&&k==='id');
const fileEdges={},bad=[],top=[],calls={};const strRefs=[];
for(const n of order){fileEdges[n]=new Set();
 for(const st of asts[n].body){
  const owner=st.type==='FunctionDeclaration'?st.id.name:null;
  walk(st,(node,p,k)=>{
   if(node.type==='Literal'&&typeof node.value==='string'&&defs[node.value])strRefs.push(`${n}: 文字列 "${node.value}"`);
   if(!isRef(node,p,k))return;const d=defs[node.name];if(!d||d.file===n&&!owner)return;
   if(d.file!==n){fileEdges[n].add(d.file);if(order.indexOf(d.file)>order.indexOf(n))bad.push(`${n} -> ${d.file}.${node.name}`);
     if(!owner)top.push(`${n}: ${node.name}（${d.file}）`);}
   if(owner&&d.kind==='fn'){(calls[owner]=calls[owner]||new Set()).add(node.name);}
  });
 }}
for(const n of order)console.log(n,'->',[...fileEdges[n]].sort((a,b)=>order.indexOf(a)-order.indexOf(b)).join(','));
console.log('逆流:',bad.length?bad:'なし');console.log('トップレベルで他ファイル参照:',top.length?top:'なし');
// SCC
let idx=0;const I={},L={},S=[],on={},sccs=[];
function sc(v){I[v]=L[v]=idx++;S.push(v);on[v]=1;for(const w of (calls[v]||[])){if(I[w]===undefined){sc(w);L[v]=Math.min(L[v],L[w]);}else if(on[w])L[v]=Math.min(L[v],I[w]);}
 if(L[v]===I[v]){const c=[];let w;do{w=S.pop();on[w]=0;c.push(w);}while(w!==v);if(c.length>1||(calls[v]&&calls[v].has(v)))sccs.push(c);}}
Object.keys(defs).filter(f=>defs[f].kind==='fn').forEach(f=>{if(I[f]===undefined)sc(f);});
console.log('関数の循環:',sccs.length?JSON.stringify(sccs):'なし');
console.log('関数名と一致する文字列リテラル:',strRefs.length?strRefs:'なし');
const pub=Object.keys(defs).filter(f=>defs[f].kind==='fn'&&!f.endsWith('_'));console.log('google.script.run から呼べる公開関数（末尾_なし）:',pub.join(', '));
