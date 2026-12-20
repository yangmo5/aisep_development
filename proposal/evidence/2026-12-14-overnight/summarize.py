"""Summarize the immutable local experiment ledger. Never sends a model request."""
from pathlib import Path
from collections import Counter, defaultdict
from hashlib import sha256
import json

root=Path(__file__).resolve().parent

def load(name):
    return json.loads((root/(name+'.json')).read_text(encoding='utf-8-sig'))

def write(name,value):
    (root/name).write_text(value,encoding='utf8',newline='\n')

hashes={'cases':'9428e0342cabb39348cc7e63bf8ef609bd426489b96ba4f094c3f062880128de','additional':'e8b65f9606c8ee57dc0cb65e753ee5051395fd2b1709ca0296ba93a1cd85eeab','transfer':'4be5693b6eed165a0f1e268eac68f93b87183aea734a4c5a3592751d49544edf'}
inputs={}
for source,expected in hashes.items():
    assert sha256((root/(source+'.json')).read_bytes()).hexdigest()==expected
    inputs.update(load(source))
subjects=load('showcase')
assert set(inputs)==set(item['key'] for item in subjects)
show={item['key']:item['run'] if item['key']!='proof' else 'proof-first' for item in subjects}
raw=[json.loads(line) for line in (root/'usage.jsonl').read_text(encoding='utf-8-sig').splitlines() if line.strip()]
starts=[x for x in raw if x['type']=='model_call_start']
ends=[x for x in raw if x['type']=='model_call_end']
assert Counter((x['run'],x['call']) for x in starts)==Counter((x['run'],x['call']) for x in ends)
assert len(ends)==68 and sum(x['total'] for x in ends)==901075
assert all(x.get('reasoningEffort')=='high' for x in starts)
by_run=defaultdict(list)
for item in ends:by_run[item['run']].append(item)
notes={
'baseline':'旧报销路径触及阶段次数上限，未产出原型',
'content-v1':'过长的示例被当成短标签，两次用尽后中止',
'board-v1':'有原型，漏掉「不用拖动」',
'visitor-first':'路由至单表，模型返回不支持后按预算截停',
'holdout-first':'首次行为通过，数量单位误作件，展示已按原文修正',
'proof-first':'首次能修回，未拒绝相同链接。修后用原回答本地重编译',
'build-expense':'分段截停，未确认终止，未发布',
'build-expense-final':'检查通过后轮询连接中断，关闭时运行停止，未计发布成功',
'build-expense-clean':'报销原版发布并实测',
'build-receiving':'采购发布并实测',
'build-edited':'报销修改版从空库发布并实测',
'direct-list':'分段截停，终止未确认，未见 HTML',
'direct-list-compact':'分段截停，终止未确认，留下可测的 HTML，5 项通过',
'direct-list-single':'分段截停，终止未确认，未见 HTML'}
labels={'baseline':'原有报销路径','selected':'12 份选用回答','other':'其余原型试次','build':'工程尝试','direct':'直接 Harness'}
records=[]
for name,events in by_run.items():
    meta=load(name)
    stage='baseline' if name=='baseline' else 'selected' if name in show.values() else 'build' if name.startswith('build-') else 'direct' if name.startswith('direct-') else 'other'
    signal=next(x for x in starts if x['run']==name)
    spent=sum(x['total'] for x in events)
    if 'spent' in meta:assert spent==meta['spent']
    assert meta.get('stats',{}).get('reportedTokens',spent)==spent
    note=notes.get(name,'真实模型生成原型' if stage=='selected' else '较早的生成版本，保留供核对')
    record=dict(run=name,group=stage,model=signal['model'],reasoningEffort=signal['reasoningEffort'],calls=len(events),reportedTokens=spent,elapsedMs=meta['elapsedMs'],result=note)
    if 'stats' in meta:
        record.update(terminationConfirmed=meta['stats'].get('terminationConfirmed'),toolCalls=meta['stats'].get('toolCalls'))
        if name=='build-expense':record['toolCalls']=load('build-expense-correction')['eventsCount']['tool/call']
    records.append(record)

def totals(rows):
    return dict(runs=len(rows),**{k:sum(r[k] for r in rows) for k in ['calls','reportedTokens','elapsedMs']})

