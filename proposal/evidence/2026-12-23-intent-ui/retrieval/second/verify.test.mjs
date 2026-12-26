import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distinguish } from './contrast.mjs';
import { hash, json, verifyInputs } from './versions.mjs';

const replay=json('replay.json'), comparison=json('comparison.json');
const display=['same','same'];

test('both sources, original rubric and all output dependencies have their recorded bytes',()=>{
  verifyInputs();
  for(const output of [replay,comparison])for(const [name,pin] of Object.entries(output.pins))assert.equal(hash(name),pin,name);
  assert.equal(hash('../matrix.md'),'6094a31b4b4f7776beab2d6264145c8a3d8253732c7b6a67a9e3b1cdfa1b2ec5');
});

test('the second archive has only two independent D reviews and no extra specialist payloads',()=>{
  const rows=replay.rows.second;
  assert.deepEqual(rows.filter(r=>!r.evidence.D.reused).map(r=>r.id),['10','11']);
  assert.equal(rows.filter(r=>r.evidence.D.checkCount===2).length,9);
  for(const row of rows){
    assert.deepEqual(row.predictions.v2.practices,row.evidence.D.practices);
    assert.equal(row.evidence.D.checkCount,row.predictions.v2.checks.length+2);
  }
});

test('changing the classifier alone and changing the concept set alone are separate comparisons',()=>{
  const {first,second}=replay.scores;
  const count=r=>[r.practices.hit,r.checks.hit];
  assert.deepEqual([first.v1,first.v2,second.v1,second.v2].map(count),[[2,6],[4,11],[4,11],[2,8]]);
  assert.deepEqual(first.v2.practices.direct.filter(x=>!second.v2.practices.direct.includes(x)),['05/record-identity','08/reserve-release']);
  assert.deepEqual(first.v2.checks.direct.filter(x=>!second.v2.checks.direct.includes(x)),['02/visibility','08/resource-conflict','08/correction']);
});

test('exhaustive subset and swap controls separate loss of a cue from a change of classifier',()=>{
  const {interventions:p,subsets}=replay.focus.v2;
  assert.deepEqual([subsets.first.hits,subsets.second.hits],[32,0]);
  assert.deepEqual(p.first.why.originalAnchors,p.second.why.originalAnchors);
  assert.deepEqual(p.second.why.fresh,[]);
  assert.deepEqual(p.addIdentifier.practices,['record-identity']);
  assert.deepEqual(p.exchangeSynonym.practices,[]);
  assert.deepEqual(p.removeIdentifier.practices,[]);
  assert.deepEqual(p.exchangeBack.practices,p.first.practices);
  assert.deepEqual(p.addIdentifier.checks,[]);
});

test('the aggregate and unbound strategies pass distinct targets but fail on both repetitions',()=>{
  for(const {path,projections:p} of comparison.histories){
    const different=path[0]!==path[1];
    assert.equal(p.bound.valid,true);
    assert.equal(p.bound.exactBindings,true);
    assert.equal(p.total.valid,different);
    assert.equal(p.nextAvailable.valid,different);
    if(!different)assert.deepEqual(p.bound.events[1].visibleUnits,p.bound.events[0].visibleUnits);
  }
  assert.equal(comparison.histories.find(r=>r.path==='BA').projections.nextAvailable.exactBindings,false);
});

test('the same total cannot explain different responses on the next operation',()=>{
  const r=distinguish([['A','x','refuse'],['B','x','allow']],display);
  assert.equal(r.exclusive,true);
  assert.deepEqual(r.invalid,{pool:[0,1],event:[0,1]});
  assert.equal(r.identityPractice,true);
  const noCollision=distinguish([['A','x','refuse'],['B','x','allow']],['A','B']);
  assert.equal(noCollision.exclusive,true);
  assert.equal(noCollision.identityPractice,false);
});

test('independent editable targets, a repeated event, and a combination need different distinctions',()=>{
  const trials=[['A','x',2],['B','x',1],['A','q',1]];
  assert.equal(distinguish(trials,display).result,'both');
  assert.equal(distinguish(trials.slice(0,2),display).result,'unit');
  assert.equal(distinguish(trials.slice(0,2),display).exclusive,false);
  const event=distinguish([trials[0],trials[2]],display);
  assert.equal(event.result,'event');
  assert.equal(event.identityPractice,false);
  assert.equal(distinguish([['A','x',2],['B','x',2]],display).result,'pool');
});

test('abstain on missing or confounded evidence and detect contradictory observations',()=>{
  assert.equal(distinguish([],display).result,'unknown');
  assert.equal(distinguish([['A','x',1]],display).result,'unknown');
  assert.equal(distinguish([['A','x',1],['B','q',2]],display).result,'unknown');
  assert.equal(distinguish([['A','x',1],['A','x',2]],display).result,'inconsistent');
});

test('temporary occupancy does not imply permanent retirement or a lookalike',()=>{
  for(const test of comparison.real.filter(r=>r.afterRelease)){
    assert.equal(test.observation.exclusive,true);
    assert.equal(test.observation.identityPractice,false);
    assert.equal(test.afterRelease.exclusive,false);
  }
  assert.deepEqual(comparison.real.filter(r=>r.id==='16').map(r=>r.observation.result),['unit','pool']);
});

test('all manual cases are covered, the automated veto still loses an applicable mixed example',()=>{
  assert.equal(comparison.summaries.combined.n,40);
  assert.deepEqual(comparison.summaries.combined.semanticMismatch,[]);
  const mixed=comparison.controls.find(r=>r.key==='c1');
  assert.ok(mixed.incoming.v2 && !mixed.incoming.veto && mixed.semantic.result==='both');
  assert.ok(comparison.controls.every(r=>!r.eligible.includes('record-identity')));
});
