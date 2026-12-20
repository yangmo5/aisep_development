import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {read,file,plan} from './common.mjs';
const dest=file('../../../code/data/studio-freedom-showcase');assert.ok(!fs.existsSync(dest));const projects={};
for(const [key,from,source] of [['I','candidatetrial','candidate'],['N','newtrial','new'],['L','candidatetrial','candidate'],['R','repair','new']]){
 const {id,input}=read(`${source}-${key}-first.json`);assert.match(id,/^p_20261215_[a-f0-9]{6}$/);assert.equal(input,plan.cases[key].input);
 const base=file(`../../../code/data/studio-freedom-${from}-${key}/projects`);assert.deepEqual(fs.readdirSync(base),[id]);const dir=path.join(base,id);
 for(const item of fs.readdirSync(dir,{recursive:true,withFileTypes:true}))assert.ok(!item.isSymbolicLink()&&!/^\.env/iu.test(item.name));
 projects[key]={id,from,source,url:`http://127.0.0.1:4344/?lang=zh-CN&project=${id}`};
}
assert.equal(new Set(Object.values(projects).map(p=>p.id)).size,4);
for(const [key,{id,from}]of Object.entries(projects))fs.cpSync(file(`../../../code/data/studio-freedom-${from}-${key}/projects/${id}`),path.join(dest,'projects',id),{recursive:true,errorOnExist:true,force:false});
fs.writeFileSync(file('showcase.json'),JSON.stringify({projects,scope:'isolated trial projects, simulated changes, no human approvals'},null,2)+'\n',{flag:'wx'});console.log(projects);
