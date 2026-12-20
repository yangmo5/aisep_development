import test from 'node:test';
import assert from 'node:assert/strict';
import {ModelRequestError, OpenAIChatClient} from '../server/model.mjs';
import {buildV2SpecialistPrompt,createV2Transport, createV2Specialists, roleEffort} from '../server/requirements/space/agents/workflow/v2/specialists.mjs';
import {projectSplitModelingDeclarations, validateV2SpecialistPacket, validateV2SpecialistResult} from '../server/requirements/space/agents/workflow/v2/contracts-v2.mjs';
import {modelingPromptExamples, WORKFLOW_MODELING_DECLARATIONS_CONTRACT, WORKFLOW_MODELING_SEMANTICS} from '../server/requirements/space/agents/workflow/modeling-prompts.mjs';
import {MAX_CLAUSE_INTERPRETATION_LENGTH} from '../server/requirements/space/drafting/draft-language.mjs';
import {buildDraftDeclarationMetadataGuidance, buildDraftSemanticGuidance} from '../server/requirements/space/drafting/draft-prompt.mjs';
import {DRAFT_CLAUSE_KINDS} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createHash} from 'node:crypto';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {EXTERNAL_INGRESS_GUIDANCE} from '../server/requirements/space/agents/workflow/external-ingress-guidance.mjs';
import {parseModelingUnit} from '../server/requirements/space/agents/modeling-flat-draft.mjs';
import {FLAT_EXPRESSION_SYNTAX} from '../server/requirements/space/agents/staged-repair-flat-patch.mjs';
import {preflightSplitDraftSources} from '../server/requirements/space/agents/workflow/v2/dsl-assembly.mjs';
import {createCoordinatorToolDispatcher} from '../server/requirements/space/agents/workflow/v2/coordinator-tools.mjs';
import {buildClauseDirectory} from '../server/requirements/space/agents/workflow/v2/context-slices.mjs';
import {initialValidationPolicy} from '../server/requirements/space/agents/workflow/validation-policy.mjs';

const selection={provider:'test',model:'model',reasoningEffort:'low'};
const registry={providers:[{id:'test',configured:true,models:[{id:'model',reasoning:{efforts:[{id:'low'},{id:'high'}]}}]}]};
const message=[{role:'user',content:'Exact test input.'}];
const response={content:'{"selections":[]}',toolCalls:[],finishReason:'stop'};

test('parallel transport allocates monotonic IDs and shares a hard reserved call cap',async()=>{
  let active=0,peak=0;
  const records=[];
  const transport=createV2Transport({selection,limits:{maxCalls:3},onCall:r=>records.push(r),
    modelClient:{registry,async chat(){active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,10));active--;return response;}}});
  await Promise.all([1,2].map(()=>transport.chat('domain.unit',message,[],{},{reserveCalls:1})));
  assert.equal(peak,2);
  assert.deepEqual(records.map(r=>r.id).sort(),[1,2]);
  await assert.rejects(transport.chat('domain.unit',message,[],{},{reserveCalls:1}),{code:'WORKFLOW_CALL_BUDGET_EXCEEDED'});
  assert.equal(transport.snapshot().calls,2);
});

test('reasoning overrides require an exact supported registry effort',async()=>{
  const sent=[];
  const transport=createV2Transport({selection,modelClient:{registry,async chat(m,t,o){sent.push(o.reasoningEffort);return response;}}});
  await transport.chat('domain.unit',message,[],{reasoningEffort:'high'});
  await assert.rejects(transport.chat('domain.unit',message,[],{reasoningEffort:'ultra'}),{code:'WORKFLOW_SELECTION_INVALID'});
  assert.deepEqual(sent,['high']);
});

test('stale working fences after awaits abort output without returning success',async()=>{
  let stale=false;
  const transport=createV2Transport({selection,modelClient:{async chat(){stale=true;return response;}}});
  await assert.rejects(transport.chat('domain.unit',message,[],{},{assertCurrent(){if(stale)throw Object.assign(new Error('Stale working version.'),{code:'WORKFLOW_STALE'});}}),{code:'WORKFLOW_STALE'});
});

test('specialist parallel batch preflights the full budget before dispatching',async()=>{
  let dispatched=0;
  const specialists=createV2Specialists({selection,limits:{maxCalls:2},modelClient:{async chat(){dispatched++;return response;}}});
  await assert.rejects(specialists.runParallelBatch([
    {role:'knowledge',packet:{evidence:{sources:[],clauses:[],interactionContext:[]},records:[],questions:[]}},
    {role:'knowledge',packet:{evidence:{sources:[],clauses:[],interactionContext:[]},records:[],questions:[]}},
  ],{reserveCalls:1}),{code:'WORKFLOW_CALL_BUDGET_EXCEEDED'});
  assert.equal(dispatched,0);
});

test('the V2 schema prompt exposes the split plan shape and aggregate native limits', () => {
  const [system] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  assert.match(system.content, /Return exactly \{schema:"aisep-requirements-modeling-declarations\/1",draft,units,propertyUnits\}/);
  assert.match(system.content, /at most 16 plans across units and propertyUnits/);
  assert.match(system.content, /Plan totals across all units: 1\.\.24 actions, 0\.\.8 queries, 0\.\.5 scenarios, 0\.\.8 invariants/);
  assert.match(system.content, /clauseKinds/);
  assert.doesNotMatch(system.content, /draft and units\.|legacy trajectory is metadata owned|\nLegacy trajectory:|nativeOptions|clauseOrder/);
});

test('Schema and Domain each give one native effect-target rule and separate revision-pointer guidance', () => {
  const {domainPacket, propertyPacket} = modelingAssignments();
  const schemaPacket = {evidence: domainPacket.evidence, obligations: []};
  for (const [role, packet] of [['domain.schema', schemaPacket], ['domain.unit', domainPacket]]) {
    const [system] = buildV2SpecialistPrompt(role, packet);
    assert.equal((system.content.match(/one effect per target field/gi) ?? []).length, 1);
    assert.match(system.content, /append immutable history.*separately declared current-version pointer or index.*distinct effects/i);
  }
  const [property] = buildV2SpecialistPrompt('property.unit', propertyPacket);
  assert.doesNotMatch(property.content, /one effect per target field/gi);
});

test('the schema prompt provides one valid split declaration example from the native keyed collection', () => {
  const {collectionDeclarations, collectionUnit} = modelingPromptExamples();
  const [source] = collectionDeclarations.draft.sources;
  const packet = {evidence: {sources: [source], clauses: [{clauseId: 'clause.example', sourceId: source.id,
    start: 0, end: source.text.length}], interactionContext: []}, obligations: []};
  const [system] = buildV2SpecialistPrompt('domain.schema', packet);
  const exampleLines = system.content.split('\n').filter(line => line.startsWith('{"schema":"aisep-requirements-modeling-declarations/1"'));
  assert.equal(exampleLines.length, 1);
  const [exampleLine] = exampleLines;
  const example = validateV2SpecialistResult('domain.schema', JSON.parse(exampleLine), packet);
  assert.deepEqual(Object.keys(example), ['schema', 'draft', 'units', 'propertyUnits']);
  assert.equal(example.draft.clauseKinds.length, 1);
  for (const key of ['inputText', 'sources', 'clauses']) assert.equal(Object.hasOwn(example.draft, key), false);
  preflightSplitDraftSources(example, {inputText: source.text, canonicalNarrative: true});
  assert.deepEqual(example.draft.entities, collectionDeclarations.draft.entities);
  assert.deepEqual(example.units.flatMap(unit => unit.actionIds), collectionUnit.actions.map(action => action.id));
  assert.deepEqual(example.units.flatMap(unit => unit.queryIds), collectionUnit.queries.map(query => query.id));
  assert.deepEqual(example.propertyUnits.flatMap(unit => unit.invariantIds), collectionUnit.invariants.map(invariant => invariant.id));
  assert.deepEqual(example.propertyUnits.flatMap(unit => unit.scenarioIds), collectionUnit.scenarios.map(scenario => scenario.id));
  const [query] = collectionUnit.queries;
  const querySource = example.draft.entities.flatMap(entity => entity.fields).find(field => field.id === query.sourceFieldId);
  assert.equal(querySource.type, 'list');
  assert.deepEqual(querySource.default, []);
  const append = collectionUnit.nodes.find(node => node.op === 'appendRecord');
  assert.deepEqual(querySource.element.fields.map(column => column.id), Object.keys(append.fields));
  assert.ok(collectionUnit.actions.every(action => action.effects.some(effect => effect.fieldId === querySource.id)));
  assert.match(system.content, /define a stable business key when the source requires selecting, matching, updating or deduplicating a specific record/i);
  assert.match(system.content, /reserve duplicate-key denial for a source-backed rule/i);
  assert.match(system.content, /for append-only collections, use the fields needed for the stated behavior and authorized readback/i);
  assert.match(system.content, /keep fixture identifiers in acceptance scenarios/i);
  assert.match(system.content, /sourceFieldId.*complete saved-record collection.*child evidence/i);
  assert.match(system.content, /record columns.*every field required for authorized readback/i);
  assert.match(system.content, /at most 12 fields per entity/i);
  assert.match(system.content, /at most 16 record columns/i);
  assert.match(system.content, /record columns are scalar: integer, bool or text/i);
  assert.match(system.content, /split oversized records into related collections.*same stable business key/i);
  for (const section of ['actions', 'queries', 'invariants', 'scenarios']) assert.deepEqual(example.draft[section], []);
  assert.match(system.content, /each planned object ID.*exactly one (?:owning )?unit/i);
  assert.match(system.content, /DAG|acyclic/u);
  assert.match(system.content, /"schema":"odoo-binding-manifest\/1"/u);
  assert.doesNotMatch(system.content, /Declare actions in top-level actions\[\]|Every scenario step requires expect.status/);
});

test('schema planning allocates a callable classification gate and independent eligibility checks', () => {
  const [system] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  assert.match(system.content, /classification restriction.*plan a callable check at entry or creation/i);
  assert.match(system.content, /typed classification.*trusted identifier catalog.*nonempty identifier/i);
  assert.match(system.content, /project description.*assumed default.*do not enforce/i);
  assert.match(system.content, /property scenario IDs.*eligible case.*out-of-scope denial/i);
});

test('V2 modeling prompts use the syntax for their assigned role', () => {
  const evidence = {sources: [], clauses: [], interactionContext: []};
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native,
    units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds: []}],
    propertyUnits: [{id: 'unit.property', invariantIds: ['invariant.review'], scenarioIds: [], clauseIds: []}],
  };
  const action = {id: 'action.review.complete', entityId: declarations.draft.entities[0].id, allowedRoles: [], inputFields: []};
  const packets = {
    'domain.schema': {evidence, obligations: []},
    'domain.unit': {evidence, unitId: 'unit.action', declarations},
    'property.unit': {evidence, unitId: 'unit.property', declarationsHash: canonicalHash(declarations),
      plan: declarations.propertyUnits[0], actionSignatures: [action], entities: declarations.draft.entities, roles: [], obligations: []},
  };
  const actual = Object.fromEntries(Object.entries(packets).map(([role, packet]) => {
    const [prompt] = buildV2SpecialistPrompt(role, packet);
    return [role, {
      classicEnvelope: /Declarations: .*"scenarioIds":\["scenario.example"\]/.test(prompt.content),
      flatSyntax: prompt.content.includes(FLAT_EXPRESSION_SYNTAX),
      legacyTrajectory: prompt.content.includes('legacy draft.trajectory remains declaration-owned'),
      ingress: prompt.content.includes(EXTERNAL_INGRESS_GUIDANCE),
    }];
  }));
  assert.deepEqual(actual, {
    'domain.schema': {classicEnvelope: false, flatSyntax: false, legacyTrajectory: false, ingress: true},
    'domain.unit': {classicEnvelope: false, flatSyntax: true, legacyTrajectory: false, ingress: true},
    'property.unit': {classicEnvelope: false, flatSyntax: true, legacyTrajectory: false, ingress: false},
  });
  const [schema] = buildV2SpecialistPrompt('domain.schema', packets['domain.schema']);
  assert.ok(schema.content.includes('Nested expressions are native DSL only in option overlays'));
  assert.ok(schema.content.includes('An existing-action overlay may patch only guard, effects, allowedRoles or inputFields'));
  const [property] = buildV2SpecialistPrompt('property.unit', packets['property.unit']);
  assert.ok(/when a source reserves a fact to an upstream supplier/i.test(property.content));
  assert.ok(/denial with worldUnchanged:true/i.test(property.content));
  assert.ok(/including creation/i.test(property.content));
  assert.ok(/Never request or reproduce Domain Modeler guards\/effects/.test(property.content));
  assert.match(property.content, /required nonblank input.*empty and whitespace-only.*denied.*worldUnchanged:true/i);
  assert.match(property.content, /different record.*unrelated evidence.*denied/i);
  assert.match(property.content, /read-only queries over externally supplied state.*when no explicit ingress operation is required/i);
  for (const role of [...Object.keys(packets), 'semantic.auditor']) {
    assert.equal(roleEffort(role, {...selection, reasoningEffort: 'high'}, registry, 4), 'low');
  }
});

test('domain and property prompts enforce explicit scope within the supplied inputs', () => {
  const evidence = {sources: [], clauses: [], interactionContext: []};
  const {declarations: native} = modelingPromptExamples();
  const propertyPlan = {id: 'unit.property', invariantIds: ['invariant.review'], scenarioIds: [], clauseIds: []};
  const declarations = {...native,
    units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds: []}],
    propertyUnits: [propertyPlan],
  };
  const [schema] = buildV2SpecialistPrompt('domain.schema', {evidence, obligations: []});
  const [domain] = buildV2SpecialistPrompt('domain.unit', {evidence, unitId: 'unit.action', declarations});
  const [property] = buildV2SpecialistPrompt('property.unit', {evidence, unitId: propertyPlan.id,
    declarationsHash: canonicalHash(declarations), plan: propertyPlan,
    actionSignatures: [{id: 'action.review.complete', entityId: declarations.draft.entities[0].id, allowedRoles: [], inputFields: []}],
    entities: declarations.draft.entities, roles: [], obligations: []});
  for (const {content} of [schema, domain]) {
    assert.match(content, /explicit scope restrictions.*entry or creation.*executable condition or a trusted input boundary/i);
    assert.match(content, /identifier or its prefix.*source.*eligibility/i);
    assert.match(content, /preserve.*uncertainty.*inputs.*unavailable/i);
  }
  assert.match(property.content, /within the assigned coverage.*independently.*source-grounded.*out-of-scope denial with worldUnchanged:true.*supplied action signature can express it/i);
  assert.match(schema.content, /two-state lifecycle.*encoding.*Boolean completion field/i);
  assert.match(schema.content, /preserve.*field identities.*types and encodings.*working model.*protected scenarios.*protected scenario IDs/i);
  assert.match(schema.content, /sourceIds and sourceRefs.*evidence\.sources.*clauseId/i);
  assert.match(schema.content, /explicit_source.*verbatim.*selects.*default/i);
  assert.match(schema.content, /unmeasured.*reporting or evidence limitations.*clauseKinds.*no metric/i);
  assert.match(domain.content, /hasKey\.from, readByKey\.from and updateByKey\.from.*node ID.*field ID/i);
  assert.match(domain.content, /sourced business outcomes when the deciding fact is known.*native data-unavailable behavior with no state change/i);
  assert.match(domain.content, /Do not substitute default data or a business-rule rejection for the unevaluated condition/i);
  assert.match(domain.content, /same sourced balance for the guard and the insufficient-stock notice/i);
  assert.match(domain.content, /evaluated only\(\).*CARDINALITY_MISMATCH.*guard.*blocked with DATA_UNAVAILABLE.*before any effect/i);
  assert.match(domain.content, /permitted repeat registration.*evaluable balance.*does not justify duplicate-key denial/i);
  assert.match(schema.content, /number of participants.*preserve that count as distinct identities.*within the relationship scope/i);
  assert.match(schema.content, /supplied current balance.*absolute recorded value.*relative adjustment only when the source specifies a change/i);
  assert.match(domain.content, /number of participants.*preserve that count as distinct identities.*within the relationship scope/i);
  assert.match(domain.content, /supplied current balance.*absolute recorded value.*relative adjustment only when the source specifies a change/i);
  assert.match(schema.content, /English comparison.*exact source nouns, comparator, and rejection wording/i);
  assert.match(schema.content, /permitted repeat registration.*evaluable balance.*does not justify duplicate-key denial/i);
  assert.match(schema.content, /reserve property scenario IDs for.*same-authenticated-person.*out-of-scope/i);
  assert.match(schema.content, /restricts an action by role.*explicit actorRoles outside the authorized set/i);
  assert.match(schema.content, /\[\] for a caller with no roles.*default role only when actorRoles is omitted/i);
  assert.match(schema.content, /same authenticated actor.*both duties.*allowed roles/i);
  assert.match(schema.content, /success(?:ful)? (?:action )?trajectory.*native defaults.*every step expected allowed.*explicit persistent-state expectation/i);
  assert.match(schema.content, /pair.*eligible.*out-of-scope denial/i);
  assert.match(schema.content, /empty catalog.*no eligible record.*default-world trajectory/i);
  assert.match(schema.content, /authorized.*ingress.*before the first guarded action/i);
  assert.match(schema.content, /trusted external classification.*do not substitute.*caller/i);
  assert.match(schema.content, /delegated implementation choices.*notes.*without.*hole/i);
  assert.match(schema.content, /selected default overlay.*new persistent field.*typed starting value/i);
  assert.match(domain.content, /device classification input.*separate from.*device identifier/i);
  assert.match(domain.content, /every scenario input.*exactly.*declared signature/i);
  assert.match(property.content, /same authenticated actor.*all assigned role.*worldUnchanged:true/i);
  assert.match(property.content, /valid typed inputs with explicit actorRoles that omit the required role/i);
  assert.match(property.content, /distinct IDs declared in the packet roles.*worldUnchanged:true/i);
  assert.match(property.content, /authorized resolution of a temporary hold.*active or unresolved condition.*historical variance/i);
  assert.match(property.content, /never invent action inputs/i);
  assert.match(property.content, /Never request or reproduce Domain Modeler guards\/effects/);
  assert.match(property.content, /never invent action inputs/i);
});

function splitUnitPromptPair() {
  const evidence = {sources: [], clauses: [], interactionContext: []};
  const {declarations: native} = modelingPromptExamples();
  const propertyPlan = {id: 'unit.property', invariantIds: ['invariant.review'], scenarioIds: [], clauseIds: []};
  const declarations = {...native,
    units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds: []}],
    propertyUnits: [propertyPlan],
  };
  const [domain] = buildV2SpecialistPrompt('domain.unit', {evidence, unitId: 'unit.action', declarations});
  const [property] = buildV2SpecialistPrompt('property.unit', {evidence, unitId: propertyPlan.id,
    declarationsHash: canonicalHash(declarations), plan: propertyPlan,
    actionSignatures: [{id: 'action.review.complete', entityId: declarations.draft.entities[0].id, allowedRoles: [], inputFields: []}],
    entities: declarations.draft.entities, roles: [], obligations: []});
  return {domain: domain.content, property: property.content};
}

test('classification intake preserves fact-specific provenance and a callable path from defaults', () => {
  const evidence = {sources: [], clauses: [], interactionContext: []};
  const [schema] = buildV2SpecialistPrompt('domain.schema', {evidence, obligations: []});
  const [auditor] = buildV2SpecialistPrompt('semantic.auditor', {evidence, obligations: [], compactSpecView: {},
    executableSpec: {actions: [], queries: []}, verification: {ok: true}});
  const {domain, property} = splitUnitPromptPair();
  assert.match(schema.content, /external provenance applies only to the specific fact named by the source/i);
  assert.match(schema.content, /upstream diagnostic results establish no authority for device classification/i);
  assert.match(schema.content, /delegated.*authorized entry role.*observed class.*separate typed input.*propos/i);
  assert.match(schema.content, /catalog-dependent default requires.*callable.*authorized ingress.*matching device and classification/i);
  assert.match(schema.content, /leave eligibility unresolved.*neither.*available/i);
  assert.match(domain, /look up a trusted record by device key.*compare its actual class to the exact allowed class/i);
  assert.match(domain, /deny blank, unrecognized or out-of-scope supplied classification.*without state change/i);
  assert.match(domain, /omission of a required input is blocked by native input validation/i);
  assert.match(domain, /exclude upstream-only facts from business-role create and update inputs and effects/i);
  assert.match(property, /negative property checks use declared inputs.*blank or out-of-scope class.*when expressible/i);
  assert.match(property, /if the assigned signatures lack a lawful setup path.*preserve the gap.*seed/i);
  assert.match(schema.content, /default-world trajectory depends on trusted upstream data.*plan authorized receipt before the dependent step/i);
  assert.match(property, /match current keys and revision tokens.*initial state or earlier allowed steps.*stale values for denial cases/i);
  assert.match(auditor.content, /trace classification provenance separately from .*upstream facts/i);
});

