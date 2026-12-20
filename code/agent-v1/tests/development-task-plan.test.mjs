import assert from 'node:assert/strict';
import {test} from 'node:test';
import {canonicalHash, computeSpecificationHashes} from '../server/requirements/identity.mjs';
import {developmentInputHash} from '../server/engine2/requirements-package-adapter.mjs';
import {
  buildDevelopmentTaskPlan, validateDevelopmentTaskPlan, developmentTaskImpact,
  selectDevelopmentTasks, readDevelopmentTaskPlan,
} from '../server/engine2/development-task-plan.mjs';

const hash = value => value.repeat(64);
function fixture(mutator = () => {}) {
  const source = id => ({id, kind: 'imported', text: `Exact evidence for ${id}.`});
  const field = id => ({id, name: id, valueType: {kind: 'text'}, nullable: false,
    nonEmpty: false, sourceRefs: ['source.schema']});
  const action = part => ({id: `action.${part}`, name: `Assess ${part}`, entityId: 'entity.inspection',
    sourceRefs: [`source.${part}`], inputFields: [], allowedRoles: ['role.inspector'], guard: null,
    effects: [{fieldId: `field.${part}`, value: {op: 'literal', value: 'pending'}}], notices: []});
  const specification = {schema: 'aisep-rdl-specification/1',
    model: {schema: 'aisep-requirements-model/2', id: 'model.inspection', title: 'Galaxy inspection',
      sources: ['schema', 'power', 'mechanical', 'query'].map(part => source(`source.${part}`)),
      roles: [{id: 'role.inspector', name: 'Inspector', sourceRefs: ['source.schema']}],
      entities: [{id: 'entity.inspection', name: 'Inspection', sourceRefs: ['source.schema'],
        fields: [field('field.power'), field('field.mechanical')]}],
      actions: [action('power'), action('mechanical')], constraints: [], goals: [], terms: [], qualities: [],
      acceptance: [{id: 'acceptance.power', text: 'Power can be assessed.', scenarioIds: ['scenario.power'],
        sourceRefs: ['source.power']}], questions: [], scenarios: [], presentation: {}},
    queryModule: {schema: 'aisep-rdl-query-module/1', id: 'queries.inspection',
      imports: {modelId: 'model.inspection', schema: 'aisep-requirements-model/2'},
      queries: [{id: 'query.power', name: 'Power results', sourceRefs: ['source.query'], inputFields: [],
        allowedRoles: ['role.inspector'], source: {op: 'field', id: 'field.power'}, rowVariable: 'row',
        visibility: {op: 'literal', value: true}, predicate: {op: 'literal', value: true},
        projection: {op: 'variable', name: 'row'}, resultType: {kind: 'text'}, orderBy: [],
        window: {offsetInputId: null, limitInputId: null}}]},
    scenarios: [{schema: 'aisep-rdl-scenario/2', id: 'scenario.power', name: 'Power assessment',
      sourceRefs: ['source.power'], acceptanceIds: ['acceptance.power'], initialWorld: {'field.power': 'unknown'},
      steps: [{id: 'step.power', kind: 'command', actionId: 'action.power', actorRoles: ['role.inspector'],
        input: {}, expect: {status: 'allowed', state: {'field.power': 'pending'}, notices: []}}]}],
    qualityMeasurements: [], presentationBindings: [], semanticPlans: []};
  mutator(specification);
  const implementationHash = hash('f');
  const specHash = computeSpecificationHashes(specification, {implementationHash}).specHash;
  const bindings = [
    ...specification.model.entities.map(item => ({kind: 'data', item})),
    ...specification.model.actions.map(item => ({kind: 'action', item})),
    ...specification.queryModule.queries.map(item => ({kind: 'query', item})),
  ].map(({kind, item}) => ({id: `contract.${kind}.${item.id}`, kind,
    requirementObjectId: item.id, objectHash: kind === 'query' ? null : canonicalHash(item), specHash,
    artifactPath: 'rdl/generated/business-service.mjs', entryPoint: `${kind}:${item.id}`,
    checkIds: [`${kind === 'action' ? 'command' : kind}:${item.id}`], bindingHash: canonicalHash({kind, item})}));
  const acceptanceBindings = specification.scenarios.map(item => ({id: `acceptance.scenario.${item.id}`,
    scenarioId: item.id, requirementObjectId: item.acceptanceIds[0], acceptanceIds: item.acceptanceIds,
    artifactPath: 'rdl/generated/business-service.mjs', entryPoint: `scenario:${item.id}`, specHash,
    checkIds: [`scenario:${item.id}`, ...item.steps.map(step => `step:${item.id}:${step.id}`)],
    stepIds: item.steps.map(step => step.id), bindingHash: canonicalHash(item)}));
  const input = {schema: 'aisep-rdl-development-input/1', version: 1,
    packageIdentity: {source: 'confirmed-space-release', specHash, verifiedPinsHash: hash('b'),
      verifiedPins: {specHash, implementationHash}, releaseHash: hash('c'), baselineId: 'baseline.galaxy'},
    requirements: {id: 'galaxy', title: 'Galaxy inspection'},
    tasks: ['data', 'action', 'query'].map(kind => ({id: `task.${kind}`,
      kind: {data: 'data', action: 'commands', query: 'queries'}[kind],
      requirementObjectIds: bindings.filter(binding => binding.kind === kind).map(binding => binding.requirementObjectId),
      contractBindingIds: bindings.filter(binding => binding.kind === kind).map(binding => binding.id),
      acceptanceBindingIds: [], artifactPaths: ['rdl/generated/business-service.mjs'], checkIds: [],
      status: 'pending_implementation'})),
    contractBindings: bindings, acceptanceBindings, qualityContracts: [], gaps: [],
    authority: {readOnly: true}, claims: {businessAcceptance: false}};
  return {developmentInput: {...input, inputHash: developmentInputHash(input)}, specification};
}
const node = (plan, objectId, kind) => plan.nodes.find(entry =>
  entry.requirementObjectIds.includes(objectId) && (!kind || entry.kind === kind));
