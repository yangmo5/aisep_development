import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {file,put,read,hash,now}from'./shared.mjs';
const dest=file('../../../code/data/studio-cross-showcase/projects'),before={...read('showcase.json').projects,...read('additional.json').projects},projects={};assert.ok(fs.existsSync(dest)&&!fs.existsSync(file('editors.json')));
for(const [key,group] of Object.entries({Y01:'shareb2',Y03:'dutyb2',Y04:'gradeb',H06:'stripb',Y02:'geolive2',H02:'geolive2'})){
 const src=group+'/'+key+'.json',proof=read(src);assert.ok(proof.pass&&proof.calls===0&&proof.builds===0&&!proof.errors.length);
 const {arm,source,id}=proof;assert.match(id,/^p_\d{8}_[a-f0-9]{6}$/);assert.equal(read(`${arm}/${key}-${source}.json`).id,id);
 const origin=file(`../../../code/data/cross-${group}-${key}/projects/${id}`);assert.ok(fs.existsSync(origin)&&!fs.existsSync(path.join(dest,id)));
 for(const node of fs.readdirSync(origin,{withFileTypes:true,recursive:true}))assert.ok(!node.isSymbolicLink()&&!node.name.startsWith('.env'));
 const name=read(path.join(origin,'project.json')).title;
 projects[key]={id,name,group,source,arm,proof:hash(src),url:`http://127.0.0.1:4346/?lang=zh-CN&project=${id}`};
}
const all={...before,...projects};assert.equal(new Set(Object.values(all).map(p=>p.id)).size,Object.keys(all).length);
if(process.argv[2]!=='--install'){console.log('Ready',Object.keys(projects));process.exit(0);}
for(const [key,{id,group,name,url}] of Object.entries(projects)){
 fs.cpSync(file(`../../../code/data/cross-${group}-${key}/projects/${id}`),path.join(dest,id),{recursive:true,force:false,errorOnExist:true});console.log(key,name,url);
}
put('editors.json',{created:now(),projects,scope:'Post-repair examples copied from synthetic browser trials only, not first-pass evidence. No human sign-off.'});
