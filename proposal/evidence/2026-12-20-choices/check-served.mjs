import {load,save,hash} from './common.mjs';
import {verify} from './verify.mjs';
import assert from 'node:assert/strict';
const base='http://127.0.0.1:4395',revision=verify('delivery');
const current=load('delivery').files,previous=load('reviewed').files;
const result={at:new Date().toISOString(),base,revision,method:'GET',assets:[],projects:[]};
const web=await fetch(base+'/');assert.equal(web.status,200);result.http=web.status;
assert.deepEqual(Object.keys(current),Object.keys(previous));
for(const key of Object.keys(current).filter(key=>current[key]!==previous[key])){
 assert(key.startsWith('agent-v1/ui/')||key.startsWith('agent-v1/tests/'));
 if(key.startsWith('agent-v1/ui/')){
  const res=await fetch(base+'/'+key.slice('agent-v1/'.length));assert(res.ok);
  const served=hash(Buffer.from(await res.arrayBuffer()));assert.equal(served,current[key]);
  result.assets.push({key,served,cacheControl:res.headers.get('cache-control')});
 }
}
assert.equal(result.assets.length,4);
for(const {project,pid,world,working} of load('studio').projects){
 const response=await fetch(base+'/api/projects/'+pid+'/requirement-space/trials');assert(response.ok);
 const t=await response.json();assert.equal(t.worldHash,world);assert.equal(t.working.hash,working);
 result.projects.push({project,pid,worldMatched:true,workingMatched:true});
}
assert.equal(result.projects.length,8);result.ok=true;save('delivery-served',result);console.log(result.http,result.assets.length,result.projects.length,revision);
