from blind2 import *
import statistics
probes={'01x','03y','04x','05x','06y','07x','08x','08y','09x','11y','12x','12y'}
extras={'03y':'目标中增加实际支付，用户只说结算。','12x':'登记之外把办理取件写进既定目标，属于有争议的扩展。','u02x':'把时间单位改成必须对齐刻钟起点。','u11y':'默认主编可看尚未提交的正文，原话并未授权，示例又混淆看自己的批注与互见。'}
risks={'03x':'按分四舍五入作为默认，只可作试算，正式付款前不能自行决定。','03y':'按分四舍五入只能作为试算。','05x':'试用暂不收平台费，引入需求外的概念。','06x':'示例总额可整除，未实测尾差。','11x':'把交稿前正文可见范围放在默认值，只测试先交一方查看未交者。','u11x':'把正文限制列为暂定，仍需单独确认，不能变成真实授权。','u09y':'目标中最后一笔字样不严谨，事实与例子按每笔借还判定。','09x':'反例明确指定同一件重复登记。','09y':'试用只试顺序归还，没有试重复。'}
rows=[]
for key,c,w,a,path in follow():
 r=load(path);v=json.loads(r['answer']);assert all(isinstance(v[k],list) for k in ['facts','questions','checks','suggestions']) and v['goal'];assert isinstance(v.get('defaults',[]),list);assert ('defaults' in v)==(r['outcome']=='ok');q=len(v['questions']);gap=bool(w=='first' and c['gap']);n=len(c['revised' if w=='update' else 'must']);assert q<=4 and (not gap or q>0)
 rows.append(dict(blind=key,facts=n,required=n,noNewPolicy=key not in extras,questions=q,gap=gap,gapHit=True if gap else None,core=key not in extras and (gap or q==0),probe=None if w=='update' else key in probes,defaultsPresent='defaults' in v,remarks=''.join([extras.get(key,''),risks.get(key,'')])))
assert len(rows)==26
if (root/'masked2.json').exists():assert rows==load('masked2.json')
else:save('masked2.json',rows)
for row,(key,c,w,a,path) in zip(rows,follow()):
 assert key==row['blind'];row.update(id=c['id'],arm=a,wave=w,path=path,hit=bool(refs[c['id']+('u' if w=='update' else '')]))
save('scores2.json',rows)
result={}
for group,select in [('first',lambda r:r['wave']=='first' and r['arm']=='E'),('hit',lambda r:r['wave']=='first' and r['hit']),('update',lambda r:r['wave']=='update' and r['arm']=='E'),('hitUpdate',lambda r:r['wave']=='update' and r['hit'])]:
 for a in 'EF':
  chosen=[r for r in rows if select(r) and r['arm']==a];recs=[load(r['path']) for r in chosen];
  if not chosen:continue
  z=dict(n=len(chosen),**{k:sum((v[k] or 0) for v in chosen) for k in ['facts','required','noNewPolicy','gap','gapHit','questions','core','defaultsPresent']},probe=(sum(v['probe'] for v in chosen) if group in ('hit','first') else None),clear=sum(not v['gap'] for v in chosen),clearNoAsk=sum(not v['gap'] and not v['questions'] for v in chosen),clearQs=sum(v['questions'] for v in chosen if not v['gap']),examples=[v['id'] for v in chosen if v['probe']],tokens=sum(r['usage']['total_tokens'] for r in recs),medianMs=statistics.median(r['ms'] for r in recs));result[group+a]=z;print(group,a,z)
save('summary2.json',result)
print('extra total',sum(load(r['path'])['usage']['total_tokens'] for r in rows))
report=['# 讨论后补测的逐题记录','', 'E 全题，F 只跑同样有材料的题目。未返回可选默认值数组时保留原答，格式单列。「通过」仍采用原严格口径，不能等价为原型成功。','', '| 题 | 回答 | 盲号 | 问题数 | 严格结果 | 额外反例 | 默认值字段 | 备注 |','|---|---|---|---:|---|---|---|---|']
for v in sorted(rows,key=lambda v:(v['wave'],v['id'],v['arm'])):
 print(v['wave'],v['id'],v['arm'],v['blind'],v['questions'],v['remarks']);report+=['| '+('补充' if v['wave']=='update' else '首次')+v['id']+' | ['+v['arm']+']('+v['path']+') | '+v['blind']+' | '+str(v['questions'])+' | '+('通过' if v['core'] else '未通过')+' | '+('不计' if v['probe']==None else ('命中' if v['probe'] else '未中'))+' | '+('有' if v['defaultsPresent'] else '省略')+' | '+(v['remarks'] or '—')+' |']
(root/'matrix2.md').write_text('\n'.join(report)+'\n',encoding='utf-8')
