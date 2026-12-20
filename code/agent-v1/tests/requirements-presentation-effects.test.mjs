import test from 'node:test';
import assert from 'node:assert/strict';
import {canStartCollection,withCollectionIntake} from '../server/core/collection-intake.mjs';
import {normalizeCollection,compileCollection} from '../server/core/collection-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {requestedEffects,resolveEffects,validEffects} from '../server/requirements/space/presentation-effects.mjs';
import * as renderer from '../ui/studio/prototype-effects.js';
const request='制作字幕校对工具，修改后能导出 SRT。';
const reply=(...names)=>({title:'校对',record:'条目',fields:names.map(label=>({label,kind:'text',required:true})),states:[],edit:true,remove:true});
test('caption review asks once, never answers itself, keeps both sources and only accelerates manual work',async()=>{
 let calls=0;const workflow={modelClient:{chat:async()=>{calls++;return {content:JSON.stringify(reply('开始时间','结束时间','字幕正文'))};}},draft:()=>null};
 const allowed=text=>canStartCollection({quickPrototype:true,text});assert.ok(allowed(request));assert.equal(allowed('自动检查字幕，导出 SRT。'),false);
 const [q]=(await withCollectionIntake(workflow).prepareIntake({text:request})).questions;assert.equal(calls,0);assert.equal(q.id,'caption-review');
 for(const opt of q.options){const src={id:'source.user.intakeAnswers',text:opt.text};const p={text:request+'\n'+src.text,sourceBundle:{userMessages:[{id:'source.user.1',text:request},src],knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:src.id,entries:[{questionId:q.id}]}}]}};
 const value=await withCollectionIntake(workflow).draft(p);if(opt.id!=='manual')assert.equal(value,null);else {assert.equal(value.draft.sources[1].text,opt.text);assert.equal(value.draft.presentation.effects[0].kind,'download.srt');}}
 assert.equal(calls,1);
});
test('SRT uses ordered millisecond timecodes, preserves line breaks and rejects corrupt ranges',()=>{
 const rows=[['00:00:03,050','00:00:04,100','乙'],['00:00:01.200','00:00:02,000','第一行\n第二行']];
 assert.equal(renderer.srtText(rows,[0,1,2]),'1\r\n00:00:01,200 --> 00:00:02,000\r\n第一行\r\n第二行\r\n\r\n2\r\n00:00:03,050 --> 00:00:04,100\r\n乙\r\n\r\n');
 for(const bad of ['00:00:01,000','00:00:60,000','xx','00:00:01'])assert.throws(()=>renderer.srtText([['00:00:01,000',bad,'文']],[0,1,2]));
 assert.throws(()=>renderer.srtText([['00:00:01,000','00:00:04,000','文\n\n错']],[0,1,2]));
});
test('the working version reports gaps even without a component, and cannot borrow another speaker’s quote',()=>{
 const text='登记书名和链接，点标题打开网页。';const {space}=compileDraft(compileCollection(text,normalizeCollection(reply('书名','链接'),text)));const {sources,base:{model},presentation:{effects}}=space;
 const expectations=requestedEffects(text).map(e=>({...e,sourceId:'source.user.1'}));const input={expectations,model,sources,bindings:effects};
 assert.equal(resolveEffects(input).bound.length,1);assert.equal(resolveEffects({...input,bindings:[]}).gaps.length,1);
 assert.equal(resolveEffects({...input,expectations:expectations.map(e=>({...e,sourceId:'source.user.2'}))}).gaps.length,1);
 for(const change of [{fieldIds:['f1','ghost']},{sourceId:'other'},{queryId:'other'},{quote:'无来源'},{version:2}])assert.equal(validEffects([{...effects[0],...change}],model,sources),false);
 assert.ok(requestedEffects('整理清单，导出 Excel。').some(e=>e.kind==='download.other'));assert.equal(requestedEffects('Do not export CSV.').length,0);
});

test('non-exported scales are in the released working presentation, not just conversation metadata',async()=>{
 const text='记录每次游泳距离，例如 2.375 公里。';const answer=reply('距离（公里）');answer.fields[0].kind='decimal';answer.fields[0].scale=3;
 const w=withCollectionIntake({modelClient:{chat:async()=>({content:JSON.stringify(answer)})},prepareIntake:async()=>({fallback:true})});
 const p={text,sourceBundle:{userMessages:[text]}};assert.equal((await w.prepareIntake(p)).receipt?.calls,1);const {draft}=await w.draft(p);
 const {space}=compileDraft(draft);assert.equal(space.presentation.effects[0].kind,'format.number');assert.equal(space.presentation.effects[0].formats[0].scale,3);
});
test('failed shortcuts pass verified hints without changing the request or promoting a guessed field',async()=>{
 const text='书签清单，点标题打开网页。';const answer=reply('标题','凭空猜测');let full;
 const w=withCollectionIntake({modelClient:{chat:async()=>({content:JSON.stringify(answer),usage:{total_tokens:170}})},prepareIntake:p=>{full=p;return null;}});
 await w.prepareIntake({text});assert.equal(full.text,text);assert.deepEqual(full.shortcut?.fields,['标题']);assert.deepEqual(full.shortcut.interactions,['点标题打开网页']);assert.equal(full.shortcut.usage,170);
});
