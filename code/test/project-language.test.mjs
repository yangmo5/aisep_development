import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {translateProjectLabels,readDraftTranslations} from '../agent-v1/server/requirements/space/hci/dsl-translations.mjs';
import {rankedBusinessTargets} from '../agent-v1/server/requirements/space/hci/feedback-scope.mjs';
function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-language-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const working={revision:3,hash:'a'},trial={working,title:'本地记录',roles:[{id:'operator',name:'Operator'}],commands:[{id:'hand',name:'Hand over parcel',inputs:[{name:'Parcel number',value:'PRIVATE'}]}],queries:[{id:'read',name:'Records',columns:[]}],linkedRecords:{tables:[{rows:[{text:'UNRELATED'}]}]}};
 const client={calls:0,async chat(messages){this.calls++;const items=JSON.parse(messages[1].content);assert.doesNotMatch(JSON.stringify(items),/PRIVATE|UNRELATED|Operator|Records|Manual title|Original message/);return {content:JSON.stringify({entries:items.map(({id,text})=>({id,translation:({'Hand over parcel':'交接包裹','Parcel number':'包裹编号','Delivery address':'收件地址'})[text]}))})}}};
 const opts={working,read:()=>({trial,project:{title:'Manual title',titleSource:'user'},turns:[{text:'Original message'}]}),modelClient:client};return {dir,opts,trial,client};
}
test('translate only missing display names, reuse unchanged labels, never send rows, input or manual titles',async t=>{
 const {dir,opts,trial,client}=setup(t);const first=await translateProjectLabels(dir,opts);assert.equal(first.added,2);assert.equal((await translateProjectLabels(dir,opts)).added,0);assert.equal(client.calls,1);
 trial.commands[0].inputs[0].name='Delivery address';assert.equal((await translateProjectLabels(dir,opts)).added,1);assert.equal(client.calls,2);assert.equal(readDraftTranslations(dir).entries.length,3);assert.equal(trial.commands[0].name,'Hand over parcel');
});
test('stale or invalid translation cannot write a partial resource',async t=>{
 const {dir,opts,trial,client}=setup(t);const original=client.chat;
 client.chat=async markers=>{trial.working={revision:4,hash:'b'};return original.call(client,markers)};
 await assert.rejects(translateProjectLabels(dir,opts),{code:'TRANSLATION_STALE'});assert.deepEqual(readDraftTranslations(dir).entries,[]);
 trial.working=opts.working;client.chat=async()=>({content:JSON.stringify({entries:[{id:0,translation:'增加 15 个'},{id:0,translation:'重复'}]})});await assert.rejects(translateProjectLabels(dir,opts),{code:'TRANSLATION_INVALID'});assert.deepEqual(readDraftTranslations(dir).entries,[]);
});
test('feedback matches the translated operation but does not guess based on punctuation or internal identifiers',()=>{
 const entry={kind:'action',label:'Hand over parcel',id:'secret_id',key:'action:hand',aliases:['交接包裹']},catalog={entries:new Map([['hand',entry]])};
 assert.equal(rankedBusinessTargets(catalog,'交接包裹改成由站长办理')[0]?.entry.id,entry.id);assert.deepEqual(rankedBusinessTargets(catalog,'改一下这个'),[]);assert.deepEqual(rankedBusinessTargets(catalog,'secret_id'),[]);
});
