from pathlib import Path
from datetime import datetime,timezone,timedelta
from collections import Counter,defaultdict
from statistics import median
import json,hashlib,re,sys
get=lambda f:json.loads(Path(f).read_text(encoding='utf-8-sig'));sha=lambda name:hashlib.sha256(Path(name).read_bytes()).hexdigest()
lines=[json.loads(l)for l in Path('usage.jsonl').read_text(encoding='utf-8-sig').splitlines()];p=[l for l in lines if l.get('phase')=='prototype'];q=[l for l in lines if l.get('phase')=='question'];h=[l for l in lines if l.get('type')=='model_call_end'];starts=[l for l in lines if l.get('type')=='model_call_start'];assert len(p)+len(q)+len(h)+len(starts)==len(lines);assert Counter((e['run'],e['call'])for e in starts)==Counter((e['run'],e['call'])for e in h)
labels={name:get(name+'.json')for name in sorted({a['label'] for a in p})};assert len({(a['label'],a['call'])for a in p})==len(p)
assert all(len(v['events'])==sum(x['label']==k for x in p)and sum(y.get('usage',{}).get('total_tokens',0)for y in v['events'])==v['total'] for k,v in labels.items())
assert all(x.get('model')=='deepseek-flash' and x.get('effort')=='high' for x in p+q);assert all(x['reasoningEffort']=='high'for x in starts)
def ms(x):return x if type(x) in (int,float) else round(datetime.fromisoformat(x.replace('Z','+00:00')).timestamp()*1000)
def span(times):
 if not times:return 0
 a=b=0;merged=[]
 for start,end in sorted(times):
  assert end>=start
  if start>b:merged.append([start,end])
  else:merged[-1][-1]=max(b,end)
  b=max(b,end)
 return sum(x[1]-x[0]for x in merged)
def usage(rows):
 u=[x.get('usage',{})for x in rows];ts=[(ms(x['started']),ms(x['started'])+x['ms'])for x in rows];return dict(http=len(rows),known=sum(v.get('total_tokens',0)for v in u),unknown=sum(v.get('total_tokens')is None for v in u),input=sum(v.get('prompt_tokens',0)for v in u),output=sum(v.get('completion_tokens',0)for v in u),requestMsSum=sum(t[1]-t[0]for t in ts),unionMs=span(ts),turns=len({x.get('label')or x['group']for x in rows}),cut=dict(Counter(labels[y]['cut']for y in {x['label']for x in rows if 'label'in x} if labels[y].get('cut'))))
phases={'questions':usage(q),'intake':usage([x for x in p if labels[x['label']]['stage']==0]),'response':usage([x for x in p if labels[x['label']]['stage']in ('answer','continued','more')]),'feedback':usage([x for x in p if labels[x['label']]['stage']in ('feedback','preview')])};assert sum(x['http']for x in phases.values())==len(p)+len(q)
bySet={key:usage([x for x in p if labels[x['label']]['key'].startswith(key)])for key in 'RDGHXY'}
track={k:usage([x for x in p if x['label'].split('/')[0]in arms and labels[x['label']]['key'].startswith(group)]) for k,arms,group in [('H_opening',['initial'],'H'),('H_locked',['locked','pairedlock'],'H'),('Y_first',['postrun'],'Y'),('D_first',['initial'],'D'),('G_first',['initial'],'G')]}
byRun=[];harness={};times=[(ms(x['started']),ms(x['started'])+x['ms'])for x in p+q]
for path in sorted([x for x in Path('.').glob('*.json')if re.fullmatch(r'(build|direct)-(price|chain|grid|expense)\d+',x.stem)]):
 d=get(path);s=d['stats'];items=[x for x in h if x['run']==path.stem];assert len(items)==s['messages']and sum(e['total']for e in items)==s['reportedTokens'];runtime=d.get('elapsedMs',d.get('ms'));begin=ms(d['started']);times.append((begin,begin+runtime));byRun.append(dict(run=path.stem,started=begin,status=d.get('status',d.get('error',s.get('finishReason'))),ms=runtime,tools=s['toolCalls'],messages=len(items),known=s['reportedTokens'],unknown=s['unknown'],cut=bool(s.get('cut')),termination=s.get('terminationConfirmed'),attempts=s['attempts']))
for key in ('build','direct'):
 curr=[v for v in byRun if v['run'].startswith(key+'-')];t=[(x['started'],x['started']+x['ms']) for x in curr];harness[key]=dict(runs=len(curr),unionMs=span(t),**{k:sum(x[k]for x in curr)for k in ('ms','messages','known','unknown','tools','cut','attempts')})
assert sum(y['messages']for y in harness.values())==len(h);assert all(x['requests']==1 for x in q)
result=dict(asOf=datetime.now().astimezone().isoformat(),ledger=sha('usage.jsonl'),lines=len(lines),scope='Observed run intervals and reported usage including development, failed attempts and replacements. HTTP and Harness messages are different measures. No billing amount or unobserved SDK retries inferred.',questionsAndStudio=phases,perStudioGroup=bySet,selectedStudioRuns=track,allStudio=usage(p),allHttp=usage(q+p),httpCodes=dict(Counter(x['http']for x in q+p)),outputLimits=dict(Counter(str(x['maxTokens'])for x in p)),httpUnknown=[x['label']for x in p if not x.get('usage')],overAfterResponse={k:v['total']for k,v in labels.items()if v['total']>145000},cutTurns={k:v['cut']for k,v in labels.items()if v.get('cut')},harness=harness,engineeringRuns=byRun,knownTokens=usage(q+p)['known']+sum(x['known']for x in harness.values()),observedRequestAndEngineeringUnionMs=span(times),observedSpan=[min(t[0] for t in times),max(t[1] for t in times)])
for k,v in phases.items():print(k,v)
for k,v in harness.items():print(k,v)
print('total',result['knownTokens'],result['observedRequestAndEngineeringUnionMs']);print('allStudio',result['allStudio']);print('price',sum(a['known']for a in byRun if a['run'].startswith('build-price')))
name=sys.argv[1];assert re.fullmatch('usage[0-9]+',name);Path(name+'.json').open('x',encoding='utf8').write(json.dumps(result,indent=2,ensure_ascii=False)+'\n')

