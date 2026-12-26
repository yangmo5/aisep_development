// Query the archived contract with its own in-memory fixture. No HTTP, no live database, no command calls.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openKernel } from '../../../code/kernel/runtime/runtime.mjs';
import { root, readJson, people, source, requireFact } from './trial-scope.mjs';
const {project,dir,intent} = await source('advice');
const questionId = intent.body.intakeRequestId;
requireFact(/^[0-9a-f-]{36}$/.test(questionId),'unexpected-intake');
const opening = await readJson('studio','advice','requests',questionId,'turn.json');
const contract = await readJson(dir,'generation','contract.json');
requireFact(opening.result.intake.confirmedByRequestId === intent.requestId, 'question-answer-mismatch');
const pair = opening.result.intake.questions.map(q=>({id:q.id,question:q.text,answer:intent.body.answers.find(a=>a.questionId===q.id)?.text}));
const q = contract.queries.find(rule=>rule.id==='readFeedback');
const scenarioId='scHostReadsWithoutAuthor';
const scenario = contract.scenarios.find(item=>item.id===scenarioId);
requireFact(scenario.initial.feedback.length === 2 && ![...contract.commands,...contract.queries].some(rule=>rule.impl), 'unexpected-fixture');
const kernel=openKernel(contract,{filename:':memory:',scenarioId});
const observations=[];
try {
  for(const id of Object.keys(people.advice)) {
    const actor = {id,roles:[id.split('-')[0]]};
    for(const scope of ['list','detail-1','detail-2']) {
      const target = scope==='list' ? {} : {id:Number(scope.slice(-1))};
      const answer = kernel.query(q.id,actor,{},target);
      observations.push({actor:id,scope,status:answer.status,code:answer.code,rows:answer.rows?.map(row=>({fixtureId:row._id,
        fields:Object.keys(row).sort(),matches:row.body===scenario.initial.feedback.find(sample=>sample._id===row._id)?.body}))});
    }
  }
} finally {kernel.close()}
const report={at:new Date().toISOString(),caseId:'advice',projectId:project.id,source:'offline-archived-contract-in-memory',browser:false,
  projectDataRead:false,http:false,fixture:scenarioId,fixtureIdsUnrelatedToLive:true,archivedContract:dir.replaceAll('\\','/')+'/generation/contract.json',
  questionId,simulatedAnswers:pair,query:{id:q.id,roles:q.roles,where:q.where,fields:q.fields},observations};
const file=`contract-only-${Date.now()}.json`;
await writeFile(join(root,'trials','advice',file),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(file,JSON.stringify(report));
