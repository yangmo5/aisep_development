import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {save,temp} from './common.mjs';
import {verify} from './verify.mjs';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const [version,tag=version+'-zero']=process.argv.slice(2),revision=verify(version);
const initial={title:'分装单',summary:'按份数平分纸张',tables:[{key:'parts',label:'分装单',fields:[{key:'share',label:'每份张数',type:'integer'}]}],
 actions:[{key:'split',label:'分装',inputs:[{key:'qty',type:'integer',label:'份数'}],checks:[{when:'qty < 80',message:'请少于80份'}],effects:[{op:'insert',table:'parts',values:{share:'divFloor(100, qty)'}}]}],
 examples:[{name:'五份',steps:[{action:'split',input:{id:'a',qty:5},expect:'allowed'}]}]};
const fixed=structuredClone(initial);fixed.actions[0].checks.unshift({when:'qty != 0',message:'份数不能为零'});
const dataRoot=join(temp,'checks',tag);mkdirSync(dataRoot);
const report={revision,model:'stub',liveCalls:0,generated:false,inputs:[],steps:[],initial,fixed};
const modelClient={defaultSelection:{},async chat(messages){
 const n=report.inputs.length;assert(n<2,'unplanned call');report.inputs.push(messages[0].content.slice(0,50));
 if(n){const {issues,declaration}=JSON.parse(messages[1].content);assert.deepEqual(declaration.rules,initial);assert.equal(issues[0].code,'DRAFT_BOUNDARY_BLOCKED');report.issues=issues;}
 return {content:JSON.stringify({rules:n?fixed:initial})};
}};
const open=()=>startServer({port:0,dataRoot,env:{},loadEnv:false,modelClient,engine:'v2',unifiedIntake:true,enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
let app=await open();
const req=async(path,body)=>{const r=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await r.json();assert.ok(r.ok,JSON.stringify(data).slice(0,300));return data};
try{
 const pid=(await req('/api/projects',{title:'虚构分装'})).project.id,base='/api/projects/'+pid+'/requirement-space';
 const {turn}=await req(base+'/conversation',{requestId:'test.div',intent:'requirements',quickPrototype:true,text:'把100张纸按份数平均分装，每份向下取整，记录每份的数量。份数不能为零且要少于80份。'});
 assert.equal(turn.status,'prototype');assert.equal(report.inputs.length,2);let t=await req(base+'/trials');
 for(const [qty,target] of [[0,'denied'],[80,'denied'],[4,'allowed'],[3,'allowed']]){
  const id='t'+qty,prior=t.worldHash;
  t=await req(base+'/trials',{version:t.version,requestId:'check.'+id,expectedRevision:t.revision,kind:'command',actionId:'action.rules.split',input:{'rules.split.id':id,'rules.split.qty':qty}});
  report.steps.push({qty,before:prior,after:t.worldHash,last:t.last});assert.equal(t.last.status,target);assert.equal(t.worldHash===prior,target==='denied');
 }
 await app.close();app=await open();const saved=await req(base+'/trials');assert.equal(saved.worldHash,t.worldHash);
 report.afterRestart=saved.linkedRecords.tables[0].rows;assert.deepEqual(report.afterRestart.map(r=>r.share),[25,33]);assert.equal(report.inputs.length,2);report.ok=true;
}finally{await app.close();save(tag,report);console.log(tag,report.ok,report.inputs.length,report.afterRestart)}
