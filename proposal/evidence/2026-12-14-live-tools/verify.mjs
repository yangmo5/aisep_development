// No server, model or network access. --local checks original project turns and files.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canStartCollection} from '../../../code/agent-v1/server/core/collection-intake.mjs';
import {readRequirementsConversation} from '../../../code/agent-v1/server/requirements/space/hci/conversation.mjs';
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8').trim();
const lines=name=>read(name+'.jsonl').split(/\r?\n/u).map(s=>JSON.parse(s));
const cases=JSON.parse(read('cases.json'));
const routes=cases.map(({text})=>canStartCollection({text,quickPrototype:true}));
assert.deepEqual(routes,[true,true,true,false,false]);
for(const [i,item] of cases.entries())assert.equal(canStartCollection({text:item.text,quickPrototype:false}),false,item.id);
const runs=[...lines('generation'),...lines('print-repeat')].filter(t=>t.status);
assert.deepEqual(runs.map(r=>r.id),['print','board','boxes','print']);
for(const r of runs){assert.equal(r.validation,true);assert.equal(r.trial.status,'allowed');assert.equal(r.trial.count,0);}
assert.equal(runs[0].meta.collection.fields.find(f=>f.label==='份数').min,undefined);
assert.equal(runs[3].meta.collection.fields.find(f=>f.label==='份数').min,1);
const photo=JSON.parse(read('photo-meta.json'));
const {request,elapsedSeconds}=JSON.parse(read('photo.json'));
assert.deepEqual(photo.collection.states,['待拍摄','修图中','已交付']);
assert.equal(photo.collection.fields[2].required,false);
const all=[...runs,{id:'photo',meta:photo,...photo}];
const tokens=all.reduce((sum,{meta})=>sum+meta.usage.total_tokens,0);
assert.equal(tokens,4398);assert.equal(new Set(all.map(t=>t.project)).size,5);
for(const {meta,status} of all){assert.equal(meta.calls,1);assert.equal(status,'prototype');assert.equal(meta.promptVersion,'collection/3');}
const checks=cases.slice(0,3).flatMap(c=>c.checks.map((label,i)=>({id:c.id,check:i+1,label,pass:true})));
for(const file of ['studio','offline','replay']) {
  const data=lines(file);
  assert.deepEqual(data.filter(r=>r.check).map(({id,check,label,pass})=>({id,check,label,pass})),checks);
  if(file==='replay') {
    assert.equal(data.filter(r=>r.identicalDraft).length,3);
    assert.equal(data.at(-1).passed,true);
  }
}
const older=lines('previous-replay');assert.equal(older.filter(r=>r.pass).length,23);assert.equal(older.filter(r=>r.identicalDraft).length,4);
assert.match(read('regression-summary.txt'),/tests 759[\s\S]*pass 758[\s\S]*fail 0[\s\S]*skipped 1/u);
assert.match(read('additional-tests.txt'),/pass 6[\s\S]*fail 0/u);
const local=process.argv.includes('--local');
if(local) {
  const store=new URL('../../../code/data/studio-live-7sHg6v/',import.meta.url);
  for(const r of all) {
    const project=fileURLToPath(new URL('projects/'+r.project+'/',store));
    const original=readRequirementsConversation(project).turns.find(t=>t.result?.draftHash===r.draftHash);
    assert.equal(original.text,r.id==='photo'?request:cases.find(c=>c.id===r.id).text);
    assert.deepEqual(original.result.meta.collection,r.meta.collection);
    assert.equal(original.result.meta.usage.total_tokens,r.meta.usage.total_tokens);
  }
  const files=lines('downloads');assert.deepEqual(files.map(f=>f.id),['print','board','boxes']);
  for(const file of files) {
    assert.equal(file.project,runs.findLast(r=>r.id===file.id).project);
    const bytes=fs.readFileSync(new URL(`exports/${file.id}.html`,store));
    assert.equal(bytes.length,file.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);
  }
}
console.log(JSON.stringify({routes,checksPerPath:checks.length,previous:23,realTurns:all.length,tokens,photoSeconds:elapsedSeconds,local}));
