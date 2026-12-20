// Post-hoc follow-up on A02. Replay the exact saved answer, then exercise the trial service in an isolated temp project.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir,TMP_ROOT} from '../../../code/agent-v1/tests/helpers.mjs';
import {practiceEntries} from '../../../code/agent-v1/server/knowledge/practices.mjs';
const source='raw/first-02A.json',arch=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,source),'utf8')),text=arch.request.messages[1].content;
let replays=0;const workflow=withUnifiedIntake({modelClient:{chat:async messages=>{assert.deepEqual(messages,arch.request.messages);assert.equal(++replays,1);return {content:arch.answer,usage:arch.usage}}},prepareIntake:async()=>({fallback:true})},{projectId:'isolated-02',deferWorkspaceView:true});
const result=await workflow.prepareIntake({text,useTemplateDefaults:true,knowledgeEntries:practiceEntries(text)});assert.equal(result.receipt.draftHash,arch.native.receipt.draftHash);
const built=await workflow.draft({text,sourceBundle:{userMessages:[text]}});assert.ok(built.validation.ok);
const {space}=compileDraft(built.draft),dir=createTempDir('intent-room-'),safe=()=>path.dirname(fs.realpathSync(dir))===fs.realpathSync(TMP_ROOT)&&path.basename(dir).startsWith('intent-room-');assert(safe());
try{createSpaceRecord(dir,space);const read=()=>readPrototypeTrial(dir);const op=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body});};op({kind:'role',roleId:'role.owner'});
const trials=[['baseline','甲',540,600,'allowed'],['adjacent','甲',600,630,'allowed'],['overlap','甲',570,630,'denied'],['otherRoom','乙',540,600,'allowed'],['tenMinutes','甲',660,670,'denied']];
const report={basis:source,text,replays,externalCalls:0,validation:built.validation.ok,draftHash:result.receipt.draftHash,checks:[]};
for(const [id,resource,start,end,expected] of trials){const before=read(),input={id,group:'2026-12-21',resource,start,end};const after=op({kind:'command',actionId:'action.allocation.reserve',input:Object.fromEntries(Object.entries(input).map(([k,v])=>['reserve.'+k,v]))});const actual=after.last.status,changed=before.worldHash!==read().worldHash,stored=read().surface.rows.some(row=>row.id===id);
report.checks.push({input,expected,actual,changed,stored,pass:actual===expected&&changed===(expected==='allowed')&&stored===changed})}
console.log(report.checks.map(c=>[c.input.id,c.expected,c.actual,c.changed,c.stored]));const dest=path.join(import.meta.dirname,'room-replay.json');if(fs.existsSync(dest))assert.deepEqual(report,JSON.parse(fs.readFileSync(dest,'utf8')));else fs.writeFileSync(dest,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}finally{assert(safe());removeTempDir(dir);assert(!fs.existsSync(dir))}
