import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pulseDraft} from '../server/core/pulse-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {describeProcessApplication,processApplicationFiles} from '../server/harness/process-application.mjs';
import {actDirectReleaseConfirm} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleasedRequirements} from '../server/requirements/space/hci/release-workbench.mjs';
import {readDevelopmentInput} from '../server/engine2/requirements-package-adapter.mjs';
import {buildApplicationScaffold} from '../server/harness/application-scaffold-seeder.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
function build(save=true){
 const tool={kind:'pulse',title:'节奏练习',steps:4,bpm:120,adjustable:true,loop:true,sound:true,save};
 const {draft}=pulseDraft('四拍循环，选择格子播放，调速度。'+(save?'按名称保存，名字可重复。':''),tool);
 const {space}=compileDraft(draft),{model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 return {model,space,queryModule,operations,title:draft.title};
}
for(const save of [true,false]){
 test('desktop projection includes native audio and disposal without Studio runtime, save='+save,()=>{
  const spec=build(save),view=describeProcessApplication(spec);assert.equal(view?.surface?.kind,'pulse');
  const files=processApplicationFiles(view),app=files['public/app.js'];
  assert.match(app,/function createPulseView/);assert.match(app,/function createPulseClock/);
  assert.doesNotMatch(app,/requirement-space|from ['"]\.\.\/|new Worker|new Function/);
  assert.equal(describeProcessApplication({...spec,operations:spec.operations.slice(1)}),null);
 });
 test('an isolated release binds the approved timing and storage behavior to a runnable desktop scaffold, save='+save,async t=>{
  const dir=createTempDir('pulse-delivery-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,build(save).space);
  const {revision,hash}=readPrototypeTrial(dir).working;
  const result=await actDirectReleaseConfirm(dir,{action:'fast-confirm',requestId:'fixture.pulse.'+revision,workingRevision:revision,workingHash:hash,confirmed:true,includeApplicationEnvironment:true});
  const {input}=readDevelopmentInput(dir),bundle=readReleasedRequirements(dir,result.baselineId),specification=bundle.packageV4.specification;
  const scaffold=buildApplicationScaffold({profile:input.applicationProfile,specification,developmentInput:input});
  assert.ok(scaffold.prefilled);assert.ok(scaffold.files.find(f=>f.path.endsWith('public/app.js'))?.bytes.toString().includes('createPulseClock'));
 });
}