test('split unit prompts share an exact business-literal rule without sharing implementation', () => {
  const {domain, property} = splitUnitPromptPair();
  const domainRule = domain.split('\n').find(line => line.includes('Preserve source-backed domain literals verbatim'));
  assert.ok(domainRule, 'Domain units require an exact business-literal rule');
  assert.ok(property.split('\n').includes(domainRule), 'Both unit roles receive the same rule');
  assert.match(domainRule, /exact singular\/plural form and case/i);
  assert.match(domainRule, /same business literals in action inputs, guards, independent properties and authored scenarios/i);
  assert.match(domainRule, /stored spelling open.*one encoding consistent with declarations and protected scenarios/i);
  assert.match(property, /Never request or reproduce Domain Modeler guards\/effects/);
});

test('split modeling prompts share Schema-owned categorical text encodings', () => {
  const {domain, property} = splitUnitPromptPair();
  const [schema] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  assert.match(schema.content, /draft\.notes.*exact categorical text literals.*input and persisted field IDs/i);
  assert.match(schema.content, /500 characters per note.*multiple short notes/i);
  assert.match(schema.content, /accepted input aliases.*stored value.*protected scenario inputs and outcomes/i);
  assert.match(schema.content, /declarationProposal.*provisional.*repairDiagnostics.*preserve.*planned behaviors.*shared encodings.*scenario ownership.*source coverage/i);
  assert.match(schema.content, /ordinary workflow actors cannot assert provenance/i);
  assert.match(domain, /declarations\.draft\.notes.*use.*accepted input and stored literals.*guards and effects/i);
  assert.match(domain, /preserve unrelated declared encodings during repair/i);
  assert.match(property, /declarationContext.*distinguish callable input literals from persisted literals/i);
  assert.match(property, /independently choose source-grounded cases/i);
});

test('Schema plans storage and executable readback for source-required external facts', () => {
  const [schema] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  assert.match(schema.content, /source requires existing external records or exact readback.*separate typed, keyed, trusted read-only storage/i);
  assert.match(schema.content, /original values.*distinct source-defined states.*references alone do not carry those values/i);
  assert.match(schema.content, /plan readback queries.*look up the linked record.*without requiring caller re-entry/i);
});

test('Schema plans source-mandated current-basis, prerequisites and report behavior', () => {
  const [schema] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  assert.match(schema.content, /when required.*current basis.*revision changes invalidate dependent conclusions and approvals.*preserve history/i);
  assert.match(schema.content, /source-mandated release and report.*distinct sections.*readback/i);
  assert.match(schema.content, /typed outcomes.*authorized basis.*attributed physical evidence.*where the source calls for it.*explicit pending or unsupported outcomes/i);
  assert.match(schema.content, /require a nonblank free-text note only when the source requires it/i);
});

test('split prompts plan executable visibility for approval-dependent readback', () => {
  const evidence = {sources: [], clauses: [], interactionContext: []};
  const [schema] = buildV2SpecialistPrompt('domain.schema', {evidence, obligations: []});
  const [auditor] = buildV2SpecialistPrompt('semantic.auditor', {evidence, obligations: [], compactSpecView: {},
    executableSpec: {actions: [], queries: []}, verification: {ok: true}});
  const {domain} = splitUnitPromptPair();
  assert.match(schema.content, /ordinary readback.*complete saved-record collection/i);
  assert.match(schema.content, /source-required lookup by a key, dimensions or status.*typed query filters/i);
  assert.match(schema.content, /approval or release.*separate active result collection.*history.*distinct/i);
  assert.match(schema.content, /check the current revision pointer in dependent actions.*invalidate.*report queries.*active result collection/i);
  assert.match(schema.content, /separate.*status.*original upstream value.*device.*revision/i);
  assert.match(schema.content, /trusted capture action.*proof record.*physical or calibrated/i);
  assert.match(domain, /remove stale rows.*same action.*advances.*basis.*retain.*history/i);
  assert.match(domain, /record required report values.*linked stored facts.*release guard/i);
  assert.match(auditor.content, /trace pending visibility and stale-result removal.*query source collection/i);
});

test('split prompts enforce all source-restricted decision actors and actual missing evidence', () => {
  const evidence = {sources: [], clauses: [], interactionContext: []};
  const [schema] = buildV2SpecialistPrompt('domain.schema', {evidence, obligations: []});
  const {domain, property} = splitUnitPromptPair();
  assert.match(schema.content, /independent decision.*persist.*trusted actor identity.*each disqualifying prior duty/i);
  assert.match(domain, /compare the authenticated decision actor.*each disqualifying prior actor.*even when roles overlap/i);
  assert.match(domain, /requesting missing evidence.*required.*actually missing.*selected record.*current evidence/i);
  assert.match(domain, /require a trusted actorId for authenticated writes.*attribute.*actual actor/i);
  assert.match(domain, /require the original submitter.*only if the source requires that identity/i);
  assert.match(property, /exercise each disqualifying duty.*same authenticated actor/i);
});

test('Property and Auditor distinguish hypothetical fixtures from production evidence', () => {
  const {property} = splitUnitPromptPair();
  const evidence = {sources: [], clauses: [], interactionContext: []};
  const [auditor] = buildV2SpecialistPrompt('semantic.auditor', {evidence, obligations: [], compactSpecView: {},
    executableSpec: {actions: [], queries: []}, verification: {ok: true}});
  assert.match(property, /scenario-only setup, inputs and expectations.*hypothetical test fixtures.*separate from native defaults/i);
  assert.match(auditor.content, /scenario-only setup, inputs and expectations.*hypothetical test fixtures/i);
  assert.match(auditor.content, /audit the scenario.*source-backed guards.*expected behavior/i);
  assert.match(auditor.content, /production default, runtime effect or report.*supplied or observed.*attributable source/i);
});

test('split unit prompts name the required empty arrays and nested source ID type', () => {
  const {domain, property} = splitUnitPromptPair();
  assert.match(domain, /invariants:\[\].*scenarios:\[\]/u);
  assert.match(domain, /repairContext.*first divergence.*authored scenario expectations unchanged/u);
  assert.match(domain, /never hard-code fixture actor IDs or sample input values.*trusted roles.*source-backed state relationships/i);
  assert.match(property, /actions:\[\].*queries:\[\]/u);
  assert.match(property, /nested sourceIds.*exact evidence\.sources\[\]\.id.*Clause IDs/u);
  const nativeContract = 'Return only one object with exactly schema:"aisep-requirements-modeling-unit/1"';
  assert.ok(domain.indexOf('invariants:[] and scenarios:[]') < domain.indexOf(nativeContract));
  assert.ok(property.indexOf('actions:[] and queries:[]') < property.indexOf(nativeContract));
});

test('split specialist native contracts contain only role-owned output syntax', () => {
  const {domain, property} = splitUnitPromptPair();
  assert.match(domain, /Actions require id,entityId,inputFields,effects/);
  assert.match(domain, /Queries require id,sourceFieldId/);
  assert.doesNotMatch(domain, /Invariants require id,condition|Scenarios require id,name,steps|Every scenario step requires expect.status/);
  assert.match(property, /Invariants require id,condition/);
  assert.match(property, /Scenarios require id,name,steps/);
  assert.doesNotMatch(property, /Actions require id,entityId,inputFields,effects|Queries require id,sourceFieldId|Query name is at most/);
});

test('schema planning reserves Odoo userType for a role with a source-backed group binding', () => {
  const [system] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  assert.match(system.content, /ordinary business roles.*omit userType and odooGroups/i);
  assert.match(system.content, /explicit Odoo userType requires an applicable pinned group binding/i);
  assert.match(system.content, /require at most 5 scenarios across all propertyUnits.*separate all-allowed trajectory from native defaults/i);
});

test('split unit prompts keep final prerequisites scoped to finalization', () => {
  const {domain, property} = splitUnitPromptPair();
  assert.match(domain, /When a nonblank evidence prerequisite applies only to finalization.*allow capture or save.*without valid evidence.*pending/u);
  assert.match(property, /exercise save without qualifying evidence.*pending.*Do not assume.*stores a blank evidence entry/u);
});

test('modeling and semantic review distinguish a recorded note from an explicit text prerequisite', () => {
  const evidence = {sources: [], clauses: [], interactionContext: []};
  const {declarations: native} = modelingPromptExamples();
  const declarations = {schema: native.schema, draft: native.draft,
    units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds: []}],
    propertyUnits: []};
  const [schema] = buildV2SpecialistPrompt('domain.schema', {evidence, obligations: []});
  const [domain] = buildV2SpecialistPrompt('domain.unit', {evidence, declarations, unitId: 'unit.action'});
  const [auditor] = buildV2SpecialistPrompt('semantic.auditor', {evidence, obligations: [], compactSpecView: {},
    executableSpec: {actions: [], queries: []}, verification: {ok: true}});
  for (const {content} of [schema, domain]) {
    assert.match(content, /record a free-text note.*without adding a nonempty, format, or length rule/i);
    assert.match(content, /preserve explicit value restrictions and prerequisites/i);
  }
  assert.match(schema.content, /explicit nonblank keys or inputs.*plan a guard.*preserve accepted text exactly/i);
  assert.match(domain.content, /explicit nonblank keys or inputs.*preserve accepted text exactly/i);
  assert.match(domain.content, /\{"id":"n0","op":"nonBlank","arg":"n1"\}.*text expression node.*whitespace-only.*without trimming/u);
  assert.match(domain.content, /missing sourced evidence.*existing pending record by its exact key.*when the source permits/i);
  assert.match(domain.content, /eligibility.*selected record.*unrelated record/i);
  assert.match(auditor.content, /Trace the exact action guards, effects, role checks, and query conditions in executableSpec/);
  assert.match(auditor.content, /read-only boundary excludes local write paths.*externally supplied state with read-only queries.*when the source does not require an explicit ingress operation/i);
  assert.match(auditor.content, /actorRolesByAction auto.*each step derives its role from its own action.*same actor can reach the reviewer guard/i);
  assert.match(auditor.content, /including an unsourced nonempty rule on a free-text note/i);
});

test('the V2 schema prompt consistently forbids legacy trajectory', () => {
  const [system] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  const legacyInstructions = [
    'legacy draft.trajectory remains declaration-owned',
    'A single path may use trajectory.',
  ];
  assert.deepEqual(legacyInstructions.filter(instruction => system.content.includes(instruction)), []);
  assert.ok(/must not contain (?:a legacy trajectory|draft\.trajectory)/i.test(system.content));
});

test('the V2 schema prompt gives clauseKinds exact ordered evidence and distinguishes quality targets from policy', () => {
  const policy = 'If a required image is absent, keep the affected judgment unresolved.';
  const quality = 'The validation workload must finish with p95 latency at most 200 ms.';
  const sources = [{id: 'source.user.1', kind: 'user_stated', text: `😀 ${policy}`},
    {id: 'source.user.2', kind: 'user_answer', text: quality}];
  const clauses = [
    {clauseId: 'clause.policy', sourceId: sources[0].id, start: 3, end: sources[0].text.length},
    {clauseId: 'clause.quality', sourceId: sources[1].id, start: 0, end: quality.length},
  ];
  const packet = {evidence: {sources, clauses}, obligations: []};
  const [system, user] = buildV2SpecialistPrompt('domain.schema', packet);
  assert.deepEqual(JSON.parse(user.content).evidence.clauses, [
    {...clauses[0], text: policy}, {...clauses[1], text: quality},
  ]);
  assert.deepEqual(JSON.parse(user.content).evidence.sources, sources);
  assert.equal(Object.hasOwn(clauses[0], 'text'), false);
  assert.match(system.content, /scope\.description.*native maximum is 500 characters/i);
  assert.match(system.content, /scope\.description.*one sentence.*under 200 characters/i);
  assert.match(system.content, /scope\.description.*put (?:the )?operational detail.*linked clauses and unit plans/i);
  assert.match(system.content, /kind "quality" only for (?:an )?explicit measurable/i);
  assert.match(system.content, /quality.*matching source-backed entry in draft\.qualities/i);
  assert.match(system.content, /missing evidence.*(?:policy|exception)/i);
  assert.match(system.content, /preserve a leading source list marker.*verbatim.*interpretation.*business quantity/i);
});

test('schema plans separate source-assigned request and author authority, and preserves explicit revision history', () => {
  const text = 'A clerk requests a proposal. An automated assessor authors it. A trusted correction creates a new revision and keeps the original.';
  const source = {id: 'source.user.1', kind: 'user_stated', text};
  const [system, user] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [source], clauses: [{clauseId: 'clause.workflow', sourceId: source.id, start: 0, end: text.length}]},
    obligations: [],
  });
  assert.match(system.content, /source assigns.*request.*different actor.*separate callable actions/i);
  assert.match(system.content, /authorized author or trusted ingress.*requester.*submit the authored result/i);
  assert.match(system.content, /source requires.*new upstream revision.*keep the original.*record keyed by revision/i);
  assert.match(system.content, /current revision pointer.*dependent actions.*report queries/i);
  assert.deepEqual(JSON.parse(user.content).evidence.sources, [source]);
});

test('the V2 schema prompt specifies the native compact clauseKinds contract', () => {
  const [system] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  const compact = system.content.split('\n').find(line => line.includes('clauseKinds') && line.includes('targetStage'));
  assert.ok(compact, 'Missing clauseKinds guidance');
  assert.ok(compact.includes(DRAFT_CLAUSE_KINDS.join('|')), 'Missing native clause kind enum');
  assert.ok(compact.includes('interaction|behavior|system'), 'Missing native targetStage enum');
  assert.ok(compact.includes(String(MAX_CLAUSE_INTERPRETATION_LENGTH)), 'Missing interpretation limit');
  assert.match(compact, /1\.\.16 (?:distinct|unique) (?:planned |declared )?(?:DSL )?object IDs/i);
  assert.match(compact, /one (?:clauseKinds )?(?:record|entry|object) per exact transcript clause/i);
  assert.match(compact, /original (?:clause )?order/i);
  assert.match(compact, /(?:omit|without) (?:a |the )?text field/i);
});

test('split declaration envelope failures identify the exact structural path', () => {
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native, units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [],
    dependsOn: [], clauseIds: []}], propertyUnits: []};
  const {schema, draft, units, propertyUnits} = declarations;
  const cases = [
    [{schema, draft, units, propertyUnits, clauseKinds: draft.clauseKinds}, '/clauseKinds', /draft\.clauseKinds/],
    [{...declarations, 'extra/key~': true}, '/extra~1key~0', /top-level key/],
    [{draft, units, propertyUnits}, '/schema', /schema/],
    [{...declarations, schema: 'wrong'}, '/schema', /schema/],
    [{...declarations, draft: null}, '/draft', /object/],
    [{...declarations, draft: {...draft, trajectory: null}}, '/draft/trajectory', /property unit/i],
    [{...declarations, units: []}, '/units', /nonempty/],
  ];
  for (const [invalid, path, message] of cases) {
    assert.throws(() => projectSplitModelingDeclarations(invalid), error => {
      assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
      assert.deepEqual(error.diagnostics.map(item => item.path), [path]);
      assert.match(error.diagnostics[0].message, message);
      return true;
    });
  }
});

test('split declarations require an explicit propertyUnits array even when it is empty', () => {
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native,
    units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds: []}],
  };
  assert.equal(projectSplitModelingDeclarations({...declarations, propertyUnits: []}).units.length, 1);
  for (const invalid of [declarations, {...declarations, propertyUnits: null}]) {
    assert.throws(() => projectSplitModelingDeclarations(invalid), error => {
      assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
      assert.deepEqual(error.diagnostics.map(({path}) => path), ['/propertyUnits']);
      assert.match(error.diagnostics[0].message, /propertyUnits.*array.*empty/i);
      return true;
    });
  }
});

test('the V2 schema prompt requires actual ownership for both plan roles', () => {
  const [system] = buildV2SpecialistPrompt('domain.schema', {
    evidence: {sources: [], clauses: [], interactionContext: []}, obligations: [],
  });
  const requirements = [
    ['domain ownership', /each domain (?:unit|plan) must own at least one action or query/i],
    ['property ownership', /each property (?:unit|plan) must own at least one invariant or scenario/i],
    ['metadata-only exclusion', /never create (?:a unit|units) only for policy, clauses or metadata/i],
  ];
  assert.deepEqual(requirements.filter(([, pattern]) => !pattern.test(system.content)).map(([name]) => name), []);
});

test('split declarations identify empty ownership at the exact unit and name the allowed correction', () => {
  const {declarations: native} = modelingPromptExamples();
  const actionPlan = {id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds: []};
  const emptyDomain = {id: 'unit.pilotGovernance', actionIds: [], queryIds: [], dependsOn: [], clauseIds: ['clause.governance']};
  const emptyProperty = {id: 'unit.policy', invariantIds: [], scenarioIds: [], clauseIds: ['clause.governance']};
  const cases = [
    {value: {...native, units: [actionPlan, emptyDomain], propertyUnits: []}, path: '/units/1',
      correction: /own at least one action or query.*actionIds or queryIds.*remove (?:this|the) unit/i},
    {value: {...native, units: [actionPlan], propertyUnits: [emptyProperty]}, path: '/propertyUnits/0',
      correction: /own at least one invariant or scenario.*invariantIds or scenarioIds.*remove (?:this|the) unit/i},
  ];
  const messages = cases.map(({value, path}) => {
    let message;
    assert.throws(() => projectSplitModelingDeclarations(value), error => {
      assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
      assert.deepEqual(error.diagnostics.map(diagnostic => diagnostic.path), [path]);
      message = error.diagnostics[0].message;
      return true;
    });
    return message;
  });
  assert.deepEqual(cases.flatMap(({correction, path}, index) => correction.test(messages[index]) ? [] : [
    {path, message: messages[index]},
  ]), []);
});

test('the classic modeling prompt guidance remains byte-for-byte compatible', () => {
  const guidance = {
    semantics: WORKFLOW_MODELING_SEMANTICS,
    declarationsContract: WORKFLOW_MODELING_DECLARATIONS_CONTRACT,
    declarationMetadata: buildDraftDeclarationMetadataGuidance(),
    draftSemantics: buildDraftSemanticGuidance(),
    draftSemanticsWithDeclarationOverlays: buildDraftSemanticGuidance({declarationOverlays: true}),
  };
  const hashes = Object.fromEntries(Object.entries(guidance)
    .map(([name, content]) => [name, createHash('sha256').update(content).digest('hex')]));
  // 2026-12-12 step 1: draftSemantics* are re-pinned because the shared structural
  // capability #3 now declares the closed queries[].filters contract
  // ({fieldId,inputFieldId} | {fieldId,equals}). The semantics / declarationsContract /
  // declarationMetadata guidance is intentionally unchanged, which is why only the two
  // structural-section hashes move.
  assert.deepEqual(hashes, {
    semantics: '780497b4baed520dc3fac91597250168159b4b18871026a882ae6e2135428c2c',
    declarationsContract: 'f964f28a7dd03f67b2835413931fb986321189bcc103d1c78364d6fe82e2b6ce',
    declarationMetadata: 'bd742a734764c8e7ec6c8461c33c8ea41541471565757a7723e8e8b9a7fc8573',
    draftSemantics: 'cda282232ed63624cea7243878bfb0f8daa3df044a180117bf17cfda56bb5a26',
    draftSemanticsWithDeclarationOverlays: '5a6aa9163d64a3c4339b6e231ec809f1f7a981f2e0502b9a7909eb791794600b',
  });
});

test('a cumulative invariant overflow identifies the exact property plan and the numeric limit', () => {
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native,
    units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds: []}],
    propertyUnits: [
      {id: 'unit.properties', invariantIds: Array.from({length: 8}, (_, i) => 'invariant.sample.' + i), scenarioIds: [], clauseIds: []},
      {id: 'unit.overLimit', invariantIds: ['invariant.extra'], scenarioIds: [], clauseIds: []},
    ],
  };
  assert.throws(() => projectSplitModelingDeclarations(declarations), error => {
    assert.equal(error.code, 'WORKFLOW_MODELING_FLAT_INVALID');
    assert.deepEqual(error.diagnostics.map(({path, message}) => ({path, message})), [
      {path: '/propertyUnits/1/invariantIds', message: 'The complete plan declares 9 invariants. The native limit is 8.'},
    ]);
    return true;
  });
});

test('property specialist refuses guard/effect AST in its input',async()=>{
  let dispatched=0;
  const specialists=createV2Specialists({selection,modelClient:{async chat(){dispatched++;return response;}}});
  const {collectionDeclarations,collectionUnit}=modelingPromptExamples();
  const packet={evidence:{sources:collectionDeclarations.draft.sources,clauses:[],interactionContext:[]},unitId:'property.test',
    declarationsHash:'a'.repeat(64),plan:{id:'property.test',scenarioIds:['scenario.test'],invariantIds:[],clauseIds:[]},
    entities:collectionDeclarations.draft.entities,roles:collectionDeclarations.draft.roles,obligations:[],
    actionSignatures:collectionUnit.actions.map(({id,entityId,inputFields,allowedRoles=[]})=>({id,entityId,inputFields,allowedRoles}))};
  packet.actionSignatures[0].guard={op:'literal',value:true};
  await assert.rejects(specialists.runSingle('property.unit',packet),{code:'WORKFLOW_V2_PACKET_INVALID'});
  assert.equal(dispatched,0);
});

