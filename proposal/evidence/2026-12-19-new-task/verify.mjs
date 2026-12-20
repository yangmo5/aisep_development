// Verify frozen local evidence. Does not start a model, mutate a project, or count replays as calls.
import {load,save,hash,dir,root} from './common.mjs';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const sealed=load('sealed'),before=load('before'),release=load('release');
const changes=Object.keys({...before.files,...release.files}).sort().filter(path=>before.files[path]!==release.files[path])
 .map(path=>({path,from:before.files[path]??null,to:release.files[path]??null}));
if(process.argv.includes('--source'))for(const [path,digest] of Object.entries(release.files))assert.equal(hash(readFileSync(join(root,'code',path))),digest,path);
assert.equal(changes.length,27);assert.equal(sealed.revision,before.revision);
const events=[{name:'sealed',live:1,tokens:sealed.tokens,elapsedMs:sealed.elapsedMs}];
for(const [tag,version] of [['first','before'],['first-open','before'],['next','candidate'],['next-open','candidate'],['choose-first','choices'],['choose-fact','choices']]){
 const r=load(tag);assert.equal(r.revision,load(version).revision);assert.equal(r.model,'deepseek-flash');assert.equal(r.reasoningEffort,'high');
 assert.equal(r.turns[0].body.text,sealed.item.first);assert.equal(r.turns[0].questions.length,1);
 assert.equal(r.turns[1].body.answers[0].text,r.type==='option'?r.turns[0].questions[0].options[0].text:sealed.item.facts[0].answer);
 assert.equal(r.turns.at(-1).status,tag==='first'?'blocked':'prototype');assert(r.calls.every(c=>typeof c.content==='string'&&c.tokens>0));assert.deepEqual(r.calls.filter(c=>!c.content).map(c=>c.n),tag==='first'?[3]:[]);
 assert.equal(r.knownTokens,r.calls.reduce((s,c)=>s+c.tokens,0));events.push({name:tag,live:r.calls.length,tokens:r.knownTokens,elapsedMs:r.ms});
}
for(const tag of ['base-tests','free-tests']){const r=load(tag);assert.equal(r.mode,'live');assert.equal(r.calls.length,1);const c=r.calls[0];assert(c.content&&c.tokens);events.push({name:tag,live:1,tokens:c.tokens,elapsedMs:c.ms||null})}
const total={requests:events.reduce((t,c)=>t+c.live,0),knownTokens:events.reduce((t,c)=>t+c.tokens,0)};
assert.deepEqual(total,{requests:17,knownTokens:112535});
const collaborators=['carbon','neon'].map(n=>{const r=load(n);assert.equal(r.status,'SUCCESS');return {name:n,model:r.model,tokens:r.usage.total_tokens,seconds:r.seconds}});
assert.equal(load('probe').flowCheck,'passed');assert.deepEqual(load('probe').results.map(r=>r.status),['blocked','allowed','allowed']);
for(const tag of ['ready','confirmed','selected','alt']){
 const r=load(tag),source=load(r.replayOf);assert(r.ok);assert.equal(r.liveCalls,0);assert.equal(r.calls.length,2);
 for(const [i,c] of r.calls.entries()){assert.equal(c.content,source.calls[i].content);if(tag!=='alt')assert.equal(c.hash,source.calls[i].hash)}
}
assert.equal(load('confirmed').revision,release.revision);
for(const tag of ['base-tests','free-tests','checked','open-tests','checked-open','option-tests','checked-option']){
 const r=load(tag),n=tag.includes('opt')?8:tag.includes('open')?7:17;
 assert.equal(r.commands.length,n);assert(r.ok&&!r.adopted&&r.simulatedClock);assert.equal(r.restart.length,3);
 for (const c of r.commands){assert.equal(c.status,c.expected);assert.equal(c.unchanged,c.status==='denied')}
 if (n===17){assert(r.unchanged);assert.equal(r.commands.filter(c=>c.unchanged).length,5);assert.equal(r.preview.status,'passed')}
 if(tag.startsWith('checked'))assert(r.calls.every(c=>c.replay&&!c.tokens));
 console.log(tag, n, 'commands;',r.commands.filter(c=>c.unchanged).length,'denials without a business state change');
}
assert.equal(load('checked').calls[0].hash,load('free-tests').calls[0].hash);
assert.deepEqual(load('checked').commands,load('free-tests').commands);
const desk=load('desk5/receipt');assert.deepEqual(desk.map(d=>d.width),[1440,1280]);
for(const d of desk){assert(d.ok&&!d.errors.length);assert.deepEqual(d.posts,[...Array(5).fill('trials'),'linked-display']);assert.equal(d.replayed.length,1);
 assert.equal(d.oldDate,d.restoredDate);assert.notEqual(d.oldDate,d.previewDate);assert.match(d.guide,/第 28 天/);assert.match(d.preview,/第 21 天/);
 assert.deepEqual(d.steps.map(s=>s.status),['allowed','allowed','allowed','denied','allowed']);assert(d.steps[3].unchanged);
}
assert.equal(load('repeat-checked').notice,'记录没有变化');assert.equal(load('repeat-checked').steps.at(-1).unchanged,true);
assert.equal(load('show').worldHash,load('delivered').worldHash);assert.equal(load('show').modelCalls,0);
assert.deepEqual(load('delivered').posts,[]);assert.deepEqual(load('delivered').errors,[]);
const suite=readFileSync(join(dir,'suite3.log'),'utf8');
for(const s of ['tests 1926','pass 1925','fail 0','skipped 1','The OS denied creating a synthetic file symlink.'])assert(suite.includes(s));
const report={deepseek:{events,total},collaborators,changes,release:release.revision};
if(process.argv.includes('--save'))save('summary',report);else assert.deepEqual(load('summary'),report);
console.log('evidence OK',total,changes.length,'source files changed');
