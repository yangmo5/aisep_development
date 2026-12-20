import assert from 'node:assert/strict';import fs from 'node:fs';import {sha,read,hash,now,file,put}from'./shared.mjs';import{pick}from'./kit.mjs';
const scope=read('holdout-scope.json'),start=read('holdout-start.json');assert.equal(hash('holdout-scope.json'),start.scope);assert.equal(start.events.length,24);
const details={initial:{H05:['pairedretry','只能手填到期日，没问日期来源'],H06:['pairedretry','能录一行字，拖不动字距'],H07:['pairedearly','排练主从记录缺必到名单和版本'],H09:['pairedearly','只能记箱子，无标签组合'],H10:['pairedretry','五个值入表，零直径仍写入第二行'],H11:['pairedearly','同一主持人重叠两场都写入']},locked:{H01:['pairedlock','拒绝零长度，复制和排序变成追问'],H04:['pairedlock','已说配比和预占，仍是手填价格'],H05:['pairedretrylock','仍只提供名称和手填到期日'],H07:['pairedlock','仍无必到名单和版本'],H08:['pairedlock','已说冲突条件，仍无人员和车辆排班'],H09:['pairedlock','能建两个 A-03，缺标签'],H10:['pairedlock','拒绝零值与 21 次，复制参数变成追问']}};
const rows=[];
for(const key of scope.include){const q=pick(key),row={key,title:q.title,family:q.family};for(const arm of ['initial','locked']){
 const files=[];const phases=[];const source=start.events.find(e=>e.key===key&&e.arm===arm);assert.equal(hash(source.path),source.sha);
 for(const n of ['0','answer','more']){const path=arm+'/'+key+'-'+n+'.json';if(!fs.existsSync(file(path)))break;const e=read(path);assert.ok(e.end&&!e.failure);files.push(path);phases.push({status:e.status,cut:e.cut??null,questions:e.questions?.length||0,calls:e.events.length,knownTokens:e.total,unknown:e.unknown,ms:Date.parse(e.end)-Date.parse(e.started)});}
 const last=phases.at(-1),trial=last.status==='prototype';const out={files,phases,prototype:trial,action:false,negative:false,changeTried:false,complete:false};
 if(trial){const [tag,reason]=details[arm][key];const receipt=tag+'/'+key+'.json',r=read(receipt);files.push(receipt);out.note=reason;out.actionMs=null;
 if(arm==='locked'&&['H01','H10'].includes(key)){assert.equal(r.changeStatus,'clarification');assert.equal(r.steps.length,2);out.action=out.negative=out.changeTried=true;out.actionMs=r.steps[0].ms;const f=tag+'/'+key+'-feedback.json';files.push(f);assert.deepEqual(JSON.parse(fs.readFileSync(file(tag+'/'+key+'-feedback-1.txt'),'utf8')),{unsupported:true});}
 else {assert.equal(r.pass,true);assert.equal(r.taskPass,false);out.missing=r.gap;}}
 else if(last.cut==='tokens')out.note='本轮预算中止';else {assert.equal(key,'H12');assert.equal(arm,'locked');assert.deepEqual(read(files.at(-1)).questions,read(files.at(-2)).questions);out.note='已答身份与收款仍重问';}
 row[arm]=out;}rows.push(row);}
const report={at:now(),scope:start.scope,internal:true,totals:{},rows};
for(const arm of ['initial','locked']){const a=rows.map(r=>r[arm]);report.totals[arm]={started:a.length,firstPrototype:a.filter(o=>o.phases[0].status==='prototype').length,asked:a.filter(o=>o.phases[0].questions).length,tokensCut:a.filter(o=>o.phases.at(-1).cut==='tokens').length,...Object.fromEntries(['prototype','action','negative','changeTried','complete'].map(k=>[k,a.filter(o=>o[k]).length]))};}
const score=({files,note})=>`[${note}](${files.at(-1)})`;
const md=`# 12 条内部留出 · 锁版配对结果

**严格全程通过均为 0/12。** 事先要求 9/12，四类各 2/3，均未达到。新增成功 0，原有成功 0，退化 0，两版都未通过 12。每类都是 0/3。开工版 6 题出现原型，锁定版即时 3 题、答题后另 4 题。首个指定动作和反例从 0/12 到 2/12，均卡在变更。就这组样本不能声称泛化已解决。

|案例|开工版|锁定版|
|---|---|---|
${rows.map(({key,title,initial,locked})=>`|${key} ${title}|${score(initial)}|${score(locked)}|`).join('\n')}

## 如何读这些数字

- [原任务](../../plans/2026-12-15-aisep-end-to-end.md)与[预算](plan.json)事先登记。模型使用 DeepSeek Flash，推理 high。没有传单次生成长度。每轮请求和时间上限独立，预算到顶只说明本实验未交付。不能当成业务逻辑错误，也不等于模型无法完成。
- [锁定清单](candidate.json)在[核对范围](holdout-scope.json)前完成。原 H04 与开发补题 X08 重合，在首次执行前换同类别第一份有效新题，原件保留。H05 与效期类、H07 与点名类相邻，H08 与 H12 都涉及派工和库存。这是内部留出，无独立外部评委。
- [24 次起跑](holdout-start.json)只给原始开场白。答题为模拟，按各版实际提出的问题给相应片段，没有把隐藏验收直接塞回首轮。H12 额外两项岗位选择是模拟假设，第二次出现相同两题时终止。没有透露的规则记作未覆盖，不能归责于模型违反已知要求。H04、H08 是明确说过后仍丢失的强反例。
- 表中的成功指完成规定业务，不按能打开、脚本完成或类似界面计。主操作不成立时不假造前置记录，也不发无依据的后续变更，保留在分母。仅锁定版 H01、H10 达到变更前提，均实际送出且返回不支持。计时见[分阶段数据](holdout-report.json)，首操作毫秒从浏览器启动该项目起算，排除了人工或模拟思考。
- H05、H10 的早期截图容器与浏览器 serviceWorkers 选项冲突，修改检查程序后使用原项目副本复核，无新增模型请求。复核不修改原始版本或原始模型结果。此后同题都已公开，只作开发回归。
`;
put('holdout-report.json',report);put('holdout-report.md',md);console.log(report.totals);