test('the actual Extractor prompt exposes exact UTF-16 clause text and canonical and supplied IDs without changing source evidence', async () => {
  const longSourceId = `source.${'x'.repeat(121)}`;
  const secondBody = 'Context 🧾. Keep original review notes 🧾. Preserve the surrounding text.';
  const longSpan = {sourceId: longSourceId, start: secondBody.indexOf('Keep'), end: secondBody.indexOf(' Preserve')};
  const evidence = {sources: [
    {id: 'source.short', kind: 'user_stated', text: 'Require an inspection ID. Keep the evidence.'},
    {id: longSourceId, kind: 'user_stated', text: secondBody},
  ], clauses: [
    {sourceId: 'source.short', start: 0, end: 25},
    longSpan,
    {sourceId: 'source.short', start: 26, end: 44, clauseId: 'clause.supplied', text: 'Keep the evidence.'},
  ], interactionContext: []};
  const original = structuredClone(evidence);
  const expectedIds = ['clause.source.short.0.25', `clause.${canonicalHash(longSpan)}`, 'clause.supplied'];
  const calls = [];
  const specialists = createV2Specialists({selection, onCall: record => calls.push(record), modelClient: {
    async chat(messages, tools) {
      assert.deepEqual(tools, []);
      const promptPacket = JSON.parse(messages[1].content);
      assert.deepEqual(promptPacket.evidence, {...evidence,
        clauses: evidence.clauses.map((clause, index) => ({...clause, clauseId: expectedIds[index],
          text: evidence.sources.find(source => source.id === clause.sourceId).text.slice(clause.start, clause.end)}))});
      assert.match(messages[0].content, /covered\|irrelevant\|ambiguous\|uncovered/);
      const {clauses, sources} = promptPacket.evidence;
      return {...response, content: JSON.stringify({gaps: [], knowledgeQuestions: [], decisions: [],
        obligations: clauses.map(({clauseId, sourceId, start, end}, index) => ({id: `obligation.${index}`,
          clauseIds: [clauseId], kind: 'behavior', actors: [], summary: 'Preserve the stated requirement.',
          constraint: 'Keep original inspection evidence.', sourceQuote: sources.find(source => source.id === sourceId).text.slice(start, end)})),
        clauseStatuses: clauses.map(({clauseId}) => ({clauseId, status: 'covered'}))})};
    },
  }});
  const result = await specialists.runSingle('extractor', {evidence});
  assert.deepEqual(result.clauseStatuses.map(item => item.clauseId), expectedIds);
  assert.deepEqual(result.obligations.map(item => item.sourceQuote), ['Require an inspection ID.', 'Keep original review notes 🧾.', 'Keep the evidence.']);
  assert.deepEqual(evidence, original);
  assert.equal(calls.length, 1);
});

test('Extractor instructions put verbatim wording and paraphrases in distinct fields', () => {
  const [system] = buildV2SpecialistPrompt('extractor', {evidence: {sources: [], clauses: []}});
  assert.match(system.content, /copy the exact substring.*original punctuation.*sourceQuote/i);
  assert.match(system.content, /paraphrases? in summary or constraint/i);
});

test('Extractor instructions distinguish human record-only judgment from an absent grading rubric', () => {
  const messages = buildV2SpecialistPrompt('extractor', {evidence: {sources: []}});
  assert.match(messages[0].content, /no grading rubric or automatic grading.*record-only decision/i);
  assert.match(messages[0].content, /do not require missing defect classes or thresholds/i);
  assert.match(messages[0].content, /missing appearance criteria.*optional unless.*automated grading/i);
});

test('Extractor instructions expose grounding, option, and question constraints', () => {
  const messages = buildV2SpecialistPrompt('extractor', {evidence: {sources: []}});
  assert.match(messages[0].content, /at least one currently supplied clause ID/i);
  assert.match(messages[0].content, /case-sensitive verbatim substring.*one referenced clause/i);
  assert.match(messages[0].content, /options array.*2–3 distinct option IDs/i);
  assert.match(messages[0].content, /card-ready gaps must have options/i);
  assert.match(messages[0].content, /question.*1,000 characters/i);
  assert.match(messages[0].content, /label.*80 characters/i);
  assert.match(messages[0].content, /answer text.*500 characters/i);
  assert.match(messages[0].content, /option IDs.*64 characters/i);
  assert.match(messages[0].content, /answer texts.*distinct after trimming and lowercasing/i);
  assert.match(messages[0].content, /internal gaps may exceed five in number and may omit options/i);
  assert.match(messages[0].content, /knowledgeQuestions.*at most 16 distinct canonical English strings.*may be empty/i);
  assert.match(messages[0].content, /existingObligationIds.*bound to their records.*unused IDs/i);
});

test('Extractor validates existing obligation IDs as an optional bounded unique ID list', () => {
  const packet = {evidence: {sources: []}};
  for (const existingObligationIds of [[], ['obligation.register', 'obligation.close']]) {
    assert.deepEqual(validateV2SpecialistPacket('extractor', {...packet, existingObligationIds}).existingObligationIds,
      existingObligationIds);
  }
  for (const existingObligationIds of [['obligation.register', 'obligation.register'], ['invalid/id'], 'obligation.register',
    Array.from({length: 10001}, (_, index) => `obligation.${index}`)]) {
    assert.throws(() => validateV2SpecialistPacket('extractor', {...packet, existingObligationIds}),
      {code: 'WORKFLOW_V2_PACKET_INVALID', diagnostics: [{code: 'WORKFLOW_V2_PACKET_INVALID',
        path: '/existingObligationIds', message: 'Existing obligation IDs require a bounded array of distinct safe identifiers.'}]});
  }
});

test('Extractor prompt carries exact unresolved gap repair records under a bounded closed packet contract', () => {
  const packet = {evidence: {sources: []}};
  const gap = {id: 'gap.role', question: 'Who enters the case?', reason: 'The role is unknown.', kind: 'user-fact', required: true};
  const gapsToRepair = [gap];
  const messages = buildV2SpecialistPrompt('extractor', {...packet, gapsToRepair});
  assert.deepEqual(JSON.parse(messages[1].content).gapsToRepair, gapsToRepair);
  assert.match(messages[0].content, /gapsToRepair.*exact id, question, reason, kind and required/i);
  assert.match(messages[0].content, /native-valid choices/i);
  assert.match(messages[0].content, /unanswered questions.*cannot provide business evidence/i);
  for (const invalid of [
    [gap, gap], [{...gap, id: 'bad/id'}], [{...gap, question: ' '}], [{...gap, reason: ''}],
    [{...gap, kind: 'evidence'}], [{...gap, required: 'true'}], [{...gap, options: []}],
    Array.from({length: 33}, (_, index) => ({...gap, id: `gap.role.${index}`})),
  ]) {
    assert.throws(() => validateV2SpecialistPacket('extractor', {...packet, gapsToRepair: invalid}),
      error => error.code === 'WORKFLOW_V2_PACKET_INVALID' && error.diagnostics[0].path === '/gapsToRepair');
  }
});

test('the specialist packet allowance counts the clause text inserted in the actual prompt', async () => {
  const text = 'Keep original evidence.';
  const packet = {evidence: {sources: [{id: 'source.short', kind: 'user_stated', text}],
    clauses: [{sourceId: 'source.short', start: 0, end: text.length}]}};
  const specialists = createV2Specialists({selection,
    limits: {maxPacketChars: JSON.stringify({evidence: {...packet.evidence,
      clauses: [{...packet.evidence.clauses[0], clauseId: `clause.source.short.0.${text.length}`}]}}).length},
    modelClient: {async chat() {assert.fail('An oversized prompt packet reached the provider');}},
  });
  await assert.rejects(specialists.runSingle('extractor', packet), {code: 'WORKFLOW_PACKET_BUDGET_EXCEEDED'});
  assert.equal(specialists.snapshot().calls, 0);
});

test('all specialist model requests use exactly an empty tools array',async()=>{
  const captured=[];
  const specialists=createV2Specialists({selection,modelClient:{async chat(messages,tools){captured.push(tools);return response;}}});
  const result=await specialists.runSingle('knowledge',{evidence:{sources:[],clauses:[],interactionContext:[]},records:[],questions:[]});
  assert.deepEqual(result,{selections:[]});assert.deepEqual(captured,[[]]);
});

const knowledgePacket = {evidence: {sources: [], clauses: [], interactionContext: []}, records: [], questions: []};

const referencedKnowledge = ['Warehouse transfer rules.', 'Approval and payment rules.'].map((text, index) => ({
  id: 'knowledge.template.' + String(index + 1).repeat(64), version: '1', text,
  sha256: createHash('sha256').update(text).digest('hex'),
}));
const knowledgeWithRecords = {...knowledgePacket, records: referencedKnowledge,
  questions: ['Which reference covers payment?']};

test('Knowledge repairs an unknown selection against packet-local references and returns exact native IDs', async () => {
  const calls = [];
  let attempts = 0;
  const specialists = createV2Specialists({selection, onCall: call => calls.push(call), modelClient: {
    async chat([system, user]) {
      attempts++;
      const packet = JSON.parse(user.content);
      assert.deepEqual(packet.records, referencedKnowledge.map((record, index) => ({...record, id: 'record.' + (index + 1)})));
      if (attempts === 2) assert.match(system.content, /unknown record reference/i);
      const id = attempts === 1 ? 'knowledge.template.3' : 'record.2';
      return {...response, content: JSON.stringify({selections: [{id, rationale: 'This reference covers payment.'}]})};
    },
  }});
  assert.deepEqual(await specialists.runSingle('knowledge', knowledgeWithRecords), {
    selections: [{id: referencedKnowledge[1].id, rationale: 'This reference covers payment.'}],
  });
  assert.equal(attempts, 2);
  assert.equal(calls[0].error.code, 'WORKFLOW_KNOWLEDGE_INVALID');
  assert.equal(calls[1].error, null);
});

test('Knowledge rejects an out-of-packet reference after one correction', async () => {
  let attempts = 0;
  const specialists = createV2Specialists({selection, modelClient: {async chat() {
    attempts++;
    return {...response, content: '{"selections":[{"id":"record.3","rationale":"This reference covers payment."}]}'};
  }}});
  await assert.rejects(specialists.runSingle('knowledge', knowledgeWithRecords), {code: 'WORKFLOW_KNOWLEDGE_INVALID'});
  assert.equal(attempts, 2);
});

test('a malformed sibling is rejected before any parallel provider call', async () => {
  let calls = 0;
  const specialists = createV2Specialists({selection, modelClient: {async chat() {calls++; return response;}}});
  await assert.rejects(specialists.runParallelBatch([
    {role: 'knowledge', packet: knowledgePacket},
    {role: 'knowledge', packet: {...knowledgePacket, unexpected: true}},
  ]), {code: 'WORKFLOW_V2_PACKET_INVALID'});
  assert.equal(calls, 0);
  assert.equal(specialists.snapshot().calls, 0);
});

test('cache hits enforce both deadline and cancellation across the await', async () => {
  const delayedStore = {readCalls: () => [], async run() {
    await new Promise(resolve => setTimeout(resolve, 30));
    return {selections: []};
  }};
  const make = timeoutMs => createV2Specialists({selection, store: delayedStore, limits: {timeoutMs},
    modelClient: {async chat() {assert.fail('Cache hit reached provider');}}});
  await assert.rejects(make(10).runSingle('knowledge', knowledgePacket), {code: 'WORKFLOW_DEADLINE_EXCEEDED'});
  const controller = new AbortController();
  const pending = make(500).runSingle('knowledge', knowledgePacket, {signal: controller.signal});
  controller.abort();
  await assert.rejects(pending, {code: 'WORKFLOW_ABORTED'});
});

test('a retained cache cannot use a registry effort that has been removed', async () => {
  const localRegistry = structuredClone(registry);
  const specialists = createV2Specialists({selection, store: {readCalls: () => [], async run() {return {selections: []};}},
    modelClient: {registry: localRegistry, async chat() {assert.fail('Cache hit reached provider');}}});
  await specialists.runSingle('knowledge', knowledgePacket, {reasoningEffort: 'high'});
  localRegistry.providers[0].models[0].reasoning.efforts.pop();
  await assert.rejects(specialists.runSingle('knowledge', knowledgePacket, {reasoningEffort: 'high'}), {code: 'WORKFLOW_SELECTION_INVALID'});
});

test('real mixed hit/miss parallel batch consumes only the missing call', async t => {
  const {default: fs} = await import('node:fs');
  const {default: os} = await import('node:os');
  const {default: path} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-cache-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const store = createWorkflowStore(directory);
  let calls = 0;
  const specialists = createV2Specialists({selection, store, limits: {maxCalls: 2},
    modelClient: {async chat() {calls++; return response;}}});
  await specialists.runSingle('knowledge', knowledgePacket);
  const tasks = [{role: 'knowledge', packet: knowledgePacket},
    {role: 'knowledge', packet: {...knowledgePacket, questions: ['Who decides?']}}];
  assert.deepEqual(await specialists.runParallelBatch(tasks), [{selections: []}, {selections: []}]);
  assert.equal(calls, 2);
  await specialists.runParallelBatch(tasks);
  assert.equal(calls, 2);
});

test('coordinator continuation preserves provider reasoning solely in ephemeral messages', async () => {
  const privateReasoning = 'Private provider continuation material';
  const records = [], requests = [];
  const transport = createV2Transport({selection, onCall: record => records.push(record), modelClient: {
    async chat(messages) {
      requests.push(messages);
      return {content: '', reasoningContent: privateReasoning, toolCalls: [{name:'read_source_clauses', arguments:'{}'}], finishReason:'tool_calls'};
    },
  }});
  const tools = [{type:'function', function:{name:'read_source_clauses'}}];
  const result = await transport.chat('coordinator', message, tools);
  assert.equal(result.reasoningContent, privateReasoning);
  assert.doesNotMatch(JSON.stringify(result), /Private provider continuation material/);
  const replay = [...message, {role:'assistant', content:'', reasoning_content:result.reasoningContent, tool_calls:[{id:'call_1'}]},
    {role:'tool', tool_call_id:'call_1', content:'{}'}];
  await transport.chat('coordinator', replay, tools);
  assert.equal(requests[1][1].reasoning_content, privateReasoning);
  assert.equal(records[1].response.originalReasoningChars, privateReasoning.length);
  assert.deepEqual(records[1].request.reasoningContinuations, [{messageIndex:1, chars:privateReasoning.length,
    sha256:(await import('node:crypto')).createHash('sha256').update(privateReasoning).digest('hex')}]);
  assert.ok(records[1].retainedRequestHash);
  assert.doesNotMatch(JSON.stringify(records), /Private provider continuation material|reasoning_content/);
});

function modelingAssignments() {
  const {collectionDeclarations: legacy, collectionUnit: unit} = modelingPromptExamples();
  const [plan] = legacy.units;
  const declarations = {...legacy, units: [{id: plan.id, actionIds: plan.actionIds, queryIds: plan.queryIds, dependsOn: [], clauseIds: []}],
    propertyUnits: [{id: 'property.case', invariantIds: plan.invariantIds, scenarioIds: plan.scenarioIds, clauseIds: []}]};
  const declarationsHash = canonicalHash(declarations);
  const domain = {...unit, declarationsHash, scenarios: [], invariants: [],
    nodes: unit.nodes.filter(node => node.id !== 'one' && !node.id.startsWith('identity.'))};
  const property = {...unit, unitId: 'property.case', declarationsHash, actions: [], queries: [],
    nodes: unit.nodes.filter(node => ['rows', 'one', 'empty'].includes(node.id) || node.id.startsWith('identity.'))};
  const evidence = {sources: legacy.draft.sources, clauses: [], interactionContext: []};
  const actionSignatures = domain.actions.map(({id, entityId, inputFields, allowedRoles}) => ({id, entityId, inputFields, allowedRoles}));
  const propertyPacket = {evidence, unitId: property.unitId, declarationsHash, plan: declarations.propertyUnits[0],
    entities: declarations.draft.entities, roles: declarations.draft.roles, actionSignatures, obligations: []};
  return {domain, property, domainPacket: {evidence, declarations, unitId: domain.unitId}, propertyPacket};
}

const unitRepairDiagnostics = [{code: 'MISSING_REVIEW_GUARD', message: 'Require current evidence.', check: 'semantic-audit'}];

test('semantic unit proposals preserve the exact accepted Domain and Property outputs in specialist prompts', () => {
  const {domain, domainPacket, property, propertyPacket} = modelingAssignments();
  for (const [role, packet, unitProposal] of [['domain.unit', domainPacket, domain], ['property.unit', propertyPacket, property]]) {
    const repairPacket = {...packet, unitProposal, repairDiagnostics: unitRepairDiagnostics};
    const [system, user] = buildV2SpecialistPrompt(role, repairPacket);
    assert.deepEqual(JSON.parse(user.content).unitProposal, unitProposal);
    assert.match(system.content, /unitProposal.*repairDiagnostics.*unrelated.*protected/);
  }
});

test('a prior Property proposal may use an earlier action signature while the replacement must use the current signature', () => {
  const {property, propertyPacket} = modelingAssignments();
  const actionId = property.scenarios[0].steps[0].actionId;
  const inputField = {id: 'input.currentBasis', type: 'text'};
  const actionSignatures = propertyPacket.actionSignatures.map(signature => signature.id === actionId
    ? {...signature, inputFields: [...signature.inputFields, inputField]} : signature);
  const packet = {...propertyPacket, actionSignatures, unitProposal: property, repairDiagnostics: unitRepairDiagnostics};
  assert.deepEqual(validateV2SpecialistPacket('property.unit', packet).unitProposal, property);
  assert.throws(() => validateV2SpecialistResult('property.unit', property, packet),
    {code: 'WORKFLOW_V2_RESULT_INVALID', diagnostics: [{code: 'WORKFLOW_V2_RESULT_INVALID',
      path: '/scenarios/0/steps/0/input', message: 'Scenario inputs must match IDs and types of the supplied action signature.'}]});
  const repaired = {...property, scenarios: property.scenarios.map(scenario => ({...scenario, steps: scenario.steps.map(step =>
    step.actionId === actionId ? {...step, input: {...step.input, [inputField.id]: 'revision.2'}} : step)}))};
  assert.deepEqual(validateV2SpecialistResult('property.unit', repaired, packet), repaired);
  assert.throws(() => validateV2SpecialistResult('property.unit', repaired, {...packet, scenarioBaseline: property.scenarios}),
    {code: 'MODELING_EXPECTATION_PRESERVATION_REQUIRED'});
});

test('unit requests distinguish native structural, verifier and audit repairs from initial modeling', async () => {
  const {domain, domainPacket, property, propertyPacket} = modelingAssignments();
  const counterexample = {id: 'trace.constraint', kind: 'trajectory', culpritUnitIds: [property.unitId],
    touchedActionIds: [propertyPacket.actionSignatures[0].id], violatedObjectId: property.scenarios[0].steps[0].id,
    violatedConstraintIds: [property.invariants[0].id], steps: [], expected: {status: 'allowed'},
    actual: {status: 'denied', reasonCodes: ['CONSTRAINT_VIOLATION']}, diagnostics: []};
  const domainRepairContext = {counterexample: {...counterexample, culpritUnitIds: [domain.unitId]}, units: [domain],
    actions: domain.actions, queries: domain.queries, invariants: [], scenarios: [], obligations: [], evidence: domainPacket.evidence};
  const propertyRepairContext = {counterexample, invariants: property.invariants, nodes: property.nodes, evidence: propertyPacket.evidence};
  const nativeDiagnostics = [{code: 'WORKFLOW_MODELING_FLAT_INVALID', message: 'Use a declared guard node.', path: '/actions/0/guard'}];
  const protectedPacket = {...propertyPacket, scenarioBaseline: property.scenarios};
  const assignments = [
    ['domain.unit', {...domainPacket, repairDiagnostics: []}, 'low'],
    ['property.unit', protectedPacket, 'low'],
    ['domain.unit', {...domainPacket, repairDiagnostics: nativeDiagnostics}, 'high'],
    ['domain.unit', {...domainPacket, repairContext: domainRepairContext}, 'high'],
    ['domain.unit', {...domainPacket, repairDiagnostics: unitRepairDiagnostics, unitProposal: domain}, 'high'],
    ['property.unit', {...protectedPacket, repairContext: propertyRepairContext}, 'high'],
    ['property.unit', {...protectedPacket, repairDiagnostics: unitRepairDiagnostics, unitProposal: property}, 'high'],
  ];
  const calls = [];
  const specialists = createV2Specialists({selection: workingModels, modelClient: {registry: deepseekRegistry,
    async chat(messages, tools, options) {
      const packet = JSON.parse(messages[1].content);
      calls.push({packet, effort: options.reasoningEffort, tools});
      return modelResult(packet.unitId === domain.unitId ? domain : property);
    }}});
  for (const [role, packet, effort] of assignments) {
    assert.deepEqual(await specialists.runSingle(role, packet), role === 'domain.unit' ? domain : property);
    assert.deepEqual(calls.at(-1), {packet: validateV2SpecialistPacket(role, packet), effort, tools: []});
  }
});

