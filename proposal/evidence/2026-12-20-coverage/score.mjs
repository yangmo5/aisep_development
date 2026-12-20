import {load,save} from './common.mjs';import assert from 'node:assert/strict';
const a=load('baseline'),b=load('final-cases');
const table=b.map((r,i)=>{const x=a[i];for(const k of ['id','text','wanted','examples','change'])assert.equal(x[k],r[k]);assert.equal(r.status,r.wanted,r.id);assert.equal(r.examples,'passed');return {id:r.id,expected:r.wanted,before:x.status,after:r.status,tests:r.report.checks.map(c=>[c.path,c.status,c.at??null]),originallyCorrect:x.status===x.wanted}});
const stats={count:table.length,baseline:a.filter(r=>r.status===r.wanted).length,passedWrongly:a.filter(r=>r.status==='passed'&&r.wanted!=='passed').length,wrongRejection:a.filter(r=>r.status==='failed'&&r.wanted==='passed').length,correct:b.filter(r=>r.status===r.wanted).length};
assert.deepEqual(stats,{count:13,baseline:4,passedWrongly:5,wrongRejection:3,correct:13});
for(const name of ['final-http','final-legacy']){const rec=load(name);assert(rec.ok);assert(rec.projects.every(r=>r.restored));console.log(name,rec.projects.length,rec.projects.reduce((a,b)=>a+b.replays.length,0),'simulated',rec.liveCalls,'live')}
const cases=load('final-http').projects;assert.equal(cases[0].wrong.preview.report.checks.filter(c=>c.status==='failed').length,1);assert.equal(cases[0].wrong.preview.zh.filter(c=>c.checkStatus==='failed').length,1);assert.equal(cases[0].preview.preview.report.checks.find(c=>c.path==='quantityRange').condition.max,8);
assert.equal(cases[0].trial.working,load('fresh-trial').working.hash);
console.log(stats);save('score',{description:'Development contrasts only; not held out. Test inputs and expectations fixed before editing.',stats,table});
