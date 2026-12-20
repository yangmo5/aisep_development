import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import os from 'node:os';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {suggestProcessReview} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const rows=JSON.parse(fs.readFileSync(new URL('baseline.json',import.meta.url))).snapshot;
const out=process.argv[2];assert.match(out,/^[a-z0-9-]+$/);const dest=path.join(import.meta.dirname,out+'.json');assert.ok(!fs.existsSync(dest));
const root=fs.realpathSync(os.tmpdir()),scratch=fs.mkdtempSync(path.join(root,'aisep-engineering-')),results=[];
try{for(const v of rows){
 const dir=path.join(scratch,v.project);fs.cpSync(path.join('code/data/studio-roles-1216/projects',v.project),dir,{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
 const first=readReleaseReview(dir),r={project:v.project,first:first.working.hash,local:!!first.processPrototype,started:Date.now()};assert.equal(r.first,v.hash);
 try{const d=suggestProcessReview(dir,{workingRevision:first.working.revision,workingHash:first.working.hash});r.ok=d.ok;const c=readReleaseReview(dir).suggestion.contract;r.criteria=c.acceptance.length;r.calls=d.suggestion.calls;r.scenarios=c.specification.scenarios.length;r.access=c.permissionAcceptance?.map(q=>({operation:q.operationId,access:q.access,roles:q.allowedRoleIds}));}
 catch(e){r.failure=e.code??e.name;r.diagnostics=e.diagnostics?.map(d=>[d.code,d.objectId]);r.ok=false;}
 const post=readReleaseReview(dir);r.confirmed=!!post.contract;r.releases=post.versions.length;r.preserved=readPrototypeTrial(dir).worldHash===v.world;r.change=post.working.hash!==v.hash;
 assert.equal(r.preserved,true);assert.ok(!r.confirmed&&!r.releases);if(!r.ok)assert.equal(r.change,false);r.ms=Date.now()-r.started;results.push(r);fs.writeFileSync(dest,JSON.stringify(results,null,2));console.log(v.project,r.ok,r.failure,r.diagnostics??'');
}}finally{if(fs.realpathSync(scratch)===scratch&&path.dirname(scratch)===root&&path.basename(scratch).startsWith('aisep-engineering-'))fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3});}
