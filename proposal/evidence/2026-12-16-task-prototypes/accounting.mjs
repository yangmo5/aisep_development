// From the repository root, run `node .../accounting.mjs` to check the saved ledger.
// No model, network or Studio dependency. Only --write creates the ledger.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const filename=name=>join(import.meta.dirname,`${name}.json`);
const raw=name=>readFileSync(filename(name));
const load=name=>JSON.parse(raw(name).toString('utf8').replace(/^\ufeff/,''));
const sha=name=>createHash('sha256').update(raw(name)).digest('hex');
const groups={
  main:{chatFirst:['talk-first'],chatRetest:['talk-retest'],dispatch:['dispatch-first'],reservation:['reserve-first'],chatChoices:['talk-scope']},
  draw:{first:['draw'],fresh:['draw-fresh']},
  first:{personal:['blind-first-personal','blind-first-personal-answers'],numeric:['blind-first-numeric'],shared:['blind-first-shared','blind-first-shared-answers']},
  retest:{personal:['blind-retest-personal','blind-retest-personal-answers'],numeric:['blind-retest-numeric','blind-retest-numeric-answers'],shared:['blind-retest-shared','blind-retest-shared-answers']},
  fresh:{catalog:['blind-fresh-catalog'],events:['blind-fresh-events'],volume:['blind-fresh-volume','blind-fresh-volume-answers']},
  targeted:{volume:['targeted-volume','targeted-volume-answers','targeted-volume-continued'],events:['targeted-events','targeted-events-answers']},
};
const records=[],byGroup={},byTask={},byStage={},byFile={},byLock={},all=[],hashes={};
const sum=(items,key)=>items.reduce((a,b)=>a+b[key],0);
const count=items=>({calls:items.length,input:sum(items,'input'),output:sum(items,'output'),tokens:sum(items,'tokens')});
function add(dict,key,items){(dict[key]??=[]).push(...items)}
function grouped(dict){return Object.fromEntries(Object.entries(dict).map(([key,items])=>[key,count(items)]))}
for (const [group,tasks] of Object.entries(groups))for(const [task,files] of Object.entries(tasks))for(const name of files){
 const d=load(name);assert.ok(!Object.hasOwn(hashes,name));hashes[name]=sha(name);
 if(d.lockAfter)assert.equal(d.lockAfter,d.lock,name);
 if(d.lock){const expected=({first:'lock',retest:'retest-lock',fresh:'fresh-lock'})[group]??(group==='draw'?(task==='first'?'lock':'fresh-lock'):name==='targeted-volume-continued'?'short-answer-lock':'targeted-lock');assert.equal(d.lock,load(expected).sha,name)}
 assert.equal(d.builds??0,0);assert.equal(d.unknown??0,0);
 const elapsedMs=Date.parse(d.finished)-Date.parse(d.started);assert.ok(elapsedMs>0);
 const data=d.requests.map((q,index)=>{
   assert.equal(q.model,'deepseek-flash');assert.equal(q.effort,'high');assert.equal(q.http,200);
   const {prompt_tokens:input,completion_tokens:output,total_tokens:tokens}=q.usage;assert.equal(input+output,tokens);assert.ok(Number.isInteger(tokens)&&tokens>0);
   const item={file:name,sequence:index+1,stage:q.stage,http:q.http,model:q.model,effort:q.effort,startOffsetMs:q.startMs??null,observedRequestMs:q.ms,requestTimeScope:group==='draw'?'response headers only':'through response clone and parse',input,output,tokens};
   add(byStage,item.stage,[item]);return item;
 });
 if('knownTokens' in d)assert.equal(d.knownTokens,count(data).tokens);
 const review=(name==='talk-retest'?load('talk-resumed').review:d.review);
 if(review){assert.equal(review.status,'reviewed');assert.equal(review.usage.total_tokens,data.find(r=>r.stage==='review').tokens)}
 const taskId=`${group}/${task}`;add(byGroup,group,data);add(byTask,taskId,data);add(byFile,name,data);add(byLock,d.lock??'no-batch-lock',data);all.push(...data);
 records.push({file:name,taskId,project:d.project??null,lock:d.lock??null,started:d.started,finished:d.finished,elapsedMs,status:d.turn?.status??(group==='draw'?'drawn':'no turn'),questions:d.questions?Object.keys(d.questions).length:null,answers:d.answers?Object.keys(d.answers).length:null,stoppedBeforeAdditionalRequest:!!d.stopped,scriptError:!!d.failure,serverTurnMs:d.turn?.elapsedMs??null,conversationRoundTripMs:d.serverRoundTripMs??null,usableFromCurrentSubmitMs:d.usableMs??null,twoWayFromCurrentSubmitMs:d.twoWayMs??null,reviewDurationMs:review?.elapsedMs??null,reviewEvidence:review?(name==='talk-retest'?'talk-resumed':name):null,...count(data)});
}
// Check for any unaccounted model response in this directory, including failures.
for(const f of readdirSync(import.meta.dirname).filter(f=>f.endsWith('.json')&&f!=='accounting.json')){
 const id=f.slice(0,-5),d=load(id);if(!Array.isArray(d.requests))continue;
 const requests=d.requests.filter(r=>r?.model&&r?.usage);if(requests.length)assert.equal(requests.length,byFile[id]?.length,id);
}
const resumption=load('talk-resumed');hashes['talk-resumed']=sha('talk-resumed');assert.equal(resumption.modelCalls.length,0);assert.equal(resumption.project,load('talk-retest').project);
const summary={scope:'DeepSeek Flash high HTTP requests in this experiment only. No estimated costs. Reviews count once. Missing timings are null. Elapsed file duration includes browser and script overhead. Conversation round trip starts at submit. Time waiting between separate files is excluded.',
 totals:count(all),chat:count([...byTask['main/chatFirst'],...byTask['main/chatRetest'],...byTask['main/chatChoices']]),
 byGroup:grouped(byGroup),byTask:grouped(byTask),byStage:grouped(byStage),byLock:grouped(byLock),
 interruptedRun:{file:'talk-resumed',project:resumption.project,resumeToReadbackMs:resumption.resumeToReadbackMs,continuousTwoWayMs:null,newCalls:0},records,calls:all,sha256:hashes};
assert.equal(summary.totals.calls,32);assert.equal(summary.totals.tokens,194394);assert.equal(summary.chat.tokens,22466);
if(process.argv[2]==='--write')writeFileSync(filename('accounting'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
else assert.deepEqual(load('accounting'),summary);
console.table(summary.byGroup);console.table(summary.byTask);console.table(summary.byStage);console.log('Overall',summary.totals,'Chat',summary.chat);