test('unit structural repairs step up once and retry provider truncation at low effort', async t => {
  const {domain, domainPacket, property, propertyPacket} = modelingAssignments();
  const invalidDomain = structuredClone(domain);
  invalidDomain.actions[0].guard = 'undeclared.node';
  const invalidProperty = structuredClone(property);
  invalidProperty.invariants[0].condition = 'undeclared.node';
  const protectedPacket = {...propertyPacket, scenarioBaseline: property.scenarios};
  for (const [role, packet, invalid, repaired, firstEffort] of [
    ['domain.unit', domainPacket, invalidDomain, domain, 'low'],
    ['property.unit', protectedPacket, invalidProperty, property, 'low'],
    ['property.unit', {...protectedPacket, repairDiagnostics: unitRepairDiagnostics, unitProposal: property}, invalidProperty, property, 'high'],
  ]) {
    await t.test(`${role}, initial effort ${firstEffort}`, async () => {
      const calls = [], records = [];
      const specialists = createV2Specialists({selection: workingModels, limits: {maxCalls: 4},
        onCall: record => records.push(record), modelClient: {registry: deepseekRegistry, async chat(messages, tools, options) {
          calls.push({messages, tools, effort: options.reasoningEffort});
          if (calls.length === 1) return modelResult(invalid);
          if (calls.length === 2) return {...response, content: '{', finishReason: 'length'};
          return modelResult(repaired);
        }}});
      assert.deepEqual(await specialists.runSingle(role, packet, {reserveCalls: 1}), repaired);
      assert.deepEqual(calls.map(({effort}) => effort), [firstEffort, 'high', 'low']);
      assert.deepEqual(calls[1].messages, calls[2].messages);
      const retry = JSON.parse(calls[1].messages[1].content);
      assert.deepEqual(retry.packet, JSON.parse(calls[0].messages[1].content));
      assert.equal(retry.localRepair.failedAnswer, JSON.stringify(invalid));
      assert.deepEqual(retry.localRepair.diagnostics, records[0].error.diagnostics);
      assert.ok(calls.every(({tools}) => tools.length === 0));
      assert.equal(specialists.snapshot().remainingCalls, 1);
    });
  }
});

test('unit proposals require diagnostics and exact unit identity and native ownership', () => {
  const {domain, domainPacket, property, propertyPacket} = modelingAssignments();
  for (const [role, packet, unitProposal, section] of [['domain.unit', domainPacket, domain, 'actions'],
    ['property.unit', propertyPacket, property, 'scenarios']]) {
    const assigned = {...packet, unitProposal, repairDiagnostics: unitRepairDiagnostics};
    for (const ungrounded of [{...packet, unitProposal}, {...assigned, repairDiagnostics: []}]) {
      assert.throws(() => validateV2SpecialistPacket(role, ungrounded), {code: 'WORKFLOW_V2_PACKET_INVALID'});
    }
    for (const invalid of [null, {...unitProposal, unitId: 'unit.other'}, {...unitProposal, declarationsHash: 'd'.repeat(64)},
      {...unitProposal, [section]: []}, {...unitProposal, [section]: [...unitProposal[section], {...unitProposal[section][0], id: 'object.foreign'}]},
      {...unitProposal, [section]: [...unitProposal[section], unitProposal[section][0]]},
      {...unitProposal, nodes: [...unitProposal.nodes, {id: 'stray.node', op: 'literal', type: 'bool', value: true}]}]) {
      assert.throws(() => validateV2SpecialistPacket(role, {...assigned, unitProposal: invalid}),
        error => error.code === 'WORKFLOW_V2_PACKET_INVALID' && error.diagnostics[0].path.startsWith('/unitProposal'));
    }
  }
});

test('property accepts owned Schema interpretations and an exact isolated native invariant repair', () => {
  const {property, propertyPacket}=modelingAssignments();
  const invariant=property.invariants[0];
  const counterexample={id:'trace.constraint',kind:'trajectory',culpritUnitIds:[property.unitId],
    touchedActionIds:[propertyPacket.actionSignatures[0].id],violatedObjectId:property.scenarios[0].steps[0].id,
    violatedConstraintIds:[invariant.id],steps:[],expected:{status:'allowed'},actual:{status:'denied',reasonCodes:['CONSTRAINT_VIOLATION']},diagnostics:[]};
  const declarationContext={notes:['Stored device classification: iPhone.'],
    clauseInterpretations:[{interpretation:'Use the exact stored literal iPhone.',objectRefs:[invariant.id]}]};
  const repairContext={counterexample,invariants:[invariant],nodes:property.nodes,evidence:propertyPacket.evidence};
  const packet={...propertyPacket,declarationContext,repairContext,scenarioBaseline:property.scenarios};
  assert.deepEqual(validateV2SpecialistPacket('property.unit',packet),packet);
  const [system,user]=buildV2SpecialistPrompt('property.unit',packet);
  assert.deepEqual(JSON.parse(user.content).declarationContext,declarationContext);
  assert.deepEqual(JSON.parse(user.content).repairContext,repairContext);
  assert.deepEqual(JSON.parse(user.content).scenarioBaseline,property.scenarios);
  assert.match(system.content,/exact stored literal/i);
  assert.match(system.content,/without weakening/i);
});

test('property metadata uses native Unicode code-point limits', () => {
  const {property, propertyPacket} = modelingAssignments();
  const symbol = String.fromCodePoint(0x1f9fe);
  const note = `Stored class: ${symbol.repeat(486)}`;
  const interpretation = symbol.repeat(MAX_CLAUSE_INTERPRETATION_LENGTH);
  assert.equal([...note].length, 500);
  const declarationContext = {notes: [note], clauseInterpretations: [{interpretation,
    objectRefs: [property.invariants[0].id]}]};
  const packet = {...propertyPacket, declarationContext};
  assert.deepEqual(validateV2SpecialistPacket('property.unit', packet), packet);
  assert.throws(() => validateV2SpecialistPacket('property.unit', {...packet,
    declarationContext: {...declarationContext, notes: [note + symbol]}}), {code: 'WORKFLOW_V2_PACKET_INVALID'});
});

test('property rejects foreign Schema interpretations and nonowned or executable repair details', () => {
  const {property,propertyPacket}=modelingAssignments();
  const invariant=property.invariants[0];
  const declarationContext={notes:['Stored device classification: iPhone.'],
    clauseInterpretations:[{interpretation:'Use the exact stored literal iPhone.',objectRefs:[invariant.id]}]};
  const counterexample={id:'trace.constraint',kind:'trajectory',culpritUnitIds:[property.unitId],touchedActionIds:[],
    violatedObjectId:invariant.id,violatedConstraintIds:[invariant.id],steps:[],expected:null,actual:null,diagnostics:[]};
  const repairContext={counterexample,invariants:[invariant],nodes:property.nodes,evidence:propertyPacket.evidence};
  for(const context of [
    {...declarationContext,notes:Array(9).fill('Stored device classification: iPhone.')},
    {...declarationContext,notes:['x'.repeat(501)]},
    {...declarationContext,clauseInterpretations:[{interpretation:'x'.repeat(MAX_CLAUSE_INTERPRETATION_LENGTH+1),objectRefs:[invariant.id]}]},
    {...declarationContext,clauseInterpretations:[{interpretation:'Foreign.',objectRefs:[propertyPacket.actionSignatures[0].id]}]},
    {...declarationContext,actions:[]},
  ]) assert.throws(()=>validateV2SpecialistPacket('property.unit',{...propertyPacket,declarationContext:context}),{code:'WORKFLOW_V2_PACKET_INVALID'});
  for(const context of [
    {...repairContext,actions:[]}, {...repairContext,queries:[]}, {...repairContext,units:[]},
    {...repairContext,counterexample:{...counterexample,actions:[]}},
    {...repairContext,counterexample:{...counterexample,actual:{status:'denied',actions:[]}}},
    {...repairContext,counterexample:{...counterexample,steps:[{id:'step.foreign',status:'denied',effects:[]}]}},
    {...repairContext,counterexample:{...counterexample,violatedConstraintIds:['invariant.foreign']}},
    {...repairContext,invariants:[{...invariant,id:'invariant.foreign'}]},
    {...repairContext,invariants:[{...invariant,guard:'empty'}]},
    {...repairContext,invariants:[{...invariant,text:{actions:[]}}]},
    {...repairContext,nodes:[...property.nodes,{id:'foreign',op:'literal',type:'bool',value:true}]},
    {...repairContext,nodes:property.nodes.map(node=>node.id===invariant.condition?{...node,guard:{literal:true}}:node)},
  ]) assert.throws(()=>validateV2SpecialistPacket('property.unit',{...propertyPacket,repairContext:context}),{code:'WORKFLOW_V2_PACKET_INVALID'});
});

// Pro continues to exercise the adaptive four-tier policy. Flash has its own project-level policy below.
const workingModels={provider:'deepseek-official',model:'deepseek-v4-pro',reasoningEffort:'high'};
const deepseekRegistry={providers:[{id:'deepseek-official',configured:true,
  models:[{id:workingModels.model,reasoning:{efforts:['off','low','high','max']}}]}]};
const modelResult=value=>({...response,content:JSON.stringify(value)});

const auditSource = {id: 'source.review', kind: 'user_stated', text: 'Review the inspection.'};
const auditPacket = {evidence: {sources: [auditSource], clauses: [{sourceId: auditSource.id, start: 0, end: auditSource.text.length}]},
  obligations: [{id: 'obligation.review', kind: 'behavior', actors: [], summary: auditSource.text, constraint: auditSource.text,
    clauseIds: ['clause.source.review.0.22'], sourceQuote: auditSource.text}],
  compactSpecView: {}, executableSpec: {actions: [], queries: []}, verification: {ok: true}};
const passedAudit = {ok: true, findings: [], suggestions: []};

test('semantic audit allows only neutral RDL scaffolding and still requires concrete source-grounded findings', () => {
  const [system, user] = buildV2SpecialistPrompt('semantic.auditor', auditPacket);
  assert.match(system.content, /minimal RDL structural scaffolding.*compile and execute/i);
  assert.match(system.content, /sourced business outcomes when the deciding fact is known.*native data-unavailable behavior with no state change/i);
  assert.match(system.content, /unevaluated condition.*authorized way to obtain the fact/i);
  assert.match(system.content, /evaluated only\(\).*CARDINALITY_MISMATCH.*guard.*blocked with DATA_UNAVAILABLE.*before any effect/i);
  assert.match(system.content, /determinate false guard.*GUARD_DENIED.*allowed with no required write is neither/i);
  assert.match(system.content, /permitted repeat registration.*evaluable balance.*does not justify duplicate-key denial/i);
  assert.match(system.content, /number of participants.*preserve that count as distinct identities.*within the relationship scope/i);
  assert.match(system.content, /supplied current balance.*absolute recorded value.*relative adjustment only when the source specifies a change/i);
  assert.match(system.content, /typed entity or key fields.*empty initial collections/i);
  assert.match(system.content, /pending.*only when the source expressly states or directly implies/i);
  assert.match(system.content, /invented business policy.*extra approval threshold.*unrequested workflow stage.*incorrect role permission.*missing user-stated rule, error or status.*ungrounded constraint/i);
  assert.match(system.content, /owning action, query, invariant or scenario/i);
  assert.match(system.content, /each distinct mismatch once.*concrete.*exact supplied source/i);
  assert.match(system.content, /Only verbatim evidence is source authority/);
  assert.deepEqual(JSON.parse(user.content).evidence.sources, [auditSource]);
});

test('an independent audit retries malformed suggestion objects without reusing the failed audit', async () => {
  const finding = {code: 'MISSING_REVIEW', message: 'The independent human review is missing.',
    objectIds: [], obligationId: 'obligation.review', sourceQuote: auditSource.text};
  const malformed = {ok: false, findings: [finding], suggestions: [{message: 'Add an independent review.'}]};
  const rejected = {...malformed, suggestions: []};
  assert.throws(() => validateV2SpecialistResult('semantic.auditor', malformed, auditPacket),
    {code: 'WORKFLOW_V2_RESULT_INVALID'});
  for (const corrected of [rejected, malformed]) {
    const requests = [];
    const specialists = createV2Specialists({selection, limits: {maxCalls: 3}, modelClient: {
      async chat(messages, tools) {
        requests.push(structuredClone(messages));
        assert.deepEqual(tools, []);
        return modelResult(requests.length === 1 ? malformed : corrected);
      },
    }});
    const result = specialists.runSingle('semantic.auditor', auditPacket);
    if (corrected === rejected) assert.deepEqual(await result, rejected);
    else await assert.rejects(result, {code: 'WORKFLOW_AUDIT_RESPONSE_INVALID'});
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].slice(1), requests[0].slice(1));
    assert.match(requests[1][0].content, /suggestions.*array of (?:English )?strings/i);
    assert.doesNotMatch(requests[1][0].content, /Add an independent review/);
  }
});

test('semantic audit delivers and preserves optional repair scopes including a missing capability without an object', async () => {
  const packet = {...auditPacket, executableSpec: {actions: [{id: 'action.review'}], queries: []}};
  const finding = {code: 'REVIEW_MISSING', message: 'The review requirement is missing.',
    obligationId: 'obligation.review', sourceQuote: auditSource.text};
  const audit = {ok: false, findings: [
    {...finding, objectIds: [], repairScope: 'schema'},
    {...finding, objectIds: ['action.review'], repairScope: 'unit'},
    {...finding, objectIds: ['action.review']},
  ], suggestions: []};
  const specialists = createV2Specialists({selection, modelClient: {async chat() {return modelResult(audit);}}});
  assert.deepEqual(await specialists.runSingle('semantic.auditor', packet), audit);
});

test('semantic audit repair scope preserves the source quote and assigned ID checks', () => {
  const finding = {code: 'REVIEW_MISSING', message: 'The review requirement is missing.', objectIds: [],
    obligationId: 'obligation.review', sourceQuote: auditSource.text, repairScope: 'schema'};
  for (const invalid of [
    {...finding, repairScope: 'coordinator'},
    {...finding, repairScope: null},
    {...finding, sourceQuote: 'review the inspection.'},
    {...finding, objectIds: ['action.outside']},
    {...finding, obligationId: 'obligation.outside'},
  ]) {
    assert.throws(() => validateV2SpecialistResult('semantic.auditor',
      {ok: false, findings: [invalid], suggestions: []}, auditPacket), {code: 'WORKFLOW_V2_RESULT_INVALID'});
  }
});

test('oversized audit prompts share exact native values while keeping full evidence and result validation', async () => {
  const condition = {op: 'all', args: Array.from({length: 40}, (_, index) => ({op: 'compare', operator: 'eq',
    left: {op: 'field', id: 'field.inspection.caseKey'},
    right: {op: 'literal', valueType: {kind: 'text'}, value: `Case-${index}-${'X'.repeat(270)}`}}))};
  const packet = {...auditPacket, executableSpec: {actions: Array.from({length: 10}, (_, index) => ({
    id: `action.review.${index}`, guard: condition})), queries: [{id: 'query.review', condition}]},
    properties: {scenarios: [{id: 'scenario.review', steps: [{id: 'step.review', input: {metadata: {$auditRef: 4}}}]}]}};
  const maxPacketChars = 160000;
  const original = JSON.parse(buildV2SpecialistPrompt('semantic.auditor', packet, {maxPacketChars: 240000})[1].content);
  assert.ok(JSON.stringify(original).length > maxPacketChars);
  const finding = {code: 'MISSING_REVIEW', message: 'Review is missing.', objectIds: ['field.inspection.caseKey', 'step.review'],
    obligationId: 'obligation.review', sourceQuote: auditSource.text};
  let calls = 0;
  let output = finding;
  const modelClient = {chat(messages) {
    calls++;
    const text = messages[1].content;
    assert.ok(text.length <= maxPacketChars);
    assert.match(messages[0].content, /\$auditRef/);
    const {auditDefinitions, ...delivered} = JSON.parse(text);
    assert.ok(auditDefinitions.length > 0);
    assert.deepEqual(delivered.evidence, original.evidence);
    assert.deepEqual(delivered.obligations, original.obligations);
    function expand(value) {
      if (Array.isArray(value)) return value.map(expand);
      if (!value || typeof value !== 'object') return value;
      if (Object.keys(value).length === 1 && Object.hasOwn(value, '$auditRef')) {
        assert.ok(Number.isInteger(value.$auditRef) && Object.hasOwn(auditDefinitions, value.$auditRef));
        return auditDefinitions[value.$auditRef];
      }
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expand(item)]));
    }
    for (const key of ['compactSpecView', 'executableSpec', 'properties']) delivered[key] = expand(delivered[key]);
    assert.deepEqual(delivered, original);
    return modelResult({ok: false, findings: [output], suggestions: []});
  }};
  const specialists = createV2Specialists({modelClient, selection, limits: {maxPacketChars}});
  assert.deepEqual((await specialists.runSingle('semantic.auditor', packet)).findings, [finding]);
  output = {...finding, objectIds: ['auditDefinitions.0']};
  await assert.rejects(specialists.runSingle('semantic.auditor', packet), {code: 'WORKFLOW_V2_RESULT_INVALID'});
  output = {...finding, sourceQuote: 'Review the changed inspection.'};
  await assert.rejects(specialists.runSingle('semantic.auditor', packet), {code: 'WORKFLOW_V2_RESULT_INVALID'});
  assert.equal(calls, 3);
});

test('oversized audits share repeated native collection element types without losing any evidence', async () => {
  const elementType = {kind: 'record', fields: Array.from({length: 24}, (_, index) => ({
    id: `field.evidence.${index}`, valueType: {kind: 'text'}, nullable: false, nonEmpty: false,
  }))};
  const packet = {...auditPacket, executableSpec: {actions: Array.from({length: 12}, (_, index) => ({
    id: `action.capture.${index}`, inputFields: [{id: `input.capture.${index}`,
      valueType: {kind: 'list', elementType, maxCount: index + 1}}],
  })), queries: []}, properties: {scenarios: [{id: 'scenario.capture', steps: [
    {id: 'step.capture', input: {metadata: {$auditRef: 0}}},
  ]}]}};
  const original = buildV2SpecialistPrompt('semantic.auditor', packet)[1].content;
  const limits = {maxPacketChars: 10000, maxRequestChars: 15000};
  assert.ok(original.length > limits.maxPacketChars);
  const finding = {code: 'MISSING_CAPTURE', message: 'The evidence needs review.', objectIds: ['action.capture.0'],
    obligationId: 'obligation.review', sourceQuote: auditSource.text};
  const audit = {ok: false, findings: [finding], suggestions: []};
  const receipts = [], assignments = [];
  const store = {readCalls: () => [], appendCall: record => receipts.push(record),
    async run(_requestId, _stage, input, execute) { assignments.push(input); return execute(); }};
  const modelClient = {chat(messages) {
    const {auditDefinitions, ...delivered} = JSON.parse(messages[1].content);
    assert.deepEqual(auditDefinitions.filter(value => value?.kind === 'record'), [elementType]);
    function expand(value) {
      if (Array.isArray(value)) return value.map(expand);
      if (!value || typeof value !== 'object') return value;
      if (Object.keys(value).length === 1 && Object.hasOwn(value, '$auditRef')) {
        assert.ok(Object.hasOwn(auditDefinitions, value.$auditRef));
        return auditDefinitions[value.$auditRef];
      }
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expand(item)]));
    }
    for (const key of ['compactSpecView', 'executableSpec', 'properties']) delivered[key] = expand(delivered[key]);
    assert.equal(JSON.stringify(delivered), original);
    return modelResult(audit);
  }};
  const specialists = createV2Specialists({modelClient, selection, limits, store});
  assert.deepEqual(await specialists.runSingle('semantic.auditor', packet), audit);
  const [receipt] = receipts;
  assert.equal(receipts.length, 1);
  assert.ok(receipt.request.messages[1].content.length <= limits.maxPacketChars);
  assert.ok(receipt.requestChars <= limits.maxRequestChars);
  assert.deepEqual(receipt.quoteMatches[0].matches, [{sourceId: auditSource.id, start: 0, end: auditSource.text.length}]);
  assert.deepEqual(assignments.map(({packet}) => packet), [validateV2SpecialistPacket('semantic.auditor', packet)]);
  assert.equal(assignments[0].promptHash, canonicalHash(receipt.request.messages));
});

