"""Offline integrity/measurement checks. The semantic judgments are explicit data, not inferred from request cost."""
from blind2 import *
from collections import Counter
from statistics import median
from datetime import datetime,timezone

def sha(data):return hashlib.sha256(data).hexdigest()
for bundle in [load('seal.json')['hashes'],second['lock']]:
 for path,digest in bundle.items():assert sha((root/path).read_bytes())==digest,path
assert len(jobs)==81 and len(second['jobs'])==26
reqs=[];ids=set();resps={};counts=Counter();files={};ts=[];input_tokens=output_tokens=cached=total=0
for batch,plan in [('raw',jobs),('follow',second['jobs'])]:
 assert len(list((root/batch).glob('*.json')))==len(plan)
 for j in plan:
  i,a,w=j['id'],j['arm'],j['wave'];p=f'{batch}/{w}-{i}{a}.json';r=load(p);files[p]=sha((root/p).read_bytes());s=r['request'];q=s['messages'];c=next(c for c in cs if c['id']==i);cid=r['responseId'];assert cid and cid not in ids;ids.add(cid)
  assert all(j[k]==r[k] for k in j) and r['count']==1 and r['finish']=='stop' and r['model']=='deepseek-flash' and s['temperature']==0 and s['reasoningEffort']=='high' and len(q)==2
  assert r['requestHash']==sha(json.dumps(s,ensure_ascii=False,separators=(',',':')).encode()),p
  if w=='update':
   inp=json.loads(q[-1]['content']);assert inp['最初原话']==c['text'] and inp['用户本次补充']==c['change'] and inp['上次草案']==json.loads(load(f'{batch}/first-{i}{a}.json')['answer'])
  else:assert q[-1]['content']==c['text']
  if a!='A':
   src=refs[i+('u' if w=='update' else '')] if a in 'CDF' else [];assert r['refs']==[v['key'] for v in src]
   if src:assert json.loads(q[0]['content'].split('本次参考资料（编号仅在本轮有效）\n')[1])==[{k:v[k] for k in ('id','key','text')} for v in src]
   else:assert '本次参考资料（编号仅在本轮有效）' not in q[0]['content']
  usage=r['usage'];assert usage['prompt_tokens']+usage['completion_tokens']==usage['total_tokens'];assert usage['prompt_cache_hit_tokens']+usage['prompt_cache_miss_tokens']==usage['prompt_tokens'];input_tokens+=usage['prompt_tokens'];output_tokens+=usage['completion_tokens'];cached+=usage['prompt_cache_hit_tokens'];total+=usage['total_tokens'];counts[r['outcome']]+=1
  assert datetime.fromisoformat(r['at'])>=datetime.fromisoformat(load('seal.json' if batch=='raw' else 'second.json')['time' if batch=='raw' else 'at']);reqs.append(r);resps[(i,a,w)]=r
assert len(ids)==len(files)==107 and total==271577 and counts==Counter(ok=89,format=6,candidate=4,questions=4,full=4)
assert len({r['requestHash'] for r in reqs if r['arm']=='B' and r['wave']=='first'})==12
for c in cs:
 i=c['id'];assert (resps[i,'B','first']['requestHash']==resps[i,'C','first']['requestHash'])== (not refs[i]);assert resps[i,'A','first']['outcome']==load('summary.json')['native'][i]
for j in jobs:
 i=j['id'];a=j['arm'];w=j['wave']
 if w=='repeat':assert resps[i,a,w]['requestHash']==resps[i,a,'first']['requestHash']
for j in second['jobs']:
 i=j['id'];a=j['arm'];w=j['wave'];r=resps[i,a,w];x=json.loads(r['answer']);assert set(['goal','facts','suggestions','questions','checks'])<=set(x);assert (r['outcome']=='format')==('defaults' not in x)
