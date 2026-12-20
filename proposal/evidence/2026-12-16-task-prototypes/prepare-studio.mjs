import {resolve,join,relative} from 'node:path';
import {readFileSync,readdirSync,cpSync,existsSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {save,archive,load} from './fixtures.mjs';
import assert from 'node:assert/strict';
const {readPrototypeTrial,updatePrototypeTrial}=await load('agent-v1/server/requirements/space/hci/prototype-trials.mjs');
const cases=[['talk-scope',''],['talk-retest',''],['dispatch-first',''],['reserve-first',''],['blind-retest-personal','-retest'],['blind-retest-numeric','-retest'],['blind-retest-shared','-retest'],['targeted-events','-targeted']];
const destination=resolve('code/data/studio-task-1216-showcase/projects');
assert.ok(!existsSync(destination),'Archive already created. Do not overwrite a reviewer’s trial.');mkdirSync(destination,{recursive:true});
const sha=b=>createHash('sha256').update(b).digest('hex');
function fingerprint(dir){
 const listing=readdirSync(dir,{recursive:true,withFileTypes:true});assert.ok(listing.every(f=>!f.isSymbolicLink()));
 const files=listing.filter(f=>f.isFile()).map(f=>relative(dir,join(f.parentPath,f.name))).sort();
 return sha(JSON.stringify(files.map(file=>[file,sha(readFileSync(join(dir,file)))])));
}
const projects=[];
for(const [source,suffix] of cases){
 const id=archive(source).project;assert.match(id,/^p_20261216_[a-z0-9]{6}$/);
 const src=resolve('code/data/studio-task-1216'+suffix,'projects',id),dir=join(destination,id);
 const start=fingerprint(src);cpSync(src,dir,{recursive:true,errorOnExist:true,force:false});assert.equal(fingerprint(dir),start);
 const before=readPrototypeTrial(dir),roleId=before.roles[0].id;
 if(roleId!==before.roleId||(before.participant??1)!==1)updatePrototypeTrial(dir,{}, {version:before.version,expectedRevision:before.revision,requestId:'demo.initial.person',kind:'role',roleId,...(before.participants?{participant:1}:{})});
 const after=readPrototypeTrial(dir);assert.equal(after.worldHash,before.worldHash);assert.equal(after.working.hash,before.working.hash);assert.equal(fingerprint(src),start);
 const project={id,title:after.title,source,origin:'code/data/studio-task-1216'+suffix,originalFiles:start,copyFiles:fingerprint(dir),initialIdentity:after.roleId,changedIdentity:before.revision!==after.revision,worldHash:after.worldHash,working:after.working,check:after.flowCheck.status,rows:after.surface.rows.length,layout:after.surface.plan.layout,url:`http://127.0.0.1:4349/?lang=zh-CN&project=${id}`};
 assert.equal(project.check,'passed');projects.push(project);console.log(source,id,project.layout,project.rows,project.changedIdentity);
}
save('studio-projects',{at:new Date().toISOString(),source:'All eight designs from recorded live responses. Prototype operations are simulations. File fingerprints before any browsing. Only the initial active trial identity has been reset in some copies.',projects});