test('audit budgeting can also share repeated native draft expressions when ordinary packing does not fit', async () => {
  const expression = {compare: ['eq', {get: ['row', 'key']},
    {literal: {type: 'text', value: 'same native constraint '.repeat(120)}}]};
  const packet = {...auditPacket, properties: {invariants: Array.from({length: 12}, (_, index) => ({
    id: `invariant.review.${index}`, condition: expression,
  }))}};
  const raw = buildV2SpecialistPrompt('semantic.auditor', packet);
  assert.ok(raw[1].content.length > 10000);
  let callbacks = 0;
  const modelClient = {chat(messages) {
    callbacks++;
    const {auditDefinitions, ...delivered} = JSON.parse(messages[1].content);
    assert.deepEqual(auditDefinitions, [expression]);
    for (const invariant of delivered.properties.invariants) {
      assert.deepEqual(invariant.condition, {$auditRef: 0});
      invariant.condition = auditDefinitions[0];
    }
    assert.equal(JSON.stringify(delivered), raw[1].content);
    return modelResult(passedAudit);
  }};
  const specialists = createV2Specialists({modelClient, selection, limits: {maxPacketChars: 10000}});
  assert.deepEqual(await specialists.runSingle('semantic.auditor', packet), passedAudit);
  assert.equal(callbacks, 1);
});

test('semantic audit still rejects an oversized packet when sharing exact values cannot meet the budget', async () => {
  const packet = {...auditPacket, properties: {scenarios: [{id: 'scenario.review', description: 'X'.repeat(180000)}]}};
  let calls = 0;
  const modelClient = {chat() {calls++; return modelResult(passedAudit);}};
  const specialists = createV2Specialists({modelClient, selection});
  await assert.rejects(specialists.runSingle('semantic.auditor', packet), {code: 'WORKFLOW_PACKET_BUDGET_EXCEEDED'});
  assert.equal(calls, 0);
});

test('audit compaction counts only references visible after enclosing values are shared', async () => {
  const literals = Array.from({length: 12}, (_, index) => ({op: 'literal', valueType: {kind: 'text'},
    value: `Value ${index}: ${'X'.repeat(150)}`}));
  const parent = {op: 'all', args: literals};
  const packet = {...auditPacket, executableSpec: {actions: [
    {id: 'action.parent.1', guard: parent}, {id: 'action.parent.2', guard: parent},
    ...literals.map((guard, index) => ({id: `action.child.${index}`, guard})),
  ], queries: []}, compactSpecView: {marker: {$auditRef: 1}}};
  const raw = JSON.parse(buildV2SpecialistPrompt('semantic.auditor', packet)[1].content);
  const expected = {...raw, executableSpec: {...raw.executableSpec, actions: raw.executableSpec.actions.map((action, index) =>
    index < 2 ? {...action, guard: {$auditRef: 0}} : action)}, auditDefinitions: [parent, {$auditRef: 1}]};
  const maxPacketChars = JSON.stringify(expected).length;
  let calls = 0;
  const modelClient = {chat(messages) {
    calls++;
    assert.deepEqual(JSON.parse(messages[1].content), expected);
    return modelResult(passedAudit);
  }};
  const specialists = createV2Specialists({modelClient, selection, limits: {maxPacketChars}});
  assert.deepEqual(await specialists.runSingle('semantic.auditor', packet), passedAudit);
  assert.equal(calls, 1);
});

test('audit compaction can also satisfy the exact request budget when the user message already fits', async () => {
  const guard = {op: 'literal', valueType: {kind: 'text'}, value: String.fromCharCode(92).repeat(7600)};
  const packet = {...auditPacket, executableSpec: {actions: Array.from({length: 10}, (_, index) => ({
    id: `action.review.${index}`, guard})), queries: []}};
  const raw = buildV2SpecialistPrompt('semantic.auditor', packet);
  assert.ok(raw[1].content.length < 160000);
  assert.ok(JSON.stringify(raw).length > 240000);
  let calls = 0;
  const modelClient = {chat(messages, tools, options) {
    calls++;
    const requestChars = JSON.stringify({messages, tools, options}).length;
    assert.ok(requestChars <= 240000);
    assert.deepEqual(JSON.parse(messages[1].content).auditDefinitions, [guard]);
    return modelResult(passedAudit);
  }};
  const specialists = createV2Specialists({modelClient, selection});
  assert.deepEqual(await specialists.runSingle('semantic.auditor', packet), passedAudit);
  assert.equal(calls, 1);
});

test('schema bounds initial low output and retains a single fallback with identical authority after an output failure', async () => {
  const calls = [], records = [];
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native, units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [],
    dependsOn: [], clauseIds: []}], propertyUnits: []};
  const {evidence, obligations} = auditPacket;
  const packet = {evidence, obligations};
  const truncated = {...response, content: '{"discarded":', finishReason: 'length'};
  const overflow = {...response, content: '{"discarded":true}', reasoningContent: 'x'.repeat(160001)};
  for (const [failure, code] of [[truncated, 'WORKFLOW_RESPONSE_TRUNCATED'], [overflow, 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED']]) {
    calls.length = 0;
    records.length = 0;
    const specialists = createV2Specialists({selection: workingModels, onCall: record => records.push(record),
      modelClient: {registry: deepseekRegistry, async chat(messages, tools, options) {
        calls.push({messages, tools, options});
        return calls.length === 1 ? failure : modelResult(declarations);
      }}});
    assert.deepEqual(await specialists.runSingle('domain.schema', packet), declarations);
    assert.deepEqual(calls.map(({options}) => options.reasoningEffort), ['low', 'off']);
    assert.deepEqual(calls.map(({options}) => options.maxTokens), [32000, 32000]);
    assert.deepEqual(calls[0].messages, calls[1].messages);
    assert.deepEqual(calls[0].messages, buildV2SpecialistPrompt('domain.schema', packet));
    assert.deepEqual(calls.map(({tools}) => tools), [[], []]);
    assert.deepEqual(records.map(record => record.error?.code ?? null), [code, null]);
  }
});

test('a fresh high-tier truncation downgrades later configured-high specialist calls in the same run', async () => {
  const calls = [];
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native, units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [],
    dependsOn: [], clauseIds: []}], propertyUnits: []};
  const {domain, domainPacket} = modelingAssignments();
  const {evidence, obligations} = auditPacket;
  const modelClient = {registry: deepseekRegistry, async chat(messages, tools, options) {
    calls.push(options.reasoningEffort);
    if (calls.length === 1) return {...response, content: '{"discarded":', finishReason: 'length'};
    return modelResult(calls.length === 2 ? declarations : domain);
  }};
  const specialists = createV2Specialists({modelClient, selection: workingModels});
  assert.deepEqual(await specialists.runSingle('domain.schema', {evidence, obligations}, {reasoningEffort: 'high'}), declarations);
  const repairPacket = {...domainPacket, repairDiagnostics: unitRepairDiagnostics, unitProposal: domain};
  assert.deepEqual(await specialists.runSingle('domain.unit', repairPacket), domain);
  assert.deepEqual(calls, ['high', 'low', 'low']);
  const noTruncation = [];
  const stable = createV2Specialists({selection: workingModels, modelClient: {registry: deepseekRegistry,
    async chat(messages, tools, options) { noTruncation.push(options.reasoningEffort); return modelResult(domain); }}});
  assert.deepEqual(await stable.runSingle('domain.unit', repairPacket), domain);
  assert.deepEqual(noTruncation, ['high']);
});

test('Schema stays low on a four-tier model with or without server-bound repair diagnostics', async () => {
  const calls = [];
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native, units: [{id: 'unit.action', actionIds: ['action.review.complete'], queryIds: [],
    dependsOn: [], clauseIds: []}], propertyUnits: []};
  const {evidence, obligations} = auditPacket;
  const packet = {evidence, obligations};
  const repairDiagnostics = [{code: 'DRAFT_REFERENCE_UNKNOWN', message: 'Declare the required revision reference.'}];
  const repairedPacket = {...packet, repairDiagnostics};
  const modelClient = {registry: deepseekRegistry, async chat(messages, tools, options) {
    calls.push({effort: options.reasoningEffort, payload: JSON.parse(messages[1].content), tools});
    return modelResult(declarations);
  }};
  const specialists = createV2Specialists({modelClient, selection: workingModels});
  await specialists.runSingle('domain.schema', packet);
  await specialists.runSingle('domain.schema', repairedPacket);
  await specialists.runSingle('domain.schema', repairedPacket, {schemaRepair: true});
  await specialists.runSingle('domain.schema', packet, {schemaRepair: true});
  const unsupported = createV2Specialists({modelClient: {...modelClient, registry: undefined}, selection: workingModels});
  await unsupported.runSingle('domain.schema', repairedPacket, {schemaRepair: true});
  const off = createV2Specialists({modelClient, selection: {...workingModels, reasoningEffort: 'off'}});
  await off.runSingle('domain.schema', repairedPacket, {schemaRepair: true});
  assert.deepEqual(calls.map(({effort}) => effort), ['low', 'low', 'low', 'low', 'high', 'off']);
  assert.deepEqual(calls[1].payload, calls[2].payload);
  assert.deepEqual(calls[2].payload.repairDiagnostics, repairDiagnostics);
  assert.ok(calls.every(({tools}) => tools.length === 0));
});

test('audit retries one fresh output budget failure at registered low effort with the exact full packet', async t => {
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const project = mkdtempSync(join(tmpdir(), 'aisep-v2-audit-budget-'));
  t.after(() => rmSync(project, {recursive: true, force: true}));
  const store = createWorkflowStore(project);
  const calls = [];
  function specialists(limits = {}) {
    return createV2Specialists({selection: workingModels, store, limits, modelClient: {
      registry: deepseekRegistry,
      async chat(messages, tools, options) {
        calls.push({messages, tools, options});
        return options.reasoningEffort === 'high'
          ? {...response, content: '', finishReason: 'length'} : modelResult(passedAudit);
      },
    }});
  }
  const first = specialists();
  assert.deepEqual(await first.runSingle('semantic.auditor', auditPacket, {reasoningEffort: 'high'}), passedAudit);
  assert.deepEqual(await first.runSingle('semantic.auditor', auditPacket, {reasoningEffort: 'high'}), passedAudit);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.options.reasoningEffort), ['high', 'low']);
  assert.deepEqual(calls.map(call => call.options.maxTokens), [25000, 32000]);
  assert.deepEqual(calls[0].messages, calls[1].messages);
  assert.deepEqual(calls[0].messages, buildV2SpecialistPrompt('semantic.auditor', auditPacket));
  assert.deepEqual(calls.map(call => call.tools), [[], []]);
  assert.deepEqual(store.readCalls().map(call => [call.id, call.error?.code ?? null]),
    [[1, 'WORKFLOW_RESPONSE_TRUNCATED'], [2, null]]);
  const cached = store.readCompletedOperations('specialist.semantic.auditor');
  assert.equal(cached.length, 1);
  assert.deepEqual(cached[0].input.auditOutput, {maxTokens: 25000, maxResponseChars: 160000, maxReasoningChars: 160000,
    retryReasoningEffort: 'low', truncatedRetryMaxTokens: 32000});
  assert.deepEqual(await specialists({maxTokens: 28000}).runSingle('semantic.auditor', auditPacket, {reasoningEffort: 'high'}), passedAudit);
  assert.deepEqual(calls.slice(2).map(call => call.options.maxTokens), [25000, 28000]);
  assert.deepEqual(await specialists({maxTokens: 24000}).runSingle('semantic.auditor', auditPacket, {reasoningEffort: 'high'}), passedAudit);
  assert.deepEqual(calls.slice(4).map(call => call.options.maxTokens), [24000, 24000]);
  assert.deepEqual(await specialists({maxReasoningChars: 150000}).runSingle('semantic.auditor', auditPacket, {reasoningEffort: 'high'}), passedAudit);
  assert.deepEqual(calls.slice(6).map(call => call.options.maxTokens), [25000, 32000]);
});

