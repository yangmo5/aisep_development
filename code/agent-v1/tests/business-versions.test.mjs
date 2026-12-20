import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {createSpaceRecord,readSpaceRecord,mutateSpaceRecord,readSpaceSnapshot,spaceDir} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
const members=['成员'];
function initial(children=[]){
 const records=[{name:'留言',read:members,add:{label:'发布留言',roles:members},fields:[{label:'内容',kind:'text',required:true}]},...children.map(name=>({name,parent:'留言',read:members,add:{label:name,roles:members},fields:[]}))];
 return compileDraft(compileWorkspace('我想做一个轻量的留言板软件。',{title:'留言板',summary:'发布留言',roles:members,records,trackAuthor:true}).draft).space;
}
function start(t){const dir=createTempDir('version-check-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,initial());return dir;}
const review='学生发的留言要老师审核通过，其他同学才能看到。';
async function propose(dir,text,requestId){
 const {revision,hash}=readPrototypeTrial(dir).working,working={revision,hash};const cfg={projectId:'fixture'};
 const preview=await changeLinkedDisplay(dir,{mode:'preview',working,text},cfg);
 return ()=>changeLinkedDisplay(dir,{mode:'adopt',working,text,requestId,receipt:preview.receipt},cfg);
}
test('preview, duplicate adoption, stale tab and 201 ordinary revisions keep the business version chain',async t=>{
 const dir=start(t),v=()=>readPrototypeTrial(dir).businessVersions;
 assert.deepEqual(v()?.map(r=>r.id),['V1']);
 const apply=await propose(dir,review,'apply.a'),stale=await propose(dir,review,'apply.b');
 assert.deepEqual(v().map(r=>r.id),['V1']);await apply();assert.equal((await apply()).replayed,true);await assert.rejects(stale());
 await (await propose(dir,'老师自己发的留言直接发布。','apply.c'))();
 assert.deepEqual(v().map(r=>[r.id,r.parent]),[['V1',null],['V2','V1'],['V3','V2']]);
 const {readBusinessVersion}=await import('../server/requirements/space/hci/business-versions.mjs');
 const original=readBusinessVersion(dir,'V2');assert.equal(original.publication.direct,false);assert.equal(readBusinessVersion(dir,'V3').publication.direct,true);
 for(let i=0;i<201;i++)mutateSpaceRecord(dir,{},()=>{});
 assert.equal(readSpaceSnapshot(dir,1),null);assert.deepEqual(readBusinessVersion(dir,'V2'),original);
 assert.equal(v().length,3);assert.equal(readBusinessVersion(dir,'V4'),null);
 assert.doesNotMatch(JSON.stringify(original),/"(?:world|inputs|forms|sources|trajectories|actorId)":/);
});
test('interrupted transaction, missing snapshot and concurrent writer cannot invent a history',async t=>{
 const dir=start(t);assert.equal(readPrototypeTrial(dir).businessVersions?.length,1);
 const {readBusinessVersion}=await import('../server/requirements/space/hci/business-versions.mjs');
 const event=readSpaceRecord(dir).space.events[0];
 assert.throws(()=>mutateSpaceRecord(dir,{},s=>{s.title='discard';throw Error('interrupted');}),/interrupted/);
 assert.equal(readSpaceRecord(dir).revision,1);
 assert.throws(()=>mutateSpaceRecord(dir,{},()=>mutateSpaceRecord(dir,{},()=>{})),{code:'SPACE_REVISION_CONFLICT'});
 assert.equal(readSpaceRecord(dir).revision,1);
 const file=path.join(spaceDir(dir),'business-versions',event.businessVersion.digest+'.json');
 fs.writeFileSync(file,'{}');assert.equal(readBusinessVersion(dir,'V1').unavailable,true);
 assert.equal(readSpaceRecord(dir).revision,1);assert.equal(fs.readFileSync(file,'utf8'),'{}');
});
test('business identity follows the named action rather than its generated position',async()=>{
 const {versionObjects}=await import('../server/requirements/space/hci/business-versions.mjs');
 const prev=versionObjects(initial(['回复','投票']));const next=versionObjects(initial(['投票','回复']),prev);
 const by=(list,name)=>list.find(a=>a.kind==='action'&&a.name===name);
 assert.equal(by(prev,'回复').key,by(next,'回复').key);assert.notEqual(by(prev,'投票').key,by(next,'回复').key);
 assert.notEqual(by(prev,'回复').id,by(next,'回复').id);
});

import {spawnSync} from 'node:child_process';
test('a terminated Studio writer does not leave the next adoption locked',t=>{
 const dir=start(t),store=new URL('../server/requirements/space/space-store.mjs',import.meta.url);
 const child=spawnSync(process.execPath,['--input-type=module','-e',`import {mutateSpaceRecord} from '${store}';mutateSpaceRecord(${JSON.stringify(dir)},{},()=>process.exit(42));`]);
 assert.equal(child.status,42);assert.equal(mutateSpaceRecord(dir,{},()=>{}).revision,2);
});
test('untrusted references and layout changes cannot become another business version',t=>{
 const dir=start(t);const event=readSpaceRecord(dir).space.events[0];
 mutateSpaceRecord(dir,{},space=>{space.events.push({...event,id:'event.fake',kind:'space-evolution-adopted',businessVersion:{...event.businessVersion,id:'V89'}});space.title='另一个标题';});
 assert.deepEqual(readPrototypeTrial(dir).businessVersions.map(r=>r.id),['V1']);
 assert.throws(()=>mutateSpaceRecord(dir,{},space=>{delete space.events[0].businessVersion;}),{code:'BUSINESS_HISTORY_CHANGED'});
});
import {worksheetDraft} from '../server/core/worksheet-draft.mjs';
import {pulseDraft} from '../server/core/pulse-draft.mjs';
import {businessDigest,readBusinessVersion,adoptedBusinessVersion} from '../server/requirements/space/hci/business-versions.mjs';
import {historicalUnderstanding} from '../ui/studio/trial-guide.js';
const worksheet=()=>compileDraft(worksheetDraft('单价乘数量，最低收 30 元。',{kind:'worksheet',title:'试算',inputs:[{label:'单价',key:'price',min:0},{label:'数量',key:'qty',min:1,whole:true}],outputs:[{label:'应收',key:'result',formula:'max(price*qty,30)',digits:2,unit:'元'}]}).draft).space;
function toolVersion(t,initial){const dir=createTempDir('version-surface-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,initial);return dir;}
function adjust(dir,change){return mutateSpaceRecord(dir,{},s=>{
 change(s.presentation.surface);s.events.push({...s.events[0],id:'event.change.'+s.revision,kind:'space-evolution-adopted'});
});}
test('adopting a calculation changes business history even when its storage and operations stay identical',t=>{
 const dir=toolVersion(t,worksheet());const latest=()=>adoptedBusinessVersion(readSpaceRecord(dir).space);
 assert.equal(latest()?.id,'V1');const before=latest();
 adjust(dir,p=>p.display={primary:'result',accent:'#4477cc'});assert.deepEqual(latest(),before);
 adjust(dir,p=>p.outputs[0].formula='max(price*qty,45)');assert.equal(latest()?.id,'V2');
 const old=readBusinessVersion(dir,'V1',historicalUnderstanding),now=readBusinessVersion(dir,'V2',historicalUnderstanding);
 assert.match(JSON.stringify(old.lines['zh-CN']),/最低 30/);assert.doesNotMatch(JSON.stringify(old),/最低 45/);
 assert.match(JSON.stringify(now.lines.en),/minimum 45/);assert.doesNotMatch(JSON.stringify(now),/"(?:world|inputs|forms|sources|trajectories|actorId|formula)":/);
 const changed=readSpaceRecord(dir).space;changed.presentation.surface.outputs[0].digits=0;
 assert.throws(()=>adoptedBusinessVersion(changed),{code:'BUSINESS_VERSION_STALE'});
});
test('a different initial tempo, sound or loop changes the business version, layout alone does not',t=>{
 const tool={kind:'pulse',title:'节奏',steps:4,bpm:120,adjustable:true,loop:true,sound:true,save:true};
 const {space}=compileDraft(pulseDraft('四拍练习，命名保存。',tool).draft);const dir=toolVersion(t,space);
 const first=businessDigest(space);space.presentation.surface.layout='circle';assert.equal(businessDigest(space),first);
 for(const [key,value] of [['bpm',108],['sound',false],['loop',false]]){const fork=structuredClone(space);fork.presentation.surface[key]=value;assert.notEqual(businessDigest(fork),first);}
 adjust(dir,p=>p.bpm=108);assert.deepEqual(readPrototypeTrial(dir).businessVersions?.map(v=>v.id),['V1','V2']);
 const old=readBusinessVersion(dir,'V1',historicalUnderstanding),now=readBusinessVersion(dir,'V2',historicalUnderstanding);
 assert.match(JSON.stringify(old.lines['zh-CN']),/120/);assert.match(JSON.stringify(now.lines['zh-CN']),/108/);
});
test('version history keeps numeric limits and precision with the old calculation, and a missing history shape degrades locally',t=>{
 const dir=toolVersion(t,worksheet());
 const old=readBusinessVersion(dir,'V1',historicalUnderstanding);
 assert.match(JSON.stringify(old.lines['zh-CN']),/≥ 1/);assert.match(JSON.stringify(old.lines['zh-CN']),/显示 2 位小数/);
 const empty=historicalUnderstanding({kind:'worksheet'},{});assert.equal(empty,undefined);
 const fromLegacy=readBusinessVersion(dir,'V1',()=>{throw Error('obsolete surface');});
 assert.equal(fromLegacy.id,'V1');assert.equal(fromLegacy.lines,undefined);assert.ok(fromLegacy.roles.length);
});
