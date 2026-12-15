import os
import difflib, json, sys
def h(s):
    x=0x811c9dc5
    for ch in s: x^=ord(ch); x=(x*0x01000193)&0xffffffff
    return '%x'%x
def pairs(old,new):
    a=old.splitlines(keepends=True); b=new.splitlines(keepends=True)
    sm=difflib.SequenceMatcher(None,a,b,autojunk=False)
    out=[]; cur=old
    for grp in sm.get_grouped_opcodes(1):
        i1=grp[0][1]; i2=grp[-1][2]; j1=grp[0][3]; j2=grp[-1][4]
        ctx=0
        while True:
            oa=max(0,i1-ctx); ob=min(len(a),i2+ctx)
            ob_txt=''.join(a[oa:ob])
            if ob_txt and cur.count(ob_txt)==1: break
            ctx+=1
            if ctx>40: return None
        nb_txt=''.join(a[oa:i1])+''.join(b[j1:j2])+''.join(a[i2:ob])
        out.append([ob_txt,nb_txt]); cur=cur.replace(ob_txt,nb_txt)
    return out if cur==new else None
H='const v=m.getValue();let x=0x811c9dc5;for(const ch of v){x^=ch.codePointAt(0);x=Math.imul(x,0x01000193)>>>0;}return v.length+" "+x.toString(16);'
for f in sys.argv[1:]:
    old=open(os.environ['OLD_DIR']+'/'+f,encoding='utf-8').read()
    new=open(os.environ['NEW_DIR']+'/'+f,encoding='utf-8').read()
    name=f.split('.')[0]
    head='if(!m.getValue().startsWith('+json.dumps('/**\n * '+name if f.endswith('.gs') else '<!DOCTYPE html>')+'))return "wrong file "+m.getValue().slice(0,30);'
    P=pairs(old,new)
    if P and sum(len(a)+len(b) for a,b in P) < len(new)*0.8:
        js='(()=>{const m=monaco.editor.getEditors()[0].getModel();'+head+'let s=m.getValue();const P='+json.dumps(P,ensure_ascii=False)+';for(const [a,b] of P){if(s.split(a).length!==2)return "NG "+a.slice(0,40);s=s.replace(a,()=>b);}m.setValue(s);'+H+'})()'
        kind='patch'
    else:
        js='(()=>{const m=monaco.editor.getEditors()[0].getModel();'+head+'m.setValue('+json.dumps(new,ensure_ascii=False)+');'+H+'})()'
        kind='full'
    open(os.environ.get('OUT_DIR','.')+'/'+f+'.js','w',encoding='utf-8').write(js)
    print(f,kind,len(js),len(new),h(new))
