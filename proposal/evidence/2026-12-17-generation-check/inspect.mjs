// From repo root. Read running Studio, exercise only local draft suggestions on private copies.
import {suggestProcessReview,projectOperationCapabilities,compileDirectReleaseContract} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
const src=path.resolve('code/data/studio-roles-1216/projects'),tmp=fs.realpathSync(os.tmpdir()),scratch=fs.mkdtempSync(path.join(tmp,'aisep-generation-check-'));
const get=async path=>{const res=await fetch('http://127.0.0.1:4356/api/projects/'+path);if(!res.ok)throw Error(res.status);return res.json()};
const list=[];const error=e=>({code:e.code||e.name,message:e.message.slice(0,210),detail:[...new Set((e.diagnostics||e.blockers||e.details?.diagnostics||[]).map(x=>x.code||x.message?.slice(0,100)))]});
try{
for(const id of fs.readdirSync(src).filter(s=>s.startsWith('p_'))){
 const dir=path.join(scratch,id);fs.cpSync(path.join(src,id),dir,{recursive:true});const prefix=id+'/requirement-space/';
 const [r,w,env,t]=await Promise.all(['releases','workbench','application-environment','trials'].map(k=>get(prefix+k)));const l=readReleaseReview(dir);assert.equal(l.working.hash,r.working.hash);assert.equal(t.working.hash,r.working.hash);
 const v={project:id,space:w.space.id,revision:r.working.revision,hash:r.working.hash,flow:t.flowCheck?.status,commands:t.commands.length,queries:t.queries.length,capabilities:r.capabilities.length,offeredLocal:!!r.processPrototype&&!r.archivedScenarioSeed&&!r.suggestion&&!r.contract,hasContract:!!r.contract,selectedEnvironment:!!env.selected,versions:r.versions.length,hasDraft:!!r.suggestion};list.push(v);
 if(v.offeredLocal){try{const result=suggestProcessReview(dir,{workingRevision:l.working.revision,workingHash:l.working.hash});const draft=readReleaseReview(dir);v.local={ok:!!result.ok,saved:!!draft.suggestion,contract:!!draft.contract,revision:draft.working.revision,capabilities:draft.capabilities.length}}catch(e){v.local=error(e)}}
 else if(!r.processPrototype){try{const check=compileDirectReleaseContract(dir);v.unsupportedOfflineProjection={operations:check.operations.length}}catch(e){v.unsupportedOfflineProjection=error(e)}}
 if(!r.processPrototype){
  // Diagnostic only. No model or product approval. Compare preflight after adding declared operation references locally.
  try{const projected=projectOperationCapabilities(dir,l.working);v.projected=projected.added.length;
   const check=compileDirectReleaseContract(dir);v.afterProjection={ok:true,operations:check.operations.length,scenarios:check.suggestion.specification.scenarios.length,criteria:check.suggestion.acceptance.length};
  }catch(e){v.afterProjection=error(e)}
 }
 const after=await get(prefix+'trials');v.originalUnchanged=after.worldHash===t.worldHash&&after.working.hash===t.working.hash;assert.ok(v.originalUnchanged);console.log(v.space,v.flow,v.commands,v.queries,v.capabilities,v.offeredLocal,v.local??v.afterProjection);
}
fs.writeFileSync(new URL('readiness.json',import.meta.url),JSON.stringify(list,null,2));
}finally{if(fs.realpathSync(scratch)===scratch&&path.dirname(scratch)===tmp&&path.basename(scratch).startsWith('aisep-generation-check-'))fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3});}
