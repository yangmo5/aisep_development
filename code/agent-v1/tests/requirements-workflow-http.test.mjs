import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startServer} from '../server/index.mjs';
import {performSpaceAction} from '../server/requirements/space/service.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord,readSpaceRecord,mutateSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {readPrototypeComparison} from '../server/requirements/space/hci/prototype-trials.mjs';
import {readSourceBundle} from '../server/requirements/space/hci/conversation-sources.mjs';
import {registerFullcaseRequirements,postFullcaseRequirementsConversation} from '../server/cases/phone-inspection/fullcase-requirements/conversation.mjs';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {DRAFT_EXAMPLE} from '../server/requirements/space/drafting/draft-prompt.mjs';
import {libraryConversationDraft} from './fixtures/space/library-conversation-draft.mjs';
import {modelingResponses} from './helpers/modeling-responses.mjs';
import {withLibraryTrajectoryExpectations} from './helpers/library-trajectory-expectations.mjs';
import {createTempDir,removeTempDir,httpJson} from './helpers.mjs';

const question={id:'scope',text:'Which lending scope should the first version cover?',required:true,options:[
  {id:'core',label:'Core lending',text:'Cover the core lending workflow in the first version.'},
  {id:'full',label:'Full lending',text:'Cover the full lending workflow described in the request.'},
]};
const analysis={requirements:[{text:'Build a lending application.',sourceQuote:'Build a lending application.'}],
  gaps:[{id:'scope',question:question.text,reason:'The first-version lending scope is unspecified.',kind:'design-choice'}],
  knowledgeQuestions:[],affectedObjectIds:[],decisions:[]};
const target={kind:'action',id:'action.book.borrow'};
const review={ok:true,schema:'test-workflow-review/1'};
function sourceSpan(evidence,quote) {
  const source=evidence.sources.find(source=>source.text.includes(quote));assert.ok(source,'Missing exact HTTP fixture source: '+quote);
  const start=source.text.indexOf(quote);return {sourceId:source.id,start,end:start+quote.length};
}
function auditResult(packet,correctedAnalysis,gaps=[]) {
  assert.ok(packet.inputAnalysis,'The HTTP fixture must respond to the explicit audit contract.');
  const overlaps=(left,right)=>left.sourceId===right.sourceId&&left.start<right.end&&right.start<left.end;
  const clauses=packet.evidence.clauses.map(clause=>{
    const text=packet.evidence.sources.find(source=>source.id===clause.sourceId).text;
    const intersects=quote=>{let start=text.indexOf(quote);while(start>=0){
      if(overlaps({sourceId:clause.sourceId,start,end:start+quote.length},clause))return true;start=text.indexOf(quote,start+1);}return false;};
    const requirementIndexes=correctedAnalysis.requirements.flatMap((item,index)=>intersects(item.sourceQuote)?[index]:[]);
    const decisionIndexes=correctedAnalysis.decisions.flatMap((item,index)=>intersects(item.sourceQuote)?[index]:[]);
    assert.ok(requirementIndexes.length||decisionIndexes.length,'Every explicit fixture obligation must be represented in the audited draft.');
    const gapIds=gaps.filter(gap=>correctedAnalysis.gaps.some(item=>item.id===gap.id)&&gap.blockedObligations.some(span=>overlaps(span,clause))).map(gap=>gap.id);
    return {...clause,disposition:requirementIndexes.length?'requirement':'proposal',
      rationale:'Preserve the exact requested lending obligation and its explicit uncertainty without granting approval.',requirementIndexes,decisionIndexes,gapIds};
  });
  return {schema:'aisep-requirements-analysis-audit/1',evidenceHash:packet.evidenceHash,analysisHash:packet.analysisHash,clauses,gaps,correctedAnalysis};
}
const retainedGaps=packet=>packet.inputAnalysis.gaps.map(gap=>({id:gap.id,disposition:'keep',
  rationale:gap.reason,blockedObligations:[sourceSpan(packet.evidence,packet.inputAnalysis.requirements[0].sourceQuote)],
  resolutions:[],requirementIndexes:[0],decisionIndexes:[]}));

