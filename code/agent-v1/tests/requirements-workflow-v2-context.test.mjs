import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {workflowRoleQuoteMatches} from '../server/requirements/space/agents/workflow/contracts.mjs';
import {buildWorkflowEvidence, validateWorkflowEvidence} from '../server/requirements/space/agents/workflow/packets.mjs';
import {modelingPromptExamples} from '../server/requirements/space/agents/workflow/modeling-prompts.mjs';
import {assembleModelingFlatDraft} from '../server/requirements/space/agents/modeling-flat-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildClauseDirectory, createStateBoard, projectCompactSpecView} from '../server/requirements/space/agents/workflow/v2/state-board.mjs';
import {readSpecDetails, sliceSourceClauses} from '../server/requirements/space/agents/workflow/v2/context-slices.mjs';
import {createRequirementsWorkflow} from '../server/requirements/space/agents/workflow/coordinator.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';

const {collectionDeclarations: declarations, collectionUnit: unit} = modelingPromptExamples();
const {draft} = assembleModelingFlatDraft({declarations, units: [unit]});
const {space} = compileDraft(draft, {now: '2026-12-06T00:00:00.000Z'});
const sourceEvidence = () => buildWorkflowEvidence({sourceMessages:[{id:'source.request', text:'保存 📱 案例。 Next requirement.'},
  {id:'source.answer', kind:'user_answer', text:'只保存 😊。'}, {id:'source.more',kind:'user_answer',text:'Keep all records.'},
  {id:'source.unrelated',text:'An old comment.'}], interactionContext:[
  {id:'interaction.clarify',text:'保留哪个 📱？',answerSourceId:'source.answer',entries:[{
    questionId:'question.retention',questionStart:0,questionEnd:'保留哪个 📱？'.length,answerStart:0,answerEnd:'只保存 😊。'.length}]},
  {id:'interaction.bundle',text:'Which form?',kind:'submitted-answer-bundle',spanUnit:'utf-16',
    entries:[{questionId:'question.form',questionStart:0,questionEnd:11}],
    sourceRefs:['source.answer','source.more'].map((sourceId,index)=>{
      const text=['只保存 😊。','Keep all records.'][index];
      return {sourceId,start:0,end:text.length,sha256:createHash('sha256').update(text).digest('hex')};
    }),bundleSha256:createHash('sha256').update('只保存 😊。Keep all records.').digest('hex'),
    perCardAttribution:false,resolutionAsserted:false,workingInput:true,userConfirmed:false,adopted:false},
]});

test('compact views agree across flat, nested draft and compiled AST field references', () => {
  const flat = projectCompactSpecView({declarations,units:[unit]});
  const nested = projectCompactSpecView({draft,declarations});
  const compiled = projectCompactSpecView({space});
  for (const view of [flat,nested,compiled]) {
    assert.equal(JSON.stringify(view).includes('"nodes"'),false);
    assert.equal(JSON.stringify(view).includes('"guard"'),false);
    assert.equal(view.actions.length,2);
    for (const action of view.actions) {
      assert.ok(action.reads.includes('field.case.rows'));
      assert.deepEqual(action.writes,['field.case.rows']);
      assert.ok(action.allowedRoles.length);
      assert.ok(action.inputs.every(input=>typeof input.id==='string' && typeof input.type==='string'));
      assert.ok(!action.reads.some(id=>action.inputs.some(input=>input.id===id)));
    }
    assert.ok(view.invariants.every(invariant=>invariant.referencedFields.includes('field.case.rows')));
    assert.deepEqual(view.entities[0].fields[0].keyCols,['caseNumber']);
    assert.equal(view.queries[0].sourceFieldId,'field.case.rows');
    assert.deepEqual(view.scenarios[0].exercisedActionIds,['action.case.close','action.case.register']);
  }
  assert.deepEqual(flat,nested);
});

