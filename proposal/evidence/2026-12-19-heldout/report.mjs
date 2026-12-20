import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {breakdown} from '../../../code/experiments/business-understanding/score.mjs';
const root=import.meta.dirname,read=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8')),cases=read('sealed.json').cases;
const ids=cases.map(r=>r.id),paired=['P2','R1','I1'],lock=read('driver-lock.json');
const runs=fs.readdirSync(path.join(root,'runs')).map(file=>read('runs/'+file));assert.equal(runs.length,32);
const measured={P1nA:'operate',P2nA:'operate',P2nD:'operate',R1mD:'operate-stable'};
const retained={L1nD:'retained',I1mD:'retained',I2nD:'retained-c',R1cD:'retained'};
function row(r){
  const key=r.run,match=cases.find(c=>c.id===r.id);assert.equal(r.afterLock,lock.code);assert.equal(r.code,lock.code);
  const evidence=measured[key]&&'checks/'+key+'/'+measured[key]+'/result.json',test=evidence?read(evidence):{};
  const still=retained[key]&&'checks/'+key+'/'+retained[key]+'/result.json';const unconfirmed=r.error==='DEEPSEEK_TERMINATION_UNCONFIRMED';
  const stop=r.known>=r.limit.tokens?'tokens':r.requests.length>r.limit.calls?'messages':r.elapsed>r.limit.ms?'time':r.cut?'calls':r.error||r.runnerError?'driver':test.firstAction==='failed'?'action':null;
  const state=r.cut?'aborted':'untested';
  return {id:r.id,condition:r.side==='A'?'studio':'direct',attempt:1,run:key,stage:r.phase,source:'runs/'+key+'.json',actualInput:r.prompt,clarifications:r.rounds,attachments:0,criterion:match,model:r.model,effort:r.effort,generated:r.side==='A'?r.turns?.at(-1)?.status==='prototype':!!r.html,
    elapsedMs:r.elapsed,answerWaitMs:r.wait,elapsedIncludingAnswersMs:r.elapsed+r.wait,firstInteractiveMs:null,requestMs:r.side==='A'&&r.requests.every(q=>Number.isFinite(q.ms))?r.requests.reduce((s,q)=>s+q.ms,0):null,
    firstAction:test.firstAction??(r.phase==='c'?'untested':state),counterexample:key==='P2nA'?'failed':test.counterexample??'untested',manualFinding:key==='P2nA'?'checks/P2nA/operate/zero.txt. Zero accepted for component 2. Original result untested due to multiline output.':null,
    revision:r.phase==='c'?'aborted':'untested',delivery:'untested',stop,usage:{calls:r.requests.length,tokens:r.known,missing:r.missing,terminationUnconfirmed:unconfirmed,complete:!r.missing&&!unconfirmed},tools:r.toolCalls??null,automaticRetries:null,operator:r.rounds?.length?'answered frozen questions':'none during generation',evidence,overBudgetOnly:still?{evidence:still,result:read(still)}:null};
}
const rows=runs.map(row),byKey=k=>rows.find(r=>r.run===k);
const pick=(set,side,phase)=>set.map(id=>{const a=byKey(id+phase(id)+side),c=byKey(id+'c'+side),pairedSource=c&&((id==='P1'&&a.run==='P1nA')||(id==='R1'&&a.run==='R1mD'));
 return {...a,...(pairedSource?{revision:c.revision,followUp:c.run,stop:c.stop}:{} )};});