const build = args => buildDevelopmentTaskPlan(args);

test('display, policy and stored data changes select different work without waiving verification', async () => {
  const {planDevelopmentChange} = await import('../server/engine2/change-plan.mjs');
  const previous = fixture();
  const before = {plan:build(previous),...previous};
  function compare(mutator) {
    const next = fixture(mutator);
    return planDevelopmentChange(before,{plan:build(next),...next});
  }
  const display = compare(spec=>{spec.model.title='Inspection results';});
  assert.equal(display.kind,'display');
  assert.deepEqual(display.added,['display']);
  assert.ok(display.omitted.includes('migration'));
  assert.ok(display.retained.includes('scenarios'));
  assert.ok(display.impact.unaffectedTaskIds.includes(node(before.plan,'action.mechanical','action').id));
  assert.equal(display.impact.executionAuthorized,false);
  const policy = compare(spec=>{spec.queryModule.queries[0].visibility.value=false;});
  assert.equal(policy.kind,'behavior');
  assert.ok(policy.impact.invalidatedTaskIds.includes(node(before.plan,'query.power','query').id));
  assert.ok(policy.impact.unaffectedTaskIds.includes(node(before.plan,'action.mechanical','action').id));
  const migration = compare(spec=>{spec.model.entities[0].fields.push({id:'field.external',name:'Serial',
    valueType:{kind:'text'},nullable:false,nonEmpty:true,sourceRefs:['source.schema']});});
  assert.equal(migration.kind,'storage');
  assert.ok(migration.added.includes('migration') && migration.added.includes('restart'));
  assert.ok(migration.retained.includes('scenarios'));
  assert.deepEqual(migration.fields.added,['entity.inspection/field.external']);
  assert.ok(!migration.omitted.includes('migration'));
  const changed = compare(spec=>{spec.model.entities[0].fields[0].nullable=true;});
  assert.deepEqual(changed.fields.changed,['entity.inspection/field.power']);
  assert.equal(changed.kind,'storage');
  const forged = fixture(); forged.specification.model.title='A changed title';
  assert.throws(()=>planDevelopmentChange(before,{plan:build(previous),...forged}),{code:'CHANGE_PLAN_UNVERIFIED'});
});

test('semantic tasks bind exact DSL references and one physical assembly producer', () => {
  const source = fixture(), plan = build(source);
  assert.equal(plan.schema, 'aisep-development-task-graph/2');
  assert.equal(validateDevelopmentTaskPlan(plan, source).valid, true);
  const power = node(plan, 'action.power', 'action'), mechanical = node(plan, 'action.mechanical', 'action');
  assert.notEqual(power.id, mechanical.id);
  assert.equal(power.sourcePins.some(pin => pin.id === 'source.power'), true);
  assert.equal(power.sourcePins.some(pin => pin.id === 'source.mechanical'), false);
  assert.equal(power.inputs.some(input => input.declarationId === 'field.power'), true);
  assert.equal(power.inputs.some(input => input.declarationId === 'field.mechanical'), false);
  const scenario = node(plan, 'acceptance.power', 'scenario');
  assert.equal(scenario.predecessorIds.includes(power.id), true);
  assert.equal(scenario.predecessorIds.includes(mechanical.id), false);
  assert.equal(plan.nodes.filter(entry => entry.outputs.some(output =>
    output.path === 'rdl/generated/business-service.mjs')).length, 1);
  assert.equal(power.outputs.some(output => output.path), false);
  assert.equal(plan.nodes.find(entry => entry.id === 'development.assembly').outputs.every(output =>
    /^[a-f0-9]{64}$/u.test(output.contractHash) && !Object.hasOwn(output, 'contentHash')), true);
  assert.deepEqual(plan, build(source));
  assert.equal(plan.planning.methodology.selectionPolicy, 'deterministic_catalog');
  assert.equal(plan.planning.lifecycle.requirementsReopened, false);
});