test('source slices retain exact UTF-16 spans, occurrences, and native question bindings', () => {
  const evidence = sourceEvidence();
  const directory = buildClauseDirectory(evidence);
  const request = directory.find(item=>item.sourceId==='source.request');
  const answer = directory.find(item=>item.sourceId==='source.answer');
  assert.deepEqual(request,{clauseId:`clause.source.request.${request.start}.${request.end}`,sourceId:'source.request',
    start:request.start,end:request.end,charLen:request.end-request.start,tag:'user_stated',status:'unparsed'});
  const slice = sliceSourceClauses(evidence,[request.clauseId,answer.clauseId],{windowClauses:1});
  assert.deepEqual(slice,validateWorkflowEvidence(slice));
  assert.deepEqual(slice.sources,evidence.sources.slice(0,3));
  assert.deepEqual(slice.interactionContext,evidence.interactionContext);
  assert.deepEqual(slice.clauses,evidence.clauses.filter(x=>x.sourceId==='source.request'||x.sourceId==='source.answer'));
  const result={claims:[{sourceQuote:'📱 案例'},{sourceQuote:'😊'},{sourceQuote:'Keep all records.'}]};
  assert.deepEqual(workflowRoleQuoteMatches(result,{evidence:slice}),workflowRoleQuoteMatches(result,{evidence}));
  assert.equal(slice.sources[1].text.slice(answer.start,answer.end),evidence.sources[1].text.slice(answer.start,answer.end));
  assert.equal(slice.sources[0].text.indexOf('📱')+2,slice.sources[0].text.indexOf(' 案例'));
});

test('spec detail reads include only the requested objects and reachable flat nodes', () => {
  const selected = unit.actions.find(action=>action.id==='action.case.close');
  const {objects:[detail]} = readSpecDetails({declarations,units:[unit],objectIds:[selected.id]});
  assert.deepEqual(detail.object,selected);
  assert.equal(detail.unitId,unit.unitId);
  assert.ok(detail.nodes.some(node=>node.id===selected.guard));
  assert.ok(!detail.nodes.some(node=>node.id===unit.actions[0].guard));
  assert.deepEqual(detail.nodes,unit.nodes.filter(node=>detail.nodes.some(item=>item.id===node.id)));
  const step = draft.scenarios[0].steps[0];
  assert.deepEqual(readSpecDetails({draft,objectIds:[step.id]}).objects,[{id:step.id,kind:'step',object:step}]);
  const nested = draft.invariants[0];
  assert.deepEqual(readSpecDetails({draft,objectIds:[nested.id]}).objects,[{id:nested.id,kind:'invariant',object:nested}]);
  assert.throws(()=>readSpecDetails({draft,objectIds:['action.missing']}),{code:'WORKFLOW_CONTEXT_INVALID'});
  assert.throws(()=>sliceSourceClauses(sourceEvidence(),['clause.missing']),{code:'WORKFLOW_CONTEXT_INVALID'});
});

