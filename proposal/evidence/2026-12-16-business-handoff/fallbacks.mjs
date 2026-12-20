// Isolate the handoff to full analysis, without spending a model request.
import {archive} from '../2026-12-16-task-prototypes/fixtures.mjs';
import {manifest} from '../2026-12-16-task-prototypes/lock.mjs';
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {join} from 'node:path';import {writeFileSync} from 'node:fs';import assert from 'node:assert/strict';
const out={lock:manifest().sha,kind:'Archived question and answer replay at the interface to the full analysis. The full analysis is not called.',rows:[]};
for(const [key,expected] of [['blind-first-personal',['elapsed']],['blind-first-shared',['share']],['blind-fresh-volume',['elapsed','update-date']]]){
 const initial=archive(key),second=archive(key+'-answers'),text=initial.text,answers=Object.values(second.answers),answer=answers.join('\n');
 const replies=[initial.requests[0].answer,second.requests[0].answer];
 const api=withUnifiedIntake({modelClient:{async chat(){assert.ok(replies.length);return {content:replies.shift()}}},prepareIntake:async()=>{throw Error('Expected question')},draft:async packet=>({reason:packet.shortcut?.reason,missing:packet.shortcut?.missingOperations,preserved:packet.text===[text,answer].join('\n')})},{});
 const {questions}=await api.prepareIntake({text});assert.deepEqual(questions.map(q=>q.text),initial.questions.map(q=>q.text));
 const prompt=questions.map(q=>q.text).join('\n');let qOffset=0,aOffset=0;
 const entries=questions.map(({id,text},i)=>{const entry={questionId:id,questionStart:qOffset,questionEnd:qOffset+text.length,answerStart:aOffset,answerEnd:aOffset+answers[i].length};qOffset+=text.length+1;aOffset+=answers[i].length+1;return entry});
 const sourceBundle={userMessages:[{id:'source.user.1',text},{id:'source.user.intakeAnswers',text:answer}],knowledge:[{id:'knowledge.intake.questions',text:prompt,applicability:{answerSourceId:'source.user.intakeAnswers',entries}}]};
 const decision=await api.draft({text:[text,answer].join('\n'),sourceBundle});assert.equal(replies.length,0);console.log(key,decision.reason,decision.missing);assert.equal(decision.preserved,true);assert.deepEqual(decision.missing,expected);out.rows.push({key,expected,...decision});
}
out.lockAfter=manifest().sha;assert.equal(out.lock,out.lockAfter);
if(process.argv.includes('--record'))writeFileSync(join(import.meta.dirname,'fallbacks.json'),JSON.stringify(out,null,2)+'\n',{flag:'wx'});
