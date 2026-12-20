import {load,save} from './common.mjs';import assert from 'node:assert/strict';
const [tag='show',port='4391',out='local']=process.argv.slice(2),base='http://127.0.0.1:'+port,results=[];
for(const p of load(tag).projects){
 const url=base+'/?lang=zh-CN&project='+p.pid;assert((await fetch(url)).ok);
 const res=await fetch(base+'/api/projects/'+p.pid+'/requirement-space/trials');assert(res.ok);const t=await res.json();
 const r={title:p.title,url,status:t.businessCheck?.status,receipt:t.businessCheck?.subjectKey===p.key,working:t.working.hash===p.working,world:p.world===t.worldHash,actions:t.revision};
 console.log(r.title,url,r.status,r.receipt,r.working,r.world);assert(r.receipt&&r.working&&r.world);assert.equal(r.status,p.status);results.push(r);
}
save(out,results);
