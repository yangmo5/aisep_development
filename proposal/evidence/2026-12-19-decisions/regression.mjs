import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {createModelClient,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
import {practiceEntries} from '../../../code/agent-v1/server/knowledge/practices.mjs';
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {initialIntakeSources,buildInitialIntake,requireInitialIntakeConfirmation} from '../../../code/agent-v1/server/requirements/space/hci/initial-intake.mjs';
import {canonicalHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
import {choicePolicy} from '../../../code/agent-v1/ui/space/clarification-card.js';
const base=import.meta.dirname,read=name=>JSON.parse(fs.readFileSync(path.join(base,name),'utf8'));
const [wave,mode='open',...ids]=process.argv.slice(2);assert.ok(/^[a-z0-9-]+$/i.test(wave));
const dir=path.join(base,wave);fs.mkdirSync(dir,{recursive:true});
const cfg=readStudioConfig(),config=resolveModelConfig(cfg.options.env),client=createModelClient(config,{maxRetries:0});assert.equal(config.model,'deepseek-flash');
const old=read('../2026-12-19-intent/cases.json');
const tests=[...old,{id:'draft',text:'两个人一起改店里的菜单文案。各自写草稿，提交之前只有自己能看。提交以后对方能看并确认，自己不能确认自己的，确认后才生效。'},{id:'reopen',text:'报障单状态是待处理→处理中→已修好。已修好允许重开回到处理中，还是原单，不限次数。'},{id:'limits',text:'登记宠物洗护单，接单→洗护中→已完成。已完成允许退回洗护中一次，不能再退。'},...read('frozen.json').cases.map((c,i)=>({...c,id:'seen'+(i+1)})),{id:'price',text:'明天花束涨价，还有一批已经接单、明天来取的预订。'},{id:'price2',text:'明天花束涨价，还有一批已经接单、明天来取的旧单。'},{id:'explicit',text:'明天花束涨价，还有一批已经接单、明天来取的预订，旧单也一律按取花价。'},{id:'discount',text:'做个折扣计算器，先打八折，再减 10 元。'},{id:'discount2',text:'做个折扣计算器，先打八折，再减 10 元。折后不足 10 元就不减。'}];
const hash=s=>createHash('sha256').update(s).digest('hex');
async function run(id){const dest=path.join(dir,id+'.json');if(fs.existsSync(dest))throw Error('exists '+dest);const calls=[];const started=Date.now();const result={id,mode,at:new Date().toISOString(),calls};
 const ask=async(messages,tools,options={})=>{assert.ok(calls.length<4,'call budget');if(process.env.REPLAY_FROM&&id.includes('_')&&!calls.length){const replay=read(process.env.REPLAY_FROM+'/'+id.split('_')[0]+'.json');assert.equal(replay.text,result.text);const old=replay.calls[0];calls.push({replay:replay.id,input:old.input,ms:0});return {content:old.output,usage:null};}const start=Date.now(),call={input:hash(JSON.stringify(messages))};calls.push(call);try{const reply=await client.chat(messages,[],{responseFormat:'json_object',temperature:0,reasoningEffort:'high',requestTimeoutMs:120000});call.usage=reply.usage;call.responseId=reply.requestId;call.output=reply.content;return reply;}finally{call.ms=Date.now()-start}};
 try{
 if(id==='seal'){
 const instruction='仅返回JSON {"cases":[{"id":"c1","group":"计算","text":"原话","answer":"仅澄清时按需提供的一句回答或空串","positive":"一笔具体操作和结果","negative":"一个可观察的边界或拒绝及其结果","change":"后续只改一个小规则的一句话","after":"修改后旧记录与新操作的可观察预期"}]}。为一个桌面软件原型产品生成12个彼此不同的陌生小型软件需求。每组3道，按顺序分组为计算（固定参数的数值试算）、时间（同日资源预约）、状态（单件业务记录的流转）、可见性（多身份协作）。每组第一题完整明确，第二题有一个实质未决选择，第三题明确指定与常规相反的规则。每题用户原话是口语一两句话，需求自然切实，核心规则只1到2个，拒绝与修改要有独立可验证依据，不能把没说的额外条件偷偷设为答案。不要论述，不要代码，避免重复题、平台、技术或支付接口。不使用这些已有领域：'+old.map(c=>c.text).join('、')+'、花店调价、打折、留言板、饮水提醒、教室排座、跨部门采购、看房。';
 const reply=await ask([{role:'user',content:instruction}]);const cases=JSON.parse(reply.content).cases;assert.equal(cases.length,12);result.digest=hash(JSON.stringify(cases));console.log('Sealed',cases.length,result.digest);return;
 }
 const [key,branch]=id.split('_');if(mode.startsWith('held'))assert.equal(hash(JSON.stringify(read('frozen.json').cases)),read('frozen.json').digest);const t=mode.startsWith('held')?read('frozen.json').cases[Number(key)-1]:tests.find(c=>c.id===key);const {text}=t;result.text=text;
 const useBase=mode.startsWith('held');const origin='../../../tmp/20261219-decisions-'+(mode==='held-base'?'base':'candidate')+'/code/agent-v1/';
 const factory=useBase?(await import(origin+'server/core/unified-intake.mjs')).withUnifiedIntake:withUnifiedIntake;
 const retrieve=useBase?(await import(origin+'server/knowledge/practices.mjs')).practiceEntries:practiceEntries;
 const policy=useBase?(await import(origin+'ui/space/clarification-card.js')).choicePolicy:choicePolicy;
 const api=factory({modelClient:{chat:ask},prepareIntake:async packet=>({fallback:true,reason:packet.shortcut?.reason}),draft:async packet=>({fallback:true,reason:packet.shortcut?.reason})},{projectId:'sample-'+id,deferWorkspaceView:true,openDecisions:mode==='open'||mode==='held-open'});
 const knowledgeEntries=retrieve(text);const prep=await api.prepareIntake({text,knowledgeEntries,useTemplateDefaults:true});
 result.initial=prep.fallback?'fallback':prep.questions.length?'questions':'candidate';result.reason=prep.reason;result.receipt=prep.receipt;
 if(prep.fallback)return;
 let draftText=text,bundle={userMessages:[{id:'source.user.1',text}],knowledge:knowledgeEntries};
 if(prep.questions.length){result.questions=prep.questions;result.advice=prep.questions.map(policy);if(!branch)return;
 const payload={text},projectId='sample-'+id,requestId='test.request',initialIntake={userMaterials:[]};const intake=buildInitialIntake({projectId,requestId,questions:prep.questions,inputHash:canonicalHash(payload),frozenContext:initialIntake});const original={text,payload,requestId,initialIntake,status:'intake-clarification',result:{intake}};
 const answers=prep.questions.map(q=>({questionId:q.id,text:branch==='fact'?t.answer:branch==='custom'?(key==='price'?'已付定金的旧单保留原价，其他都按取花价。':'减后至少收 1 元，折后不到 1 元就按折后价收。原价 10 元 → 实付 1 元。'):branch?q.options[Number(branch)-1].text:t.answer}));result.answers=answers;
 requireInitialIntakeConfirmation({original,projectId,hasSpace:false,input:{intakeHash:intake.hash,answers}});
 const s=initialIntakeSources(original,answers);bundle.userMessages.push(...s.userMessages);bundle.knowledge=[...(prep.practiceSelection?.selected??knowledgeEntries),...s.questions];draftText+='\n'+s.userMessages[0].text;
 }
 const built=await api.draft({text:draftText,sourceBundle:bundle});result.validation=built.validation?.ok??false;result.kind=built.meta?.surface?.kind??built.draft?.domain;result.reason=built.reason;result.checks=built.meta?.answerChecks;result.plan=built.meta?.surface;
 }catch(e){result.error=[e.name,e.code,e.status];}finally{result.ms=Date.now()-started;fs.writeFileSync(dest,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(id,result.initial,result.kind??result.reason??result.error??'',result.questions?.map(q=>q.text),result.ms,calls.map(c=>c.usage?.total_tokens));}}
const queue=[...ids];await Promise.all(Array.from({length:Math.min(2,ids.length)},async()=>{while(queue.length)await run(queue.shift())}));