test('the native draft service invokes the configured workflow while installation still revalidates its output',async t=>{
  const dir=createTempDir('workflow-draft-service-');t.after(()=>removeTempDir(dir));
  let rawCalls=0,workflowCalls=0;
  const context={trustedUser:true,modelClient:{async chat(){rawCalls++;throw new Error('Unexpected direct model call');}},
    requirementsWorkflow:{async draft({text,requireProposedAssignment}){
      workflowCalls++;assert.equal(text,'Build a lending application.');assert.equal(requireProposedAssignment,true);
      return {ok:true,draft:{title:'An unchecked model proposal'},draftHash:canonicalHash({title:'An unchecked model proposal'}),
        attempts:[],meta:{},validation:{ok:true},blockers:[]};
    }}};
  const {result}=await performSpaceAction(dir,{action:'draft-space',text:'Build a lending application.',requireProposedAssignment:true},context);
  assert.equal(workflowCalls,1);assert.equal(rawCalls,0);assert.equal(result.ok,true);
  assert.equal(readSpaceRecord(dir),null);
  assert.throws(()=>performSpaceAction(dir,{action:'install-draft',draft:result.draft,expectedDraftHash:result.draftHash},context),
    {code:'DRAFT_SCHEMA_INVALID'});
  assert.equal(readSpaceRecord(dir),null);
});

async function serverFixture(t,extra={}) {
  const dir=createTempDir('requirements-workflow-http-'),outputs=extra.outputs??[];
  let calls=0;
  const app=await startServer({dataRoot:dir,env:{},loadEnv:false,enableTitleGeneration:false,
    modelClient:{async chat(messages,tools,options){calls++;const next=extra.respond
      ? await extra.respond(messages,tools,options) : outputs.shift();if(next===undefined)throw new Error('Unexpected model call');
      const output=typeof next==='function'?next(JSON.parse(messages.at(-1).content),messages):next;
      return {content:JSON.stringify(output),provider:'fixture-provider',model:'fixture-model',usage:{prompt_tokens:20,completion_tokens:20,total_tokens:40}};}},
    ...extra.options});
  t.after(async()=>{await app.close();removeTempDir(dir);});
  const created=await httpJson(app.baseUrl,'/api/projects',{method:'POST',body:{title:'Workflow integration'}});
  assert.equal(created.status,200,created.text);
  const project=created.json.project,base=`/api/projects/${project.id}/requirement-space`;
  const post=body=>httpJson(app.baseUrl,base+'/conversation',{method:'POST',body});
  return {app,dir,project,post,calls:()=>calls,projectDir:app.store.projectDir(project.id)};
}

test('HTTP opt-in dispatches analysis and authored clarification through the existing conversation endpoint',async t=>{
  const f=await serverFixture(t,{outputs:[analysis,packet=>auditResult(packet,packet.inputAnalysis,retainedGaps(packet)),{questions:[question]}],options:{requirementsWorkflow:true}});
  const input={requestId:'workflow.http.intake',intent:'requirements',text:'Build a lending application.',useTemplateDefaults:false};
  const response=await f.post(input);
  assert.equal(response.status,200,response.text);assert.equal(response.json.turn.status,'intake-clarification',response.text);
  assert.deepEqual(response.json.turn.result.intake.questions,[question]);
  assert.ok(response.json.turn.workflowAnalysis);assert.equal(readSpaceRecord(f.projectDir),null);
  assert.equal(f.calls(),3);
  assert.deepEqual((await f.post(input)).json,response.json);assert.equal(f.calls(),3);
  assert.ok(fs.existsSync(path.join(f.projectDir,'.aisep','requirements-workflow')));
});