test('audit retry after a character overflow retains the original completion limit and rechecks the character guard', async () => {
  const caps = [];
  const specialists = createV2Specialists({selection: workingModels, modelClient: {
    registry: deepseekRegistry,
    async chat(_messages, _tools, options) {
      caps.push(options.maxTokens);
      return {...modelResult(passedAudit), reasoningContent: 'x'.repeat(160001)};
    },
  }});
  await assert.rejects(specialists.runSingle('semantic.auditor', auditPacket, {reasoningEffort: 'high'}), {code: 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED'});
  assert.deepEqual(caps, [25000, 25000]);
});

test('audit bounds retries and excludes unsupported, reserved, persistence, provider and semantic failures', async () => {
  const highOnly = {providers: [{id: workingModels.provider, models: [{id: workingModels.model,
    reasoning: {efforts: ['high']}}]}]};
  const rejected = {ok: false, findings: [{code: 'MISSING_REVIEW', message: 'The review is missing.', objectIds: [],
    obligationId: 'obligation.review', sourceQuote: auditSource.text}], suggestions: []};
  const overflow = () => ({...response, content: '{}', reasoningContent: 'x'.repeat(160001)});
  const length = () => ({...response, content: '{', finishReason: 'length'});
  const cases = [
    {registry: undefined, send: length, code: 'WORKFLOW_RESPONSE_TRUNCATED'},
    {registry: highOnly, send: length, code: 'WORKFLOW_RESPONSE_TRUNCATED'},
    {registry: deepseekRegistry, send: length, code: 'WORKFLOW_RESPONSE_TRUNCATED'},
    {registry: deepseekRegistry, control: {reasoningEffort: 'low'}, send: length, code: 'WORKFLOW_RESPONSE_TRUNCATED'},
    {registry: deepseekRegistry, control: {reasoningEffort: 'high'}, send: overflow, code: 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED', attempts: 2},
    {registry: deepseekRegistry, send: length, limits: {maxCalls: 2}, control: {reserveCalls: 1, reasoningEffort: 'high'}, code: 'WORKFLOW_CALL_BUDGET_EXCEEDED'},
    {registry: deepseekRegistry, send: () => {throw Object.assign(new Error('Provider failure.'), {code: 'WORKFLOW_RESPONSE_TRUNCATED'});}, code: 'WORKFLOW_MODEL_REQUEST_FAILED'},
    {registry: deepseekRegistry, send: length, onCall: () => {throw Object.assign(new Error('Storage failure.'), {code: 'WORKFLOW_RESPONSE_TRUNCATED'});}, code: 'WORKFLOW_RESPONSE_TRUNCATED'},
    {registry: deepseekRegistry, send: () => modelResult(rejected)},
    {registry: deepseekRegistry, send: () => ({...response, content: '{'}), code: 'WORKFLOW_JSON_INVALID'},
  ];
  for (const {registry, send, limits, control, onCall, code, attempts = 1} of cases) {
    let calls = 0;
    const specialists = createV2Specialists({selection: workingModels, limits, onCall,
      modelClient: {registry, async chat() {calls++; return send();}}});
    const result = specialists.runSingle('semantic.auditor', auditPacket, control);
    if (code) await assert.rejects(result, {code});
    else assert.deepEqual(await result, rejected);
    assert.equal(calls, attempts, code ?? 'semantic rejection');
  }
});

test('failed audit retries retain the failure without replaying or caching a result', async t => {
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const project = mkdtempSync(join(tmpdir(), 'aisep-v2-audit-no-replay-'));
  t.after(() => rmSync(project, {recursive: true, force: true}));
  const store = createWorkflowStore(project);
  const specialists = createV2Specialists({selection: workingModels, store, modelClient: {
    registry: deepseekRegistry,
    async chat() {return {...response, content: '{', finishReason: 'length'};},
  }});
  await assert.rejects(specialists.runSingle('semantic.auditor', auditPacket, {reasoningEffort: 'high'}), {code: 'WORKFLOW_RESPONSE_TRUNCATED'});
  await assert.rejects(specialists.runSingle('semantic.auditor', auditPacket, {reasoningEffort: 'high'}), {code: 'WORKFLOW_PREVIOUS_FAILURE'});
  assert.deepEqual(store.readCompletedOperations('specialist.semantic.auditor'), []);
  assert.deepEqual(store.readCalls().map(call => call.selection.reasoningEffort), ['high', 'low']);
});

test('Domain recovers fresh output exhaustion inside its durable assignment without replaying Property', async t => {
  const {domain, domainPacket, property, propertyPacket} = modelingAssignments();
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const cases = [
    {label: 'provider length', code: 'WORKFLOW_RESPONSE_TRUNCATED', failure: {...response, content: '', finishReason: 'length'}},
    {label: 'reasoning overflow', code: 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED',
      failure: {...modelResult(domain), reasoningContent: 'x'.repeat(160001)}},
    {label: 'provider length with reasoning overflow', code: 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED',
      failure: {...response, content: '', finishReason: 'length', reasoningContent: 'x'.repeat(160001)}},
  ];
  for (const {label, code, failure} of cases) {
    await t.test(label, async context => {
      const project = mkdtempSync(join(tmpdir(), 'aisep-v2-domain-output-'));
      context.after(() => rmSync(project, {recursive: true, force: true}));
      const store = createWorkflowStore(project);
      let domainCalls = 0;
      const modelClient = {registry: deepseekRegistry, async chat(messages) {
        const {unitId} = JSON.parse(messages[1].content);
        if (unitId === property.unitId) return modelResult(property);
        assert.equal(unitId, domain.unitId);
        return ++domainCalls === 1 ? failure : modelResult(domain);
      }};
      const tasks = [{role: 'domain.unit', packet: domainPacket, reasoningEffort: 'max'},
        {role: 'property.unit', packet: propertyPacket}];
      const specialists = createV2Specialists({selection: workingModels, store, modelClient});
      assert.deepEqual(await specialists.runParallelBatch(tasks), [domain, property]);
      assert.deepEqual(await specialists.runParallelBatch(tasks), [domain, property]);
      const records = store.readCalls();
      const domainRecords = records.filter(record => record.role === 'domain.unit');
      assert.equal(records.length, 3);
      assert.equal(records.find(record => record.role === 'property.unit').request.options.maxTokens, 65536);
      assert.deepEqual(domainRecords.map(record => record.error?.code ?? null), [code, null]);
      assert.deepEqual(domainRecords.map(record => record.selection.reasoningEffort), ['max', 'low']);
      assert.deepEqual(domainRecords.map(record => record.request.options.maxTokens), [32000, 32000]);
      assert.deepEqual(domainRecords[0].request.messages, domainRecords[1].request.messages);
      assert.ok(domainRecords.every(record => record.selection.provider === workingModels.provider
        && record.selection.model === workingModels.model && record.request.tools.length === 0));
      const [completed] = store.readCompletedOperations('specialist.domain.unit');
      assert.deepEqual(completed.input.domainOutput,
        {maxTokens: 32000, maxResponseChars: 160000, maxReasoningChars: 160000, retryReasoningEffort: 'low'});

      const runWithLimit = maxTokens => createV2Specialists({selection: workingModels, store, modelClient, limits: {maxTokens}})
        .runSingle('domain.unit', domainPacket, {reasoningEffort: 'max'});
      assert.deepEqual(await runWithLimit(60000), domain);
      assert.equal(store.readCalls().length, 3);
      assert.deepEqual(await runWithLimit(31000), domain);
      assert.equal(store.readCalls().length, 4);
      assert.equal(store.readCalls().at(-1).request.options.maxTokens, 31000);
    });
  }
});

test('a failed parallel assignment keeps its completed sibling operation', async t => {
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const project = mkdtempSync(join(tmpdir(), 'aisep-v2-batch-sibling-'));
  t.after(() => rmSync(project, {recursive: true, force: true}));
  const store = createWorkflowStore(project);
  const {domain, domainPacket, property, propertyPacket} = modelingAssignments();
  const failed = structuredClone(domain);
  failed.actions[0].guard = 'unbound.node';
  let propertyCalls = 0;
  const specialists = createV2Specialists({selection: workingModels, store, modelClient: {registry: deepseekRegistry,
    async chat(messages) {
      const packet = JSON.parse(messages[1].content);
      if (packet.unitId === property.unitId) {
        propertyCalls++;
        return modelResult(property);
      }
      return modelResult(failed);
    }}});
  await assert.rejects(specialists.runParallelBatch([{role: 'domain.unit', packet: domainPacket},
    {role: 'property.unit', packet: propertyPacket}]), {code: 'WORKFLOW_MODELING_FLAT_INVALID'});
  assert.equal(propertyCalls, 1);
  assert.equal(store.readCompletedOperations('specialist.property.unit').length, 1);
  assert.deepEqual(await specialists.runSingle('property.unit', propertyPacket), property);
  assert.equal(propertyCalls, 1);
});

test('Domain output recovery honors the registered tier, content allowance and call fences', async t => {
  const {domain, domainPacket} = modelingAssignments();
  const truncated = {...response, content: '{', finishReason: 'length'};
  const aborted = new AbortController();
  let current = true;
  const highAndOff = {providers: [{id: workingModels.provider, models: [{id: workingModels.model,
    reasoning: {efforts: ['high', 'off']}}]}]};
  const cases = [
    {label: 'unregistered low tier', registry: highAndOff, code: 'WORKFLOW_RESPONSE_TRUNCATED'},
    {label: 'already low', control: {reasoningEffort: 'low'}, code: 'WORKFLOW_RESPONSE_TRUNCATED'},
    {label: 'oversized content', failure: {...modelResult(domain), content: 'x'.repeat(160001)}, code: 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED'},
    {label: 'no content after oversized reasoning', failure: {...response, content: '', reasoningContent: 'x'.repeat(160001)},
      code: 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED'},
    {label: 'reserved call', limits: {maxCalls: 2}, control: {reserveCalls: 1, reasoningEffort: 'high'}, code: 'WORKFLOW_CALL_BUDGET_EXCEEDED'},
    {label: 'evidence persistence', onCall() {throw Object.assign(new Error('Storage failure.'), {code: 'WORKFLOW_RESPONSE_TRUNCATED'});},
      code: 'WORKFLOW_RESPONSE_TRUNCATED'},
    {label: 'cancellation', control: {signal: aborted.signal}, onCall: () => aborted.abort(), code: 'WORKFLOW_ABORTED'},
    {label: 'working fence', control: {assertCurrent() {
      if (!current) throw Object.assign(new Error('The working version changed.'), {code: 'WORKFLOW_STALE'});
    }}, onCall: () => {current = false;}, code: 'WORKFLOW_STALE'},
    {label: 'deadline', onCall(context) {
      context.mock.method(Date, 'now', () => Number.MAX_SAFE_INTEGER);
    }, code: 'WORKFLOW_DEADLINE_EXCEEDED'},
  ];
  for (const {label, code, control, registry = deepseekRegistry, limits, failure = truncated, onCall} of cases) {
    await t.test(label, async context => {
      let calls = 0;
      const specialists = createV2Specialists({selection: workingModels, limits, onCall: () => onCall?.(context),
        modelClient: {registry, async chat() {calls++; return failure;}}});
      await assert.rejects(specialists.runSingle('domain.unit', domainPacket, control), {code});
      assert.equal(calls, 1);
    });
  }
});

test('Domain validates a low-effort recovery and uses the same single retry allowance as local AST repair', async () => {
  const {domain, domainPacket} = modelingAssignments();
  const invalid = structuredClone(domain);
  invalid.actions[0].guard = 'undeclared.node';
  const truncated = {...response, content: '{', finishReason: 'length'};
  const calls = [];
  const specialists = createV2Specialists({selection: workingModels, modelClient: {registry: deepseekRegistry,
    async chat(messages, tools, options) {
      calls.push(options.reasoningEffort);
      return calls.length === 1 ? truncated : modelResult(invalid);
    }}});
  await assert.rejects(specialists.runSingle('domain.unit', domainPacket, {reasoningEffort: 'high', retryTransientProvider: true}),
    {code: 'WORKFLOW_MODELING_FLAT_INVALID', unitId: domain.unitId});
  assert.deepEqual(calls, ['high', 'low']);
});

test('local AST repair keeps the exact assignment, effort and provenance and caches only the valid result', async t => {
  const {domain, domainPacket} = modelingAssignments();
  const failed = structuredClone(domain);
  failed.actions[0].guard = 'undeclared.node';
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const project = mkdtempSync(join(tmpdir(), 'aisep-v2-local-repair-'));
  t.after(() => rmSync(project, {recursive:true,force:true}));
  const store = createWorkflowStore(project);
  const records=[], calls=[];
  const specialists=createV2Specialists({selection:workingModels,store,limits:{maxCalls:3},onCall:record=>records.push(record),
    modelClient:{registry:deepseekRegistry,async chat(messages,tools,options){
      calls.push({messages,tools,options});
      return modelResult(calls.length===1?failed:domain);
    }}});
  const task={role:'domain.unit',packet:domainPacket,reasoningEffort:'max'};
  assert.deepEqual(await specialists.runParallelBatch([task],{reserveCalls:1}),[domain]);
  assert.deepEqual(await specialists.runParallelBatch([task],{reserveCalls:1}),[domain]);
  assert.equal(calls.length,2);
  assert.deepEqual(calls.map(({options})=>options.reasoningEffort),['max','max']);
  assert.deepEqual(calls.map(({options})=>options.maxTokens),[32000,32000]);
  assert.deepEqual(calls.map(({tools})=>tools),[[],[]]);
  const original=JSON.parse(calls[0].messages[1].content);
  const retry=JSON.parse(calls[1].messages[1].content);
  assert.deepEqual(retry.packet,original);
  assert.equal(retry.localRepair.failedAnswer,JSON.stringify(failed));
  assert.equal(records[0].error.code,'WORKFLOW_MODELING_FLAT_INVALID');
  assert.deepEqual(retry.localRepair.diagnostics,records[0].error.diagnostics);
  assert.equal(records[1].error,null);
  assert.equal(specialists.snapshot().remainingCalls,1);
});

test('protected Domain steps require exact owned input IDs and compatible types', () => {
  const {domain, domainPacket} = modelingAssignments();
  const [action] = domain.actions;
  const path = '/scenarios/0/steps/0/input';
  const inputTypes = Object.fromEntries(action.inputFields.map(({id, type}) => [id, type]));
  const makePacket = types => ({...domainPacket, protectedActionInputs: [{actionId: action.id, path, inputTypes: types}]});
  assert.deepEqual(validateV2SpecialistResult('domain.unit', domain, makePacket(inputTypes)), domain);
  const [{id}] = action.inputFields;
  for (const [field, types] of [['legacy.input', {...inputTypes, 'legacy.input': 'text'}], [id, {...inputTypes, [id]: 'bool'}]]) {
    assert.throws(() => validateV2SpecialistResult('domain.unit', domain, makePacket(types)), error => {
      assert.equal(error.unitId, domain.unitId);
      assert.deepEqual(error.diagnostics.map(({objectId, path}) => [objectId, path]), [[action.id, `${path}/${field}`]]);
      return true;
    });
  }
  const wrongOwner = makePacket(inputTypes);
  wrongOwner.protectedActionInputs[0].actionId = 'action.other';
  assert.throws(() => validateV2SpecialistPacket('domain.unit', wrongOwner), {code: 'WORKFLOW_V2_PACKET_INVALID'});
});

test('a protected Domain input conflict never enters the specialist cache and accepts a corrective retry', async t => {
  const {domain, domainPacket, property} = modelingAssignments();
  const [scenario] = property.scenarios;
  const [step] = scenario.steps;
  assert.equal(domain.actions[0].id, step.actionId);
  const failed = structuredClone(domain);
  failed.actions[0].inputFields.push({id: 'input.case.digest', name: 'Photo digest', type: 'text'});
  assert.deepEqual(validateV2SpecialistResult('domain.unit', failed, domainPacket), failed);
  const packet = {...domainPacket, protectedActionInputs: [{actionId: step.actionId,
    path: '/scenarios/0/steps/0/input', inputTypes: Object.fromEntries(Object.keys(step.input).map(id => [id, 'text']))}]};
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const project = mkdtempSync(join(tmpdir(), 'aisep-v2-protected-inputs-'));
  t.after(() => rmSync(project, {recursive: true, force: true}));
  const store = createWorkflowStore(project);
  const calls = [];
  const specialists = createV2Specialists({selection, store, limits: {maxCalls: 3}, modelClient: {async chat(messages) {
    const request = JSON.parse(messages[1].content);
    calls.push(request);
    return modelResult((request.packet ?? request).repairDiagnostics ? domain : failed);
  }}});
  const diagnosticPath = '/scenarios/0/steps/0/input/input.case.digest';
  let repairDiagnostics;
  await assert.rejects(specialists.runSingle('domain.unit', packet), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.equal(error.unitId, domain.unitId);
    assert.deepEqual(error.diagnostics.map(({objectId, path}) => [objectId, path]), [[step.actionId, diagnosticPath]]);
    repairDiagnostics = error.diagnostics;
    return true;
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].packet, calls[0]);
  assert.deepEqual(calls[1].localRepair.diagnostics, repairDiagnostics);
  assert.deepEqual(store.readCompletedOperations('specialist.domain.unit'), []);
  const corrected = {...packet, repairDiagnostics};
  assert.deepEqual(await specialists.runSingle('domain.unit', corrected), domain);
  assert.deepEqual(await specialists.runSingle('domain.unit', corrected), domain);
  assert.equal(calls.length, 3);
  const [cached] = store.readCompletedOperations('specialist.domain.unit');
  assert.deepEqual(cached.output, domain);
  assert.deepEqual(cached.input.packet.protectedActionInputs, packet.protectedActionInputs);
});

test('local repair is bounded and can repair malformed property JSON', async () => {
  const {property,propertyPacket}=modelingAssignments();
  for(const succeeds of [true,false]) {
    let calls=0;
    const specialists=createV2Specialists({selection,modelClient:{async chat(){
      calls++;
      return succeeds&&calls===2?modelResult(property):{...response,content:'{'};
    }}});
    const result=specialists.runSingle('property.unit',propertyPacket);
    if(succeeds)assert.deepEqual(await result,property);
    else await assert.rejects(result,{code:'WORKFLOW_JSON_INVALID'});
    assert.equal(calls,2);
  }
});

test('property local repair catches an undeclared persistent field in scenario expectations', async () => {
  const {property, propertyPacket} = modelingAssignments();
  const invalid = structuredClone(property);
  const expected = invalid.scenarios[0].steps[0].expect.state;
  const [fieldId] = Object.keys(expected);
  const unknownField = fieldId + '.nested';
  expected[unknownField] = expected[fieldId];
  delete expected[fieldId];
  const calls = [];
  const records = [];
  const specialists = createV2Specialists({selection, limits: {maxCalls: 3}, onCall: record => records.push(record),
    modelClient: {async chat(messages, tools) {
      calls.push({packet: JSON.parse(messages[1].content), tools});
      return modelResult(calls.length === 1 ? invalid : property);
    }}
  });

  const result = await specialists.runSingle('property.unit', propertyPacket, {reserveCalls: 1});
  assert.equal(calls.length, 2);
  assert.deepEqual(result, property);
  assert.deepEqual(calls.map(call => call.tools), [[], []]);
  assert.deepEqual(calls[1].packet.packet, calls[0].packet);
  assert.deepEqual(calls[1].packet.localRepair.diagnostics, [{code: 'WORKFLOW_V2_RESULT_INVALID',
    path: '/scenarios/0/steps/0/expect/state/' + unknownField,
    message: 'Expected state references undeclared persistent field ' + unknownField}]);
  assert.equal(records[0].error.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.equal(records[1].error, null);
  assert.equal(specialists.snapshot().remainingCalls, 1);
});

test('property local repair catches an oversized scenario step label before Formal assembly', async () => {
  const {property, propertyPacket} = modelingAssignments();
  const invalid = structuredClone(property);
  invalid.scenarios[0].steps[0].label = 'Record a supported housing observation independent of unknown display and power facts';
  const repaired = structuredClone(property);
  repaired.scenarios[0].steps[0].label = 'Record a supported housing observation despite unknown display and power facts';
  const calls = [];
  const records = [];
  const specialists = createV2Specialists({selection, limits: {maxCalls: 3}, onCall: record => records.push(record),
    modelClient: {async chat(messages) {
      calls.push(JSON.parse(messages[1].content));
      return modelResult(calls.length === 1 ? invalid : repaired);
    }},
  });

  const result = await specialists.runSingle('property.unit', propertyPacket, {reserveCalls: 1});
  assert.equal(calls.length, 2);
  assert.deepEqual(result, repaired);
  assert.deepEqual(calls[1].packet, calls[0]);
  assert.deepEqual(calls[1].localRepair, {
    failedAnswer: JSON.stringify(invalid),
    diagnostics: [{code: 'WORKFLOW_MODELING_FLAT_INVALID', path: '/scenarios/0/steps/0/label',
      message: 'A scenario step label must contain 1 to 80 native characters.'}],
  });
  assert.equal(records[0].error.code, 'WORKFLOW_MODELING_FLAT_INVALID');
  assert.equal(records[1].error, null);
});

test('the last scenario unit repairs a missing persistent-state expectation before formal verification', async () => {
  const {domain, domainPacket, property} = modelingAssignments();
  const [positive, negative] = property.scenarios;
  const evidence = structuredClone(domainPacket.evidence);
  evidence.clauses = evidence.sources.map(source => ({sourceId: source.id, start: 0, end: source.text.length}));
  const clauseIds = buildClauseDirectory(evidence).map(clause => clause.clauseId);
  const declarations = structuredClone(domainPacket.declarations);
  const [firstPlan] = declarations.propertyUnits;
  firstPlan.clauseIds = clauseIds;
  firstPlan.scenarioIds = [negative.id];
  declarations.propertyUnits.push({id: 'property.success', invariantIds: [], scenarioIds: [positive.id], clauseIds});
  const declarationsHash = canonicalHash(declarations);
  const denialUnit = {...property, declarationsHash, scenarios: [negative]};
  const successUnit = {...property, unitId: 'property.success', declarationsHash, nodes: [], invariants: [], scenarios: [positive]};
  const statusOnlyUnit = structuredClone(successUnit);
  for (const step of statusOnlyUnit.scenarios[0].steps) delete step.expect.state;
  const calls = [];
  const records = [];
  const specialists = createV2Specialists({selection, onCall: record => records.push(record),
    modelClient: {async chat(messages, tools) {
      assert.deepEqual(tools, []);
      calls.push(JSON.parse(messages[1].content));
      return modelResult([denialUnit, statusOnlyUnit, successUnit][calls.length - 1]);
    }}
  });
  const dispatcher = createCoordinatorToolDispatcher({specialists, evidence, validationPolicy: initialValidationPolicy(),
    initialArtifacts: {declarations, domainUnits: [{...domain, declarationsHash}]}});

  const first = await dispatcher.dispatch('synthesize_properties', {unitId: firstPlan.id});
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].requireSuccessfulActionExpectation, undefined);
  const last = await dispatcher.dispatch('synthesize_properties', {unitId: successUnit.unitId});
  assert.equal(last.ok, true, JSON.stringify(last.error));
  assert.equal(calls.length, 3);
  assert.equal(calls[1].requireSuccessfulActionExpectation, true);
  assert.deepEqual(calls[2].packet, calls[1]);
  assert.equal(calls[2].localRepair.failedAnswer, JSON.stringify(statusOnlyUnit));
  assert.equal(records[1].error.diagnostics[0].path, '/scenarios');
  const verified = await dispatcher.dispatch('run_formal_verifier', {});
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline.scenarios, [negative, positive]);
});

test('a fixture-seeded success cannot satisfy the native-default path before the first verifier receipt', async () => {
  const {domain, domainPacket, property} = modelingAssignments();
  const nativePath = property.scenarios[0];
  const seeded = structuredClone(property);
  seeded.scenarios[0].initial = {'field.case.rows': [{caseNumber: 'seeded-fact'}]};
  const packets = [], records = [];
  const specialists = createV2Specialists({selection, onCall: record => records.push(record), modelClient: {async chat(messages) {
    packets.push(JSON.parse(messages[1].content));
    return modelResult(packets.length === 1 ? seeded : property);
  }}});
  const dispatcher = createCoordinatorToolDispatcher({specialists, evidence: domainPacket.evidence,
    validationPolicy: initialValidationPolicy(), initialArtifacts: {declarations: domainPacket.declarations, domainUnits: [domain]}});
  const synthesized = await dispatcher.dispatch('synthesize_properties', {unitId: property.unitId});
  assert.equal(synthesized.ok, true, JSON.stringify(synthesized));
  assert.equal(packets.length, 2);
  assert.equal(packets[0].requireSuccessfulActionExpectation, true);
  assert.equal(records[0].error.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.match(records[0].error.diagnostics[0].message, /native defaults/);
  assert.equal(dispatcher.artifacts.scenarioBaseline, null);
  const verified = await dispatcher.dispatch('run_formal_verifier', {});
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline.scenarios.find(item => item.id === nativePath.id), nativePath);
});

test('a clause narrative diagnostic is routed to Schema without requiring a new scenario', async () => {
  const {domain, domainPacket, property} = modelingAssignments();
  const {declarations} = domainPacket;
  const source = 'Clerks can save cases.';
  const evidence = {sources: [{...domainPacket.evidence.sources[0], text: source}], clauses: [], interactionContext: []};
  declarations.draft.inputText = source;
  declarations.draft.sources = evidence.sources;
  declarations.draft.clauses = [{text: source, kind: 'behavior', targetStage: 'behavior',
    interpretation: 'Clerks cannot save cases.', objectRefs: [domain.actions[0].id]}];
  const declarationsHash = canonicalHash(declarations);
  const corrected = structuredClone(declarations);
  corrected.draft.clauses[0].interpretation = source;
  let schemaPacket;
  const specialists = createV2Specialists({selection, modelClient: {async chat(messages) {
    const packet = JSON.parse(messages[1].content);
    if (packet.declarationProposal) {
      schemaPacket = packet;
      return modelResult(corrected);
    }
    return modelResult({...packet.declarations ? domain : property, declarationsHash: packet.declarationsHash});
  }}});
  const dispatcher = createCoordinatorToolDispatcher({specialists, evidence, validationPolicy: initialValidationPolicy(),
    nativeOptions: {inputText: source, canonicalNarrative: true}, initialArtifacts: {declarations,
      domainUnits: [{...domain, declarationsHash}], propertyUnits: [{...property, declarationsHash}]}});
  const dispatch = dispatcher.dispatch;
  const accepted = async (name, args) => {
    const result = await dispatch(name, args);
    assert.equal(result.ok, true, JSON.stringify(result));
  };
  const failed = await dispatch('run_formal_verifier');
  assert.equal(failed.ok, false);
  assert.ok(failed.diagnostics.some(({code, check}) => code === 'DRAFT_CLAUSE_MEANING_INCOMPLETE' && check === 'draft-narrative'));
  assert.deepEqual(failed.suggestedToolCall, {name: 'design_domain_schema', arguments: {}});
  assert.deepEqual(dispatcher.verifierDeclarationRepairRoute(), failed.suggestedToolCall);
  const protectedScenarios = structuredClone(dispatcher.artifacts.scenarioBaseline.scenarios);

  await accepted('design_domain_schema');
  assert.equal(schemaPacket.repairDiagnostics[0].code, 'DRAFT_CLAUSE_MEANING_INCOMPLETE');
  assert.deepEqual(schemaPacket.protectedScenarios.map(({scenarioId}) => scenarioId), protectedScenarios.map(({id}) => id));
  assert.deepEqual(dispatcher.artifacts.declarations.propertyUnits, declarations.propertyUnits);
  await accepted('model_behavior_units', {units: [{unitId: domain.unitId}]});
  await accepted('synthesize_properties', {unitId: property.unitId});
  await accepted('run_formal_verifier');
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline.scenarios, protectedScenarios);
});

test('an unowned default-world verifier failure adds a witness without changing protected scenarios', async () => {
  const {domain, domainPacket, property} = modelingAssignments();
  const {declarations, evidence} = domainPacket;
  const seeded = structuredClone(property);
  const fieldId = 'field.case.rows';
  const row = {caseNumber: 'seeded-fact', note: 'Existing case', done: false};
  seeded.scenarios[0].initial = {[fieldId]: [row]};
  for (const {expect} of seeded.scenarios[0].steps) expect.state[fieldId].unshift(row);
  const witness = {...property.scenarios[0], id: 'scenario.native_default', steps: property.scenarios[0].steps.map(
    (step, index) => ({...step, id: `step.witness.${index + 1}`}))};
  const witnessPlan = {id: 'property.native_default', invariantIds: [], scenarioIds: [witness.id], clauseIds: []};
  const revisedDeclarations = {...declarations, propertyUnits: [...declarations.propertyUnits, witnessPlan]};
  const schemaPackets = [], witnessPackets = [];
  let seededCalls = 0;
  const specialists = createV2Specialists({selection, modelClient: {async chat(messages) {
    const packet = JSON.parse(messages[1].content);
    if (packet.declarationProposal) {
      schemaPackets.push(packet);
      return modelResult(schemaPackets.length === 1 ? declarations : revisedDeclarations);
    }
    if (packet.declarations) return modelResult({...domain, declarationsHash: packet.declarationsHash});
    if (packet.unitId === property.unitId) {
      const result = structuredClone({...seeded, declarationsHash: packet.declarationsHash});
      if (++seededCalls === 1) result.scenarios[0].initial['field.case.rows'][0].caseNumber = 'changed-seed';
      return modelResult(result);
    }
    assert.equal(packet.unitId, witnessPlan.id);
    witnessPackets.push(packet);
    return modelResult({...property, declarationsHash: packet.declarationsHash, unitId: witnessPlan.id,
      nodes: [], invariants: [], scenarios: [witness]});
  }}});
  const dispatcher = createCoordinatorToolDispatcher({specialists, evidence, validationPolicy: initialValidationPolicy(),
    initialArtifacts: {declarations, domainUnits: [domain], propertyUnits: [seeded]}});
  const dispatch = dispatcher.dispatch;
  async function accepted(name, args = {}) {
    const result = await dispatch(name, args);
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
  }

  const failed = await dispatch('run_formal_verifier');
  const suggestedToolCall = {name: 'design_domain_schema', arguments: {}};
  const code = 'WORKFLOW_TRAJECTORY_SUCCESS_REQUIRED';
  assert.equal(failed.ok, false);
  assert.equal(failed.error, undefined, JSON.stringify(failed.error));
  assert.equal(failed.verifierRepairRoutes, undefined);
  const [gap] = failed.counterexamples;
  assert.deepEqual(gap.culpritUnitIds, []);
  assert.deepEqual(failed.recoveryHint, {nextTool: 'design_domain_schema', counterexampleId: gap.id, code});
  assert.deepEqual(failed.suggestedToolCall, suggestedToolCall);
  assert.deepEqual(dispatcher.verifierDeclarationRepairRoute(), suggestedToolCall);
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline.scenarios, seeded.scenarios);
  assert.equal((await dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');

  const noChange = await dispatch('design_domain_schema');
  assert.equal(noChange.error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.deepEqual(dispatcher.artifacts.declarations, declarations);
  await accepted('design_domain_schema');
  assert.equal(dispatcher.verifierDeclarationRepairRoute(), null);
  assert.deepEqual(schemaPackets[0].declarationProposal, declarations);
  assert.deepEqual(schemaPackets[0].protectedScenarios.map(item => item.scenarioId), seeded.scenarios.map(item => item.id));
  assert.deepEqual(schemaPackets[0].repairDiagnostics[0], failed.diagnostics.find(item => item.code === code));
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline.scenarios, seeded.scenarios);

  await accepted('model_behavior_units', {units: [{unitId: domain.unitId}]});
  const rewritten = await dispatch('synthesize_properties', {unitId: property.unitId});
  assert.equal(rewritten.error?.code, 'MODELING_EXPECTATION_PRESERVATION_REQUIRED');
  const repair = {unitId: property.unitId, repairDiagnostics: rewritten.error.diagnostics};
  assert.deepEqual(rewritten.suggestedToolCall, {name: 'synthesize_properties', arguments: repair});
  assert.deepEqual(rewritten.repairHint, {tool: 'synthesize_properties', ...repair});
  const invented = {...repair, repairDiagnostics: [{...repair.repairDiagnostics[0], message: 'Change the protected fixture.'}]};
  assert.equal((await dispatch('synthesize_properties', invented)).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  await accepted(rewritten.suggestedToolCall.name, rewritten.suggestedToolCall.arguments);
  await accepted('synthesize_properties', {unitId: witnessPlan.id});
  assert.equal(witnessPackets[0].requireSuccessfulActionExpectation, true);
  await accepted('run_formal_verifier');
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline.scenarios, [...seeded.scenarios, witness]);
});

test('a property batch overlaps independent authors and retains the final native-default scenario check', async () => {
  const {domain, domainPacket, property} = modelingAssignments();
  const [positive, negative] = property.scenarios;
  const evidence = structuredClone(domainPacket.evidence);
  evidence.clauses = evidence.sources.map(source => ({sourceId: source.id, start: 0, end: source.text.length}));
  const clauseIds = buildClauseDirectory(evidence).map(clause => clause.clauseId);
  const declarations = structuredClone(domainPacket.declarations);
  const [firstPlan] = declarations.propertyUnits;
  const invariantId = firstPlan.invariantIds.pop();
  firstPlan.clauseIds = clauseIds;
  firstPlan.scenarioIds = [negative.id];
  declarations.propertyUnits.push({id: 'property.invariant', invariantIds: [invariantId], scenarioIds: [], clauseIds},
    {id: 'property.success', invariantIds: [], scenarioIds: [positive.id], clauseIds});
  const declarationsHash = canonicalHash(declarations);
  const empty = {...property, declarationsHash, nodes: [], invariants: [], scenarios: []};
  const denial = {...empty, scenarios: [negative]};
  const invariant = {...empty, unitId: 'property.invariant', invariants: property.invariants, nodes: property.nodes};
  const success = {...empty, unitId: 'property.success', scenarios: [positive]};
  const outputs = new Map([denial, invariant, success].map(output => [output.unitId, output]));
  const packets = [];
  let active = 0, overlap = false;
  const specialists = createV2Specialists({selection, modelClient: {async chat(messages) {
    const packet = JSON.parse(messages[1].content);
    packets.push(packet);
    if (++active > 1) overlap = true;
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return modelResult(outputs.get(packet.unitId));
  }}});
  const dispatcher = createCoordinatorToolDispatcher({specialists, evidence, validationPolicy: initialValidationPolicy(),
    initialArtifacts: {declarations, domainUnits: [{...domain, declarationsHash}]}});
  const accepted = await dispatcher.dispatch('synthesize_property_units', {unitIds: [...outputs.keys()]});
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.deepEqual(accepted.acceptedUnitIds, [...outputs.keys()]);
  assert.ok(overlap);
  assert.deepEqual(packets.map(packet => [packet.unitId, packet.requireSuccessfulActionExpectation]),
    [[denial.unitId, undefined], [invariant.unitId, undefined], [success.unitId, true]]);
  const verified = await dispatcher.dispatch('run_formal_verifier');
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline.scenarios, [negative, positive]);
});

test('a property batch failure reports the failed unit through the single-unit repair tool', async () => {
  const {domain, domainPacket, property} = modelingAssignments();
  const [positive, negative] = property.scenarios;
  const evidence = structuredClone(domainPacket.evidence);
  evidence.clauses = evidence.sources.map(source => ({sourceId: source.id, start: 0, end: source.text.length}));
  const clauseIds = buildClauseDirectory(evidence).map(clause => clause.clauseId);
  const declarations = structuredClone(domainPacket.declarations);
  const [firstPlan] = declarations.propertyUnits;
  const invariantId = firstPlan.invariantIds.pop();
  firstPlan.clauseIds = clauseIds;
  firstPlan.scenarioIds = [negative.id];
  declarations.propertyUnits.push({id: 'property.invariant', invariantIds: [invariantId], scenarioIds: [], clauseIds},
    {id: 'property.success', invariantIds: [], scenarioIds: [positive.id], clauseIds});
  const declarationsHash = canonicalHash(declarations);
  const empty = {...property, declarationsHash, nodes: [], invariants: [], scenarios: []};
  const denial = {...empty, scenarios: [negative]};
  const invariant = {...empty, unitId: 'property.invariant', invariants: property.invariants, nodes: property.nodes};
  const success = {...empty, unitId: 'property.success', scenarios: [positive]};
  const invalid = structuredClone(invariant);
  invalid.invariants[0].sourceIds = ['source.not.frozen'];
  const attempts = [];
  const specialists = createV2Specialists({selection, modelClient: {async chat(messages) {
    const packet = JSON.parse(messages[1].content);
    attempts.push({unitId: packet.unitId, repair: Boolean(packet.repairDiagnostics)});
    if (packet.unitId === invariant.unitId) return modelResult(packet.repairDiagnostics ? invariant : invalid);
    if (packet.unitId === success.unitId) return modelResult(success);
    return modelResult(denial);
  }}});
  const dispatcher = createCoordinatorToolDispatcher({specialists, evidence, validationPolicy: initialValidationPolicy(),
    initialArtifacts: {declarations, domainUnits: [{...domain, declarationsHash}]}});
  const failed = await dispatcher.dispatch('synthesize_property_units',
    {unitIds: [denial.unitId, invariant.unitId, success.unitId]});
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, 'WORKFLOW_MODELING_FLAT_INVALID');
  assert.equal(failed.repairHint?.tool, 'synthesize_properties');
  assert.equal(failed.repairHint?.unitId, invariant.unitId);
  assert.deepEqual(failed.repairHint?.repairDiagnostics, failed.error.diagnostics);
  assert.equal(attempts.filter(item => item.unitId === denial.unitId).length, 1);
  const repaired = await dispatcher.dispatch('synthesize_properties', {unitId: invariant.unitId,
    repairDiagnostics: failed.repairHint.repairDiagnostics});
  assert.equal(repaired.ok, true, JSON.stringify(repaired));
  assert.deepEqual(dispatcher.artifacts.propertyUnits.map(unit => unit.unitId), [invariant.unitId]);
});

