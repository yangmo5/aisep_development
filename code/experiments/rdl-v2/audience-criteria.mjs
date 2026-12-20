// Generate an editable local suggestion in a disposable fixture. Never save a review,
// confirm access, adopt a release, invoke a model or start a build.
import assert from 'node:assert/strict';
import {cpSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {suggestProcessReview} from '../../agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {readPrototypeTrial,readTrialContract} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {readReleaseReview} from '../../agent-v1/server/requirements/space/hci/release-workbench.mjs';
const root=resolve(import.meta.dirname,'../../..'),ev=join(root,'proposal/evidence/2026-12-20-audience');
const [tag]=process.argv.slice(2);assert.match(tag,/^\w+$/);
const results=[];
for(const [source,terms] of [['corrected-review',['访客','管理员','已公开','待审核']],['release-watch',['本人','已通过','社长']],['release-handler',['提交人','经手','待结单']],['release-team',['提交人','维修员','待结单']],['cold-quota',['剩余名额']]]){
 const {pid}=JSON.parse(readFileSync(join(ev,source+'.json'),'utf8'));
 const dir=mkdtempSync(join(root,'tmp/audience/draft-'));cpSync(join(root,'tmp/audience',source,'projects',pid),dir,{recursive:true});
 const row={source,terms,approvals:0};results.push(row);
 try{
 const schema=()=>{const {spec,...behavior}=readTrialContract(dir);return behavior;};
 const before=schema();const t=readPrototypeTrial(dir),r=suggestProcessReview(dir,{workingRevision:t.working.revision,workingHash:t.working.hash});
 const after=readPrototypeTrial(dir),state=readReleaseReview(dir);
 assert.equal(state.suggestion.hash,r.suggestion.hash);row.local=state.suggestion.model;row.acceptance=state.suggestion.contract.acceptance.map(a=>({id:a.id,text:a.text}));row.worldSame=t.worldHash===after.worldHash;
 assert.deepEqual(schema(),before);row.behaviorUnchanged=true;
 assert.equal(state.suggestion.working.hash,after.working.hash);row.boundToCurrentWork=true;
 assert.deepEqual(t.contract.peerCheck,after.contract.peerCheck);row.peerUnchanged=true;
 row.confirmed=state.versions.length;row.saved=!!state.contract;row.revisions=[t.working.revision,after.working.revision];
 assert.equal(row.confirmed,0);assert.ok(!row.saved);assert.equal(row.local.calls,0);assert.ok(row.worldSame);
 const criteria=row.acceptance.filter(a=>source==='cold-quota'||a.id.includes('query')).map(a=>a.text).join('\n');
 if(source==='release-handler'){assert.match(criteria,/维修员可查看本人经手或状态为「待结单」/);assert.doesNotMatch(criteria,/维修员可查看全部/);}
 if(source==='release-team'){assert.match(criteria,/维修员可查看全部/);assert.doesNotMatch(criteria,/本人经手/);}
 row.missing=terms.filter(t=>!criteria.includes(t));assert.deepEqual(row.missing,[]);row.status='passed';
 }catch(e){row.error=e.code+' '+e.message.slice(0,210);row.status='failed';process.exitCode=1;}
 console.log(source,row.status,row.error??'',row.acceptance?.map(a=>a.text).join(' ').slice(0,320));
}
writeFileSync(join(ev,tag+'.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});

