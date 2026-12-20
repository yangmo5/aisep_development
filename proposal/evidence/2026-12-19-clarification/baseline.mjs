// No provider, API key, live project or server. Compare an archived intake with
// today's parsers. Then inject a controlled formula error after a real answer.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {practiceEntries} from '../../../code/agent-v1/server/knowledge/practices.mjs';
import {checkedDesignCard} from '../../../code/agent-v1/server/core/question-group.mjs';
import {validateNewRecurringQuestions} from '../../../code/agent-v1/server/requirements/space/hci/recurring-clarification.mjs';
import {answerBatch,choicePolicy} from '../../../code/agent-v1/ui/space/clarification-card.js';
import {buildInitialIntake,requireInitialIntakeConfirmation,initialIntakeSources} from '../../../code/agent-v1/server/requirements/space/hci/initial-intake.mjs';
import {canonicalHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
import {sheetValues,inputUnits} from '../../../code/agent-v1/server/requirements/space/worksheet.mjs';
const archived = id => JSON.parse(fs.readFileSync(new URL(`../2026-12-19-intent/raw/first-${id}A.json`,import.meta.url),'utf8'));
const prepare = (text,api) => api.prepareIntake({text,useTemplateDefaults:true,knowledgeEntries:practiceEntries(text)});
const service = (projectId,chat) => withUnifiedIntake({modelClient:{chat},prepareIntake:async()=>({fallback:true}),draft:async()=>({fallback:true})},{projectId,deferWorkspaceView:true});
const cards=[];
for(const id of ['05','06','08','10']) {
  const saved=archived(id),text=saved.request.messages.at(-1).content;
  let calls=0;
  const api=service('isolated-'+id, async messages=>{
    assert.deepEqual(messages,saved.request.messages,'Archived input differs for '+id);
    assert.equal(++calls,1);
    return {content:saved.answer,usage:saved.usage};
  });
  const prepared=await prepare(text,api);
  const questions=checkedDesignCard(prepared.questions)??validateNewRecurringQuestions(prepared.questions,text);
  assert.deepEqual(questions,saved.native.questions);
  const policy=questions.map(q=>({id:q.id,text:q.text,choices:q.options.map(o=>o.label),recommended:choicePolicy(q).recommendation??null}));
  cards.push({id,text,refs:saved.refs,replays:calls,policy});
}
const discount='做个折扣计算器，先打八折，再减 10 元。';
const retrieval=[
  '明天花束涨价，还有一批已经接单、明天来取的预订。',
  '明天花束涨价，还有一批已经接单、明天来取的旧单。',
  '明天花束涨价，昨天接的订单按什么价格收钱？',
  discount,
].map(text=>({text,practices:practiceEntries(text).map(e=>e.id)}));
// Simulated model messages. Expected prices are authored independently and
// never included in the tool payload. The control returns the wrong rule.
const question={text:'折后不足 10 元时，怎么收钱？',options:['实付最低为 0 元。','不足 10 元不再减，按折后价收。']};
const formulas={zero:'max(after-10,0)',skip:'after-10*min(1,floor(after/10))',custom:'min(after,max(after-10,1))'};
const prices=[100,10,12.50,0.50];
const examples=[
  ['first',question.options[0],'zero',['70.00','0.00','0.00','0.00']],
  ['other',question.options[1],'skip',['70.00','8.00','0.00','0.40']],
  ['custom','减后至少收 1 元，折后不到 1 元就按折后价收。','custom',['70.00','1.00','1.00','0.40']],
  ['wrong-formula-control',question.options[1],'zero',['70.00','8.00','0.00','0.40']],
];
const results=[];
for(const [id,answer,rule,expected] of examples){
  const projectId='sample-'+id,requestId='intake.first',text=discount,payload={text},initialIntake={userMaterials:[]};
  const tool={kind:'worksheet',title:'折扣计算器',inputs:[{key:'price',label:'原价',unit:'元',min:0}],outputs:[{key:'after',label:'折后价',formula:'price*0.8',unit:'元',digits:2},{key:'pay',label:'实付',formula:formulas[rule],unit:'元',digits:2}]};
  const messages=[];
  const api=service(projectId,async m=>{messages.push(m);assert.ok(messages.length<=2);return {content:JSON.stringify(messages.length===1?{worksheetQuestions:[question]}:{tool})};});
  const prepared=await prepare(text,api),questions=checkedDesignCard(prepared.questions);
  assert.equal(questions?.length,1);
  const intake=buildInitialIntake({projectId,requestId,questions,inputHash:canonicalHash(payload),frozenContext:initialIntake});
  const original={text,payload,requestId,initialIntake,status:'intake-clarification',result:{intake}};
  const accept=answers=>requireInitialIntakeConfirmation({original,projectId,hasSpace:false,input:{intakeHash:intake.hash,answers}});
  const empty=answerBatch(questions,new Map());assert.equal(empty.missing,0);
  assert.throws(()=>accept(empty.answers),{code:'INITIAL_INTAKE_ANSWERS_INCOMPLETE'});
  const {answers}=answerBatch(questions,new Map([[questions[0].id,answer]]));
  const snapshot=JSON.parse(JSON.stringify(accept(answers)));
  const sources=initialIntakeSources(snapshot,answers);
  assert.equal(sources.userMessages[0].text,answer);
  const sourceBundle={userMessages:[{id:'source.user.1',text},...sources.userMessages],knowledge:[...sources.questions,...practiceEntries(text)]};
  const result=await api.draft({text:text+'\n'+answer,sourceBundle});
  assert.equal(messages.length,2);assert.ok(messages[1][0].content.includes(question.text));assert.equal(messages[1][1].content,text+'\n'+answer);
  assert.ok(result.validation?.ok,'Failed to build '+id);
  const review=await api.reviewCandidate({draft:result.draft});
  const actual=prices.map(price=>sheetValues(result.meta.surface,{price:inputUnits(price)}).text.pay);
  const mismatches=prices.filter((_,i)=>actual[i]!==expected[i]);
  results.push({id,answer,rule,simulatedCalls:messages.length,answerForwarded:true,blankRejected:true,compiled:result.validation.ok,reviewOk:review.ok,semanticAudit:review.semanticAudit,expected,actual,mismatches});
}
const summary={externalCalls:0,archivedCards:cards.length,archivedQuestions:cards.flatMap(c=>c.policy).length,policyRecommendations:cards.flatMap(c=>c.policy).filter(q=>q.recommended!==null).length,simulatedWorksheets:results.length,comparedAmounts:prices.length*results.length};
const report={summary,cards,retrieval,fixture:{discount,question,formulas,prices,results}};
console.log(JSON.stringify(report,null,2));
assert.ok(results.slice(0,3).every(r=>r.mismatches.length===0));
assert.deepEqual(results.at(-1).mismatches,[10,0.5]);
if(process.argv.includes('--record')) fs.writeFileSync(new URL('./baseline.json',import.meta.url),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
