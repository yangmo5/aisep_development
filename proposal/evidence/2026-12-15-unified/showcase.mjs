import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {file,read,dataDir} from './kit.mjs';
const projects={},dest=file('../../../code/data/studio-unified-showcase');assert.ok(!fs.existsSync(dest));
for(const [key,from,source,name] of [['L','trial-metered','new','书展展位与作品'],['R','trial-metered','new','失物认领台'],['C','dev1-trial-draw2','dev1','排练抽签器'],['F','trial-sample','dev2','陶艺窑炉'],['G','trial-sample','dev2','会议议题'],['D','trial-birds','dev2','观鸟记录']]){
 const {id,text}=read(`${source}-${key}-0.json`);assert.match(id,/^p_20261215_[a-f0-9]{6}$/);const origin=file('../../../code/'+dataDir(from,key)+'/projects/'+id);
 assert.ok(fs.existsSync(origin));for(const item of fs.readdirSync(origin,{recursive:true,withFileTypes:true}))assert.ok(!item.isSymbolicLink()&&!/^\.env/iu.test(item.name));
 const proof=read(key==='C'?'draw2.json':(['L','R'].includes(key)?'metered':key==='D'?'birds':'sample')+`-${key}.json`);assert.equal(proof.id,id);assert.equal(proof.errors.length,0);
 if(key==='C'){assert.equal(proof.modelCalls,0);assert.equal(new Set(proof.views.slice(1,4).map(v=>v.match(/本轮抽中\n([^\n]+)\n/)[1])).size,3);assert.match(proof.views.at(-1),/新一轮/);assert.match(proof.reload,/已载入 3/)}else assert.equal(proof.pass,true);
 projects[key]={id,name,from,source,text,url:`http://127.0.0.1:4345/?lang=zh-CN&project=${id}`};
}
assert.equal(new Set(Object.values(projects).map(p=>p.id)).size,6);
for(const [key,{id,from}]of Object.entries(projects))fs.cpSync(file('../../../code/'+dataDir(from,key)+'/projects/'+id),path.join(dest,'projects',id),{recursive:true,errorOnExist:true,force:false});
fs.writeFileSync(file('showcase.json'),JSON.stringify({projects,scope:'Isolated synthetic projects. Interaction trials and simulated adoptions only. No human confirmations or formal builds.'},null,2)+'\n',{flag:'wx'});for(const p of Object.values(projects))console.log(p.name,p.url);