test('four-tier reasoning starts low and escalates only targeted unit repairs', () => {
  const firstPassRoles = ['domain.schema', 'domain.unit', 'property.unit', 'semantic.auditor', 'extractor'];
  for (const reasoningEffort of ['low', 'off', 'high', 'max']) {
    const chosen = {...workingModels, reasoningEffort};
    for (const role of firstPassRoles) {
      const firstPass = reasoningEffort === 'off' ? 'off' : 'low';
      const unitRepair = role === 'domain.unit' || role === 'property.unit';
      assert.equal(roleEffort(role, chosen, deepseekRegistry, 7), firstPass, `${role} first pass`);
      assert.equal(roleEffort(role, chosen, deepseekRegistry, 2, {isRepair: true}), unitRepair ? reasoningEffort : firstPass,
        `${role} repair`);
      assert.equal(roleEffort(role, chosen, undefined, 7, {isRepair: true}), reasoningEffort, `${role} without a registry`);
    }
  }
  assert.equal(roleEffort('extractor', {...workingModels, reasoningEffort: 'off'}, deepseekRegistry, 2), 'off');
  assert.equal(roleEffort('domain.unit', workingModels, deepseekRegistry, 2, true), 'low');
});

test('medium-capable models keep the existing role policy and bounded Schema repairs', () => {
  const mediumRegistry = structuredClone(deepseekRegistry);
  mediumRegistry.providers[0].models[0].reasoning.efforts.push('medium');
  for (const role of ['domain.schema', 'domain.unit', 'property.unit']) {
    assert.equal(roleEffort(role, workingModels, mediumRegistry, 7), 'medium');
    assert.equal(roleEffort(role, {...workingModels, reasoningEffort: 'off'}, mediumRegistry, 7), 'off');
  }
  for (const reasoningEffort of ['high', 'max']) {
    const chosen = {...workingModels, reasoningEffort};
    assert.equal(roleEffort('domain.schema', chosen, mediumRegistry, 4, true), 'low');
    assert.equal(roleEffort('domain.schema', chosen, mediumRegistry, 4, {schemaRepair: true, isRepair: true}), 'low');
    assert.equal(roleEffort('domain.unit', chosen, mediumRegistry, 7, {isRepair: true}), reasoningEffort === 'high' ? 'medium' : 'max');
  }
  assert.equal(roleEffort('semantic.auditor', workingModels, mediumRegistry, 4), 'high');
  assert.equal(roleEffort('extractor', workingModels, mediumRegistry, 4), 'low');
  assert.equal(roleEffort('extractor', workingModels, mediumRegistry, 5), 'high');
});

test('v3 Domain retries malformed HTTP 200 responses once and caches the exact result', async t => {
  const {default: fs} = await import('node:fs');
  const {default: os} = await import('node:os');
  const {default: path} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const {domain, domainPacket} = modelingAssignments();
  for (const {maxRetries, body} of [{maxRetries: 0, body: ''}, {maxRetries: 2, body: '{"choices": ['}]) {
    await t.test(`adapter retries configured as ${maxRetries}`, async context => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v3-transient-200-'));
      context.after(() => fs.rmSync(directory, {recursive: true, force: true}));
      const store = createWorkflowStore(directory);
      const requests = [];
      const client = new OpenAIChatClient({apiKey: 'fixture', maxRetries, sleep: async () => {}, async fetchImpl(url, request) {
        requests.push(request.body);
        if (requests.length === 1) return new Response(body, {status: 200});
        return Response.json({choices: [{message: {content: JSON.stringify(domain)}, finish_reason: 'stop'}]});
      }});
      const specialists = createV2Specialists({selection, store, modelClient: client, recoverTransientProvider: true});
      assert.deepEqual(await specialists.runSingle('domain.unit', domainPacket), domain);
      assert.deepEqual(await specialists.runSingle('domain.unit', domainPacket), domain);
      assert.equal(requests.length, 2);
      assert.equal(requests[0], requests[1]);
      const calls = store.readCalls();
      assert.deepEqual(calls.map(call => call.transport.attempts.length), [1, 1]);
      assert.deepEqual(calls.map(call => call.transport.attempts[0].outcome), ['failure', 'success']);
      assert.equal(calls[0].transport.attempts[0].errorCode, 'bad-response');
      assert.equal(calls[0].transport.attempts[0].status, 200);
    });
  }
});

test('v3 exact-task recovery survives a recreated specialist and keeps durable attempt bounds', async t => {
  const {default: fs} = await import('node:fs');
  const {default: os} = await import('node:os');
  const {default: path} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const {domain, domainPacket} = modelingAssignments();
  for (const terminal of ['success', 'transient', 'forbidden']) {
    await t.test(terminal, async context => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v3-provider-recovery-'));
      context.after(() => fs.rmSync(directory, {recursive: true, force: true}));
      let attempts = 0;
      const modelClient = new OpenAIChatClient({apiKey: 'fixture', sleep: async () => {}, async fetchImpl() {
        attempts++;
        if (terminal === 'forbidden') return new Response('', {status: 403});
        if (attempts <= 2 || terminal === 'transient') return new Response('', {status: 200});
        return Response.json({choices: [{message: {content: JSON.stringify(domain)}, finish_reason: 'stop'}]});
      }});
      const reopen = () => createV2Specialists({selection, store: createWorkflowStore(directory), modelClient,
        recoverTransientProvider: true});
      const run = () => reopen().runSingle('domain.unit', domainPacket);
      await assert.rejects(run(), {code: 'WORKFLOW_MODEL_REQUEST_FAILED'});
      assert.equal(attempts, terminal === 'forbidden' ? 1 : 2);
      if (terminal === 'success') {
        assert.deepEqual(await run(), domain);
        assert.deepEqual(await run(), domain);
        assert.equal(attempts, 3);
      } else {
        const code = terminal === 'forbidden' ? 'WORKFLOW_PREVIOUS_FAILURE' : 'WORKFLOW_PROVIDER_RETRY_EXHAUSTED';
        await assert.rejects(run(), {code});
        await assert.rejects(run(), {code});
        assert.equal(attempts, terminal === 'forbidden' ? 1 : 4);
      }
    });
  }
});

test('Property retries a transient adapter failure inside the durable operation and caches its result', async t => {
  const {default: fs} = await import('node:fs');
  const {default: os} = await import('node:os');
  const {default: path} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-provider-retry-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const store = createWorkflowStore(directory);
  const {property, propertyPacket} = modelingAssignments();
  const requests = [];
  const specialists = createV2Specialists({selection, store, modelClient: new OpenAIChatClient({
    apiKey: 'fixture', sleep: async () => {}, async fetchImpl(url, request) {
      requests.push(request.body);
      if (requests.length === 1) return new Response('private provider detail', {status: 503});
      return Response.json({choices: [{message: {content: JSON.stringify(property)}, finish_reason: 'stop'}]});
    },
  })});
  const control = {retryTransientProvider: true};
  assert.deepEqual(await specialists.runSingle('property.unit', propertyPacket, control), property);
  assert.deepEqual(await specialists.runSingle('property.unit', propertyPacket, control), property);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  const calls = store.readCalls();
  assert.deepEqual(calls.map(call => call.transport.attempts.length), [1, 1]);
  assert.deepEqual(calls.map(call => call.transport.attempts[0].outcome), ['failure', 'success']);
  assert.equal(calls[0].transport.attempts[0].status, 503);
  assert.deepEqual(calls[0].request.messages, calls[1].request.messages);
  assert.doesNotMatch(JSON.stringify(calls), /private provider detail/);
});

test('Property retries a fresh transient provider failure at most once and retains the terminal failure', async t => {
  const {default: fs} = await import('node:fs');
  const {default: os} = await import('node:os');
  const {default: path} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-provider-failure-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const store = createWorkflowStore(directory);
  const {propertyPacket} = modelingAssignments();
  const specialists = createV2Specialists({selection, store, modelClient: {async chat() {
    throw new ModelRequestError('fixture timeout', {code: 'timeout', retryable: true});
  }}});
  const control = {retryTransientProvider: true};
  await assert.rejects(specialists.runSingle('property.unit', propertyPacket, control), {code: 'WORKFLOW_MODEL_REQUEST_FAILED'});
  assert.equal(store.readCalls().length, 2);
  await assert.rejects(specialists.runSingle('property.unit', propertyPacket, control), {code: 'WORKFLOW_PREVIOUS_FAILURE'});
  assert.equal(store.readCalls().length, 2);
});

test('Property provider retry honors opt-in, reserves, currency and evidence persistence', async t => {
  const {propertyPacket} = modelingAssignments();
  const transient = () => new ModelRequestError('fixture network failure', {code: 'network', retryable: true});
  const aborted = new AbortController();
  let current = true;
  const retry = {retryTransientProvider: true};
  const cases = [
    {label: 'opt-in', control: {}, code: 'WORKFLOW_MODEL_REQUEST_FAILED'},
    {label: 'reserved call', limits: {maxCalls: 2}, control: {...retry, reserveCalls: 1}, code: 'WORKFLOW_CALL_BUDGET_EXCEEDED'},
    {label: 'cancellation', control: {...retry, signal: aborted.signal}, onCall: () => aborted.abort(), code: 'WORKFLOW_ABORTED'},
    {label: 'working fence', control: {...retry, assertCurrent() {
      if (!current) throw Object.assign(new Error('The working version changed.'), {code: 'WORKFLOW_STALE'});
    }}, onCall: () => {current = false;}, code: 'WORKFLOW_STALE'},
    {label: 'deadline', onCall: context => {
      const afterDeadline = Date.now() + 24 * 60 * 60 * 1000;
      context.mock.method(Date, 'now', () => afterDeadline);
    }, code: 'WORKFLOW_DEADLINE_EXCEEDED'},
    {label: 'evidence persistence', onCall: () => {throw transient();}, code: 'network'},
    {label: 'permanent HTTP', failure: () => new ModelRequestError('fixture forbidden', {code: 'http-error', status: 403, retryable: true}),
      code: 'WORKFLOW_MODEL_REQUEST_FAILED'},
    {label: 'untyped lookalike', failure: () => Object.assign(new Error('fixture network failure'), {code: 'network', retryable: true}),
      code: 'WORKFLOW_MODEL_REQUEST_FAILED'},
    {label: 'invalid provider body', failure: () => new ModelRequestError('fixture bad response', {code: 'bad-response', retryable: true}),
      code: 'WORKFLOW_MODEL_REQUEST_FAILED'},
  ];
  for (const {label, limits, control = retry, onCall, failure = transient, code} of cases) {
    await t.test(label, async context => {
      let calls = 0;
      const specialists = createV2Specialists({selection, limits, onCall: () => onCall?.(context), modelClient: {async chat() {
        calls++;
        throw failure();
      }}});
      await assert.rejects(specialists.runSingle('property.unit', propertyPacket, control), {code});
      assert.equal(calls, 1);
    });
  }
});

test('local repair never consumes reserved calls or retries provider, source or protected-scenario failures', async () => {
  const {domain,domainPacket,property,propertyPacket}=modelingAssignments();
  const guarded=structuredClone(property);
  guarded.scenarios[0].steps[0].expect.status='denied';
  const guardedUnknownState = structuredClone(property);
  guardedUnknownState.scenarios[0].steps[0].expect.state['field.undeclared'] = true;
  const foreignSource=structuredClone(property);
  foreignSource.invariants[0].sourceIds=['source.foreign'];
  const foreignDeclaration={...domain,declarationsHash:'a'.repeat(64)};
  const cases=[
    {packet:domainPacket,role:'domain.unit', limits:{maxCalls:2}, control:{reserveCalls:1}, code:'WORKFLOW_CALL_BUDGET_EXCEEDED', send:()=>({...response,content:'{'})},
    {packet:domainPacket,role:'domain.unit', code:'WORKFLOW_MODEL_REQUEST_FAILED', send:()=>{throw Object.assign(new Error('Provider error with a lookalike code.'),{code:'WORKFLOW_V2_RESULT_INVALID'});}},
    {packet:domainPacket,role:'domain.unit', code:'WORKFLOW_V2_RESULT_INVALID', send:()=>modelResult(foreignDeclaration)},
    {packet:propertyPacket,role:'property.unit', code:'WORKFLOW_MODELING_FLAT_INVALID', send:()=>modelResult(foreignSource)},
    {packet:{...propertyPacket,scenarioBaseline:[property.scenarios[0]]},role:'property.unit', code:'MODELING_EXPECTATION_PRESERVATION_REQUIRED', send:()=>modelResult(guarded)},
    {packet:{...propertyPacket,scenarioBaseline:[property.scenarios[0]]},role:'property.unit', code:'MODELING_EXPECTATION_PRESERVATION_REQUIRED', send:()=>modelResult(guardedUnknownState)},
  ];
  for(const {packet,role,limits,control,code,send} of cases) {
    let calls=0;
    const specialists=createV2Specialists({selection,limits,modelClient:{async chat(){calls++;return send();}}});
    await assert.rejects(specialists.runSingle(role,packet,control),{code});
    assert.equal(calls,1,code);
  }
});

