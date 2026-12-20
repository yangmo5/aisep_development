// Read only the pinned experiment outputs and repository source, never project data or provider settings.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {manifest} from '../2026-12-16-task-prototypes/lock.mjs';
const text=name=>readFileSync(join(import.meta.dirname,name),'utf8');
const load=name=>JSON.parse(text(name+'.json'));
const expected=load('lock');assert.deepEqual(manifest().files,expected.files);assert.equal(manifest().sha,expected.sha);
const [archive,work,logic,web,studios,back]=['archive-check','handoff','results','studio-browser','studio-projects','fallbacks'].map(load);
for(const doc of [archive,work,logic,web,studios,back]){
 assert.equal(doc.lock,expected.sha);if(doc!==studios)assert.equal(doc.lockAfter,doc.lock);
 for(const key of ['blocked','errors','remote','builds','posts'])if(key in doc)assert.deepEqual(doc[key],[]);
}
const old=load('../2026-12-16-prototype-diagnosis/handoff');assert.equal(old.projects.length,8);assert.ok(old.projects.every(p=>p.http===409));
assert.equal(work.projects.length,8);assert.ok(work.originalFilesUnchanged);assert.equal(work.modelAttempts,0);
assert.equal(new Set(studios.projects.map(p=>p.id)).size,8);assert.equal(web.projects.length,8);
for(const p of studios.projects){
 const v=work.projects.find(t=>t.id===p.id),w=web.projects.find(t=>t.id===p.id),u=old.projects.find(t=>t.id===p.id);
 assert.equal(u.workingHash,v.workingHash);assert.equal(v.workingHash,p.working.hash);assert.equal(w.worldHash,p.worldHash);
 assert.ok(w.reopened&&w.english&&w.playable);assert.equal(v.http,200);assert.ok(v.reopened&&v.hasSuggestion&&v.worldUnchanged);assert.equal(v.confirmations,0);
 assert.deepEqual(v.posts,['suggest-process-review']);assert.ok(v.criteria.length>0&&v.scenarios.length>=2);
 if(v.participants)assert.ok(v.participants.length>=3&&v.identifiedReads>0);
}
assert.equal(logic.runs.length,9);const errors=logic.runs.filter(r=>r.change);assert.equal(errors.length,5);
assert.deepEqual(errors.map(r=>r.change.path),['share.value','calculation.op','signals.0.comparison','elapsed.comparison','calculation.formula']);
for(const r of logic.runs){
 assert.equal(r.prompts.length,2);
 if(r.change){
  const sim=r.simulation;assert.ok(!r.originalQuestionSatisfied&&r.sameAsBase.prompt&&!r.sameAsBase.checks);
  assert.equal(r.flowCheck,'failed');assert.equal(r.review.error,'DIRECT_RELEASE_BUSINESS_CONFLICT');assert.equal(r.repair.http,409);
  assert.ok(r.repair.cancelledUnchanged&&r.repair.preview&&!r.repair.adopted);assert.equal(r.repair.usage,null);
  assert.ok(sim.unchangedData&&sim.acceptanceMatchesBase&&sim.testOnly&&!sim.approval);assert.equal(sim.flowCheck,'passed');assert.equal(sim.addedModelCalls,0);
  assert.deepEqual(sim.acceptance,logic.runs.find(a=>!a.change&&a.case===r.case).review.acceptance);
 }else{
  assert.equal(r.flowCheck,'passed');assert.ok(r.originalQuestionSatisfied);assert.ok(r.review.acceptance.length);assert.equal(r.review.modelCalls,0);assert.equal(r.review.approved,false);
  if(r.case==='shared'){assert.deepEqual(r.display.map(s=>s.shown),[2,1,1,2]);assert.ok(r.display.every(s=>s.worldUnchanged&&s.metric==='1 / 2 · 50%'));}
 }
}
assert.equal(logic.route.length,4);for(const p of logic.route){if(p.proposal==='register')assert.equal(p.outcome.accepted,'register');else assert.ok(p.outcome.originalAndAnswerPreserved&&p.outcome.missingOperations.includes('elapsed'));}
const more=load('before-linked/archive-check');assert.equal(more.cases.filter(t=>t.draft).length,7);assert.ok(more.cases.find(t=>t.task==='fresh/events').noLocalOption);
assert.equal(archive.cases.length,11);assert.equal(archive.cases.filter(t=>t.draft&&t.trialUnchanged&&t.reopened&&t.http===200).length,8);
assert.ok(archive.cases.find(t=>t.task==='fresh/events').criteria.some(v=>v.includes('所选')&&v.includes('同名')));
assert.deepEqual(archive.cases.filter(t=>t.blockedAdditional).map(t=>t.files[0]),back.rows.map(t=>t.key));
for(const item of back.rows){assert.ok(item.preserved);assert.deepEqual(item.missing,item.expected);}
for(const [file,tests,pass,fail,skipped] of [['handoff-full-tests',1400,1397,1,2],['business-final',1407,1406,0,1],['business-repeat',1,1,0,0],['business-expanded',1412,1411,0,1],['expanded-focused',23,23,0,0]]){
 const log=text('regression/'+file+'.log');for(const [name,num] of Object.entries({tests,pass,fail,skipped}))assert.match(log,new RegExp('ℹ '+name+' '+num+'\\b'));
}
const range=ns=>[Math.min(...ns),Math.max(...ns)];
console.log({sha:expected.sha,files:expected.count,startToVisibleMs:range(web.projects.map(p=>p.elapsedMs)),localDraftMs:range(work.projects.map(p=>p.draftVisibleMs)),firstCorrectMs:range(logic.runs.filter(p=>!p.change).map(p=>p.firstResultMs)),repairMs:range(errors.map(p=>p.simulation.repairToDraftMs)),scenarios:work.projects.reduce((s,p)=>s+p.scenarios.length,0),criteria:work.projects.reduce((s,p)=>s+p.criteria.length,0),steps:work.projects.flatMap(p=>p.scenarios).reduce((s,p)=>s+p.steps.length,0)});
