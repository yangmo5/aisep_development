// Set up one local Studio data directory for both untouched first-turn copies.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
const f=n=>path.join(import.meta.dirname,n),read=n=>JSON.parse(fs.readFileSync(f(n),'utf8'));
const {options}=readStudioConfig({overrides:{port:0,dataDir:'data/studio-forum-v01'}});
assert.equal(process.argv[2],'--create');assert.ok(!fs.existsSync(options.dataRoot));assert.ok(!fs.existsSync(f('showcase.json')));
const list=[];
for(const label of ['short','full']){
 const {id,status,finished}=read(label+'.json');assert.match(id,/^p_\d+_[a-z0-9]+$/u);assert.ok(finished);
 const source=f(`../../../code/data/studio-forum-v01-${label}/projects/${id}`);
 fs.cpSync(source,path.join(options.dataRoot,'projects',id),{recursive:true,errorOnExist:true,force:false,filter:n=>!fs.lstatSync(n).isSymbolicLink()&&!path.basename(n).startsWith('.env')});
 list.push({id,label,status,title:label==='short'?'论坛 · 名称与背景':'论坛 · 完整规格 v0.1',url:`http://127.0.0.1:4340/?lang=zh-CN&project=${id}`});
}
const app=await startServer(options);let calls=0;
try{
 app.modelClient.chat=async()=>{calls++;throw Error('No models during setup')};
 for(const row of list){
  const r=await fetch(app.baseUrl+'/api/projects/'+row.id+'/title',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:row.title})});assert.equal(r.status,200);
  for(const leaf of ['conversation.json',...(row.label==='short'?['space.json']:[])]){
   const key=`projects/${row.id}/dsl/requirement-space/${leaf}`;
   assert.deepEqual(fs.readFileSync(path.join(options.dataRoot,key)),fs.readFileSync(f(`../../../code/data/studio-forum-v01-${row.label}/`+key)));
  }
 }
 assert.equal(calls,0);fs.writeFileSync(f('showcase.json'),JSON.stringify(list,null,2)+'\n');console.log(list);
}finally{await app.close()}