test('four-tier calls start at low and preserve exact explicit reasoning overrides', async () => {
  const {domain,domainPacket}=modelingAssignments();
  const specialistsModule=await import('../server/requirements/space/agents/workflow/v2/specialists.mjs');
  const {roleEffort}=specialistsModule;
  assert.equal(roleEffort('coordinator',workingModels,deepseekRegistry),'low');
  assert.equal(roleEffort('knowledge',workingModels,undefined),'high');
  const highOnly={providers:[{id:workingModels.provider,configured:true,
    models:[{id:workingModels.model,reasoning:{efforts:[{id:'high'}]}}]}]};
  assert.equal(roleEffort('coordinator',workingModels,highOnly),'high');
  assert.throws(()=>roleEffort('coordinator',{...workingModels,model:'other'},deepseekRegistry),{code:'WORKFLOW_SELECTION_INVALID'});
  const sent=[];
  const specialists=createV2Specialists({selection:workingModels,modelClient:{registry:deepseekRegistry,async chat(messages,tools,options){
    const packet=JSON.parse(messages[1].content);
    sent.push(options.reasoningEffort);
    if(packet.unitId)return modelResult(domain);
    if(packet.verification)return modelResult(passedAudit);
    if(packet.records)return response;
    return modelResult({obligations:[],gaps:[],knowledgeQuestions:[],decisions:[],
      clauseStatuses:packet.evidence.clauses.map(({clauseId})=>({clauseId,status:'irrelevant'}))});
  }}});
  await specialists.runSingle('knowledge',knowledgePacket);
  const source={id:'source.review',kind:'user_stated',text:'Review the inspection.'};
  for(const count of [4,5]) {
    const clauses=Array.from({length:count},(_, index)=>({sourceId:source.id,start:index,end:index+1}));
    await specialists.runSingle('extractor',{evidence:{sources:[source],clauses,interactionContext:[]}});
  }
  await specialists.runSingle('domain.unit',domainPacket);
  await specialists.runSingle('domain.unit',domainPacket,{reasoningEffort:'max'});
  await specialists.runSingle('semantic.auditor',auditPacket);
  assert.deepEqual(sent,['low','low','low','low','max','low']);
});

test('Extractor guidance separates delegated engineering, required business gaps and independent questions', () => {
  const [system]=buildV2SpecialistPrompt('extractor',{evidence:{sources:[]}});
  assert.match(system.content,/delegated.*engineering.*required: false/i);
  assert.match(system.content,/required: true.*indispensable business intent.*bounded default/i);
  assert.match(system.content,/one business question.*compound/i);
  assert.match(system.content, /unspecified text formatting and empty or whitespace handling.*nonblocking unless the evidence makes the condition a business prerequisite/i);
  assert.match(system.content, /bounded design choice.*preserves every explicit prerequisite/i);
  assert.match(system.content, /new required gap.*reason.*supplied clause.*business obligation.*why no bounded default/i);
  assert.match(system.content,/preserve.*required gaps.*immutable evidence/i);
});

test('Extractor guidance preserves unresolved business states without inventing policy', () => {
  const [system]=buildV2SpecialistPrompt('extractor',{evidence:{sources:[]}});
  assert.match(system.content,/unknown, pending, incomplete or optional outcomes.*block dependent approvals or execution/i);
  assert.match(system.content,/revision or evidence changes.*version-linked.*historical records/i);
  assert.match(system.content,/elapsed-time.*unknown unless specified.*matching revisions alone.*supported evidence/i);
  assert.match(system.content,/proposed automated assessment.*human final authority.*preserve expressly required automated assessment/i);
  assert.match(system.content,/configurab.*unresolved policy values.*avoid inventing accepted policy/i);
  assert.match(system.content,/required gap.*mandatory behavior.*cannot be represented.*configuration.*unresolved state.*bounded proposal/i);
  assert.match(system.content, /before setting a new gap to required: true.*check the decisions and options.*preserves every explicit obligation.*required: false/i);
  assert.match(system.content, /project checklist.*preserve the known categories.*apply the configured checklist.*checklist-dependent conclusions pending/i);
  assert.match(system.content, /missing applicable item still triggers the required response.*leave the exact checklist values unknown.*do not choose a count or assert that evidence is complete/i);
});

test('one dispatcher modeling call accepts a locally repaired unit without redeclaring the plan', async () => {
  const {domain,domainPacket}=modelingAssignments();
  const {createCoordinatorToolDispatcher}=await import('../server/requirements/space/agents/workflow/v2/coordinator-tools.mjs');
  const {createStateBoard}=await import('../server/requirements/space/agents/workflow/v2/state-board.mjs');
  const {initialValidationPolicy}=await import('../server/requirements/space/agents/workflow/validation-policy.mjs');
  const {evidence,declarations}=domainPacket;
  const stateBoard=createStateBoard({evidence});
  const failed=structuredClone(domain);
  failed.actions[0].guard='unbound.node';
  const responses=[declarations,failed,domain];
  const specialists=createV2Specialists({selection,limits:{maxCalls:3},modelClient:{async chat(){
    assert.ok(responses.length,'Unexpected model request');
    return modelResult(responses.shift());
  }}});
  const dispatcher=createCoordinatorToolDispatcher({stateBoard,evidence,specialists,validationPolicy:initialValidationPolicy()});
  const planning=await dispatcher.dispatch('design_domain_schema');
  assert.equal(planning.ok,true,JSON.stringify(planning));
  const result=await dispatcher.dispatch('model_behavior_units',{units:[{unitId:domain.unitId}]});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.deepEqual(result.acceptedUnitIds,[domain.unitId]);
  assert.deepEqual(dispatcher.artifacts.declarations,declarations);
  assert.equal(stateBoard.snapshot().modelingPlan.declarationsHash,domain.declarationsHash);
  assert.equal(stateBoard.snapshot().modelingPlan.domainUnits[0].status,'accepted');
  assert.equal(responses.length,0);
});

test('a parallel unit that exhausts local repair reports its own Coordinator repair hint', async () => {
  const {domain, domainPacket: {evidence, declarations}} = modelingAssignments();
  const {createCoordinatorToolDispatcher} = await import('../server/requirements/space/agents/workflow/v2/coordinator-tools.mjs');
  const {createStateBoard} = await import('../server/requirements/space/agents/workflow/v2/state-board.mjs');
  const {initialValidationPolicy} = await import('../server/requirements/space/agents/workflow/validation-policy.mjs');
  const sibling = {...structuredClone(domain), unitId: 'unit.sibling', actions: [], nodes: []};
  domain.queries = [];
  declarations.units[0].queryIds = [];
  declarations.units.push({id: sibling.unitId, actionIds: [], queryIds: sibling.queries.map(({id}) => id), dependsOn: [], clauseIds: []});
  const declarationsHash = canonicalHash(declarations);
  domain.declarationsHash = declarationsHash;
  sibling.declarationsHash = declarationsHash;
  const failed = structuredClone(domain);
  failed.actions[0].guard = 'unbound.node';
  const stateBoard = createStateBoard({evidence});
  const attempts = [];
  const specialists = createV2Specialists({selection, limits: {maxCalls: 5}, modelClient: {async chat(messages) {
    const request = JSON.parse(messages[1].content);
    const packet = request.packet ?? request;
    if (!packet.unitId) return modelResult(declarations);
    attempts.push({unitId: packet.unitId, localRepair: Boolean(request.localRepair), diagnostics: packet.repairDiagnostics});
    if (packet.unitId === sibling.unitId) return modelResult(sibling);
    assert.equal(packet.unitId, domain.unitId);
    return modelResult(packet.repairDiagnostics ? domain : failed);
  }}});
  const dispatcher = createCoordinatorToolDispatcher({stateBoard, evidence, specialists, validationPolicy: initialValidationPolicy()});
  const planning = await dispatcher.dispatch('design_domain_schema');
  assert.equal(planning.ok, true, JSON.stringify(planning));
  const result = await dispatcher.dispatch('model_behavior_units', {units: [{unitId: sibling.unitId}, {unitId: domain.unitId}]});
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'WORKFLOW_MODELING_FLAT_INVALID');
  assert.deepEqual(attempts.filter(item => item.unitId === domain.unitId).map(item => item.localRepair), [false, true]);
  assert.deepEqual(attempts.filter(item => item.unitId === sibling.unitId).map(item => item.localRepair), [false]);
  assert.deepEqual(dispatcher.artifacts.domainUnits, [], 'a failed batch must not accept the sibling partial result');
  assert.equal(result.repairHint?.tool, 'model_behavior_units', JSON.stringify(result));
  assert.equal(result.repairHint.unitId, domain.unitId);
  assert.deepEqual(result.repairHint.repairDiagnostics, result.error.diagnostics);
  assert.equal(result.repairHint.repairDiagnostics[0].path, '/actions/0/guard');
  assert.deepEqual(stateBoard.snapshot().repairHint, result.repairHint);

  const {repairDiagnostics} = result.repairHint;
  const wrongUnit = await dispatcher.dispatch('model_behavior_units', {units: [{unitId: sibling.unitId, repairDiagnostics}]});
  assert.equal(wrongUnit.error?.code, 'WORKFLOW_CONTEXT_INVALID');
  const repaired = await dispatcher.dispatch('model_behavior_units', {units: [{unitId: domain.unitId, repairDiagnostics}]});
  assert.deepEqual(repaired.acceptedUnitIds, [domain.unitId]);
  assert.deepEqual(attempts.at(-1), {unitId: domain.unitId, localRepair: false, diagnostics: repairDiagnostics});
  assert.equal(stateBoard.snapshot().repairHint, undefined);
});

test('local repair refuses to truncate the exact failed output to fit the packet budget', async () => {
  const {domainPacket}=modelingAssignments();
  const boundedLength=buildV2SpecialistPrompt('domain.unit',domainPacket)[1].content.length;
  const records=[];
  const failed='{'+ ' '.repeat(512);
  const specialists=createV2Specialists({selection,limits:{maxPacketChars:boundedLength},onCall:record=>records.push(record),
    modelClient:{async chat(){return {...response,content:failed};}}});
  await assert.rejects(specialists.runSingle('domain.unit',domainPacket),{code:'WORKFLOW_PACKET_BUDGET_EXCEEDED'});
  assert.equal(specialists.snapshot().calls,1);
  assert.equal(records[0].error.code,'WORKFLOW_JSON_INVALID');
  assert.equal(records[0].response.content,failed);
});


test('semantic audit accepts declared string role IDs from compactSpecView.roles and still rejects undeclared roles', () => {
  const packet = {...auditPacket, compactSpecView: {...auditPacket.compactSpecView, roles: ['role.warehouse_clerk', 'role.stock_feed']}};
  const validFinding = {code: 'UNSOURCED_STOCK_FEED_ROLE', message: 'The stock feed role is not supported by the source.',
    objectIds: ['role.stock_feed'], obligationId: 'obligation.review', sourceQuote: auditSource.text, repairScope: 'schema'};
  const accepted = {ok: false, findings: [validFinding], suggestions: []};
  assert.deepEqual(validateV2SpecialistResult('semantic.auditor', accepted, packet), accepted);
  const undeclared = {ok: false, findings: [{...validFinding, objectIds: ['role.unlisted']}], suggestions: []};
  assert.throws(() => validateV2SpecialistResult('semantic.auditor', undeclared, packet), {code: 'WORKFLOW_V2_RESULT_INVALID'});
});

test('low-tier semantic audit starts with the 32000 token budget and chains transient provider retries into format/output recovery', async () => {
  const calls = [];
  const lowSpecialists = createV2Specialists({selection: workingModels, limits: {maxCalls: 4}, modelClient: {
    registry: deepseekRegistry,
    async chat(_messages, _tools, options) {
      calls.push(options);
      return modelResult(passedAudit);
    },
  }});
  assert.deepEqual(await lowSpecialists.runSingle('semantic.auditor', auditPacket), passedAudit);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reasoningEffort, 'low');
  assert.equal(calls[0].maxTokens, 32000);

  const finding = {code: 'MISSING_REVIEW', message: 'The independent human review is missing.',
    objectIds: [], obligationId: 'obligation.review', sourceQuote: auditSource.text};
  const malformed = {ok: false, findings: [finding], suggestions: [{message: 'Add review.'}]};
  const recovered = {...malformed, suggestions: []};
  let attempt = 0;
  const chained = createV2Specialists({selection: workingModels, limits: {maxCalls: 4}, recoverTransientProvider: true, modelClient: {
    registry: deepseekRegistry,
    async chat() {
      attempt++;
      if (attempt === 1) throw new ModelRequestError('Empty streaming payload.', {code: 'bad-response', status: 200, retryable: true});
      if (attempt === 2) return modelResult(malformed);
      return modelResult(recovered);
    },
  }});
  assert.deepEqual(await chained.runSingle('semantic.auditor', auditPacket), recovered);
  assert.equal(attempt, 3);
});


for (const truncatedCalls of [1, 2]) {
  test(`staged semantic audit independently retries ${truncatedCalls} truncated low-effort response(s) within the same budget`, async () => {
    const calls = [];
    const finding = {code: 'MISSING_REVIEW', message: 'The independent human review is missing.',
      objectIds: [], obligationId: 'obligation.review', sourceQuote: auditSource.text};
    const rejected = {ok: false, findings: [finding], suggestions: []};
    const specialists = createV2Specialists({selection: workingModels, limits: {maxCalls: 2}, modelClient: {
      registry: deepseekRegistry,
      async chat(messages, tools, options) {
        calls.push({messages, tools, options});
        return calls.length <= truncatedCalls
          ? {...response, content: '', finishReason: 'length'} : modelResult(rejected);
      },
    }});
    const result = specialists.runSingle('semantic.auditor', auditPacket, {retryTruncatedAudit: true});
    if (truncatedCalls === 1) assert.deepEqual(await result, rejected);
    else await assert.rejects(result, {code: 'WORKFLOW_RESPONSE_TRUNCATED'});
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map(({options}) => [options.reasoningEffort, options.maxTokens]), [['low', 32000], ['low', 32000]]);
    assert.deepEqual(calls.map(({tools}) => tools), [[], []]);
    assert.deepEqual(calls[1].messages.slice(1), calls[0].messages.slice(1));
    assert.match(calls[1].messages[0].content, /same complete packet.*concise/su);
  });
}


test('semantic audit prompt scopes incremental reviews without weakening cross-domain regression checks', () => {
  const [system] = buildV2SpecialistPrompt('semantic.auditor', auditPacket);
  assert.match(system.content, /incremental revision.*prior baseline behavior unchanged/i);
  assert.match(system.content, /unless the new changes break them or violate a cross-domain rule/i);
});


test('a pending-queue filter rejects a wrapped literal during the owning behavior unit validation', () => {
  const {collectionDeclarations, collectionUnit} = modelingPromptExamples();
  const [query] = collectionUnit.queries;
  const source = collectionDeclarations.draft.entities.flatMap(entity => entity.fields).find(field => field.id === query.sourceFieldId);
  const [column] = source.element.fields.filter(field => field.type === 'text');
  const options = {declarations: collectionDeclarations};
  query.filters = [{fieldId: column.id, equals: {type: 'text', value: 'pending'}}];
  assert.throws(() => parseModelingUnit(collectionUnit, options), error => error.code === 'WORKFLOW_MODELING_FLAT_INVALID'
    && error.diagnostics.some(item => item.path === '/queries/0/filters/0/equals' && /string/u.test(item.message)));
  query.filters[0].equals = 'pending';
  assert.deepEqual(parseModelingUnit(collectionUnit, options).queries, collectionUnit.queries);
});

test('createV2Transport resets an expired wall-clock deadline on explicit retry while preserving prior call count', async () => {
  const expiredStartedAt = new Date(Date.now() - 3_600_000).toISOString();
  const initialCalls = [{id: 1, role: 'coordinator', startedAt: expiredStartedAt}];
  const transport = createV2Transport({
    modelClient: {defaultSelection: selection, async chat() {
      return modelResult({ok: true});
    }},
    selection,
    limits: {timeoutMs: 5_000, maxCalls: 4},
    initialCalls,
  });
  await assert.rejects(
    transport.chat('coordinator', [{role: 'user', content: 'hi'}], []),
    {code: 'WORKFLOW_DEADLINE_EXCEEDED'},
  );
  transport.resetDeadline();
  const res = await transport.chat('coordinator', [{role: 'user', content: 'hi'}], []);
  assert.equal(res.content, JSON.stringify({ok: true}));
  assert.equal(transport.snapshot().calls, 2);
});

test('createV2Transport resetAttemptBudget grants fresh per-attempt call headroom and monotonic sequence', async () => {
  const expiredStartedAt = new Date(Date.now() - 3_600_000).toISOString();
  const initialCalls = [
    {id: 1, role: 'coordinator', startedAt: expiredStartedAt},
    {id: 2, role: 'domain.unit', startedAt: expiredStartedAt},
  ];
  const recordedIds = [];
  const transport = createV2Transport({
    modelClient: {defaultSelection: selection, async chat() {
      return modelResult({ok: true});
    }},
    selection,
    limits: {timeoutMs: 5_000, maxCalls: 2},
    initialCalls,
    onCall: record => recordedIds.push(record.id),
  });
  await assert.rejects(
    transport.chat('coordinator', [{role: 'user', content: 'hi'}], []),
    {code: 'WORKFLOW_DEADLINE_EXCEEDED'},
  );
  transport.resetAttemptBudget();
  assert.equal(transport.snapshot().calls, 2);
  assert.equal(transport.snapshot().maxCalls, 4);
  assert.equal(transport.snapshot().remainingCalls, 2);
  await transport.chat('coordinator', [{role: 'user', content: 'hi'}], []);
  await transport.chat('coordinator', [{role: 'user', content: 'hi'}], []);
  assert.deepEqual(recordedIds, [3, 4]);
  await assert.rejects(
    transport.chat('coordinator', [{role: 'user', content: 'hi'}], []),
    {code: 'WORKFLOW_CALL_BUDGET_EXCEEDED'},
  );
});


test('Flash follows the chosen project effort and a truncation retry cannot lower subsequent assignments',async()=>{
  const {loadModelProviders,resolveSelection}=await import('../server/model-providers.mjs');
  const registry=loadModelProviders({DEEPSEEK_API_KEY:'offline-placeholder',AISEP_V1_API_KEY:'offline-placeholder'});
  const selection=resolveSelection(null,registry);
  assert.deepEqual(selection,{provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'});
  for(const role of ['coordinator','knowledge','extractor','domain.schema','domain.unit','property.unit','semantic.auditor']) {
    for(const reasoningEffort of ['high','off','low','max']) {
      assert.equal(roleEffort(role,{...selection,reasoningEffort},registry,3),reasoningEffort,role);
    }
  }
  const calls=[];
  const {declarations:native}=modelingPromptExamples();
  const declarations={...native,units:[{id:'unit.action',actionIds:['action.review.complete'],queryIds:[],dependsOn:[],clauseIds:[]}],propertyUnits:[]};
  const {domain,domainPacket}=modelingAssignments();
  const {evidence,obligations}=auditPacket;
  const specialists=createV2Specialists({selection,modelClient:{registry,async chat(messages,tools,options){
    calls.push(options.reasoningEffort);
    if(calls.length===1)return {...response,content:'{"short":',finishReason:'length'};
    return modelResult(calls.length===2?declarations:domain);
  }}});
  assert.deepEqual(await specialists.runSingle('domain.schema',{evidence,obligations}),declarations);
  assert.deepEqual(await specialists.runSingle('domain.unit',domainPacket),domain);
  assert.deepEqual(calls,['high','low','high']);
});

test('repeat of an answered card is reconciled with exact answers once while unresolved gaps remain',async()=>{
 const text='The technician closes their own assignment.';
 const question='Who can mark an assignment complete?';const sourceId='source.answer';const clauseId=`clause.${sourceId}.0.${text.length}`;
 const evidence={sources:[{id:sourceId,kind:'user_stated',text}],clauses:[{sourceId,start:0,end:text.length}],interactionContext:[{id:'knowledge.question',text:question,answerSourceId:sourceId,entries:[{questionId:'gap.assignee',questionStart:0,questionEnd:question.length,answerStart:0,answerEnd:text.length}]}]};
 const frozen=structuredClone(evidence),asked=[];
 const result=id=>({gaps:[{id:'gap.'+id,question:id==='assignee'?question:'Who performs the final inspection?',kind:'user-fact',required:true,reason:'The responsible role needs to be selected.',options:[{id:'desk',label:'Desk',text:'The desk is responsible.'},{id:'owner',label:'Owner',text:'The owner is responsible.'}]}],obligations:[],knowledgeQuestions:[],decisions:[],clauseStatuses:[{clauseId,status:'ambiguous'}]});
 const specialists=createV2Specialists({selection,modelClient:{async chat(messages){asked.push(messages);return {...response,content:JSON.stringify(result(asked.length===1?'assignee':'inspection'))};}}});
 const extracted=await specialists.runSingle('extractor',{evidence});
 assert.equal(asked.length,2);assert.equal(extracted.gaps[0].id,'gap.inspection');assert.deepEqual(evidence,frozen);
 const body=JSON.parse(asked[0][1].content);assert.equal(body.answerPairs[0].answer,text);assert.equal(body.answerPairs[0].question,question);assert.equal(asked[1][1].content,asked[0][1].content);
 const second=await specialists.runSingle('extractor',{evidence});assert.equal(second.gaps[0].id,'gap.inspection');assert.equal(asked.length,3);
});
