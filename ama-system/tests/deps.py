import os
import re,glob,os
order=['Config','Util','KintoneApi','StripeApi','Pricing','Seats','CalendarSync','Mails','Workflow','Apply','WebApp','Triggers']
src={};defs={}
for n in order:
    s=open(os.path.join(os.environ.get('GAS_DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'gas')), f'{n}.gs'),encoding='utf-8').read()
    s=re.sub(r'/\*.*?\*/','',s,flags=re.S); s=re.sub(r'//.*','',s); s=re.sub(r"'(?:\\.|[^'\\])*'",'""',s)
    src[n]=s
    for m in re.finditer(r'^(?:function|const)\s+(\w+)',s,re.M): defs[m.group(1)]=n
bad=[];graph={n:set() for n in order}
for n,s in src.items():
    for name,owner in defs.items():
        if owner!=n and re.search(r'(?<![\w.])'+name+r'\b',s):
            graph[n].add(owner)
            if order.index(owner)>order.index(n): bad.append(f'{n} -> {owner}.{name}')
for n in order: print(n,'->',sorted(graph[n],key=order.index))
print('上位への参照（逆流）:',bad or 'なし')
# function-level cycles
body={}
for n,s in src.items():
    for m in re.finditer(r'^function\s+(\w+)\(.*?\n}\n',s,re.M|re.S): body[m.group(1)]=m.group(0)
cg={f:{g for g in body if g!=f and re.search(r'(?<![\w.])'+g+r'\s*\(',b.split('\n',1)[1])} for f,b in body.items()}
for f,b in body.items():
    if re.search(r'(?<![\w.])'+f+r'\s*\(',b.split('\n',1)[1]): cg[f].add(f)
cyc=[]
def dfs(u,st):
    for v in cg[u]:
        if v in st: cyc.append(st[st.index(v):]+[v])
        elif len(st)<25: dfs(v,st+[v])
for u in cg: dfs(u,[u])
print('関数の循環:',cyc[:3] or 'なし')
# top-level cross-file refs
for n,s in src.items():
    top=re.sub(r'^function\s+\w+\(.*?\n}\n','',s,flags=re.M|re.S)
    for name,owner in defs.items():
        if owner!=n and re.search(r'(?<![\w.])'+name+r'\b',top): print('ファイル直下で他ファイル参照:',n,name)