rows=load('scores.json')+load('scores2.json');assert len(rows)==95 and len({(r['id'],r['arm'],r['wave']) for r in rows})==95
assert sha((root/'masked-scores.json').read_bytes())=='37afe07807251477dd462cc23db8cd6bc0e4511ed68c4cd5bd431507198a495d'
for v,mask in zip(rows,load('masked-scores.json')+load('masked2.json'),strict=True):
 assert all(v[k]==x for k,x in mask.items());i,a,w=v['id'],v['arm'],v['wave'];rec=resps[i,a,w];out=json.loads(rec['answer']);assert len(out['questions'])==v['questions']<=4;assert (v['probe'] is None)==(w=='update');assert v['required']==len(cs[int(i)-1]['revised' if w=='update' else 'must']);assert v['core']==(v['facts']==v['required'] and v['noNewPolicy'] and v.get('appropriate',(v['questions']>0)==v['gap']));
 if a=='D':assert not v['badSources'] and all(f in [m['id'] for m in refs[i+('u' if w=='update' else '')]] for it in out['guidance'] for f in it['from'])
metrics={}
for wave in ['first','repeat','update']:
 for a in 'ABCDEF':
  for part in [False,True]:
   if a=='A' and part:continue
   def keep(i):return not part or bool(refs[i+('u' if wave=='update' else '')])
   sub=[r for r in rows if r['wave']==wave and r['arm']==a and keep(r['id'])];calls=[r for r in reqs if r['wave']==wave and r['arm']==a and keep(r['id'])]
   if not calls:continue
   d={'n':len(calls),'tokens':sum(r['usage']['total_tokens'] for r in calls),'cached':sum(r['usage']['prompt_cache_hit_tokens'] for r in calls),'medianMs':median(r['ms'] for r in calls),'maxMs':max(r['ms'] for r in calls)}
   if a!='A':
    assert len(sub)==len(calls);d.update({k:sum(v[k] or 0 for v in sub) for k in ['facts','required','noNewPolicy','gap','gapHit','questions','core']});d.update(probe=None if wave=='update' else sum(v['probe'] for v in sub),clear=sum(not v['gap'] for v in sub),clearNoAsk=sum(not v['gap'] and v['questions']==0 for v in sub),clearQs=sum(v['questions'] for v in sub if not v['gap']))
   if a in 'BCD' and (not part or wave=='first'):
    old=load('summary.json')['hit' if part else wave][a];assert all(old[k]==d[k] for k in d if k in old and d[k] is not None)
   if a in 'EF' and (part or a=='E'):
    old=load('summary2.json')[('hitUpdate' if wave=='update' else 'hit')+a if part else wave+a];assert all(old[k]==d[k] for k in d if k in old)
   metrics[wave+a+('-refs' if part else '')]=d
assert [metrics['first'+a]['questions'] for a in 'BCDE']==[24,26,33,13];assert [metrics['first'+a+'-refs']['probe'] for a in 'EF']==[3,5]
room=load('room-replay.json');assert room['draftHash']==resps['02','A','first']['native']['receipt']['draftHash'];assert [v['pass'] for v in room['checks']]==[True]*4+[False] and room['checks'][-1]['stored']
reviews=[]
for key in ['carbon','reply']:
 if not (root/(key+'.json')).exists():continue
 d=load(key+'.json');assert d['model']=='gemini-4-carbon-high' and d['effort']=='high' and d['status']=='SUCCESS' and d['exit']==0 and (root/(key+'.md')).stat().st_size>50
 reviews.append(dict(id=key,usage=d.get('usage'),duration=d.get('duration_seconds'),sameThread=d.get('conversation_id')==load('carbon.json')['conversation_id']))
print('DeepSeek',len(ids),'tokens',total,input_tokens,output_tokens,cached,'format',counts['format'],'Gemini',reviews);save('verified.json',dict(count=len(ids),total=total,input=input_tokens,output=output_tokens,cached=cached,observed=counts,metrics=metrics,gemini=reviews,hashes=files))