test('HTTP workflow installs a natively checked draft from exact confirmed answers with a bounded nonapproving review receipt',async t=>{
  const original='  做一个图书借阅系统。  ';
  const answers=[
    {questionId:'scope',text:'  从借阅到归还，预约不在一期。  '},
    {questionId:'access',text:'读者可以登记借阅和归还。'},
    {questionId:'rules',text:'每本书最多同时借 3 本，超过上限怎么处理还没定。'},
  ];
  const cards=[
    {id:'scope',text:'Which borrowing workflow is in scope?',required:true,options:[
      {id:'core',label:'Core lending',text:'Cover borrowing through return.'},
      {id:'reservations',label:'Include reservations',text:'Cover borrowing, return and reservations.'},
    ]},
    {id:'access',text:'Who records borrowing and return?',required:true,options:[
      {id:'reader',label:'Readers',text:'Readers record their own borrowing and return.'},
      {id:'librarian',label:'Librarians',text:'Librarians record borrowing and return.'},
    ]},
    {id:'rules',text:'Which borrowing limits apply?',required:true,options:[
      {id:'bounded',label:'Bounded lending',text:'Limit simultaneous borrowing to three copies per title.'},
      {id:'unbounded',label:'No quantity limit',text:'Allow borrowing any available quantity.'},
    ]},
  ];
  const packets=[],roles=[],[declarations,unit]=modelingResponses(withLibraryTrajectoryExpectations(libraryConversationDraft({withIntake:true})));
  const f=await serverFixture(t,{options:{requirementsWorkflow:true},respond(messages){
    const system=messages[0].content;
    const packet=JSON.parse(messages.at(-1).content);
    packets.push(packet);
    if(packet.inputAnalysis) {
      roles.push('analysis.audit');
      if(packet.evidence.sources.length===1)return auditResult(packet,packet.inputAnalysis,retainedGaps(packet));
      const corrected={...packet.inputAnalysis,requirements:[
        {text:'Build a library loan system.',sourceQuote:'做一个图书借阅系统。'},
        {text:'Cover borrowing through return and leave reservations outside the first version.',sourceQuote:'从借阅到归还，预约不在一期。'},
        {text:'Readers can record their borrowing and return.',sourceQuote:'读者可以登记借阅和归还。'},
        {text:'Limit each book to three simultaneous copies while preserving the explicitly undecided excess policy.',sourceQuote:'每本书最多同时借 3 本，超过上限怎么处理还没定。'},
      ]};
      return auditResult(packet,corrected);
    }
    if(system.includes('Analyze exact user evidence')) {
      roles.push('analysis');
      return {requirements:[{text:'Build a library loan system.',sourceQuote:'做一个图书借阅系统。'}],
        gaps:packet.evidence.sources.length===1?cards.map(card=>({id:card.id,question:card.text,
          reason:'This detail is required to represent the requested lending workflow.',kind:'user-fact'})):[],
        knowledgeQuestions:[],affectedObjectIds:[],decisions:[]};
    }
    if(system.includes('Write question cards')) {roles.push('clarification');return {questions:cards};}
    if(system.includes('Assess only the supplied Knowledge')) {
      roles.push('knowledge');return {selections:packet.records.map(record=>({id:record.id,
        rationale:'Retain the original question context for the paired user answers.'}))};
    }
    if(system.includes('Independently compare the actual candidate')) {
      roles.push('review');return {ok:true,findings:[],suggestions:[]};
    }
    if(messages.some(message=>message.role==='system'&&message.content.includes('You are the DSL Modeling Agent assigned only'))) {
      roles.push('modeling.'+(packet.unitPlan?'unit':'declarations'));
      if(!packet.unitPlan)return declarations;
      assert.deepEqual(packet.unitPlan,declarations.units[0]);
      assert.deepEqual(packet.declarations,declarations);
      return unit;
    }
    throw new Error('Unexpected workflow role');
  }});
  const first=await f.post({requestId:'workflow.http.complete.intake',intent:'requirements',text:original,useTemplateDefaults:false});
  assert.equal(first.status,200,first.text);assert.equal(first.json.turn.status,'intake-clarification',first.text);
  assert.deepEqual(first.json.turn.result.intake.questions,cards);assert.equal(readSpaceRecord(f.projectDir),null);
  const submission={requestId:'workflow.http.complete.confirm',intent:'confirm-intake',intakeRequestId:first.json.turn.requestId,
    intakeHash:first.json.turn.result.intake.hash,answers};
  const generated=await f.post(submission);
  assert.equal(generated.status,200,generated.text);assert.equal(generated.json.turn.status,'prototype',generated.text);
  const turn=generated.json.turn,space=readSpaceRecord(f.projectDir)?.space;
  assert.ok(space);assert.deepEqual(turn.answers,answers);assert.equal(turn.intakeRequestId,first.json.turn.requestId);
  const frozen=readSourceBundle(f.projectDir,turn.result.sourceBundle.hash,
    {expectedProjectId:f.project.id,expectedRequestId:turn.requestId});
  assert.deepEqual(frozen.userMessages,[{id:'source.user.1',text:original},
    {id:'source.user.intakeAnswers',text:answers.map(answer=>answer.text).join('\n')}]);
  assert.deepEqual(space.sourceLedger.clauses.map(clause=>clause.text),[
    '做一个图书借阅系统。','从借阅到归还，预约不在一期。','读者可以登记借阅和归还。','每本书最多同时借 3 本，超过上限怎么处理还没定。',
  ]);
  assert.equal(space.sources.find(source=>source.id==='source.user.1').text,original);
  assert.equal(space.sources.find(source=>source.id==='source.user.intakeAnswers').text,answers.map(answer=>answer.text).join('\n'));
  assert.equal(turn.workflowReview.ok,true);assert.equal(turn.workflowReview.validation.ok,true);
  assert.equal(turn.workflowReview.approvalGranted,false);assert.equal(Object.hasOwn(turn.workflowReview,'presentation'),false);
  assert.match(turn.workflowReview.presentationHash,/^[a-f0-9]{64}$/);
  assert.ok(JSON.stringify(turn.workflowReview).length<160000);
  assert.deepEqual(roles,['analysis','analysis.audit','clarification','analysis','knowledge','analysis','analysis.audit','modeling.declarations','modeling.unit','review']);
  assert.deepEqual(packets.filter(packet=>packet.inputAnalysis).map(packet=>packet.inputAnalysis.gaps.length),[3,0]);
  assert.deepEqual(packets.find(packet=>packet.candidateDraft).evidence.sources.map(({id,text})=>({id,text})),frozen.userMessages.map(({id,text})=>({id,text})));
  const beforeReplay=f.calls();assert.deepEqual((await f.post(submission)).json,generated.json);assert.equal(f.calls(),beforeReplay);
});

