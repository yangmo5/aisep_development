// Offline counterfactual for the archived first turn. Only the disposable localhost server receives POSTs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {buildSystemPromptV2} from '../../../code/agent-v1/server/engine2/prompt.mjs';
import {readCurrentDevelopmentInput} from '../../../code/agent-v1/server/core/project-lifecycle.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const archived=JSON.parse(fs.readFileSync(new URL('../2026-12-14-direct-use/generation.json',import.meta.url)));
const digest=s=>createHash('sha256').update(s).digest('hex');
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-knowledge-replay-'));
const calls=[];
const modelClient={defaultSelection:{},async chat(messages,tools){
  calls.push({roles:messages.map(m=>m.role),hash:digest(JSON.stringify({messages,tools})),userExact:messages.at(-1).content===archived.request,
    messageChars:messages.map(m=>m.content.length),hasRagHeader:messages.some(m=>m.content.includes('Retrieved template defaults'))});
  return {content:JSON.stringify(archived.meta.collection)};
}};
const server=await startServer({dataRoot:scratch,host:'127.0.0.1',port:0,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,
  canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const post=async(p,body)=>{const r=await fetch(server.baseUrl+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}); const j=await r.json(); if(!r.ok)throw new Error(`${r.status} ${JSON.stringify(j).slice(0,780)}`);return j};
try{
  const out=[];
  for(const enabled of [true,false]){
    const start=calls.length;
    const {project}=await post('/api/projects',{title:'Review'});
    const url=`/api/projects/${project.id}/requirement-space/conversation`;
    await post(url,{intent:'requirements',requestId:'knowledge-review-1',topic:'Project overview',materials:[],text:archived.request,quickPrototype:true,...(!enabled&&{useTemplateDefaults:false})});
    const dir=server.store.projectDir(project.id);
    const conv=fs.readdirSync(dir,{recursive:true}).find(id=>path.basename(id)==='conversation.json');
    const turn=JSON.parse(fs.readFileSync(path.join(dir,conv))).turns.at(-1);
    const marker=path.join(dir,'template-norms-applied.json');
    const {working,practices=[]}=readPrototypeTrial(dir,{});
    // This scripted confirmation is confined to an in-memory model fixture in a new temp project.
    const released=await post(url.replace('/conversation','/releases'),{action:'fast-confirm',requestId:'fixture-only',workingRevision:working.revision,workingHash:working.hash,confirmed:true,includeApplicationEnvironment:true});
    const updated=server.store.readProject(project.id);
    const {record}=readCurrentDevelopmentInput(dir,updated);
    const prompt=buildSystemPromptV2({project:updated,projectDir:dir,profile:'concise'});
    const handoff={simulated:true,releaseHash:released.releaseHash,operations:record.input.applicationProfile.contract.http.operations.length,tasks:record.input.tasks.length,
      trialPractices:practices.map(p=>p.id),promptPractices:['form-errors','board-move'].filter(id=>prompt.includes(id+'@1.0.0')),callsAfter:calls.length-start};
    console.log(handoff);
    assert.equal(handoff.callsAfter,1);assert.equal(handoff.trialPractices.length,enabled?2:0);
    assert.deepEqual(handoff.promptPractices,handoff.trialPractices);
    const row={handoff,defaults:enabled?'default':'explicitly disabled',modelStub:calls.slice(start),status:turn.status,promptVersion:turn.result?.meta?.promptVersion,
      pins:turn.knowledgeContext.map(({id,version,hash})=>({id,version,hash})),normChars:turn.normContext?.length??0,
      marker:fs.existsSync(marker)?JSON.parse(fs.readFileSync(marker)).source:null,draftHash:turn.result?.draftHash,
      engineeringRuns:server.store.listRuns(project.id).filter(run=>run.scope!=='requirements_candidate_only').length};
    console.log(row.status,row.modelStub[0].messageChars,row.pins.map(p=>p.id));out.push(row);
    assert.equal(row.pins.length,enabled?2:0);assert.equal(row.modelStub[0].userExact,true);
    assert.equal(row.engineeringRuns,0);assert.equal(row.draftHash,archived.hash);assert.equal(row.modelStub.length,1);
  }
  const report={request:archived.request,liveModelCalls:0,source:'../2026-12-14-direct-use/generation.json',sameMessagesAndTools:out[0].modelStub[0].hash===out[1].modelStub[0].hash,sameDraft:out[0].draftHash===out[1].draftHash,conditions:out};
  assert.equal(report.sameMessagesAndTools,false);
  fs.writeFileSync(new URL('./replay.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
} finally{
  await server.close();
  const target=fs.realpathSync(scratch);
  if(path.dirname(target)===fs.realpathSync(os.tmpdir())&&path.basename(target).startsWith('aisep-knowledge-replay-'))fs.rmSync(target,{recursive:true,force:true});
}
