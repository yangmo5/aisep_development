import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {resolveDeepSeekConfig} from '../../../code/agent-v1/server/harness/deepseek-adapter.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const source='code/data/studio-roles-1216/projects',dest='code/data/studio-engineering-1217/projects';
const rows=JSON.parse(fs.readFileSync(new URL('../2026-12-17-generation-check/readiness.json',import.meta.url)));
const {options}=readStudioConfig(); const {model,capabilities,available,configured,reasoningEffort}=resolveDeepSeekConfig({env:{...options.env,AISEP_GENERATION_EXECUTOR:'deepseek',AISEP_DSH_EFFORT:'high'}});
console.log({model,available,configured,reasoningEffort});
const snapshot=[];for (const row of rows){
 const id=row.project,dir=path.join(dest,id),src=path.join(source,id);assert.match(id,/^p_[0-9]+_[a-f0-9]+$/);
 if(process.argv.includes('--copy')){assert.ok(!fs.existsSync(dir));fs.cpSync(src,dir,{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')})}
 const ref=process.argv.includes('--original')?src:dir;
 const {space}=readSpaceRecord(ref),r=readReleaseReview(ref),w=readPrototypeTrial(ref),m=space.base.model;
 if(ref===src||process.argv.includes('--copy'))assert.equal(r.working.hash,row.hash);
 const s={project:id,space:space.id,hash:r.working.hash,revision:r.working.revision,world:w.worldHash,flow:w.flowCheck.status,local:!!r.processPrototype,actions:w.commands.length,queries:w.queries.length,model:m.id,qualities:m.qualities?.length,trajectories:space.trajectories.length,fields:space.base.model.entities.length,versions:r.versions.length};
 snapshot.push(s);console.log(id,s.model,s.qualities,s.trajectories,s.local,s.flow);
 if(process.argv.includes('--show')&&/9c0f43|08b8b7/.test(id)){
 for(const op of w.commands)console.log(op.name,op.id,op.inputFields?.map(f=>f.name),op.allowedRoles);
 for(const op of w.queries)console.log(op.name,op.id,op.allowedRoles);
 console.log(space.trajectories.map(t=>t.steps.map(s=>[s.actionId??s.queryId,s.expect?.status])));
 }
}
const file=new URL('baseline.json',import.meta.url);
if(process.argv.includes('--copy'))fs.writeFileSync(file,JSON.stringify({start:'2026-12-17T01:09:02+08:00',target:'2026-12-17T10:09:02+08:00',model,available,configured,reasoningEffort,snapshot},null,2),{flag:'wx'});
if(process.argv.includes('--original'))assert.deepEqual(snapshot.map(r=>[r.project,r.hash,r.world,r.versions]),JSON.parse(fs.readFileSync(file)).snapshot.map(r=>[r.project,r.hash,r.world,r.versions]));