test('injected HTTP clients retain the legacy path by default and when workflow is explicitly disabled',async t=>{
  for(const enabled of [undefined,false])await t.test(String(enabled),async st=>{
    const f=await serverFixture(st,{outputs:[libraryConversationDraft()],options:enabled===undefined?{}:{requirementsWorkflow:enabled}});
    const response=await f.post({requestId:'workflow.http.legacy',text:DRAFT_EXAMPLE.inputText,useTemplateDefaults:false});
    assert.equal(response.status,200,response.text);assert.equal(response.json.turn.status,'prototype',response.text);
    assert.equal(response.json.turn.workflowAnalysis,undefined);assert.equal(f.calls(),1);assert.ok(readSpaceRecord(f.projectDir));
  });
});

test('recording a note needs no model even when the requirements workflow is enabled',async t=>{
  const f=await serverFixture(t,{options:{modelClient:null,requirementsWorkflow:true}});
  const response=await f.post({requestId:'workflow.http.note',intent:'note',text:'Record this project discussion note.'});
  assert.equal(response.status,200,response.text);assert.equal(response.json.turn.status,'noted',response.text);
  assert.equal(f.calls(),0);
});

function fullcaseFixture(t,workflow={}) {
  const dir=createTempDir('workflow-fullcase-');t.after(()=>removeTempDir(dir));
  const draft=JSON.parse(fs.readFileSync(new URL('./fixtures/space/library-draft.json',import.meta.url),'utf8'));
  const installed=createSpaceRecord(dir,compileDraft(draft).space);
  registerFullcaseRequirements(dir,{draft,contract:{schema:'test-contract',components:{}},space:installed.space});
  const replacement=structuredClone(draft.actions.find(item=>item.id===target.id));
  replacement.guard.and.push({compare:['lte',{input:'borrow.quantity'},{literal:{type:'integer',unit:'item',value:2}}]});
  let calls=0;
  const context={projectId:'workflow.fullcase',requirementsWorkflow:workflow,modelClient:{async chat(messages){
    calls++;const packet=JSON.parse(messages[1].content);
    return {provider:'fixture-provider',model:'fixture-model',content:JSON.stringify({changes:[{...target,replacement}],
      interpretations:packet.clauses.map((_,index)=>index===0?'Borrow at most 2 books per request.':'Apply the limit to the existing reader role.'),
      clauseKinds:packet.clauses.map(()=>'policy')})};
  }}};
  const input={requestId:'workflow.fullcase.feedback',intent:'feedback',text:'Borrow at most 2 books per request.',
    reference:{objectKind:target.kind,objectId:target.id,projectId:context.projectId,
      workingRevision:workingIdentity(installed.space).revision,workingHash:workingIdentity(installed.space).hash}};
  return {dir,draft,context,input,calls:()=>calls,space:()=>readSpaceRecord(dir).space,
    post:body=>postFullcaseRequirementsConversation(dir,body,context)};
}