test('source and query declarations are independently hash verified', () => {
  const source = fixture();
  const changed = structuredClone(source);
  changed.specification.queryModule.queries[0].visibility.value = false;
  assert.throws(() => build(changed), {code: 'TASK_PLAN_SPECIFICATION_STALE'});
  const missing = structuredClone(source);
  missing.developmentInput.contractBindings[0].requirementObjectId = 'entity.missing';
  missing.developmentInput.inputHash = developmentInputHash(missing.developmentInput);
  assert.throws(() => build(missing), {code: 'TASK_PLAN_DECLARATION_MISSING'});
});

test('scoped revisions preserve unrelated tasks but invalidate assembly and real checks', () => {
  const previous = build(fixture());
  const next = build(fixture(spec => { spec.model.actions[0].effects[0].value.value = 'review_required'; }));
  assert.equal(node(previous, 'action.mechanical', 'action').definitionHash,
    node(next, 'action.mechanical', 'action').definitionHash);
  assert.notEqual(node(previous, 'action.power', 'action').definitionHash,
    node(next, 'action.power', 'action').definitionHash);
  const impact = developmentTaskImpact({previousPlan: previous, nextPlan: next});
  assert.equal(impact.unaffectedTaskIds.includes(node(next, 'action.mechanical', 'action').id), true);
  assert.equal(impact.invalidatedTaskIds.includes('development.assembly'), true);
  assert.equal(impact.invalidatedTaskIds.includes('development.checks'), true);
  assert.equal(impact.invalidatedTaskIds.includes('development.publication'), true);
  assert.equal(impact.invalidatedTaskIds.includes('development.runtime'), true);
  assert.equal(impact.reuseRequiresArtifactVerification, true);
});

test('a new field does not invalidate actions that do not consume that field', () => {
  const previous = build(fixture());
  const next = build(fixture(spec => spec.model.entities[0].fields.push({id: 'field.lcd', name: 'LCD',
    valueType: {kind: 'text'}, nullable: false, nonEmpty: false, sourceRefs: ['source.schema']})));
  assert.equal(node(previous, 'action.mechanical', 'action').definitionHash,
    node(next, 'action.mechanical', 'action').definitionHash);
  const impact = developmentTaskImpact({previousPlan: previous, nextPlan: next});
  assert.equal(impact.unaffectedTaskIds.includes(node(next, 'action.mechanical', 'action').id), true);
});

test('business literal values and record properties never become requirement dependencies', () => {
  const plan = build(fixture(spec => {
    spec.model.actions[0].effects[0].value = {op: 'literal', value: 'field.mechanical'};
    spec.scenarios[0].steps[0].input = {fieldId: 'field.mechanical'};
  }));
  assert.equal(node(plan, 'action.power', 'action').inputs.some(input => input.declarationId === 'field.mechanical'), false);
  assert.equal(node(plan, 'acceptance.power', 'scenario').declarationRefs.some(reference => reference.id === 'field.mechanical'), false);
});

test('query access policy changes invalidate the query even when the restricted legacy binding hash is unchanged', () => {
  const previousSource = fixture(), previous = build(previousSource);
  const nextSource = fixture(spec => { spec.queryModule.queries[0].visibility.value = false; });
  const priorQuery = previousSource.developmentInput.contractBindings.find(binding => binding.kind === 'query');
  nextSource.developmentInput.contractBindings.find(binding => binding.kind === 'query').bindingHash = priorQuery.bindingHash;
  nextSource.developmentInput.inputHash = developmentInputHash(nextSource.developmentInput);
  const next = build(nextSource);
  assert.notEqual(node(previous, 'query.power', 'query').definitionHash, node(next, 'query.power', 'query').definitionHash);
  assert.equal(node(previous, 'action.mechanical', 'action').definitionHash, node(next, 'action.mechanical', 'action').definitionHash);
});

test('removed tasks retain tombstones and unknown declared dependencies fail closed', () => {
  const previous = build(fixture());
  const next = build(fixture(spec => { spec.scenarios = []; spec.model.acceptance = []; }));
  const impact = developmentTaskImpact({previousPlan: previous, nextPlan: next});
  assert.equal(impact.removedTaskIds.includes('verify.acceptance.scenario.scenario.power'), true);
  assert.equal(impact.tombstones.some(entry => entry.taskId === 'verify.acceptance.scenario.scenario.power' && /^[a-f0-9]{64}$/u.test(entry.definitionHash)), true);
  assert.throws(() => build(fixture(spec => { spec.scenarios[0].steps[0].actionId = 'action.unknown'; })),
    {code: 'TASK_PLAN_REFERENCE_UNKNOWN'});
});

