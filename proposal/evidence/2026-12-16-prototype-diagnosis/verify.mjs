// Validate the archived diagnostic results, not the behaviour of a later build.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const read=name=>JSON.parse(readFileSync(join(import.meta.dirname,name+'.json'),'utf8'));
const test=read('results'),h=read('handoff'),control=read('controls'),lock=read('../2026-12-16-task-prototypes/delivery-lock').sha;
const original=read('../2026-12-16-task-prototypes/studio-projects').projects;
for(const o of [test,h,control]){assert.equal(o.lock,lock);assert.equal(o.lockAfter,lock)}
for(const o of [test,h]){assert.deepEqual(o.blocked,[]);assert.deepEqual(o.errors,[])}
assert.equal(h.originalFilesUnchanged,true);assert.equal(h.modelAttempts,0);assert.equal(h.projects.length,8);
assert.deepEqual(h.projects.map(p=>[p.id,p.workingHash]),original.map(p=>[p.id,p.working.hash]));
for(const p of h.projects){
 assert.deepEqual(p.posts,['suggest-process-review']);assert.equal(p.trial,'passed');assert.equal(p.http,409);assert.equal(p.hasSuggestion,false);assert.ok(p.worldUnchanged);assert.equal(p.confirmations,0);assert.equal(p.error,'DIRECT_RELEASE_REVIEW_BLOCKED');assert.ok(p.statusText.includes(p.message));
 const missing=p.details.filter(x=>x.id.startsWith('action.')).map(x=>x.id).sort();assert.deepEqual(missing,p.notInAllowedSteps.slice().sort());
 if(control.query.some(q=>q.source===p.source))assert.ok(p.details.some(x=>x.id==='query.interaction.rows'&&x.code==='RELEASE_PERMISSION_ALLOW_REQUIRED'));
 else assert.ok(missing.length);
}
assert.equal(control.query.length,4);
for(const q of control.query){assert.ok(q.generated.reasons.includes('ACTOR_ID_REQUIRED'));const [initial,identified,single,absent]=q.probes;
 assert.deepEqual(initial.roles,identified.roles);assert.deepEqual(single.roles,absent.roles);assert.equal(new Set(q.probes.map(p=>p.worldHash)).size,1);assert.ok(q.probes.every(p=>p.unchanged));
 assert.deepEqual(q.probes.map(p=>p.status),['blocked','allowed','allowed','blocked']);assert.ok(single.rows>0);
}
assert.equal(test.runs.length,9);assert.equal(test.runs.filter(r=>r.change).length,5);
for(const r of test.runs){assert.ok(r.planMatches);assert.equal(r.prompts.length,2);assert.ok(r.prompts.every(p=>!p.practiceBlock));assert.equal(r.readiness,'passed');assert.equal(r.after,'passed');assert.equal(r.independent.length,1);assert.equal(r.independent[0].status,'passed');assert.equal(r.originalQuestionSatisfied,!r.change);
 if(r.change){const base=test.runs.find(t=>!t.change&&r.case===t.case);assert.deepEqual(r.prompts,base.prompts);assert.equal(base.checkDigest,r.checkDigest);assert.notEqual(base.working,r.working);assert.deepEqual(r.sameAsBase,{prompt:true,workingHash:false,checks:true,trajectories:true,actions:true,queries:true,scenarios:true,presentation:false})}
}
const s=test.runs.find(t=>!t.change&&t.case==='shared');assert.ok(s.answers.includes('全部登记户数。'));assert.deepEqual(s.display.map(r=>r.metric),['1 / 2 · 50%','1 / 1 · 100%','0 / 1 · 0%','1 / 2 · 50%']);assert.ok(s.display.every(p=>p.worldUnchanged));
assert.equal(test.route.length,4);assert.equal(new Set(test.route.map(r=>[r.text,r.question,r.answer,r.prompts[1].userHash].join('\n'))).size,1);
for(const r of test.route){assert.equal(new Set(test.route.filter(t=>t.proposal===r.proposal).map(t=>t.finalHash)).size,1);if(r.kind===r.proposal)assert.equal(r.outcome.accepted,r.kind);else assert.ok(r.outcome.fallback&&r.outcome.originalAndAnswerPreserved)}
const [a,b,c]=control.minimal;assert.notEqual(a.working,b.working);assert.equal(a.status,'drafted');assert.equal(b.status,'drafted');assert.equal(a.suggestionHash,b.suggestionHash);assert.ok(a.suggestionHash);assert.equal(c.status,'DIRECT_RELEASE_REVIEW_BLOCKED');assert.ok(c.details.some(d=>d[1]==='action.interaction.edit'));
assert.equal(control.defaults.length,7);assert.ok(control.defaults.slice(0,6).every(t=>!t.practiceIds.length));assert.equal(control.defaults[6].practiceIds.length,2);
console.log('Verified archived evidence: 8 local proposal failures, 4 identity controls, 5 paired counterexamples, denominator drift, 4 routing controls, minimal review pairs and 6 practice selections.');