test('state folding keeps the latest decisions and expires verification on identity or model changes', () => {
  const evidence = sourceEvidence();
  const board = createStateBoard({intent:'initial',evidence,sourceBundleHash:'source.a',workingHash:'working.a',limits:{maxCalls:5,maxMs:100}});
  const {clauseId} = board.snapshot().clauseDirectory[0];
  const extraction = {obligations:[{id:'obligation.save',clauseIds:[clauseId],kind:'behavior',summary:'Save the case.'}],
    gaps:[],decisions:[{id:'decision.identity',decision:'Case number is unique.',basis:'model_assumption'}],
    clauseStatuses:[{clauseId,status:'covered'}]};
  board.applyExtraction(extraction);
  board.applyExtraction({...extraction,decisions:[{...extraction.decisions[0],decision:'Case number uses the acknowledged format.'}]});
  assert.deepEqual(board.resolvedDecisions,[{id:'decision.identity',decision:'Case number uses the acknowledged format.',
    basis:'model_assumption',sourceBundleHash:'source.a',valid:true}]);
  board.applyDeclarations(declarations);
  board.applyUnit(unit,{obligationIds:['obligation.save']});
  assert.deepEqual(board.obligationLedger[0].linkedIds,unit.actions.map(action=>action.id).concat(unit.queries.map(query=>query.id)));
  assert.equal(board.obligationLedger[0].status,'modeled');
  assert.equal(board.snapshot().clauseDirectory[0].status,'formalized');
  assert.equal(board.clauseDirectory[0].extractionStatus,'covered');
  const verify = () => {
    board.applyVerification({ok:true,spaceHash:'space.a',specificationHash:'spec.a',counterexamples:[]},{validationPolicy:{kind:'strict'}});
    board.applyAudit({ok:true,findings:[]},{spaceHash:'space.a',specificationHash:'spec.a'});
    assert.equal(board.verificationState.semanticAudit,'passed');
    assert.equal(board.obligationLedger[0].status,'verified');
    assert.equal(board.clauseDirectory[0].status,'verified');
  };
  verify();
  assert.equal(board.clauseDirectory[0].extractionStatus,'covered');
  const snapshot=board.snapshot({budgetRemaining:{calls:2,ms:12}});
  assert.deepEqual(snapshot.request.budgetRemaining,{calls:2,ms:12});
  snapshot.resolvedDecisions[0].decision='Mutated by caller';
  assert.equal(board.resolvedDecisions[0].decision,'Case number uses the acknowledged format.');
  board.invalidateStale('source.a','working.a');
  assert.equal(board.verificationState.formalVerifier,'passed');
  assert.equal(board.clauseDirectory[0].extractionStatus,'covered');
  board.invalidateStale('source.b','working.a');
  assert.equal(board.clauseDirectory[0].extractionStatus,'unparsed');
  assert.deepEqual(board.resolvedDecisions,[]);
  assert.equal(board.verificationReceipt,null);
  assert.equal(board.auditReceipt,null);
  assert.equal(board.verificationState.formalVerifier,'not_run');
  board.applyExtraction(extraction);
  verify();
  board.invalidateStale('source.b','working.b');
  assert.equal(board.clauseDirectory[0].extractionStatus,'unparsed');
  assert.deepEqual(board.resolvedDecisions,[]);
  assert.equal(board.verificationState.lastVerifiedSpaceHash,null);
  verify();
  const changed=structuredClone(unit);
  changed.nodes.find(node=>node.id==='one').value=2;
  board.applyUnit(changed,{obligationIds:['obligation.save']});
  assert.equal(board.verificationState.semanticAudit,'not_run');
  assert.equal(board.verificationState.lastVerifiedSpaceHash,null);
});

function plannedModeling(clauseId) {
  return {schema: declarations.schema, draft: declarations.draft, units: [
    {id: 'unit.register', clauseIds: [clauseId], dependsOn: [], actionIds: ['action.case.register'], queryIds: []},
    {id: 'unit.close', clauseIds: [clauseId], dependsOn: ['unit.register'], actionIds: ['action.case.close'], queryIds: ['query.case.history']},
  ], propertyUnits: [{id: 'unit.acceptance', clauseIds: [clauseId], invariantIds: declarations.units[0].invariantIds,
    scenarioIds: declarations.units[0].scenarioIds}]};
}

function pendingModelingPlan(plan) {
  return {declarationsHash: canonicalHash(plan),
    domainUnits: plan.units.map(({id, ...ownership}) => ({unitId: id, ...ownership, status: 'pending'})),
    propertyUnits: plan.propertyUnits.map(({id, ...ownership}) => ({unitId: id, ...ownership, status: 'pending'}))};
}

