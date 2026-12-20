from blind import *
from collections import Counter
scores=load('scores.json');table=['# 逐题对照与原始回答','', '按题内乱序、隐藏组名和内部指导后做语义判定，再关联请求。标记「通过」要求原话齐全、没有擅自定案并通过严格追问条件。探针只指例子给出了事前指定的反例和预期。这里只评价文本，点组名打开完整请求与模型答案。','']
summary=load('summary.json'); native={'full':'转完整分析','candidate':'候选','questions':'题卡'}
active=[]
for c in cs:
 i=c['id'];dest=raw('first',i,'A');r=load(dest)
 table+=['## '+i+'　'+c['text'],'','现行入口给出['+native[r['outcome']]+']('+dest+')。'+('本题检索到 '+str(len(refs[i]))+' 条参考。' if refs[i] else '原话没有命中参考。'),'','事前重点检查'+c['probe']+'。'+('需要澄清'+c['gap']+'。' if c['gap'] else '按事前口径可先试。'),'']
 if 'change' in c:table+=['追加原话为“'+c['change']+'”','']
 table+=['| 条件 | 原始回答 | 盲号 | 原话 | 问题数 | 严格结果 | 额外反例 | 备注 |','|---|---|---|---:|---:|---|---|---|']
 for w in ['first','repeat','update']:
  for a in 'BCD':
   v=next((r for r in scores if r['id']==i and r['wave']==w and r['arm']==a),None)
   if v is None:continue
   score=v['facts'];tag={'first':'首次','repeat':'重复','update':'补充'}[w];active.append(v['blind']);result='通过' if v['core'] else '未通过';probe='不计' if v['probe'] is None else '命中' if v['probe'] else '未命中';note=''.join(v['reasons']) or '—'
   table+=['| '+tag+' | ['+a+']('+raw(w,i,a)+') | '+v['blind']+' | '+str(score)+'/'+str(v['required'])+' | '+str(v['questions'])+' | '+result+' | '+probe+' | '+note+' |']
 table+=['']
assert len(set(active))==69
(root/'matrix.md').write_text('\n'.join(table)+'\n',encoding='utf-8')
print('rows',len(active),'guidance', Counter(it['use'] for v in scores if v['wave']=='first' and v['arm']=='D' for it in json.loads(load(raw('first',v['id'],'D'))['answer'])['guidance']))
