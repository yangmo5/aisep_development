import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const [flag,run='live',cases='AWLF']=process.argv.slice(2);
const file=path.join(import.meta.dirname,run+'.json');
if(flag!=='--live'||!/^\w+$/.test(run)||fs.existsSync(file)||!/^[AWLF]+$/.test(cases))throw Error('Use --live NEW_LABEL CASES');
const {options}=readStudioConfig({overrides:{port:0,dataDir:fs.mkdtempSync(path.join(os.tmpdir(),'aisep-questions-live-'))}});
const app=await startServer({...options,enableTitleGeneration:false}),real=app.modelClient,send=real.chat.bind(real);
const report={model:real.defaultSelection.model,effort:real.defaultSelection.reasoningEffort,started:new Date().toISOString(),calls:[],steps:[]};
const save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
let phase='start';
real.chat=async(...args)=>{
 if(report.calls.length>=16)throw Error('Call budget reached');
 const start=Date.now(),call={phase,model:args[2]?.model||report.model,effort:args[2]?.reasoningEffort||report.effort};report.calls.push(call);save();
 try{const response=await send(...args);const u=response.usage;Object.assign(call,{actual:response.model,input:u?.prompt_tokens,output:u?.completion_tokens,total:u?.total_tokens});return response;}
 catch(e){call.error=e.code??e.name;throw e;}finally{call.ms=Date.now()-start;console.log(call);save();}
};
async function api(uri,body){const response=await fetch(app.baseUrl+uri,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});const data=await response.json();if(!response.ok)throw Error(`${response.status} ${data.code||data.error?.code||'HTTP error'}`);return data;}
const newProject=async title=>(await api('/api/projects',{title})).project.id;
const base=id=>`/api/projects/${id}/requirement-space`;
const getTrial=id=>api(base(id)+'/trials');
async function step(id,key,input,expected){phase=key;const before=report.calls.length,start=Date.now(),record={key,id,input,expected};report.steps.push(record);save();
 try{const {turn}=await api(base(id)+'/conversation',{requestId:'live.'+key,...input});const questions=(turn.result.intake||turn.result.clarification)?.questions??[];
 const gaps=turn.workflowAnalysis?.analysis?.gaps??[];
 Object.assign(record,{status:turn.status,code:turn.result.code,schema:turn.result.clarification?.schema,questions,translations:turn.result.questionTranslations??gaps.filter(g=>g.zhCN).map(g=>({id:g.id,zhCN:g.zhCN})),deferred:turn.result.deferredQuestions,stage:turn.workflowAnalysis?.stage,reason:turn.result.message?.slice(0,400)});
 console.log(key,record.status,record.code,questions.length,record.translations.length);return turn;
 }catch(e){record.error=e.message;console.log(key,e.message);}finally{record.ms=Date.now()-start;record.calls=report.calls.length-before;save();}}
const request='员工填写金额、用途和日期提交报销。超过1000元需要主管审批，低于1000元直接待付款。主管驳回必须写明原因。财务负责付款，按月统计报销。';
const start=text=>({intent:'requirements',quickPrototype:true,text,materials:[]});
try{
 assert.ok(real.configured);assert.equal(report.model,'deepseek-flash');assert.equal(report.effort,'high');
 if(cases.includes('A')||cases.includes('F')){
 const id=await newProject('费用报销');const first=await step(id,'approval',start(request),'Only ask about equality. No model call.');const card=first?.result.intake;
 if(card?.questions[0]?.id==='approval-equality'){
 const result=await step(id,'answer',{intent:'confirm-intake',intakeRequestId:first.requestId,intakeHash:card.hash,answers:[{questionId:'approval-equality',text:card.questions[0].options[0].text}]},'Prototype with 1000.00 requiring review.');
 if(result?.status==='prototype'){
 const t=await getTrial(id);report.threshold=t.recordBoard?.approval?.threshold;
 if(cases.includes('F')){const reference={projectId:id,objectId:t.recordBoard.queryId,objectKind:'query',workingRevision:t.working.revision,workingHash:t.working.hash,quote:'报销单'};
 await step(id,'feedback',{intent:'feedback',text:'修改报销审批规则，按金额分为三级审批，每笔只交给对应级别的审批人，分界金额和负责人还没定。',reference},'One to four questions, existing prototype unchanged.');const after=await getTrial(id);report.unchanged=JSON.stringify([t.working,t.worldHash,t.revision,t.recordBoard.rows])===JSON.stringify([after.working,after.worldHash,after.revision,after.recordBoard.rows]);save();}
 }}}
 if(cases.includes('W'))await step(await newProject('饮水提醒'),'water',start(fs.readFileSync(path.join(import.meta.dirname,'../2026-12-15-water/input.txt'),'utf8')),'Prototype from name and background only. No questions.');
 if(cases.includes('L'))await step(await newProject('借阅服务'),'library',start('做一套图书借阅系统，读者申请借阅，具体是否需要管理员审核还没定。逾期后能不能继续借书也没想好。'),'Clarify unresolved choices with bilingual display copy.');
}finally{report.ended=new Date().toISOString();save();await app.close();}
