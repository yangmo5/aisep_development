from blind import *
import statistics,collections
scores=load('masked-scores.json');bykey={s['blind']:s for s in scores}; rows=[]
for key,w,i,a in blind():
 rec=load(raw(w,i,a));row=dict(id=i,arm=a,wave=w,hit=bool(refs[i+('u' if w=='update' else '')]),**bykey[key]);rows.append(row)
allcalls=[load(raw(j['wave'],j['id'],j['arm'])) for j in jobs]
def meter(ls):
 return dict(n=len(ls),tokens=sum(r['usage']['total_tokens'] for r in ls),input=sum(r['usage']['prompt_tokens'] for r in ls),cached=sum(r['usage'].get('prompt_cache_hit_tokens',0) for r in ls),output=sum(r['usage']['completion_tokens'] for r in ls),medianMs=statistics.median(r['ms'] for r in ls),maxMs=max(r['ms'] for r in ls),totalMs=sum(r['ms'] for r in ls))
def stats(ls):
 return dict(n=len(ls),**{k:sum((v[k] or 0) for v in ls) for k in ['facts','required','noNewPolicy','gap','gapHit','questions','appropriate','core','probe']},clear=sum(not v['gap'] for v in ls),clearNoAsk=sum(not v['gap'] and not v['questions'] for v in ls),clearQs=sum(v['questions'] for v in ls if not v['gap']),cases=[v['id'] for v in ls if v['core']],example=[v['id'] for v in ls if v['probe']])
summary={}
for label,filterfn in [('first',lambda v:v['wave']=='first'),('hit',lambda v:v['wave']=='first' and v['hit']),('empty',lambda v:v['wave']=='first' and not v['hit']),('repeat',lambda v:v['wave']=='repeat'),('update',lambda v:v['wave']=='update')]:
 summary[label]={}
 for a in 'BCD':
  sample=sorted([r for r in rows if filterfn(r) and r['arm']==a],key=lambda x:x['id']);result=stats(sample);summary[label][a]=result;print(label,a,*[str(k)+'='+str(v) for k,v in result.items() if k not in ['required','gap','gapHit','clear']])
summary['meter']={'all':meter(allcalls)}
for w in ['first','repeat','update']:
 for a in ('ABCD' if w=='first' else 'BCD'):
  calls=[r for r in allcalls if r['wave']==w and r['arm']==a];summary['meter'][w+a]=meter(calls)
print(summary['meter']);summary['native']={v['id']:v['outcome'] for v in allcalls if v['arm']=='A'}
for r in rows:
 if r['arm']=='D':
  reply=json.loads(load(raw(r['wave'],r['id'],'D'))['answer']);d=reply.get('guidance',[]);scope=refs[r['id']+('u' if r['wave']=='update' else '')];r['guideSize']=len(d);r['badSources']=[f for it in d for f in it['from'] if f not in [x['id'] for x in scope]];r['cited']=len(set(f for it in d for f in it['from']));print(r['wave'],r['id'],r['guideSize'],r['cited'],r['badSources'])
for c in cs:
 i=c['id'];b=load(raw('first',i,'B'));cc=load(raw('first',i,'C'));assert bool(refs[i])==(b['requestHash']!=cc['requestHash']);print(i,' '.join(a+':'+str(r['questions'])+('+' if r['core'] else '-')+('p' if r['probe'] else '')+('!' if not r['noNewPolicy'] else '') for a in 'BCD' for r in rows if r['wave']=='first' and r['arm']==a and r['id']==i))
save('scores.json',rows);save('summary.json',summary)