test('modeling plan snapshots retain exact ownership and reset acceptance when the declaration changes', () => {
  const board = createStateBoard({evidence: sourceEvidence()});
  const {clauseId} = board.clauseDirectory[0];
  const plan = plannedModeling(clauseId);
  assert.deepEqual(board.snapshot().modelingPlan, {declarationsHash: null, domainUnits: [], propertyUnits: []});
  board.applyDeclarations(plan);
  const expected = pendingModelingPlan(plan);
  assert.deepEqual(board.snapshot().modelingPlan, expected);

  board.applyUnit({...unit, unitId: 'unit.register'});
  board.applyProperties({...unit, unitId: 'unit.acceptance'});
  expected.domainUnits[0].status = 'accepted';
  expected.propertyUnits[0].status = 'accepted';
  assert.deepEqual(board.snapshot().modelingPlan, expected);

  const snapshot = board.snapshot();
  snapshot.modelingPlan.domainUnits[0].clauseIds.push('clause.changed');
  snapshot.modelingPlan.domainUnits[1].dependsOn.length = 0;
  snapshot.modelingPlan.propertyUnits[0].scenarioIds.push('scenario.changed');
  board.applyDeclarations(structuredClone(plan));
  assert.deepEqual(board.snapshot().modelingPlan, expected);
  assert.deepEqual(board.domainUnits.map(({unitId}) => unitId), ['unit.register']);
  assert.deepEqual(board.propertyUnits.map(({unitId}) => unitId), ['unit.acceptance']);

  const replacement = structuredClone(plan);
  replacement.units[1].dependsOn = [];
  board.applyDeclarations(replacement);
  assert.deepEqual(board.snapshot().modelingPlan, pendingModelingPlan(replacement));
  assert.deepEqual(board.domainUnits, []);
  assert.deepEqual(board.propertyUnits, []);
});

test('coordinator sees the current modeling plan after the declaration tool turn has rolled out', async t => {
  const text = declarations.draft.inputText;
  const clauseId = `clause.source.user.1.0.${text.length}`;
  const plan = plannedModeling(clauseId);
  const register = {schema: unit.schema, unitId: 'unit.register', declarationsHash: canonicalHash(plan),
    nodes: unit.nodes.filter(node => node.id.startsWith('register.') || ['rows', 'empty', 'no'].includes(node.id)),
    actions: [unit.actions[0]], queries: [], invariants: [], scenarios: []};
  const selection = {provider: 'test', model: 'script', reasoningEffort: 'off'};
  const projectDir = createTempDir('workflow-v2-modeling-plan-');
  t.after(() => removeTempDir(projectDir));
  const requests = [];
  const stages = [
    ['extract_obligations', {clauseIds: [clauseId]}],
    ['design_domain_schema', {}],
    ['model_behavior_units', {units: [{unitId: register.unitId}]}],
    ['read_source_clauses', {clauseIds: [clauseId]}],
    ['report_blocked', {reasonCode: 'TEST_COMPLETE', summary: 'The requested plan observation is complete.'}],
  ];
  const modelClient = {defaultSelection: selection, async chat(messages, tools) {
    if (!tools.length) {
      const packet = JSON.parse(messages[1].content);
      const extraction = {obligations: [], gaps: [], knowledgeQuestions: [], decisions: [],
        clauseStatuses: [{clauseId, status: 'covered'}]};
      const result = packet.unitId ? register : packet.obligations ? plan : extraction;
      return {content: JSON.stringify(result), toolCalls: [], finishReason: 'stop'};
    }
    const [name, args] = stages[requests.length];
    requests.push(messages);
    return {content: '', toolCalls: [{name, arguments: JSON.stringify(args)}], finishReason: 'tool_calls'};
  }};
  const workflow = createRequirementsWorkflow({mode: 'coordinator-v2', projectDir, selection, modelClient});
  const result = await workflow.draft({text});
  assert.equal(result.blockers[0].code, 'TEST_COMPLETE');
  assert.equal(requests.length, stages.length);
  const declarationReceipt = requests[2].filter(message => message.role === 'tool').at(-1);
  assert.equal(JSON.parse(declarationReceipt.content).declarationsHash, canonicalHash(plan));
  const latest = requests[4];
  const recentTools = latest.filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
  assert.equal(recentTools.length, 2);
  assert.deepEqual(recentTools[0].acceptedUnitIds, [register.unitId]);
  assert.ok(recentTools[1].ok && Array.isArray(recentTools[1].clauses));
  const expected = pendingModelingPlan(plan);
  expected.domainUnits[0].status = 'accepted';
  assert.deepEqual(JSON.parse(latest[1].content).modelingPlan, expected);
});

