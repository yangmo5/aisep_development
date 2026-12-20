import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {file,put,read,hash,now}from'./shared.mjs';
const dest=file('../../../code/data/studio-cross-showcase'),projects={},table=read('trialsthree-report.json');assert.ok(!fs.existsSync(dest));
for(const key of ['G07','D12','D01','D02','D03','D13','D18','X04','X05','X06','X07','X08','X09','X11','X12','D08','X10']){
 const group=key==='X12'?'jobs4':key==='D08'?'displayratio':'trialsthree';
 const src=group+'/'+key+'.json',proof=read(src);assert.ok(table.rows.find(r=>r.key===key)?.pass);assert.ok(proof.pass&&proof.calls===0&&proof.builds===0&&proof.replays?.length);
 const {arm,source,id}=proof;assert.match(id,/^p_\d{8}_[a-f0-9]{6}$/);const first=read(`${arm}/${key}-${source}.json`);assert.equal(first.id,id);
 const origin=file(`../../../code/data/cross-${group}-${key}/projects/${id}`);assert.ok(fs.existsSync(origin));
 for(const node of fs.readdirSync(origin,{withFileTypes:true,recursive:true}))assert.ok(!node.isSymbolicLink()&&!node.name.startsWith('.env'));
 const name=read(path.join(origin,'project.json')).title;
 projects[key]={id,name,group,source,arm,proof:hash(src),url:`http://127.0.0.1:4346/?lang=zh-CN&project=${id}`};
}
assert.equal(new Set(Object.values(projects).map(p=>p.id)).size,Object.keys(projects).length);
for(const [key,{id,group,name,url}] of Object.entries(projects)){
 fs.cpSync(file(`../../../code/data/cross-${group}-${key}/projects/${id}`),path.join(dest,'projects',id),{recursive:true,force:false,errorOnExist:true});console.log(key,name,url);
}
put('showcase.json',{created:now(),projects,scope:'Isolated Studio projects copied from browser exercises. Scope adoptions simulated. D08 before second revision. X12 with separate inspection action. No human sign-off. Local browser files must be relinked on a new origin.'});