test('registered fullcase feedback uses workflow questions without granting scope or adopting',async t=>{
  const f=fullcaseFixture(t,{async prepareFeedback({text,scope,assertCurrent}){
    assert.equal(await assertCurrent(),true);assert.equal(scope.objects[0].id,target.id);
    return {questions:text.includes('existing reader role')?[]:[{...question,id:'role',text:'Which existing role should this limit apply to?'}],
      receipt:{ok:true,schema:'test-workflow-analysis/1'}};
  },async reviewCandidate(){return review;}});
  const before=workingIdentity(f.space()),first=await f.post(f.input);
  assert.equal(first.status,'blocked');assert.ok(first.workflowAnalysis);assert.equal(f.calls(),0);
  const card=first.result.clarification;
  const candidate=await f.post({requestId:'workflow.fullcase.answer',intent:'confirm-feedback',feedbackRequestId:first.requestId,
    questionnaireHash:card.questionnaireHash,expectedRevision:0,answers:[{questionId:'role',text:'Apply the limit to the existing reader role.'}]});
  assert.equal(candidate.status,'candidate');assert.deepEqual(candidate.workflowReview,review);
  assert.deepEqual(workingIdentity(f.space()),before);assert.equal(f.calls(),1);
});

test('registered fullcase review rejection leaves no adoptable candidate or comparison',async t=>{
  const f=fullcaseFixture(t,{async reviewCandidate(){throw Object.assign(new Error('The proposal omits a source restriction.'),{code:'WORKFLOW_REVIEW_REJECTED'});}});
  const before=workingIdentity(f.space());
  await assert.rejects(()=>f.post(f.input),{code:'WORKFLOW_REVIEW_REJECTED'});
  assert.equal(readPrototypeComparison(f.dir,f.input.requestId),null);assert.deepEqual(workingIdentity(f.space()),before);
  assert.equal(fs.existsSync(path.join(f.dir,'.aisep','fullcase-requirements','candidates',f.input.requestId+'.json')),false);
});

test('a concurrent fullcase working mutation during workflow review withholds candidate persistence',async t=>{
  const f=fullcaseFixture(t,{async reviewCandidate(){
    const current=f.space();mutateSpaceRecord(f.dir,{expectedRevision:current.revision},space=>{space.scope.description+=' A concurrent change.';});
    return review;
  }});
  await assert.rejects(()=>f.post(f.input),{code:'RULE_FEEDBACK_STALE'});
  assert.equal(readPrototypeComparison(f.dir,f.input.requestId),null);
});