test('source spans remain addressable with the longest admitted source ID', () => {
  const evidence = buildWorkflowEvidence({sourceMessages:[{id:`source.${'a'.repeat(121)}`,text:'保存 📱。'}]});
  const [entry] = buildClauseDirectory(evidence);
  assert.ok(entry.clauseId.length<=128);
  assert.deepEqual(sliceSourceClauses(evidence,[entry.clauseId]),evidence);
});

test('detail lookup drops superseded child IDs when a later unit replaces an object', () => {
  const amended = structuredClone(unit);
  amended.scenarios[0].steps.splice(1);
  const staleStep = draft.scenarios[0].steps[1];
  assert.throws(()=>readSpecDetails({draft,declarations,units:[amended],objectIds:[staleStep.id]}),{code:'WORKFLOW_CONTEXT_INVALID'});
  assert.deepEqual(readSpecDetails({draft,declarations,units:[amended],objectIds:[amended.scenarios[0].id]}).objects[0].object,
    amended.scenarios[0]);
});

test('implicit append preserves a read of the target collection in all representations', () => {
  const proposal = structuredClone(unit);
  const register = proposal.actions[0];
  register.guard='yes';
  proposal.nodes = proposal.nodes.filter(node=>!['register.nonempty','register.exists','register.absent','register.guard'].includes(node.id));
  const authored = assembleModelingFlatDraft({declarations,units:[proposal]}).draft;
  const compiled = compileDraft(authored,{now:'2026-12-06T00:00:00.000Z'}).space;
  assert.ok(compiled);
  for (const context of [{declarations,units:[proposal]},{draft:authored},{space:compiled}]) {
    const action=projectCompactSpecView(context).actions.find(item=>item.id===register.id);
    assert.deepEqual(action.reads,['field.case.rows']);
  }
});

test('clause navigation distinguishes covered and uncovered clauses from unparsed clauses', () => {
  const evidence = sourceEvidence();
  const original = structuredClone(evidence);
  const board = createStateBoard({evidence});
  const [first, second] = board.clauseDirectory;
  const statuses = () => board.snapshot().clauseDirectory.slice(0,3).map(clause=>clause.extractionStatus);
  assert.deepEqual(statuses(),['unparsed','unparsed','unparsed']);

  board.applyExtraction({obligations:[],gaps:[],decisions:[],clauseStatuses:[{clauseId:first.clauseId,status:'covered'}]});
  board.applyExtraction({obligations:[],gaps:[],decisions:[],clauseStatuses:[{clauseId:second.clauseId,status:'uncovered'}]});
  assert.deepEqual(statuses(),['covered','uncovered','unparsed']);

  board.applyExtraction({obligations:[],gaps:[],decisions:[],clauseStatuses:[{clauseId:second.clauseId,status:'covered'}]});
  assert.deepEqual(statuses(),['covered','covered','unparsed']);
  assert.deepEqual(board.evidence,original);
  assert.deepEqual(evidence,original);
});

test('extractor status and gap projection preserve exact records while compacting coordinator state', () => {
  const board = createStateBoard({evidence:sourceEvidence()});
  const [question,irrelevant] = board.clauseDirectory;
  const obligation = {id:'obligation.save',clauseIds:[question.clauseId],kind:'behavior',summary:'Save one case.',
    actors:['role.clerk'],constraint:'One case.',sourceQuote:'📱 案例'};
  const gap = {id:'gap.quantity',kind:'user-fact',question:'How many cases?',reason:'The quantity is unclear.',required:true};
  const proposal = {text:'Keep original copies.',rationale:'Copying preserves provenance.',sourceQuote:'📱 案例'};
  board.applyExtraction({obligations:[obligation],gaps:[gap],decisions:[proposal],clauseStatuses:[
    {clauseId:question.clauseId,status:'ambiguous'},{clauseId:irrelevant.clauseId,status:'irrelevant'},
  ]});
  assert.deepEqual(board.clauseDirectory.slice(0,2).map(item=>item.status),['blocked','context']);
  assert.deepEqual(board.clauseDirectory.slice(0,2).map(item=>item.extractionStatus),['ambiguous','irrelevant']);
  assert.equal(board.obligationLedger[0].status,'blocked_by_gap');
  assert.deepEqual(board.snapshot().verificationState.openGaps,[{id:gap.id,kind:gap.kind,questionSummary:gap.question,
    required:true,cardReady:false}]);
  assert.deepEqual(board.artifacts.extractedObligations,[obligation]);
  assert.deepEqual(board.artifacts.openGaps,[gap]);
  assert.equal(board.resolvedDecisions[0].basis,'model_assumption');
  assert.deepEqual(board.extraction.decisions,[proposal]);
});