test('actual current per-binding and scenario checks prove only their own tasks', () => {
  const source = fixture(), base = build(source), identity = base.source;
  const files = [{path: 'rdl/generated/business-service.mjs', sha256: hash('d'), bytes: 200},
    {path: 'rdl/generated/generated-contract.json', sha256: hash('e'), bytes: 100}];
  const executionEvidence = {run: {source: identity, id: 'run-1', status: 'completed'},
    generated: {source: identity, manifestHash: hash('1'), files},
    checks: {source: identity, reportHash: hash('2'), ok: false, checks: [
      {id: 'rdl-binding:action.power', level: 'info'},
      {id: 'rdl-binding:action.mechanical', level: 'fail'},
      {id: 'rdl-scenario:scenario.power', level: 'info'},
    ]}};
  const plan = build({...source, executionEvidence});
  assert.equal(node(plan, 'action.power', 'action').status, 'completed');
  assert.equal(node(plan, 'action.mechanical', 'action').status, 'failed');
  assert.equal(node(plan, 'acceptance.power', 'scenario').status, 'completed');
  assert.equal(plan.nodes.find(entry => entry.id === 'development.checks').status, 'failed');
  assert.equal(plan.nodes.find(entry => entry.id === 'development.publication').status, 'blocked');
  assert.equal(plan.planHash, base.planHash);
  const claims = build({...source, executionEvidence: {run: {source: identity, id: 'run-2', status: 'completed'}}});
  assert.equal(node(claims, 'action.power', 'action').status, 'pending');
  const stale = structuredClone(executionEvidence);
  stale.checks.source.inputHash = hash('9');
  const rejected = build({...source, executionEvidence: stale});
  assert.equal(node(rejected, 'action.power', 'action').status, 'pending');
  assert.equal(rejected.gaps.some(gap => gap.code === 'TASK_PLAN_EVIDENCE_STALE'), true);
  const incomplete = build({...source, executionEvidence: {...executionEvidence,
    checks: {...executionEvidence.checks, ok: true, checks: [{id: 'unrelated-check', level: 'info'}]}}});
  assert.equal(incomplete.nodes.find(entry => entry.id === 'development.checks').status, 'pending');
  assert.equal(incomplete.gaps.some(gap => gap.code === 'TASK_PLAN_CHECK_COVERAGE_INCOMPLETE'), true);
});

test('selection follows declared predecessors and cannot choose missing or blocked tasks silently', () => {
  const source = fixture(), plan = build(source), power = node(plan, 'action.power', 'action');
  const selection = selectDevelopmentTasks({plan, taskIds: [power.id]});
  assert.equal(selection.selectedTaskIds.includes(power.id), true);
  assert.equal(selection.selectedTaskIds.includes(node(plan, 'action.mechanical', 'action').id), false);
  assert.equal(selection.selectedTaskIds.indexOf('development.input') < selection.selectedTaskIds.indexOf(power.id), true);
  assert.equal(selection.executionAuthorized, false);
  assert.equal(selectDevelopmentTasks({plan, taskIds: [power.id], includeDependencies: false}).omittedPrerequisiteTaskIds.length > 0, true);
  assert.throws(() => selectDevelopmentTasks({plan, taskIds: ['unknown']}), {code: 'TASK_PLAN_TASK_UNKNOWN'});
  const exact = readDevelopmentTaskPlan({plan, taskId: power.id});
  assert.equal(exact.task.definitionHash, power.definitionHash);
  assert.equal(exact.readOnly, true);
  assert.equal(readDevelopmentTaskPlan({plan}).taskCount, plan.nodes.length);
});

test('validator rejects dependency cycles, duplicate physical ownership and forged definitions', () => {
  const plan = build(fixture());
  const altered = structuredClone(plan);
  altered.nodes[1].title = 'Forged task';
  assert.equal(validateDevelopmentTaskPlan(altered).valid, false);
  const cyclic = structuredClone(plan);
  cyclic.edges.push({source: 'development.runtime', target: 'development.input',
    artifactId: cyclic.nodes.at(-1).outputs[0].id, type: cyclic.nodes.at(-1).outputs[0].type,
    propagatesChange: true});
  assert.equal(validateDevelopmentTaskPlan(cyclic).issues.some(issue => issue.code === 'TASK_PLAN_CYCLE'), true);
  const duplicate = structuredClone(plan);
  duplicate.nodes[1].outputs.push({...duplicate.nodes.find(entry => entry.id === 'development.assembly').outputs[0]});
  assert.equal(validateDevelopmentTaskPlan(duplicate).issues.some(issue => issue.code === 'TASK_PLAN_PRODUCER_AMBIGUOUS'), true);
});
