from pathlib import Path
import json,collections
root=Path(__file__).resolve().parent
read=lambda p:json.loads(p.read_text(encoding='utf-8-sig'))
review=[];results=[];missing=[]
for sub in sorted([d for d in root.glob('r[0-9]*') if d.is_dir()],key=lambda p:int(p.name[1:])):
 for work,model in [('review','gemini-4-neon-xhigh'),('architecture','gemini-4-carbon-high')]:
  p=sub/(work+'.json')
  if not p.exists():missing.append(str(p.relative_to(root)));continue
  data=read(p);assert data.get('model')==model
  review.append({'round':sub.name,'kind':work,'receipt':p.relative_to(root).as_posix(),'status':data.get('status'),'denied':data.get('denied'),'seconds':data.get('duration_seconds'),'knownTokens':(data.get('usage') or {}).get('total_tokens')})
for pat in ('baseline/*.json','r*/*/*.json'):
 for p in sorted(root.glob(pat)):
  if p.name in ('summary.json','result.json') or p.stat().st_size>2400000:continue
  try:data=read(p)
  except:continue
  if not isinstance(data,dict):continue
  calls=data.get('calls')
  if data.get('change')=='live' and data.get('initial')=='archive':calls=data['tests']
  if not isinstance(calls,list):continue
  for i,c in enumerate(calls):
   if not isinstance(c,dict) or c.get('source',data.get('mode',data.get('change')))!="live":continue
   usage=c.get('usage') or {}
   results.append({'receipt':p.relative_to(root).as_posix(),'call':i+1,'phase':c.get('phase'),'model':c.get('model'),'effort':c.get('effort'),'knownTokens':usage.get('total_tokens'),'durationMs':c.get('elapsed',c.get('elapsedMs',c.get('ms'))),'status':c.get('status')})
def costs(rows):return {'entries':len(rows),'knownTokens':sum(r['knownTokens'] or 0 for r in rows),'unknown':sum(1 for r in rows if r['knownTokens']==None)}
byRound=collections.defaultdict(list)
for r in results:byRound[r['receipt'].split('/')[0]].append(r)
summary={'development':costs(results),'neon':costs([r for r in review if r['kind']=='review']),'carbon':costs([r for r in review if r['kind']=='architecture']),'missing':missing,'reviewExceptions':[r for r in review if r['status']!='SUCCESS' or r['denied']],'questionDesign':read(root.parent/'2026-12-19-heldout/carbon-first.receipt')['usage']['total_tokens']}
report={'summary':summary,'note':'Development model responses only. T12, separate prompt design, reviews, invalid CLI invocations, Codex work and hidden provider retries are not part of development totals. See ../2026-12-19-heldout/receipt.md for T12.','developmentByRound':{k:costs(v) for k,v in byRound.items()},'development':results,'reviews':review}
(root/'meter.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
print(summary);print(report['developmentByRound'])
