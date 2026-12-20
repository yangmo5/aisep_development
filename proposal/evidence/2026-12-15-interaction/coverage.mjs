// Existing working versions only, without opening a model or saving user trial data.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const f=n=>path.join(import.meta.dirname,n);
const entries=[];const digest=dir=>{const h=createHash('sha256');for(const n of fs.readdirSync(dir,{recursive:true}).sort()){const p=path.join(dir,n);if(fs.lstatSync(p).isFile())h.update(n).update(fs.readFileSync(p));}return h.digest('hex')};
for(const store of ['studio-forum-v01-short','studio-overnight-showcase','studio-practices','studio-semantics-20261214']){
 const base=f('../../../code/data/'+store+'/projects');
 for(const id of fs.readdirSync(base).filter(n=>/^p_\w+$/.test(n)).sort()){
  const dir=path.join(base,id);const dsl=path.join(dir,'dsl','requirement-space');if(!fs.existsSync(path.join(dsl,'space.json')))continue;
  const before=digest(dsl),t=readPrototypeTrial(dir,{});assert.equal(digest(dsl),before);
  const {status,scenarios}=t.flowCheck;const steps=scenarios.flatMap(s=>s.steps);const failed=scenarios.find(s=>s.status==='failed');
  entries.push({store,id,title:t.title,hash:t.working.hash,view:t.activity?'activity':t.recordBoard?'record-board':t.linkedRecords?'linked':'other',participants:t.participants?.length??0,status,scenarios:scenarios.length,steps:steps.length,deniedWithoutWrite:steps.filter(s=>s.status==='denied'&&!s.changed).length,seeded:scenarios.filter(s=>s.seeded).length,firstFailure:failed&&{scenario:failed.id,reason:failed.reason,step:failed.steps.find(s=>s.reason)}});
 }
}
const counts=Object.fromEntries(['passed','failed','unchecked'].map(status=>[status,entries.filter(r=>r.status===status).length]));
console.log(counts);for(const e of entries)console.log(e.id,e.title,e.view,e.status,e.scenarios,e.steps,e.firstFailure??'');
fs.writeFileSync(f('coverage.json'),JSON.stringify({method:'read-only native trial replay, saved versions, no change to requirement-space files',counts,entries},null,2)+'\n');
