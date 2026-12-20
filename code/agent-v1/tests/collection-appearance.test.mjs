import {test} from 'node:test';
import assert from 'node:assert/strict';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
const input='帮我做个旅行笔记，能填地点和当天见闻。';
const fields=[{kind:'text',label:'地点',required:true},{kind:'text',label:'见闻',required:true}];
async function extract(appearance,inputFields=fields){
 const calls=[];
 const collection={title:'旅行笔记',record:'笔记',edit:true,remove:true,states:[],fields:inputFields,...(appearance?{appearance}:{})};
 const workflow=withUnifiedIntake({modelClient:{async chat(messages){calls.push(messages);return {content:JSON.stringify({collection})};}},prepareIntake:async()=>({fallback:true})},{});
 const p=await workflow.prepareIntake({text:input});assert.equal(p.fallback,undefined);assert.equal(calls.length,1);
 const {draft,draftHash,meta}=await workflow.draft({text:input,sourceBundle:{userMessages:[{text:input}]}});
 return {draft,draftHash,meta,prompt:calls[0][0].content};
}
test('style choices and examples come with the first answer and leave RDL and its sources unchanged',async()=>{
 const before=await extract(),after=await extract({layout:'journal',accent:'#178b77',longText:['见闻'],examples:{'地点':'青石巷','见闻':'雨后屋檐下传来一声风铃。'}});
 assert.match(after.prompt,/appearance/);assert.equal(after.draftHash,before.draftHash);assert.deepEqual(after.draft,before.draft);
 const plan=after.meta.collection,look=plan.appearance;
 assert.deepEqual(look,{layout:'journal',accent:'#178b77',longText:[plan.fields[1].id],examples:{[plan.fields[0].id]:'青石巷',[plan.fields[1].id]:'雨后屋檐下传来一声风铃。'}});
 assert.doesNotMatch(JSON.stringify(after.draft),/青石巷|178b77|风铃/);
});
test('invalid or unidentified decorative hints cannot suppress a working form or introduce new controls',async()=>{
 const {meta}=await extract({layout:'other',accent:'url(sample)',longText:['other'],examples:{'地点':[],extra:'new',other:42},actions:['publish']});
 assert.equal(meta.collection.appearance,undefined);
 const valid=await extract({layout:'catalog',accent:'#ffdd66',examples:{'见闻':'茶园','地点':' '.repeat(12),extra:'never shown'}});
 assert.deepEqual(valid.meta.collection.appearance,{layout:'catalog',accent:'#ffdd66',examples:{[valid.meta.collection.fields[1].id]:'茶园'}});
});

test('the common multiline spelling stays an ordinary text field, preserving all requested storage',async()=>{
 const a=await extract(),b=await extract({layout:'journal'},[fields[0],{...fields[1],kind:'longText'}]);
 assert.equal(a.draftHash,b.draftHash);assert.deepEqual(b.meta.collection.appearance.longText,[b.meta.collection.fields[1].id]);
});

import {collectionLook} from '../ui/studio/collection-prototype.js';
test('old fields keep their single-line submit and multi-row paste semantics until multiline is explicitly bound',()=>{
 const plan={states:[],fields:[{id:'notes',label:'Notes',kind:'text'}]};
 assert.deepEqual(collectionLook(plan).longText,[]);
 assert.deepEqual(collectionLook({...plan,appearance:{longText:['notes']}}).longText,['notes']);
});