import {postRequirementsConversation} from '../server/requirements/space/hci/conversation.mjs';
import {buildInitialIntake,requireInitialIntakeConfirmation} from '../server/requirements/space/hci/initial-intake.mjs';
import {validateNewRecurringQuestions,openRecurringClarification,answerRecurringClarification} from '../server/requirements/space/hci/recurring-clarification.mjs';
const four = ['owner','limit','return','late'].map((id,i)=>({...question,id,text:`Which ${id} rule applies?`,options:question.options.map(o=>({...o,text:`Rule ${i} uses ${o.id}.`}))}));
const fifth={...question,id:'fees',text:'Which late fee rule applies?'};
const image={id:'cover',name:'sample.png',type:'image/png',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a1cAAAAASUVORK5CYII='};
test('four visible choices plus a required image never leave a hidden fifth answer, recheck remaining gaps against submitted evidence',async t=>{
 for(const stillNeeded of [false,true]){
  const projectId='forms',dir=createTempDir('aisep-choices-');t.after(()=>removeTempDir(dir));let inputs;
  const requirementsWorkflow={async prepareIntake(){return {questions:four,receipt:{analysis:{gaps:four.map(({id,text})=>({id,question:text,required:true}))}}};},
   async draft(options){inputs=options;return {ok:false,attempts:[],blockers:[],workflow:{questions:stillNeeded?[four.at(-1)]:[],receipt:{stage:'clarification'}}};}};
  const submit=body=>postRequirementsConversation(dir,body,{projectId,requirementsWorkflow,modelClient:{async chat(){throw Error('unexpected')}}});
  const first=await submit({requestId:'ask',intent:'requirements',text:'A lending policy.',images:[image]});
  const card=first.result.intake;assert.deepEqual(card.questions.map(q=>q.id),['owner','limit','return','images']);
  const answers=card.questions.map(q=>({questionId:q.id,text:q.options?.[0].text??'Only include returns in the image.'}));
  const reply={requestId:'reply',intent:'confirm-intake',intakeRequestId:'ask',intakeHash:card.hash,answers};
  for(const bad of [[...answers,{questionId:'late',text:'unexpected'}],answers.slice(0,3),[...answers,answers[0]]]){
    await assert.rejects(submit({...reply,answers:bad}),e=>e.status===400);assert.equal(inputs,undefined);assert.equal(readSpaceRecord(dir),null);
  }
  const after=await submit(reply);assert.deepEqual(inputs.deferredQuestions,[four.at(-1).text]);
  assert.doesNotMatch(inputs.text,/Which late rule/);assert.match(inputs.text,/Only include returns/);
  assert.deepEqual(after.result.intake?.questions??[],stillNeeded?[four.at(-1)]:[]);assert.equal(readSpaceRecord(dir),null);
 }
});
test('new cards refuse five, but stored initial and feedback hashes still bind every historical answer',t=>{
 const questions=[...four,fifth];assert.throws(()=>validateNewRecurringQuestions(questions),e=>e.code==='FEEDBACK_CLARIFICATION_INVALID');
 const projectId='legacy',payload={text:'Original'},initialIntake={userMaterials:[]},inputHash=canonicalHash(payload);
 assert.throws(()=>buildInitialIntake({projectId,requestId:'new',inputHash,questions,frozenContext:initialIntake}));
 const frozen={schema:'aisep-hci-initial-intake/1',projectId,requestId:'old',questions:[...questions,{id:'images',text:'Describe images.',required:true}]};
 const intake={...frozen,hash:canonicalHash({...frozen,inputHash,frozenContext:initialIntake})};
 const original={status:'intake-clarification',requestId:'old',payload,text:payload.text,initialIntake,result:{intake}};
 const answers=intake.questions.map(q=>({questionId:q.id,text:'Keep the complete rule.'}));
 assert.equal(requireInitialIntakeConfirmation({projectId,original,input:{intakeHash:intake.hash,answers}}),original);
 const dir=createTempDir('aisep-compat-');t.after(()=>removeTempDir(dir));const working={hash:'a'.repeat(64),revision:2};
 const content={schema:'aisep-recurring-feedback-clarification/2',projectId,requestId:'saved',working,objectIds:[target],original:'Old feedback',questions};
 assert.throws(()=>openRecurringClarification(dir,content));
 const questionnaireHash=canonicalHash(content),record={...content,questionnaireHash,status:'awaiting_answers',revision:0,answers:[],resumable:false,openedAt:'2026-12-14T00:00:00Z'};
 const file=path.join(dir,'.aisep','requirements-feedback-v2','saved.json');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify({...record,hash:canonicalHash(record)}));
 const params={projectId,requestId:'saved',currentWorking:working,questionnaireHash,expectedRevision:0,answers:answers.slice(0,5)};
 assert.throws(()=>answerRecurringClarification(dir,{...params,expectedRevision:99}));assert.equal(JSON.parse(fs.readFileSync(file)).revision,0);
 assert.equal(answerRecurringClarification(dir,params).answers.length,5);
});

