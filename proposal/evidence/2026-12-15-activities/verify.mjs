import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {compileActivity,canStartActivity} from '../../../code/agent-v1/server/core/activity-intake.mjs';
import {validateDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
const f=n=>path.join(import.meta.dirname,n),sha=x=>createHash('sha256').update(x).digest('hex');
const read=n=>JSON.parse(fs.readFileSync(f(n+'.json'),'utf8'));
const cases=[];
for(const run of ['first','extended','retry']){
 const result=read(run);
 assert.equal(result.selection.reasoningEffort,'high');assert.equal(result.selection.model,'deepseek-flash');
 const checks=fs.readFileSync(f('checks.md'),'utf8')+(run==='first'?'':'\n'+fs.readFileSync(f('extra.md'),'utf8'));
 assert.equal(result.checks,sha(checks));
 for(const [id,trial] of Object.entries(result.cases)){
  const {input,hash,answer,calls,tokens,responseMs,usableMs,firstActionMs,status}=trial;
  assert.equal(hash,sha(input));assert.equal(trial.engineeringRuns,0);
  assert.equal(calls,1);assert.equal(tokens,trial.events.find(e=>e.type==='model_call_end').total);
  if(id==='C')assert.equal(sha(fs.readFileSync(f('../2026-12-15-water/input.txt'))),hash);
  if(id==='F')assert.equal(sha(fs.readFileSync(f('full.txt'))),hash);
  if(run==='extended'&&id==='F'){assert.equal(status,'blocked');assert.equal(trial.cut,'call_limit');assert.equal(answer.title,undefined);}
  else {assert.equal(status,'prototype');assert.deepEqual(trial.errors,[]);assert.ok(firstActionMs>=usableMs);}
  assert.ok(canStartActivity({text:input,quickPrototype:true}));
  const draft=compileActivity(input,answer);assert.equal(draft.inputText,input);
  const v=validateDraft(draft,{inputText:input});assert.equal(v.valid,true,JSON.stringify(v.diagnostics.slice(0,3)));
  const {space}=compileDraft(draft);const gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});assert.equal(gate.ok,true,JSON.stringify(gate.diagnostics.slice(0,3)));
  if(id==='F'){
   assert.match(draft.title,/每日饮水/);assert.equal(draft.presentation.activity.measure.caption,'喝了一杯');
   assert.deepEqual(space.base.model.qualities.map(q=>q.target.metric),['primary-interaction','offline','startup']);
  }
  cases.push({run,id,status,project:trial.id,tokens,responseMs,usableMs,firstActionMs,offlineRecompile:gate.ok});
 }
}
const report={calls:cases.length,tokens:cases.reduce((sum,c)=>sum+c.tokens,0),prototype:cases.filter(c=>c.status==='prototype').length,offlineRecompile:cases.length,cases};
if(!process.argv.includes('--compile-only')){
 const receipts=['final-browser','final-wall','water-wall','final-extended','final-retry'];report.browser={};
 for(const run of receipts){const data=read(run);assert.equal(data.passed,true);assert.deepEqual(data.errors,[]);assert.equal(data.modelAttempts,0);assert.equal(data.engineeringRuns,0);report.browser[run]=data.observations.length;}
 for (const id of ['final-wall','water-wall'])assert.ok(read(id).observations.find(o=>o.name==='visible without input'&&o.elapsedMs>=60000&&o.postCount===0));
}
console.log(JSON.stringify(report,null,2));

