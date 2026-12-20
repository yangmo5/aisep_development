from pathlib import Path
from statistics import median
from score_frozen import audit
from collections import Counter
import json,hashlib
P=Path(__file__).parent
load=lambda f:json.loads(f.read_text(encoding='utf-8-sig'))
def stats(calls):
 live=[x for x in calls if 'replay' not in x]; tokens=[x.get('usage',{}).get('total_tokens') for x in live if x.get('usage')]
 return {'requests':len(live),'archived':len(calls)-len(live),'knownTokens':sum(t for t in tokens if t!=None),'unknown':len(live)-len(tokens),'ms':sum(x.get('ms',0) for x in live)}
result={}
for name in ['initial','answer','concise','focus','focus-answer','taskbank','held-old','held-candidate','held-answer','check','check-answers','shared-check','typed']:
 entries=[load(f) for f in (P/name).glob('*.json')];calls=[c for x in entries for c in x['calls']];qs=[q for e in entries for q in e.get('questions',[])];
 result[name]={**stats(calls),'medianMs':median(x['ms'] for x in entries),'initials':dict(Counter(x.get('initial','n/a') for x in entries)),'questions':len(qs),'advice':dict(Counter(q.get('recommendation',{}).get('kind','none') for q in qs))}
result['integrated']=stats(load(P/'integrated.json')['calls']);result['frozen']={}
for group in ['old','candidate']:
 items=[load(P/'frozen-trials-2'/(group+'-'+str(i)+'.json')) for i in range(1,13)]
 result['frozen'][group]={'requests':sum(e['calls'] for e in items),'knownTokens':sum(e['usage'] for e in items),'changeRequests':sum(1 for e in items if 'changeUsage' in e),'changeTokens':sum(e.get('changeUsage',0) for e in items),'sumMs':sum(e['ms']+e.get('changeMs',0) for e in items),'questionsAt':[e['i'] for e in items if e['initial']=='questions'],'fallbackAt':[e['i'] for e in items if e['initial']=='fallback'],'askedAtExpected':[e['i'] for e in items if e['initial']=='questions' and e['expectedAsk']],'fullSuccess':audit(group)['fullSuccess']}
for i in range(1,5):
 store=Path('code/data/studio-20261219-decisions'+('-v'+str(i) if i>1 else '')+'/projects')
 calls=[]
 for f in store.glob('*/.aisep/requirements-workflow/calls/*.json'):
  if i==4 and f.parts[4] in [p.name for v in (2,3) for p in Path('code/data/studio-20261219-decisions-v'+str(v)+'/projects').glob('p_*')]: continue
  obj=load(f.parent.parent/'objects'/(load(f)['hash']+'.json'));calls.append({'projectId':obj['projectId'],'ms':obj['elapsedMs'],'usage':{'total_tokens':obj['usage'].get('totalTokens')} if obj.get('usage') else None,'error':bool(obj.get('error'))})
 result['studio'+str(i)]={**stats(calls),'errors':sum(c['error'] for c in calls),'projects':dict(Counter(c['projectId'] for c in calls))}
result['consults']={f.stem:{'status':(r:=load(f)).get('status') or r.get('error'),'tokens':(r.get('usage') or {}).get('total_tokens'),'replyChars':len(f.with_suffix('.md').read_text(encoding='utf8')) if f.with_suffix('.md').exists() else 0} for pat in ['carbon*.json','neon*.json'] for f in P.glob(pat)}
for name,val in result.items():print(name,val)
(P/'usage.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