test('classic questions carry only verified translated labels alongside frozen English IDs and answers',async t=>{
 const zhCN={question:'第一版要支持哪些借阅流程？',options:[{id:'core',label:'主要流程',text:'先支持主要流程。'},{id:'full',label:'完整流程',text:'支持所有已提到的流程。'}]};
 const f=await serverFixture(t,{outputs:[analysis,packet=>auditResult(packet,packet.inputAnalysis,retainedGaps(packet)),{questions:[{...question,zhCN}]}],options:{requirementsWorkflow:true}});
 const result=await f.post({requestId:'localized.intake',text:'Build a lending application.',intent:'requirements',useTemplateDefaults:false});
 assert.equal(result.json.turn.status,'intake-clarification');assert.deepEqual(result.json.turn.result.intake.questions,[question]);
 assert.deepEqual(result.json.turn.result.questionTranslations,[{id:question.id,zhCN}]);
 const {separateCopy,questionRound}=await import('../server/requirements/space/hci/question-round.mjs');
 assert.throws(()=>separateCopy([{...question,zhCN:{...zhCN,options:zhCN.options.toReversed().map(o=>({...o,id:'wrong'}))}}]));
 const reserved={...question,id:'images'};const imageQuestion={id:'images',text:'Describe these images.',required:true};
 const round=questionRound([reserved,question,{...fifth,required:false}],null,imageQuestion);
 assert.equal(round.questions.length,2);assert.equal(round.questions.at(-1),imageQuestion);assert.equal(round.deferredQuestions,undefined);
});

test('an analysis timeout after answering preserves one receipt and retries only the failed analysis',async t=>{
 const dir=createTempDir('aisep-retry-');t.after(()=>removeTempDir(dir));let calls=0;
 const context={projectId:'retry',modelClient:{async chat(){throw Error('unexpected')}},requirementsWorkflow:{
   async prepareIntake(){return {questions:[question],receipt:{stage:'clarification'}};},
   async draft(){calls++;if(calls===1)throw Object.assign(Error('Analysis timed out.'),{code:'MODEL_TIMEOUT'});
     return {ok:false,attempts:[],blockers:[],workflow:{questions:[fifth],receipt:{stage:'clarification'}}};}
 }};
 const post=body=>postRequirementsConversation(dir,body,context);
 const first=await post({requestId:'ask',intent:'requirements',text:'A lending service.'});
 const input={requestId:'answers',intent:'confirm-intake',intakeRequestId:first.requestId,intakeHash:first.result.intake.hash,answers:[{questionId:'scope',text:'Core lending only.'}]};
 const blocked=await post(input);assert.equal(blocked.status,'blocked');assert.equal(blocked.result.retryable,true);assert.deepEqual(blocked.answers,input.answers);
 assert.equal((await post(input)).status,'blocked');assert.equal(calls,1);
 const next=await post({requestId:'answers',retry:true});assert.equal(next.status,'intake-clarification');assert.equal(calls,2);
 assert.equal(next.requestId,'answers');assert.deepEqual(next.answers,input.answers);assert.equal(next.result.intake.questions[0].id,'fees');assert.equal(readSpaceRecord(dir),null);
});
