import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {createModelClient,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
import {createTemplateRagIndex} from '../../../code/agent-v1/server/requirements/space/hci/rag.mjs';
import {practiceEntries} from '../../../code/agent-v1/server/knowledge/practices.mjs';
import {withUnifiedIntake,canStartUnified} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {canStartTimer} from '../../../code/agent-v1/server/core/session-timer.mjs';import {canStartProcess} from '../../../code/agent-v1/server/core/process-intake.mjs';import {canStartActivity,requiresActivityAnalysis,recordBasedReminder} from '../../../code/agent-v1/server/core/activity-intake.mjs';
const base=import.meta.dirname, file=x=>path.join(base,x), read=x=>fs.readFileSync(file(x),'utf8'), json=x=>JSON.parse(read(x)), save=(x,data)=>fs.writeFileSync(file(x),JSON.stringify(data,null,2)+'\n',{flag:'wx'}), hash=x=>createHash('sha256').update(x).digest('hex');
const cases=json('cases.json'),cfg=readStudioConfig(),config=resolveModelConfig(cfg.options.env),model=createModelClient(config,{maxRetries:0});
assert(model&&config.model==='deepseek-flash'&&cfg.summary.intake==='unified'&&cfg.summary.narrativeGate==='advisory'&&cfg.summary.workflow==='workflow-v3');
const open=`你是和业务用户一起设计桌面软件的产品经理。本轮只理解用户想做成什么事，暂不写代码。用自然中文，简洁且具体。用户原话及后续明确修改优先。保留对象、动作、约束、例外和排除项。用户没说的推断不能算已决定的事实。若是后续修改，返回更新后的完整理解，保留仍然有效的规则，撤销被替换的旧规则。过去的回复只是一份草案。仅当分歧实质影响主要业务时，问零到四个必要问题，有把握就直接开始。每个问题用一句话。给出一到两个最能区分做对与做错的具体试用例子，含可观察结果。示例不能变成政策。参考资料若有，仅供参考。只返回 JSON，格式为 {"goal":"目标","facts":["已知业务规则"],"suggestions":["可选建议"],"questions":["需要用户决定的问题"],"checks":["示例及预期结果"]}。没有内容的数组留空。`;
const adapt=`\n结合当前项目筛选参考资料，按实际情况沿用、改造、合并或舍弃，也可提出自有做法。把有用的结果落实到上述业务理解、问题或试用例子里。另加一个内部字段 guidance，作为以后修改时可复用的项目指导，内容为简短条目数组，每项形如 {"from":["参考编号，没有则为空数组"],"use":"沿用、改造、合并、舍弃或自拟","decision":"适用于本项目的具体建议或需要防止照搬的事项"}。没有有用建议时可空，不输出推理过程。`;
let seed=19122026;function shuffle(a){for(let i=a.length-1;i>0;i--){seed=seed*16807%2147483647;const j=seed%(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}
const refsFor=(q,index)=>[...index.search(q,{limit:8,hybrid:true}).filter(h=>h.templateId!=='mobile_app'&&h.text.length<=1400).slice(0,3).map(h=>({key:h.clauseId,version:h.templateVersion,hash:h.sourceHash,text:h.text})),...practiceEntries(q).slice(0,2).map(p=>({key:p.id,version:p.version,hash:p.hash,text:p.text}))].map((r,i)=>({id:'R'+(i+1),...r}));
const mode=process.argv[2];
if(mode==='seal'){
 const index=createTemplateRagIndex();const refs={};for(const c of cases){const b={text:c.text,quickPrototype:true};assert(!canStartTimer(b)&&!canStartProcess(b)&&!canStartActivity(b)&&(!requiresActivityAnalysis(b.text)||recordBasedReminder(b.text))&&canStartUnified(b));refs[c.id]=refsFor(c.text,index);if(c.change)refs[c.id+'u']=refsFor(c.text+'\n'+c.change,index)}
 save('references.json',refs);const jobs=(ids,arms,wave)=>shuffle(ids.flatMap(({id})=>arms.split('').map(arm=>({id,arm,wave}))));
 save('order.json',[...jobs(cases,'ABCD','first'),...jobs(cases.filter(c=>refs[c.id].length),'BCD','repeat'),...jobs(cases.filter(c=>c.change),'BCD','update')]);
 save('seal.json',{time:new Date().toISOString(),index:[index.templateCount,index.documentCount],model:config.model,effort:'high',hashes:Object.fromEntries(['cases.json','protocol.md','references.json','order.json','run.mjs','../../../code/agent-v1/server/core/unified-intake.mjs','../../../code/agent-v1/server/core/collection-intake.mjs'].map(x=>[x,hash(read(x))]))});console.log(json('seal.json'),json('order.json').length);process.exit();
}
for(const [x,h] of Object.entries(json('seal.json').hashes))assert.equal(hash(read(x)),h);const refs=json('references.json');
const name=({wave,id,arm})=>'raw/'+wave+'-'+id+arm+'.json';
async function run(job){const {id,arm,wave}=job;const dest=name(job);const c=cases.find(c=>c.id===id),text=c.text,update=wave==='update';const reference=arm==='B'||arm==='A'?[]:refs[id+(update?'u':'')];const started=Date.now(),rec={...job,at:new Date(started).toISOString(),model:config.model,refs:reference.map(e=>e.key)};let count=0;
 async function ask(messages,tools=[],options={}){if(count)throw Object.assign(Error('boundary'),{code:'continuation'});count++;const {responseFormat='json_object',temperature=0,maxTokens}=options;rec.request={messages,temperature,maxTokens,reasoningEffort:'high',responseFormat};rec.requestHash=hash(JSON.stringify(rec.request));const t=Date.now();let res;
 try{res=await model.chat(messages,tools,{responseFormat,temperature,maxTokens,reasoningEffort:'high',requestTimeoutMs:120000})}finally{rec.ms=Date.now()-t}
 rec.usage=res.usage;rec.responseId=res.requestId;rec.finish=res.finishReason;rec.answer=res.content;return {content:res.content,usage:res.usage};}
 try{if(arm==='A'){
 const workflow=withUnifiedIntake({modelClient:{chat:ask},prepareIntake:async packet=>({fallback:true,reason:packet.shortcut?.reason})},{projectId:'isolated-'+id,deferWorkspaceView:true});
 const knowledgeEntries=practiceEntries(text);rec.refs=knowledgeEntries.map(p=>p.id);const result=await workflow.prepareIntake({text,useTemplateDefaults:true,knowledgeEntries});rec.native=result;
 rec.outcome=result.fallback?'full':result.questions?.length?'questions':'candidate';
 }else{
 let content=text;if(update){const prior=json(name({...job,wave:'first'}));if(prior.outcome!=='ok')throw Object.assign(Error('missing'),{code:'missing-first'});content=JSON.stringify({最初原话:text,上次草案:JSON.parse(prior.answer),上次参考编号:prior.refs.map((key,i)=>['R'+(i+1),key]),用户本次补充:c.change});}
 const materials=reference.length?'\n本次参考资料（编号仅在本轮有效）\n'+JSON.stringify(reference.map(({id,key,text})=>({id,key,text}))):'';
 await ask([{role:'system',content:open+(arm==='D'?adapt:'')+materials},{role:'user',content}]);const a=JSON.parse(rec.answer);rec.outcome=typeof a.goal==='string'&&['facts','suggestions','questions','checks'].every(k=>Array.isArray(a[k])&&a[k].every(v=>typeof v==='string'))?'ok':'format';
 }}catch(e){rec.outcome=e.code==='continuation'?'continuation':e instanceof SyntaxError?'format':'error';rec.error=e.code||e.name;rec.http=e.status??null;}
 rec.count=count;rec.elapsed=Date.now()-started;save(dest,rec);console.log(wave,id+arm,rec.outcome,rec.error??'',rec.http??'',rec.ms,rec.usage?.total_tokens??'?');return rec;
}
if(!['pilot','rest'].includes(mode))throw Error('use seal, pilot, rest');fs.mkdirSync(file('raw'),{recursive:true});const jobs=json('order.json').filter(j=>!fs.existsSync(file(name(j))));
if(mode==='pilot'){await run(jobs[0]);}else for(const phase of ['first','repeat','update']){const queue=jobs.filter(j=>j.wave===phase);let failed=0;await Promise.all(Array.from({length:4},async()=>{while(queue.length&&failed<3){const res=await run(queue.shift());if(res.outcome==='error')failed++;}}));if(failed>=3)break;}
