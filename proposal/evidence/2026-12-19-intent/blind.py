from pathlib import Path
import json,hashlib,random,sys
root=Path(__file__).parent
load=lambda path:json.loads((root/path).read_text(encoding='utf-8'))
save=lambda path,x:(root/path).write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n', encoding='utf-8')
cs=load('cases.json'); jobs=load('order.json'); refs=load('references.json')
def raw(w,i,a):return f'raw/{w}-{i}{a}.json'
def blind():
 for c in cs:
  i=c['id']
  for phase in ['primary','update']:
   if phase=='update' and not c.get('change'):continue
   rows=[(j['wave'],j['arm']) for j in jobs if j['id']==i and j['arm']!='A' and (j['wave']=='update')==(phase=='update')]
   random.Random('paper-v1/'+phase+i).shuffle(rows)
   for n,(w,a) in enumerate(rows):
    yield ('u' if phase=='update' else '')+i+chr(97+n),w,i,a
if __name__=='__main__':
 if sys.argv[1]=='A':
  for c in cs:
   dest=root/raw('first',c['id'],'A')
   if not dest.exists():continue
   r=load(dest);print(c['id'],r['outcome'],r.get('native',{}).get('reason',''),r.get('answer','')[:550]);
   for q in r.get('native',{}).get('questions',[]):print('Q',q['text'],[x['label'] for x in q['options']]);
 else:
  for key,w,i,a in blind():
   if i not in sys.argv[1:]:continue
   dest=root/raw(w,i,a)
   if not dest.exists():continue
   rec=load(dest); data=json.loads(rec.get('answer','{}'));print(key,' | '.join([data.get('goal',''),'/'.join(data.get('facts',[])), '建议'+'/'.join(data.get('suggestions',[])), '问'+'/'.join(data.get('questions',[])), '验'+'/'.join(data.get('checks',[]))]));
