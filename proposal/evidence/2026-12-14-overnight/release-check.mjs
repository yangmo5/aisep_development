import assert from 'node:assert/strict';
import {approvalChange} from '../../../code/agent-v1/server/core/approval-change.mjs';
import {textRuleChange} from '../../../code/agent-v1/server/core/text-rule-change.mjs';
import {parseApprovalRequest} from '../../../code/agent-v1/ui/shared/approval-request.js';
// Isolated release preflight. No customer project and no user approval. The
// application's own checks still run. There is no model transport in this mode.
import fs from 'node:fs';
import path from 'node:path';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const here=import.meta.dirname,code=path.resolve(here,'../../../code');
for(const run of process.argv.slice(2)){
 const meta=JSON.parse(fs.readFileSync(path.join(here,run+'.json'),'utf8'));
 if(!/^p_\d+_[a-f0-9]+$/.test(meta.id)||meta.status!=='prototype')throw Error('Use a successful isolated experiment');
 const dataDir=fs.mkdtempSync(path.join(code,'data','overnight-release-'));
 fs.cpSync(path.join(code,'data/studio-overnight/projects',meta.id),path.join(dataDir,'projects',meta.id),{recursive:true});
 const {options}=readStudioConfig({overrides:{dataDir,port:0},env:{}});
 const record={run,id:meta.id,dataDir:path.basename(dataDir),approval:'scripted on disposable clone only',modelCalls:0,started:Date.now()};
 const server=await startServer({...options,loadEnv:false,modelClient:{defaultSelection:{},chat:async()=>{record.modelCalls++;throw Error('unavailable');}},enableTitleGeneration:false});
 try{
  const base=server.baseUrl+'/api/projects/'+meta.id;
  const getTrial=async()=>await(await fetch(base+'/requirement-space/trials')).json();
  let trial=await getTrial();
  if(process.env.RELEASE_SUFFIX==='-edited'){
    assert.equal(run,'expense-final');
    const root=server.store.projectDir(meta.id);
    const data=await fetch(base+'/requirement-space/trials',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'examples',version:trial.version,expectedRevision:trial.revision,working:trial.working,requestId:'demo-edited-base'})});
    assert.equal(data.status,200);trial=await data.json();record.sampleCount=trial.recordBoard.rows.length;
    assert.equal(record.sampleCount,4);const original=trial.worldHash;record.edits=[];
    for(const [command,selection] of [[approvalChange,parseApprovalRequest('把审批门槛改成5000元')],[textRuleChange,{field:'f2',max:3,request:'把用途上限改成3字'}]]){
      const {revision,hash}=trial.working;
      const preview={mode:'preview',locale:'zh-CN',working:{revision,hash},selection};const change=command(root,preview);
      command(root,{...preview,mode:'adopt',receipt:change.receipt,requestId:'scripted-change-'+revision});
      trial=await getTrial();assert.equal(trial.worldHash,original);
      record.edits.push({source:selection.request,revision:trial.working.revision,illustrations:change.sampleEdits?.length,priorWorldUnchanged:true});
    }
  }
  const working=record.working=trial.working;
  const res=await fetch(base+'/requirement-space/releases',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'fast-confirm',requestId:'experiment.release.'+run,workingRevision:working.revision,workingHash:working.hash,confirmed:true,includeApplicationEnvironment:true})});
  const r=await res.json();const life=await (await fetch(base+'/lifecycle')).json();
  Object.assign(record,{http:res.status,ok:r.ok,code:r.error??r.blockers?.[0]?.code,message:r.message??r.blockers?.[0]?.message,diagnostics:r.diagnostics?.slice(0,5),blockers:r.blockers?.slice(0,6),developmentInputHash:r.developmentInputHash,baselineId:r.baselineId,tasks:r.tasks,stages:Object.keys(r.stages??{}),profile:r.applicationProfile?.id,current:life.development?.current,permitted:life.permittedActions?.start,elapsedMs:Date.now()-record.started});
 }finally{await server.close();fs.writeFileSync(path.join(here,'release-'+run+(process.env.RELEASE_SUFFIX??'')+'.json'),JSON.stringify(record,null,2)+'\n');console.log(JSON.stringify(record).slice(0,760));}
}
