import {load,save} from './common.mjs';
import assert from 'node:assert/strict';
const results=[];const base='http://127.0.0.1:4389';
for(const p of load('final-http').projects){
 const res=await fetch(base+'/api/projects/'+p.pid+'/requirement-space/trials');assert(res.ok);
 const t=await res.json();const u=base+'/?lang=zh-CN&project='+p.pid;assert((await fetch(u)).ok);
 const v={title:p.title,url:u,status:t.businessCheck?.status,sameReceipt:t.businessCheck?.subjectKey===p.trial.report.subjectKey,sameVersion:t.working.hash===p.trial.working,actions:t.revision};console.log(v);results.push(v);assert(v.sameReceipt&&v.sameVersion);assert.equal(v.status,p.trial.report.status);
}
save(process.argv[2],results);
