import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {load,file} from './fixtures.mjs';
import {verify} from './lock.mjs';
import {cases,read} from '../2026-12-15-cross-domain/shared.mjs';
const {readStudioConfig}=await load('studio-config.mjs');
const {createModelClient,resolveModelConfig}=await load('agent-v1/server/model.mjs');
const id=process.argv[3]??'draw';assert.equal(process.argv[2],'--live');assert.ok(!existsSync(file(id+'.json')));
const exclude=[...cases.historical,...cases.public,...['G1','G2','G3','H1','H2','H3'].flatMap(n=>read((n[0]==='H'?'sealed/':'random/')+n+'.json'))].map(c=>c.title);
exclude.push('即时聊天与群组','消息往返','前台派维修单','任何派工或接单','会议室与其他预约','书架与图书','同名展柜','容量名额','计时器与提醒','网络论坛','记账','待办列表','失物招领','标本采集','小组登记作品','抽签','果园采摘','座位与排期','交接台账','标签打印','水量记录','饮水','二手物品出售','班级、培训报名');
const tag=process.argv[4]??'lock';
if(tag!=='lock')exclude.push('名片与联系人','蜂箱与检查估算','电梯征询与投票','设备维护日期','路况登记','测量点数据与阈值','试用身份即时通信','维修派单','预约冲突');
const prompt=`除了以下用过的业务及其近邻（${[...new Set(exclude)].join('、')}），请随机给三个不同领域的完整小型电脑软件需求。按顺序各一个：个人实用工具，带一项简单计算或状态变化的工具，多人协作的小软件。像真实用户一样只用一句很短的口语开场白，点明核心动作与希望看到的结果。每题都要独立完整，能在一台电脑上用样例数据试，不要求外部接入。不要另设开场白无法推知的隐藏硬约束。只返回 JSON 对象 {"cases":[{"title":"简短标题","firstMessage":"十至四十五字用户第一句话","background":"谁为什么要做","success":"可观察的主流程与验收预期","edge":"一个边界情形"}]}。不要给技术方案。`;
const record={lock:verify(tag),origin:'Separate DeepSeek Flash high call without product instructions. Use all three in order, no replacement.',prompt,started:new Date().toISOString(),requests:[]};
const client=createModelClient(resolveModelConfig(readStudioConfig().options.env),{maxRetries:0,fetchImpl:async(url,init)=>{
 assert.match(url,/^https:\/\/api\.deepseek\.com\/(?:v1\/)?chat\/completions$/);const b=JSON.parse(init.body);assert.equal(b.model,'deepseek-flash');assert.equal(b.reasoning_effort,'high');
 const q={model:b.model,effort:b.reasoning_effort,stage:'new case authoring'};record.requests.push(q);const start=Date.now();const res=await fetch(url,{...init,redirect:'error'});q.http=res.status;q.ms=Date.now()-start;return res;
}});
try{const res=await client.chat([{role:'user',content:prompt}],[],{reasoningEffort:'high',responseFormat:'json_object',temperature:1,requestTimeoutMs:240000});record.requests[0].usage=res.usage;record.requests[0].answer=res.content;record.cases=JSON.parse(res.content).cases;assert.equal(record.cases.length,3);console.log(record.cases.map(c=>c.firstMessage));}
catch(e){record.code=e.code??e.name;console.log(record.code);process.exitCode=1;}
finally{record.finished=new Date().toISOString();writeFileSync(file(id+'.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});}