summary=dict(total=totals(records),groups={k:totals([r for r in records if r['group']==k]) for k in labels},unmatchedStarts=0,unknownReportedTokens=0,
             caveats=['Includes failed trials, visible DSH assistant replies, reported cache use and retries.','Provider-internal retries and billing are unknown. Do not add cached tokens again.','Run elapsed times overlap. The sum is not wall time.','Only the selected group describes the chosen live responses. It is not first-attempt performance.'],inputs=hashes,runs=records)
write('usage-summary.json',json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
print(summary['total'],summary['groups'])
lines=['# 全部真实试次与用量','', '原生路径按工作台记录的模型调用计数。外部 Harness 按可观察到的助手回复计数。每行时间来自本次运行记录，部分运行并行。总时间不能由该列相加得到。供应商内部重试、未暴露的请求和最终费用未知。','',
       '| 组别 | 运行 | 调用或回复 | 已报告 tokens |','| --- | ---: | ---: | ---: |']
for k,t in [*summary['groups'].items(),('all',summary['total'])]:
    lines.append(f"| {labels.get(k,'合计')} | {t['runs']} | {t['calls']} | {t['reportedTokens']:,} |")
lines+=['','## 按收到首条回复的顺序列举','', '每个试次链接到当次元数据。选择的成功版本之外，保留较早的版本、失败、改提示后的重试和中断。报销旧路径与全部新路径均使用 high。','', '| 运行 | 模型 | 次数 | tokens | 秒 | 结果 |','| --- | --- | ---: | ---: | ---: | --- |']
for r in records:
    n=r['run'];lines.append(f"| [{n}]({n}.json) | {r['model']} | {r['calls']} | {r['reportedTokens']:,} | {r['elapsedMs']/1000:.3f} | {r['result']} |")
lines+=['','## 复算说明','','[逐条账本](usage.jsonl)与[汇总数据](usage-summary.json)相互校验。计量使用每条返回的 total，已报告的缓存部分不重复相加。首个报销工程试次的工具事件名有误，按[复核结果](build-expense-correction.json)列入 11 次工具事件，工具次数不另计模型回复。分段阈值按收到回复后检查，一条长回复可能超出该段。四次中止未确认，保留原现场，未按正常结束计。','', '在本目录运行 `python summarize.py` 可按账本和预先冻结的输入重新生成两份统计与需求集合。脚本不启动 Studio，不调用模型。']
write('experiments.md','\n'.join(lines)+'\n')
lines=['# 12 条可以直接试的需求','', '已有项目点标题即可打开。想重新生成时，在 Studio 选择「新建项目」，复制引文后点「开始设计原型」。新一轮理解会使用配置的模型，输出可能不同。只在已打开的试用项目内录入、筛选和切换角色不需要模型。','', '本文件采用冻结的原话和预期。核对清单由实验者事先拟定，个别口径仍需实际业务用户决定。当前多角色样例默认共享记录，模拟数据不会迁入正式工程。','', '原始输入来自[首批](cases.json)、[补充](additional.json)和[迁移题](transfer.json)。[用量表](experiments.md)保留所有付费试次。','']
for i,item in enumerate(subjects,1):
    k=item['key'];d=inputs[k];run=show[k];meta=load(run)
    assert d['request']==item['request']==meta['request']
    lines+=[f"## {i}. [{item['title']}]({item['url']})",'',f"> {d['request']}",'']
    lines.extend('- '+x for x in d['expected'])
    lines+=['',f"[所选实跑记录]({run}.json) · {meta['calls']} 次 · {meta['spent']:,} tokens · {meta['elapsedMs']/1000:.3f} 秒。"]
    if k=='proof':lines+=['展示项目用[同一回答重放](proof-replay.json)生成。修复后相同链接被拒绝。只检查文字是否重复，未检查链接格式或资源是否可访问。']
    if k=='expense':lines+=['先选 S-004，切换到主管批准，再转财务付款，查看五月已付款。另试「把审批门槛改成 2000 元」，预览相同金额重新申请时的去向。历史单据保留原状态。']
    if k=='receiving':lines+=['先看模拟收货和库存。要从批准 100 件开始完整复测，请用新的组织、订单和回执号，避免与样例混淆。']
    if k in ('list','board','calc'):lines+=['这是单表试用项目。下载的离线 HTML 是原型副本。']
    lines+=['']
write('requests.md','\n'.join(lines)+'\n')