test('gap readiness persists only native-valid choices and required status in the compact board', () => {
  const board = createStateBoard({evidence: sourceEvidence()});
  const gap = {id: 'gap.reviewer', kind: 'user-fact', question: 'Who reviews the inspection?', reason: 'The role is unknown.', required: false,
    options: [{id: 'shift', label: 'Shift supervisor', text: 'The shift supervisor reviews.'},
      {id: 'site', label: 'Site supervisor', text: 'The site supervisor reviews.'}]};
  const duplicate = {...gap, id: 'gap.duplicate', required: true,
    options: gap.options.map((option, index) => ({...option, text: index ? ' THE SHIFT SUPERVISOR REVIEWS. ' : gap.options[0].text}))};
  board.applyExtraction({obligations: [], gaps: [gap, duplicate], decisions: [], clauseStatuses: []});
  assert.deepEqual(board.snapshot().verificationState.openGaps, [
    {id: gap.id, kind: gap.kind, questionSummary: gap.question, required: false, cardReady: true},
    {id: duplicate.id, kind: duplicate.kind, questionSummary: duplicate.question, required: true, cardReady: false},
  ]);
  assert.doesNotMatch(JSON.stringify(board.snapshot().verificationState), /options|Shift supervisor/);
});

test('audit status requires the formal receipt for the same space and specification', () => {
  const board = createStateBoard();
  board.applyVerification({ok:true,spaceHash:'space.a',specificationHash:'spec.a',counterexamples:[]});
  board.applyAudit({ok:true},{spaceHash:'space.a',specificationHash:'spec.b'});
  assert.equal(board.verificationState.semanticAudit,'failed');
  assert.equal(board.verificationState.lastAuditedSpecificationHash,null);
  board.applyAudit({ok:true},{spaceHash:'space.a',specificationHash:'spec.a'});
  assert.equal(board.verificationState.semanticAudit,'passed');
});

test('compact typed signatures keep list record columns, integer units, and input minimums', () => {
  const proposal = structuredClone(unit);
  proposal.actions[0].inputFields.push({id:'register.quantity',type:'integer',unit:'items',minimum:1});
  const contexts = [{declarations,units:[proposal]},{draft:{...draft,actions:proposal.actions.map(action=>({
    ...draft.actions.find(item=>item.id===action.id),inputFields:action.inputFields,
  }))}}];
  for (const context of [...contexts,{space}]) {
    const view = projectCompactSpecView(context);
    assert.deepEqual(view.entities[0].fields[0],{id:'field.case.rows',type:'list',element:{type:'record',fields:[
      {id:'caseNumber',type:'text'},{id:'note',type:'text'},{id:'done',type:'bool'},
    ]},keyCols:['caseNumber']});
    if (!context.space) assert.deepEqual(view.actions[0].inputs.at(-1),{id:'register.quantity',type:'integer',unit:'items',minimum:1});
  }
});

test('Coordinator clause previews are bounded and retain the full UTF-16 span', () => {
  const text = 'A'.repeat(99) + '📱 Continue the inspection record.';
  const sources = [{id: 'source.long', kind: 'user_stated', text}];
  const evidence = {sources, clauses: [{sourceId: 'source.long', start: 0, end: text.length}], interactionContext: []};
  const board = createStateBoard({evidence});
  const [clause] = board.snapshot().clauseDirectory;
  assert.equal(clause.preview, 'A'.repeat(99));
  assert.equal(clause.charLen, text.length);
  assert.deepEqual(sliceSourceClauses(evidence, [clause.clauseId]), evidence);
  assert.equal(sources[0].text, text);
});
