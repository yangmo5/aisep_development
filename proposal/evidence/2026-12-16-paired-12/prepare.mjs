import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {check,now,data,root,put,read,file,hash,sha,ids} from './base.mjs';import {pair} from './run.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const dir=path.join(root,'code/data/studio-paired-1216/projects');
function digest(folder){const entries=fs.readdirSync(folder,{recursive:true,withFileTypes:true});assert.ok(entries.every(e=>!e.isSymbolicLink()));const names=entries.filter(e=>e.isFile()).map(e=>path.relative(folder,path.join(e.parentPath,e.name))).sort();return sha(JSON.stringify(names.map(s=>[s,hash(path.join(folder,s))])))}
const out={at:now(),code:check(true),port:4355,projects:[]};
const rows=ids.map(id=>pair(id).main+'A').filter(k=>read('runs/'+k+'.json').turns.at(-1).status==='prototype');assert.equal(rows.length,8);
const make=process.argv.includes('--create');if(make){assert.ok(!fs.existsSync(dir));fs.mkdirSync(dir,{recursive:true})}
for(const k of rows){const r=read('runs/'+k+'.json'),id=r.project;assert.match(id,/^p_20261216_[a-z0-9]{6}$/);const tag=k==='C3nA'?'roles':'operate';const log=read(`checks/${k}/${tag}.json`);const origin=path.join(data,'studio',tag+'-'+k,'projects',id),target=path.join(dir,id),d=digest(origin);const t=readPrototypeTrial(origin);assert.equal(t.worldHash,log.views.at(-1).hash);assert.equal(t.working.hash,read('trials/'+k+'.json').working.hash);
 if(make)fs.cpSync(origin,target,{recursive:true,force:false,errorOnExist:true});const prior=make?null:read('studio.json').projects.find(p=>p.run===k);if(make)assert.equal(d,digest(target));else assert.equal(d,prior.sourceFiles);
 assert.equal(d,digest(origin));out.projects.push({run:k,id,source:tag+'-'+k,title:t.title,sourceFiles:d,world:t.worldHash,working:t.working.hash,check:t.flowCheck.status,url:`http://127.0.0.1:4355/?lang=zh-CN&project=${id}`});console.log(k,id,t.title,d===digest(target)?'same':'copy used');}
if(make)put('studio.json',out);
