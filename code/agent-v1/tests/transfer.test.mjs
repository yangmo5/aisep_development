import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exercise} from './interaction-exercise.mjs';
import {transferDraft} from '../server/core/transfer-draft.mjs';
import {inventory} from '../server/requirements/space/transfer.mjs';
const plan={title:'分馆藏书',kind:'transfer',item:'图书',keys:['书号','版次'],locations:['总馆','分馆'],unit:'册'};
const entry=(id,units,k1='A',k2='1')=>({id,units,k1,k2,at:1});
const counts=s=>inventory(s.plan,s.rows).balances.map(({keys,available,transit})=>[...keys,...available,transit]);
test('locations share one history without pooling editions or confusing keys containing a delimiter',async t=>{
 const {run,role,state}=await exercise(t,plan,transferDraft);
 run('stock1',entry('a',8));run('stock1',entry('b',3,'A','2'));run('stock1',entry('c',1,'A|b','c'));run('stock1',entry('d',4,'A','b|c'));
 run('stock1',entry('a',1),false);run('stock1',entry('bad',-1),false);run('stock1',entry('bad',0),false);run('stock1',entry('bad',1,' '),false);
 role('role.r2');run('stock2',entry('e',1));role('role.owner');
 const move=(id,units,to='分馆')=>({...entry(id,units),to});
 run('move1',move('f',5));run('move1',move('f',1),false);run('move1',move('g',4),false);run('move1',move('h',1,'总馆'),false);run('move1',move('i',1,'没有的库'),false);
 assert.deepEqual(counts(state()),[['A','1',3,6,0],['A','2',3,0,0],['A|b','c',1,0,0],['A','b|c',4,0,0]]);
 assert.equal(state().rows.length,6);role('role.r2');run('move2',move('back',6,'总馆'));assert.deepEqual(counts(state())[0],['A','1',9,0,0]);
});
test('previous transfers are settled, pending units stay unavailable and only the named destination can receive once',async t=>{
 const {run,role,revise,state}=await exercise(t,{...plan,locations:[...plan.locations,'东馆']},transferDraft);
 run('stock1',entry('a',10));run('move1',{...entry('b',3),to:'分馆'});
 await revise('今后调拨先记在途，收货后再加入对应库存。',{inTransit:true});
 const receipt=(id,ref='shipping')=>({id,ref,at:1});
 assert.deepEqual(counts(state())[0],['A','1',7,3,0,0]);
 run('move1',{...entry('shipping',5),to:'分馆'});run('move1',{...entry('over',3),to:'分馆'},false);
 assert.deepEqual(counts(state())[0],['A','1',2,3,0,5]);
 run('receive1',receipt('c'),false);role('role.r3');run('receive3',receipt('d'),false);
 role('role.r2');run('move2',{...entry('out',4),to:'东馆'},false);run('receive2',receipt('unknown','missing'),false);run('receive2',receipt('d','b'),false);
 run('receive2',receipt('e'));run('receive2',receipt('f'),false);
 const after=state();assert.deepEqual(counts(after)[0],['A','1',2,8,0,0]);assert.equal(after.rows.length,4);assert.equal(inventory(after.plan,after.rows).pending.length,0);
});

import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {describeProcessApplication,processApplicationFiles} from '../server/harness/process-application.mjs';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {createTestEnv} from './helpers.mjs';
import {performSpaceAction} from '../server/requirements/space/service.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {suggestProcessReview,sealDirectReleaseReview} from '../server/requirements/space/hci/direct-release-compiler.mjs';
for(const inTransit of [false,true])test('same transfer declaration in summary, review, independent desktop and service '+inTransit,t=>{
 const env=createTestEnv({prefix:'site-review-'});t.after(env.cleanup);const dir=env.store.projectDir(env.project.id);
 const {draft}=transferDraft('按书号和版次记录总馆、分馆的入库与调拨。'+(inTransit?'调出时先记在途，收货才入账。':''),{...plan,inTransit});
 performSpaceAction(dir,{action:'install-draft',draft},{trustedUser:true});
 const trial=readPrototypeTrial(dir),{hash,revision}=trial.working;
 const suggestion=suggestProcessReview(dir,{workingHash:hash,workingRevision:revision});
 const review=sealDirectReleaseReview(dir);assert.ok(review.ok,JSON.stringify(review.blockers));
 const text=review.contract.acceptance.map(a=>a.text).join('\n');
 for(const word of ['书号','版次','正整数','库存不足',...(inTransit?['收货','在途','重复']:['同时'])])assert.ok(text.includes(word),word);
 const summary=JSON.stringify(projectUnderstanding(trial,trial.working,{locale:'zh-CN'})?.rows);
 for(const word of ['书号','版次','调拨','总馆','分馆',...(inTransit?['在途','收货']:[])])assert.ok(summary.includes(word),summary);
 const {space}=compileDraft(draft);const {model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 const view=describeProcessApplication({model,queryModule,operations,title:draft.title});assert.equal(view?.surface?.kind,'transfer');
 const app=processApplicationFiles(view)['public/app.js'];assert.match(app,/function createTransferView/);assert.match(app,/function inventory/);assert.doesNotMatch(app,/requirement-space/);
});

import {chooseMeasured,measuredTools} from '../server/core/measured-intake.mjs';
import {firstTrialStep} from '../ui/shared/first-trial-step.js';
test('a short inventory request can ask for distinguishing fields and the posting rule separately',()=>{
 const q=chooseMeasured('transfer',['items','posting']);assert.equal(q?.length,2);assert.ok(q[0].options.length>=2);
 assert.match(measuredTools.get('transfer').prompt({asked:q[0].text}).instructions,/inTransit/);
 assert.match(firstTrialStep({surface:plan},true),/入库.*调拨/);
});

import {compileMeasured} from '../server/core/measured-intake.mjs';
test('names given for sites outrank example location labels and do not change unrelated locations',()=>{
 const initial={...plan,locations:['一号仓','二号仓']};
 const locationNames=(text,p=initial)=>compileMeasured('transfer',text,{tool:p}).meta.surface.locations;
 assert.deepEqual(locationNames('在 A、B 两个库区各自收货，可以互相调拨。'),['A库区','B库区']);
 assert.deepEqual(locationNames('南北两个仓库各自入库。'),['南仓库','北仓库']);
 assert.deepEqual(locationNames('三个库区各自登记，进出库都要记录。',{...plan,locations:['仓一','仓二','仓三']}),['仓一','仓二','仓三']);
 assert.deepEqual(locationNames('两个地方分别收集甲乙两种样品。'),initial.locations);
 assert.deepEqual(locationNames('东西两个仓库互相调货。',{...plan,locations:['东仓','西仓']}),['东仓','西仓']);
});