const groups={};for(const side of ['A','D'])for(const [name,set,phase] of [['natural',ids,()=> 'n'],['matched',paired,()=> 'm'],['main',ids,id=>paired.includes(id)?'m':'n']]){
 const chosen=pick(set,side,phase);groups[name+side]={runs:chosen.map(c=>c.run),...breakdown(chosen,set),revisions:chosen.filter(c=>c.followUp).map(c=>c.followUp)};
}
const costs={};for(const side of ['A','D'])for(const phase of ['n','m','c','total']){
 const part=rows.filter(c=>c.run.endsWith(side)&&(phase==='total'||c.stage===phase));const sum=fn=>part.reduce((s,r)=>s+fn(r),0);
 costs[side+phase]={runs:part.length,knownCalls:sum(r=>r.usage.calls),knownTokens:sum(r=>r.usage.tokens),missingUsage:sum(r=>r.usage.missing),uncertainStops:sum(r=>Number(r.usage.terminationUnconfirmed)),elapsedMs:sum(r=>r.elapsedMs),answerWaitMs:sum(r=>r.answerWaitMs)};
}
const main=ids.map(id=>{const pair=(side)=>{const r=byKey(id+(paired.includes(id)?'m':'n')+side);const c=byKey(id+'c'+side);return {...r,...(c?{revision:c.revision,followUp:c.run}:{} )}};return {id,A:pair('A'),D:pair('D')};});
const recorded={basis:lock.code,browser:lock.version,version:lock.env.d.runtimeVersion,protocol:'protocol.md',codeLock:'driver-lock.json',limits:lock.limits,attempts:rows,primary:main.map(x=>[x.id,x.A.run,x.D.run]),groups,costs};
fs.writeFileSync(path.join(root,'matrix.json'),JSON.stringify(recorded,null,2)+'\n');console.log(costs);
const label={time:'时间',messages:'消息数',calls:'调用数',tokens:'token',driver:'驱动异常'};
const result=r=>r.firstAction==='passed'?'首笔和反例通过，变更'+(r.followUp==='P1cA'?'驱动异常':'超消息数'):label[r.stop]+'中止';
const link=r=>`[${result(r)}](runs/${r.run}.json)`;
const table=main.map(({id,A,D})=>`| ${id} | ${paired.includes(id)?'追加同一问答':'短句'} | ${link(A)} | ${link(D)} |`).join('\n');
const costTable=Object.entries(costs).map(([k,v])=>`| ${k} | ${v.runs} | ${v.knownCalls} | ${v.knownTokens.toLocaleString('en-US')} | ${v.missingUsage} | ${v.uncertainStops} | ${(v.elapsedMs/1000).toFixed(1)} | ${(v.answerWaitMs/1000).toFixed(1)} |`).join('\n');
const doc=`# 12 道跨领域短句对照 · 首次结果

**在规定预算内，AISEP 与直接 DeepSeek Harness 都是 0/12。** 首笔、拒绝反例、提出变更后新旧行为全部通过才算一题。原目标为至少 9/12 且每组至少 2/3。两侧均未达标。没有证据说明 AISEP 胜过直接 Harness。大量中止使这次实验也不足以断定二者能力相同。

见[事前口径](protocol.md)、[产品锁](lock.json)、[驱动锁](driver-lock.json)、[去重](dedup.md)、[冻结原话及验收](sealed.json)、[原始 32 次索引](completed.jsonl)、[逐次证据和计分矩阵](matrix.json)。所有完成记录的产品哈希在前后都一致。出题由独立 Carbon High 会话完成，[用量单列](carbon-first.receipt)。由执行代理按冻结规则填写答案，浏览器脚本实操后再复核。内部实验无法双盲，没有真人产品批准。运行浏览器 ${lock.version}。Studio 根据归档副本实操，直接侧加载原文件核对摘要，变更沿用原存储。

## 同等已知信息的主口径

四组各三题。配土、取件、座位有额外问答，因此主口径共同采用匹配输入。另九题采用原短句。表格链接指向首次执行记录，未执行的后续检查均留在分母。

| 题号 | 输入 | AISEP | 直接 Harness |
|---|---|---|---|
${table}

- AISEP 首笔及反例有证据通过 1/12，见[配速](checks/P1nA/operate/result.json)。[反算变更](runs/P1cA.json)收到一次不支持的回答后驱动报 now is not defined，未继续完整分析，记未完成。其余 11 题未在限额内拿到可独立实操的原型。
- 直接侧首笔及反例有证据通过 1/12，见[取件](checks/R1mD/operate-stable/result.json)。[首次量测](checks/R1mD/operate/result.json)因转角色后提示文字仍在而中断。后续核对发现[稳定截图](checks/R1mD/operate-stable/steady.png)未看到该提示，[提取文本](checks/R1mD/operate-stable/steady.txt)保留此前成功码。按原题只计首次核销和拒绝重复两个目标。变更有 9 条 SDK 返回，超过允许的 8 条，不能计入完成。
- 自然短句另计。AISEP 只有配速、配土走到了可操作的原型。配土固定 13 项，不能自由增减，[首笔未通过](checks/P2nA/operate/result.json)。原脚本没有跨行匹配，保留原始反例未测标记。复核[第二项取零的画面文本](checks/P2nA/operate/zero.txt)仍算出 0.0 升，矩阵补记为失败。直接侧[自然配土](checks/P2nD/operate/result.json)通过首笔和反例。匹配配土两侧均超限，因此自然结果单列，不拼成最好成绩。取件与座位一度得到预约或分类摆放方面的偏题追问，追加同一问答给双方也会污染输入。
- 原短句的七个 AISEP 首答为 unsupported，另有两次错路由和一次可视化字段上限误判。后续完整分析反复处理义务缺口、草稿或单位，达到外部实验上限。这揭示了首轮表达与回退成本问题，未证实所有长路径最终都会失败。脚本未单独精确记录第一次可操作的瞬间，矩阵提供实验净耗时、外部答题等待、能获得的累计模型请求时长。未观察到的底层重试与费用未知。

## 成本与超限结果

A 为 Studio 的 deepseek-flash，D 为本机 Harness ${lock.env.d.runtimeVersion} 的 deepseek-v4-flash，两方 high。n 为自然轮，m 为共同追加问答，c 为变更。首轮 210 秒、10 次调用或 SDK 消息、已知 32 万 token。变更 160 秒、8 次、24 万。耗时为任务相加，包含启动与可观测的停止开销，去除答题等待。重叠运行不能据此推算墙钟时间。两种客户端的消息、上下文、缓存及工具消耗口径不同，无法确认后端完全相同。未确认终止行中，零条回报、零个已知 token 均不能推出实际零消耗。已发请求会越线。

| 条件 | 次数 | 已知请求或消息 | 已知 token | 缺用量项 | 终止未确认 | 净秒数 | 答题等待秒 |
|---|---:|---:|---:|---:|---:|---:|---:|
${costTable}

超限文件只作补充。后续用同一份文件和隔离浏览器核对，见[分组增删和非空拒绝](checks/L1nD/retained/result.json)、[座位互换和锁定](checks/I1mD/retained/result.json)、[房源叠加与上限](checks/I2nD/retained-c/result.json)，均观察到首笔与反例行为。房源前两次因点击遮挡和列表变化导致量测中断，第三次改点可见标签，检查图形内容变化和三项上限，未独立量取顶点坐标。取件变更沿用原数据后[旧码、新码和尾号](checks/R1cD/retained/result.json)可操作。以上结果均不回写主成绩。无法确认后台终止的运行仍记未知。未开展正式应用两侧交付比较。

后续产品已看到题目。配土、取件、图表的改进属于[公开开发回归](../2026-12-19-loop/progress.md)，不得再作为这组未知题的首次成绩。下一轮用新题、相同信息分层，单列达成首次操作所需时间、视觉质量和变更保真度。
`;
fs.writeFileSync(path.join(root,'receipt.md'),doc);

