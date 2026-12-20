// Build separate, editable Studio projects. These are test fixtures: no
// human decision, approval, application build or live inference is involved.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
const root=resolve(import.meta.dirname,'../../..'), ev=join(root,'proposal/evidence/2026-12-20-audience');
const [tag='studio']=process.argv.slice(2);assert.match(tag,/^\w+$/);
const read=name=>JSON.parse(readFileSync(join(ev,name+'.json'),'utf8'));
const cases=read('cases'),brief=read('../2026-12-20-rdl-v2/brief'),card=brief.questions[0];
const reconstructed={decisions:[{source:brief.text,text:card.text,options:card.options.map(o=>o.text),reason:card.recommendation.reason}]};
const config=readStudioConfig({root:join(root,'code')});const dataRoot=join(root,'tmp/audience',tag);mkdirSync(dataRoot);
const manifest={live:0,approvals:0,simulated:true,briefQuestion:'reconstructed from archived question, answer texts and reason',projects:[]};
const responses=[];const app=await startServer({...config.options,modelClient:{defaultSelection:read('fresh-watch').selected,async chat(){assert.ok(responses.length);return {content:responses.shift()};}},port:0,dataRoot,enableTitleGeneration:false,newTrialBackend:'rdl-v2'});
async function post(path,body){const r=await fetch(app.baseUrl+path,body?{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{});const value=await r.json();assert.ok(r.ok,value.error);return value;}
try{
 for(const [id,title] of [['news','留言板 · 访客只读'],['public','留言板 · 直接公开'],['team','维修工单 · 全体维修员'],['handler','维修工单 · 经手人'],['watch','观鸟社 · 目击记录'],['review','留言板 · 先审后发']]){
  const restricted=['team','handler'].includes(id),watch=id==='watch';
  const reply=read((restricted?'inverse':watch?'fresh':id==='news'?'third':'before')+'-'+id);
  const pid=(await post('/api/projects',{title})).project.id;
  const base='/api/projects/'+pid+'/requirement-space/';
  const ask=async payload=>(await post(base+'conversation',{requestId:'replay.'+randomUUID(),...payload})).turn;
  if(!watch)responses.push(restricted?read('inverse-reverse').content:JSON.stringify(reconstructed));
  responses.push(reply.content);
  let turn=await ask({intent:'requirements',text:cases[restricted?'reverse':watch?'watch':'brief'].input,quickPrototype:true});
  if(!watch){
   assert.equal(turn.status,'intake-clarification');const {hash,questions:[q]}=turn.result.intake;
   assert.ok(q.options.some(o=>o.text===reply.answer));
   turn=await ask({intent:'confirm-intake',intakeRequestId:turn.requestId,intakeHash:hash,answers:[{questionId:q.id,text:reply.answer}]});
  }
  assert.equal(turn.status,'prototype');assert.equal(responses.length,0);
  let v=await post(base+'trials');assert.equal(v.contract.peerCheck.status,'passed');
  const send=async body=>{v=await post(base+'trials',{version:v.version,expectedRevision:v.revision,requestId:randomUUID(),...body});};
  const role=async (n,participant=1)=>send({kind:'role',roleId:'role.r'+n,participant});
  const add=async (...values)=>{
   const op=v.commands[0];const input=Object.fromEntries(op.inputs.map(f=>[f.id,f.id.endsWith('.id')?randomUUID():values.shift()]));
   await send({kind:'command',actionId:op.id,input});assert.equal(v.last.status,'allowed');
  };
  if(restricted){await add('打印机','更换墨盒后仍然漏墨');await add('会议室投影仪','无法识别信号源');await role(2);}
  else if(watch){await add('红嘴鸥','湖心岛');await role(1,2);await add('白鹭','湿地栈道');await role(2);}
  else if(id==='review'){await add('周六的读书会还有空位吗？');await role(1,2);await add('图书角收到了三本新书。');await role(2);}
  else if(id==='news'){await add('本周读书会改到周日下午两点。');await send({kind:'role',roleId:'role.r2'});}
  else await add('周末来交换一本你最喜欢的书吧。');
  const result={id,title,pid,answer:reply.answer,role:v.roleId,rows:v.linkedRecords.tables[0].rows.length,observation:v.contract.peerCheck};
  manifest.projects.push(result);console.log(id,pid,result.rows);
 }
}finally{await app.close();writeFileSync(join(ev,tag+'.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});}
