// Read-only semantic planning over the adopted RDL. Execution remains owned by
// engine2; this module never schedules work, writes files or accepts requirements.
import {canonicalHash, computeSpecificationHashes} from '../requirements/identity.mjs';
import {developmentInputHash, validateDevelopmentInput, GENERATED_SERVICE_RELATIVE_PATH,
  GENERATED_CONTRACT_RELATIVE_PATH, DEVELOPMENT_INPUT_RELATIVE_PATH} from './requirements-package-adapter.mjs';
import {buildDevelopmentTaskGraph, developmentTaskGraphSource} from './development-task-graph.mjs';
import {projectPresentationEffects,requireEffectProjection} from './presentation-effects.mjs';

export const DEVELOPMENT_TASK_PLAN_SCHEMA = 'aisep-development-task-graph/2';
export const DEVELOPMENT_TASK_SELECTION_SCHEMA = 'aisep-development-task-selection/1';
const list = value => Array.isArray(value) ? value : [];
const unique = values => [...new Set(values)].sort();
const hashText = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const clone = value => structuredClone(value);
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const same = (left, right) => canonicalHash(left) === canonicalHash(right);
const fault = (code, message, details = {}) => Object.assign(new Error(message), {code, ...details});
const issue = (code, message, taskId = null) => ({code, message, taskId});
const pathValid = value => typeof value === 'string' && Boolean(value) && !value.includes('\\') &&
  !value.startsWith('/') && !/^[a-z]:/iu.test(value) && !value.split('/').some(part => ['', '.', '..'].includes(part));
const artifactId = id => `artifact.declaration.${id}`;
const contributionId = id => `artifact.contribution.${id}`;
const fieldArtifactId = id => `artifact.field.${id}`;

// A bounded, versioned policy selected after requirements adoption. These are
// planning rules, not claims of standards certification or an imported scheduler.
const METHOD_CATALOG = Object.freeze({version: 'aisep-development-methods/1', entries: [
  {id: 'iterative_verified_delivery', label: 'Iterative verified delivery',
    conditions: ['adopted_requirements', 'independent_execution_evidence'],
    selectionWeights: {stateful: 2, roleControlled: 1, independentScenarios: 3, externalPlatformBindings: 2, qualityObligations: 2},
    stages: ['implementation', 'verification', 'publication', 'runtime']},
  {id: 'sequential_verified_delivery', label: 'Sequential verified delivery',
    conditions: ['adopted_requirements', 'single_delivery'],
    selectionWeights: {singleOperation: 2, stateless: 2},
    stages: ['implementation', 'verification', 'publication', 'runtime']},
]});
const TEMPLATE_DEFINITIONS = Object.freeze([
  {id: 'template.rdl.data', version: '1', kind: 'data', requirements: ['field_types', 'source_refs', 'state_comparison']},
  {id: 'template.rdl.action', version: '1', kind: 'action', requirements: ['inputs', 'roles', 'guard', 'effects', 'notices']},
  {id: 'template.rdl.query', version: '1', kind: 'query', requirements: ['source', 'visibility', 'predicate', 'projection', 'ordering']},
  {id: 'template.rdl.assembly', version: '1', kind: 'assembly', requirements: ['single_writer', 'contract_entries', 'file_hashes']},
  {id: 'template.rdl.scenario', version: '1', kind: 'scenario', requirements: ['independent_expectations', 'real_entry_invocations', 'complete_comparison']},
]);
const templateFor = kind => {
  const definition = TEMPLATE_DEFINITIONS.find(entry => entry.kind === kind);
  return definition ? {id: definition.id, version: definition.version, contentHash: canonicalHash(definition)} : null;
};

function assertSource(input, specification) {
  const checked = validateDevelopmentInput(input);
  if (!checked.valid || !hashText(input?.inputHash) || developmentInputHash(input) !== input.inputHash) {
    throw fault('TASK_PLAN_SOURCE_INVALID', 'The task plan requires an exact, hash-bound adopted development input.', {issues: checked.issues});
  }
  const implementationHash = input.packageIdentity?.verifiedPins?.implementationHash ??
    input.packageIdentity?.specIdentity?.implementationHash;
  if (!specification || !hashText(implementationHash)) {
    throw fault('TASK_PLAN_SPECIFICATION_REQUIRED', 'Exact adopted specification bytes and the pinned language implementation are required.');
  }
  if (computeSpecificationHashes(specification, {implementationHash}).specHash !== input.packageIdentity.specHash) {
    throw fault('TASK_PLAN_SPECIFICATION_STALE', 'The specification does not match the adopted development input.');
  }
  requireEffectProjection(input.presentationEffects,projectPresentationEffects(specification,
    {operationIds:new Set(input.contractBindings.filter(b=>b.kind==='query').map(b=>b.requirementObjectId))}));
}

function declarationIndex(specification) {
  const records = new Map(), fields = new Map();
  const add = (item, kind, ownerId = null) => {
    if (!item || typeof item.id !== 'string' || !item.id || records.has(item.id)) {
      throw fault('TASK_PLAN_DECLARATION_AMBIGUOUS', 'Requirement declarations need unique explicit identities.');
    }
    const value = kind === 'entity' ? Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'fields')) : item;
    records.set(item.id, {id: item.id, kind, ownerId, value, contentHash: canonicalHash(value)});
  };
  const model = specification.model ?? {};
  for (const [collection, kind] of [['sources', 'source'], ['roles', 'role'], ['terms', 'term'],
    ['entities', 'entity'], ['actions', 'action'], ['constraints', 'constraint'], ['goals', 'goal'],
    ['qualities', 'quality'], ['acceptance', 'acceptance']]) {
    for (const item of list(model[collection])) {
      add(item, kind);
      if (kind === 'entity') for (const field of list(item.fields)) {
        add(field, 'field', item.id); fields.set(field.id, item.id);
      }
    }
  }
  for (const query of list(specification.queryModule?.queries)) add(query, 'query');
  for (const scenario of list(specification.scenarios)) add(scenario, 'scenario');
  return {records, fields};
}

// Only grammar-defined references count. Literal business strings, record keys
// and local variables that happen to equal an object ID never create edges.
function directReferences(value, records, result = new Set()) {
  if (Array.isArray(value)) { value.forEach(item => directReferences(item, records, result)); return result; }
  if (!value || typeof value !== 'object') return result;
  if (value.op === 'literal') return result;
  if (value.op === 'field' && records.has(value.id)) result.add(value.id);
  const scalarKeys = new Set(['entityId', 'roleId', 'enumId', 'actionId', 'queryId', 'fieldId']);
  const arrayKeys = new Set(['sourceRefs', 'allowedRoles', 'actorRoles', 'acceptanceIds']);
  for (const [key, item] of Object.entries(value)) {
    if (['initialWorld', 'initialState'].includes(key)) {
      for (const id of Object.keys(item ?? {})) if (records.get(id)?.kind === 'field') result.add(id);
      continue;
    }
    if (key === 'expect') {
      for (const id of Object.keys(item?.state ?? {})) if (records.get(id)?.kind === 'field') result.add(id);
      continue;
    }
    if (['input', 'orderBy', 'presentation'].includes(key)) continue;
    if (['entityId', 'roleId', 'enumId', 'actionId', 'queryId'].includes(key) && typeof item === 'string' && !records.has(item)) {
      throw fault('TASK_PLAN_REFERENCE_UNKNOWN', `The declared ${key} reference ${item} has no adopted definition.`);
    }
    if (scalarKeys.has(key) && !(key === 'fieldId' && value.op === 'get') && records.has(item)) result.add(item);
    if (arrayKeys.has(key)) for (const id of list(item)) {
      if (!records.has(id)) throw fault('TASK_PLAN_REFERENCE_UNKNOWN', `The declared ${key} reference ${id} has no adopted definition.`);
      result.add(id);
    }
    directReferences(item, records, result);
  }
  return result;
}

function semanticReferences(id, index, {kind, specification} = {}) {
  if (!index.records.has(id)) throw fault('TASK_PLAN_DECLARATION_MISSING', `No exact declaration exists for ${id}.`);
  const pending = [id], found = new Set();
  if (kind === 'data') for (const [field, owner] of index.fields) if (owner === id) pending.push(field);
  if (kind === 'action') {
    const action = index.records.get(id).value;
    for (const constraint of list(specification.model?.constraints)) if (constraint.entityId === action.entityId) pending.push(constraint.id);
  }
  while (pending.length) {
    const current = pending.pop();
    if (found.has(current)) continue;
    found.add(current);
    const record = index.records.get(current);
    for (const reference of directReferences(record.value, index.records)) if (!found.has(reference)) pending.push(reference);
    if (record.kind === 'field' && record.ownerId) pending.push(record.ownerId);
  }
  return [...found].sort().map(reference => index.records.get(reference));
}

function planningArtifacts(input, specification, planningContext) {
  const bindings = list(input.contractBindings), model = specification.model;
  const project = {schema: 'aisep-project-characterization/1', surface: 'web',
    requirementsAuthority: 'adopted_development_input',
    characteristics: {stateful: bindings.some(binding => binding.kind === 'data'),
      roleControlled: list(model.roles).length > 0, independentScenarios: list(input.acceptanceBindings).length > 0,
      externalPlatformBindings: list(planningContext.platformBindings).length > 0,
      qualityObligations: list(input.qualityContracts).length > 0},
    counts: {commands: bindings.filter(binding => binding.kind === 'action').length,
      queries: bindings.filter(binding => binding.kind === 'query').length,
      entities: bindings.filter(binding => binding.kind === 'data').length,
      scenarios: list(input.acceptanceBindings).length}};
  const signals = {...project.characteristics, singleOperation: project.counts.commands + project.counts.queries === 1,
    stateless: !project.characteristics.stateful};
  const ranked = METHOD_CATALOG.entries.map(method => ({method,
    score: Object.entries(method.selectionWeights).reduce((total, [signal, weight]) => total + (signals[signal] ? weight : 0), 0),
    matchedSignals: Object.keys(method.selectionWeights).filter(signal => signals[signal])})).sort((left, right) =>
      right.score - left.score || compare(left.method.id, right.method.id));
  const methodology = {schema: 'aisep-methodology-selection/1', selectionPolicy: 'deterministic_catalog',
    catalogVersion: METHOD_CATALOG.version, catalogHash: canonicalHash(METHOD_CATALOG),
    selected: clone(ranked[0].method), score: ranked[0].score, matchedSignals: ranked[0].matchedSignals,
    rationale: ['Requirements are already adopted.', 'Scoped iterations preserve independent requirement bindings.',
      'Generated entry points require independent execution evidence.'],
    alternatives: ranked.slice(1).map(entry => ({id: entry.method.id, score: entry.score,
      matchedSignals: entry.matchedSignals, selected: false}))};
  const lifecycle = {schema: 'aisep-development-lifecycle/1', methodologyId: methodology.selected.id,
    stages: methodology.selected.stages.map((id, position, values) => ({id,
      predecessorIds: position ? [values[position - 1]] : [], evidenceRequired: true})),
    requirementsReopened: false, taskExecutionAuthority: 'existing_engine2_run',
    businessHumanReview: 'separate_domain_gate', deliveryConfirmation: 'separate_user_action'};
  const templates = {schema: 'aisep-development-template-bindings/1', lifecycleSchema: lifecycle.schema,
    lifecycleHash: canonicalHash(lifecycle), methodologyId: methodology.selected.id,
    bindings: TEMPLATE_DEFINITIONS.map(definition => ({...clone(definition), contentHash: canonicalHash(definition)}))};
  return {project, methodology, lifecycle, templates};
}

// A planned artifact has a semantic contract, not a predicted file digest.
// Observed bytes appear only in independently verified execution evidence.
function output(id, type, contractHash, extra = {}) { return {id, type, contractHash, ...extra}; }
function consume(producer, artifact, extra = {}) {
  return {artifactId: artifact.id, type: artifact.type, contractHash: artifact.contractHash,
    sourceNodeId: producer.id, propagatesChange: true, ...extra};
}
function task(id, kind, title, values = {}) {
  return {id, kind, title, stage: 'implementation', automation: 'automatic', executionKind: 'model',
    taskIds: [], requirementObjectIds: [], contractBindingIds: [], acceptanceBindingIds: [],
    checkIds: [], declarationRefs: [], sourcePins: [], inputs: [], outputs: [], templateRef: null, ...values};
}
function definitionOf(node) {
  const {status, evidence, predecessorIds, successorIds, definitionHash, ...definition} = node;
  return definition;
}
export const developmentTaskDefinitionHash = node => canonicalHash(definitionOf(node));
export const developmentTaskPlanHash = plan => canonicalHash({schema: plan.schema, source: plan.source,
  planning: plan.planning, nodes: list(plan.nodes).map(definitionOf), edges: plan.edges});

function buildDefinition(input, specification, planningContext) {
  const index = declarationIndex(specification), source = developmentTaskGraphSource(input);
  const planning = planningArtifacts(input, specification, planningContext);
  const nodes = [], declarationOutputs = new Map();
  const root = task('development.input', 'input', 'Adopted requirements', {stage: 'planning', executionKind: 'source',
    outputs: [output('artifact.development-input', 'aisep-rdl-development-input/1', input.inputHash,
      {path: DEVELOPMENT_INPUT_RELATIVE_PATH}), ...[...index.records.values()].map(record => {
      const artifact = output(artifactId(record.id), `aisep-rdl-${record.kind}-declaration/1`, record.contentHash,
        {declarationId: record.id}); declarationOutputs.set(record.id, artifact); return artifact;
    })]});
  nodes.push(root);
  let previous = root, previousArtifact = root.outputs[0];
  for (const [key, title] of [['project', 'Project characterization'], ['methodology', 'Methodology selection'],
    ['lifecycle', 'Lifecycle specification'], ['templates', 'Template bindings']]) {
    const artifact = output(`artifact.planning.${key}`, planning[key].schema, canonicalHash(planning[key]));
    const entry = task(`planning.${key}`, key, title, {stage: 'planning', executionKind: 'deterministic',
      inputs: [consume(previous, previousArtifact)], outputs: [artifact]});
    nodes.push(entry); previous = entry; previousArtifact = artifact;
  }
  const templatesNode = previous, dataNodes = new Map(), bindingNodes = new Map();
  const bindings = [...list(input.contractBindings)].sort((left, right) =>
    ({data: 0, action: 1, query: 2}[left.kind] - {data: 0, action: 1, query: 2}[right.kind]) || compare(left.id, right.id));
  for (const binding of bindings) {
    const references = semanticReferences(binding.requirementObjectId, index, {kind: binding.kind, specification});
    const declaration = index.records.get(binding.requirementObjectId);
    if (declaration.kind !== ({data: 'entity', action: 'action', query: 'query'}[binding.kind])) {
      throw fault('TASK_PLAN_DECLARATION_TYPE_MISMATCH', `Binding ${binding.id} has a different declaration type.`);
    }
    if (!pathValid(binding.artifactPath) || binding.artifactPath !== GENERATED_SERVICE_RELATIVE_PATH) {
      throw fault('TASK_PLAN_ARTIFACT_OWNERSHIP_INVALID', 'The current service assembly has one declared physical output path.');
    }
    const templateRef = templateFor(binding.kind);
    const declarationRefs = references.map(({id, kind, contentHash}) => ({id, kind, contentHash}));
    const entry = task(`implement.${binding.id}`, binding.kind,
      `Implement ${declaration.value.name || binding.requirementObjectId}`, {
        taskIds: list(input.tasks).filter(item => list(item.contractBindingIds).includes(binding.id)).map(item => item.id),
        requirementObjectIds: [binding.requirementObjectId], contractBindingIds: [binding.id],
        checkIds: list(binding.checkIds), templateRef, declarationRefs,
        sourcePins: references.filter(record => record.kind === 'source').map(record =>
          ({id: record.id, kind: 'requirements-source', contentHash: record.contentHash})),
        inputs: [consume(templatesNode, templatesNode.outputs[0]), ...references.map(record =>
          consume(root, declarationOutputs.get(record.id), {declarationId: record.id}))],
        outputs: [output(contributionId(binding.id), 'aisep-logical-binding-contribution/1',
          canonicalHash({bindingHash: binding.bindingHash, declarationRefs, templateRef}))],
      });
    if (binding.kind === 'data') {
      entry.outputs.push(output(`artifact.entity.${binding.requirementObjectId}`, 'aisep-rdl-entity-binding/1',
        declaration.contentHash, {declarationId: declaration.id}));
      for (const reference of references.filter(record => record.kind === 'field' && record.ownerId === binding.requirementObjectId)) {
        entry.outputs.push(output(fieldArtifactId(reference.id), 'aisep-rdl-field-binding/1', reference.contentHash,
          {declarationId: reference.id}));
      }
      dataNodes.set(binding.requirementObjectId, entry);
    } else {
      for (const reference of references.filter(record => ['field', 'entity'].includes(record.kind))) {
        const producer = dataNodes.get(reference.ownerId ?? reference.id);
        const artifact = producer?.outputs.find(item => item.declarationId === reference.id);
        if (producer && artifact) entry.inputs.push(consume(producer, artifact, {declarationId: reference.id}));
      }
    }
    nodes.push(entry); bindingNodes.set(binding.id, entry);
  }
  const assembly = task('development.assembly', 'assembly', 'Assemble generated service', {
    executionKind: 'model', templateRef: templateFor('assembly'),
    contractBindingIds: bindings.map(binding => binding.id), requirementObjectIds: bindings.map(binding => binding.requirementObjectId),
    inputs: [consume(templatesNode, templatesNode.outputs[0]), ...[...bindingNodes.values()].map(entry => consume(entry, entry.outputs[0]))],
    outputs: [output('artifact.generated-service', 'aisep-generated-source/1',
      canonicalHash(bindings.map(binding => bindingNodes.get(binding.id).outputs[0].contractHash)), {path: GENERATED_SERVICE_RELATIVE_PATH}),
    output('artifact.generated-contract', 'aisep-rdl-generated-contract/1',
      canonicalHash([...bindings, ...list(input.acceptanceBindings)]), {path: GENERATED_CONTRACT_RELATIVE_PATH})],
  });
  nodes.push(assembly);
  const verificationNodes = [];
  const effects = list(input.presentationEffects);
  const effectArtifact = effect => output(`artifact.${effect.id}`, 'aisep-presentation-effect/1',canonicalHash(effect));
  const basis = (effect,family,reason) => ({basis:{family,reason,sourceId:effect.sourceId,version:effect.version}});
  root.outputs.push(...effects.map(effectArtifact));
  let applicationAssembly = null;
  if (input.applicationProfile) {
    const profile = input.applicationProfile;
    const profileArtifact = output('artifact.application-profile', profile.schema, profile.profileHash);
    root.outputs.push(profileArtifact);
    applicationAssembly = task('application.assembly', 'application-assembly', 'Build Web, backend and SQLite application', {
      sourcePins: [{id: profile.source.sourceId, kind: 'application-contract', contentHash: profile.source.sourceSha256},
        ...profile.contract.libraries.flatMap(library => library.files.map(file => ({id: `${library.id}:${file.path}`,
          kind: library.role, contentHash: file.sha256})))],
      inputs: [consume(root, profileArtifact), consume(templatesNode, templatesNode.outputs[0]), ...assembly.outputs.map(artifact => consume(assembly, artifact)),
        ...effects.map(e=>consume(root,effectArtifact(e),basis(e,'template','Bind the required interaction in the application template.')))],
      outputs: profile.contract.package.files.map(file => output(`artifact.application-file.${file}`, 'aisep-application-source/1',
        canonicalHash({profileHash: profile.profileHash, path: file}), {path: profile.contract.package.root + '/' + file})),
    });
    nodes.push(applicationAssembly);
    const suiteNodes = profile.contract.verification.suites.map(suite => task(`verify.application.${suite.id}`, 'application-check', `Verify application: ${suite.id}`, {
      stage: 'verification', executionKind: 'checker', checkIds: [`application-suite:${suite.id}`],
      sourcePins: [{id: suite.id, kind: 'registered-independent-suite', contentHash: suite.sha256}],
      inputs: [consume(root, profileArtifact), ...applicationAssembly.outputs.map(artifact => consume(applicationAssembly, artifact))],
      outputs: [output(`artifact.application-suite.${suite.id}`, 'aisep-application-suite-result/1',
        canonicalHash({profileHash: profile.profileHash, suite}))],
    }));
    const certificate = task('application.certificate', 'application-certificate', 'Certify exact generated application', {
      stage: 'verification', executionKind: 'checker',
      inputs: [consume(root, profileArtifact), ...suiteNodes.map(entry => consume(entry, entry.outputs[0]))],
      outputs: [output('artifact.application-certificate', 'aisep-generated-application-certificate/1',
        canonicalHash({profileHash: profile.profileHash, suites: profile.contract.verification.suites}))],
    });
    nodes.push(...suiteNodes, certificate);
    verificationNodes.push(certificate);
  }
  for (const effect of effects) {
    const derived = list(effect.derivedEffectIds).map(id=>effects.find(e=>e.id===id));
    const sourceIds = [effect,...derived].flatMap(e=>[...list(e.priorSources),e].map(s=>s.sourceId));
    const sources = [...new Set(sourceIds)].map(id=>index.records.get(id));
    const query = [...bindingNodes.values()].find(n=>n.kind==='query' && n.requirementObjectIds.includes(effect.queryId));
    const entry = task(`verify.${effect.id}`, 'presentation-effect-check', `Verify ${effect.kind} · ${effect.quote}`, {
      stage:'verification',executionKind:'checker',effect:clone(effect),checkIds:[effect.checkId],taskIds:query.taskIds,
      requirementObjectIds:[effect.queryId,effect.id],contractBindingIds:query.contractBindingIds,
      sourcePins:sources.map(source=>({id:source.id,kind:'requirements-source',contentHash:source.contentHash})),
      inputs:[consume(root,effectArtifact(effect),basis(effect,'artifact','Use the exact reviewed binding and ordered columns.')),
        ...derived.map(e=>consume(root,effectArtifact(e),basis(e,'artifact','Verify the appended column against its reviewed rounding rule.'))),
        consume(query,query.outputs[0],basis(effect,'artifact','Observe the authorized query projection.')),
        ...list(applicationAssembly?.outputs).map(file=>consume(applicationAssembly,file,
          basis(effect,'stage','Check the assembled application bytes before publication.')))],
      outputs:[output(`artifact.observation.${effect.id}`,'aisep-presentation-observation/1',
        canonicalHash({effect,profileHash:input.applicationProfile?.profileHash??null}))],
    });
    nodes.push(entry);verificationNodes.push(entry);
  }
  for (const binding of bindings) {
    const implementation = bindingNodes.get(binding.id);
    const entry = task(`verify.${binding.id}`, 'binding-check', `Verify ${index.records.get(binding.requirementObjectId).value.name || binding.requirementObjectId}`, {
      stage: 'verification', executionKind: 'checker', requirementObjectIds: [binding.requirementObjectId],
      contractBindingIds: [binding.id], checkIds: [`rdl-binding:${binding.requirementObjectId}`],
      inputs: [consume(implementation, implementation.outputs[0]), ...assembly.outputs.map(artifact => consume(assembly, artifact))],
      outputs: [output(`artifact.verification.${binding.id}`, 'aisep-binding-verification/1',
        canonicalHash({bindingHash: binding.bindingHash, assembly: assembly.outputs.map(artifact => artifact.contractHash)}))],
    });
    nodes.push(entry); verificationNodes.push(entry);
  }
  for (const binding of [...list(input.acceptanceBindings)].sort((left, right) => compare(left.id, right.id))) {
    const references = semanticReferences(binding.scenarioId, index, {kind: 'scenario', specification});
    const declaration = index.records.get(binding.scenarioId);
    if (declaration.kind !== 'scenario') throw fault('TASK_PLAN_DECLARATION_TYPE_MISMATCH', 'An acceptance binding requires an exact scenario declaration.');
    const referencedTasks = [...bindingNodes.values()].filter(entry => entry.requirementObjectIds.some(id =>
      references.some(reference => ['action', 'query'].includes(reference.kind) && reference.id === id)));
    const entry = task(`verify.${binding.id}`, 'scenario', `Execute ${declaration.value.name || binding.scenarioId}`, {
      stage: 'verification', executionKind: 'checker', templateRef: templateFor('scenario'),
      requirementObjectIds: unique([binding.scenarioId, binding.requirementObjectId, ...list(binding.acceptanceIds)]),
      acceptanceBindingIds: [binding.id], checkIds: [`rdl-scenario:${binding.scenarioId}`, ...list(binding.checkIds)],
      declarationRefs: references.map(({id, kind, contentHash}) => ({id, kind, contentHash})),
      sourcePins: references.filter(record => record.kind === 'source').map(record =>
        ({id: record.id, kind: 'requirements-source', contentHash: record.contentHash})),
      inputs: [...references.map(record => consume(root, declarationOutputs.get(record.id), {declarationId: record.id})),
        ...referencedTasks.map(entry => consume(entry, entry.outputs[0])), ...assembly.outputs.map(artifact => consume(assembly, artifact))],
      outputs: [output(`artifact.scenario.${binding.scenarioId}`, 'aisep-independent-scenario-verification/1',
        canonicalHash({bindingHash: binding.bindingHash, scenarioHash: declaration.contentHash,
          assembly: assembly.outputs.map(artifact => artifact.contractHash)}))],
    });
    nodes.push(entry); verificationNodes.push(entry);
  }
  const checks = task('development.checks', 'checks', 'Aggregate independent checks', {
    stage: 'verification', executionKind: 'checker', checkIds: unique(verificationNodes.flatMap(entry => entry.checkIds)),
    inputs: verificationNodes.map(entry => consume(entry, entry.outputs[0],entry.effect?
      basis(entry.effect,'review','Require independent observation of this interaction before release.'):{})),
    outputs: [output('artifact.implementation-checks', 'aisep-rdl-checks/1',
      canonicalHash(verificationNodes.map(entry => entry.outputs[0].contractHash)), {path: 'rdl/checks/rdl-checks.json'})],
  });
  const publication = task('development.publication', 'publication', 'Publish checked revision', {
    stage: 'publication', executionKind: 'service', inputs: [consume(checks, checks.outputs[0]), ...assembly.outputs.map(artifact => consume(assembly, artifact)),
      ...(applicationAssembly ? applicationAssembly.outputs.map(artifact => consume(applicationAssembly, artifact)) : [])],
    outputs: [output('artifact.published-revision', 'aisep-published-revision/1',
      canonicalHash({checks: checks.outputs[0].contractHash, assembly: assembly.outputs.map(artifact => artifact.contractHash)}))],
  });
  const runtime = task('development.runtime', 'runtime', 'Verify deployed system', {
    stage: 'runtime', executionKind: 'service', inputs: [consume(publication, publication.outputs[0]), consume(checks, checks.outputs[0])],
    outputs: [output('artifact.runtime-checks', 'aisep-runtime-verification/1', publication.outputs[0].contractHash,
      {path: 'runtime-verification.json'})],
  });
  nodes.push(checks, publication, runtime);
  for(const question of list(specification.model.questions).filter(q=>q.blocking && !q.answer)) {
    for(const node of nodes) if(node===publication || node.sourcePins.some(pin=>list(question.sourceRefs).includes(pin.id))) {
      (node.unresolved??=[]).push({family:'ambiguity',sourceId:question.id,version:1,reason:question.text});
    }
  }
  const edges = nodes.flatMap(target => target.inputs.map(input => ({source: input.sourceNodeId, target: target.id,
    artifactId: input.artifactId, type: input.type, propagatesChange: input.propagatesChange,...(input.basis?{basis:input.basis}:{})})));
  for (const entry of nodes) {
    entry.definitionHash = developmentTaskDefinitionHash(entry);
    entry.predecessorIds = unique(edges.filter(edge => edge.target === entry.id).map(edge => edge.source));
    entry.successorIds = unique(edges.filter(edge => edge.source === entry.id).map(edge => edge.target));
  }
  return {schema: DEVELOPMENT_TASK_PLAN_SCHEMA, source, planning, nodes, edges};
}

function projectEvidence(plan, input, current, evidence) {
  const gaps = [];
  const checkEvidence = evidence.checks;
  const checksCurrent = checkEvidence && same(checkEvidence.source ?? null, plan.source) && hashText(checkEvidence.reportHash);
  if (checkEvidence && !checksCurrent) gaps.push(issue('TASK_PLAN_EVIDENCE_STALE', 'Task evidence does not match the current adopted source.'));
  const checks = checksCurrent ? list(checkEvidence.checks) : [];
  const observe = id => {
    const matching = checks.filter(check => check.id === id);
    if (!matching.length) return null;
    return {status: matching.some(check => ['fail', 'error'].includes(check.level)) ? 'failed'
      : matching.every(check => ['pass', 'passed', 'info', 'ok'].includes(check.level)) ? 'completed' : 'pending',
    evidence: [{kind: 'independent_check', reportHash: checkEvidence.reportHash, checkIds: [id]}]};
  };
  const profile = input.applicationProfile, application = evidence.application;
  const appCurrent = Boolean(profile && application && same(application.source ?? null, plan.source)
    && application.profileHash === profile.profileHash && application.ok === true && hashText(application.bindingHash)
    && hashText(application.certificate?.sha256) && Number.isSafeInteger(application.certificate?.bytes) && application.certificate.bytes > 0
    && Array.isArray(application.files) && application.files.every(file => file && pathValid(file.path) && hashText(file.sha256)
      && Number.isSafeInteger(file.bytes) && file.bytes >= 0)
    && same(application.files.map(file => file.path).toSorted(compare), [...profile.contract.package.files].sort(compare))
    && application.packageManifestHash === canonicalHash(application.files)
    && Array.isArray(application.suites) && application.suites.length === profile.contract.verification.suites.length
    && application.suites.every((suite, index) => suite?.id === profile.contract.verification.suites[index].id
      && suite.sha256 === profile.contract.verification.suites[index].sha256 && suite.passed === true && hashText(suite.resultHash)));
  if (profile && application && !appCurrent) gaps.push(issue('TASK_PLAN_APPLICATION_EVIDENCE_INVALID',
    'Application tasks require current exact package, profile and registered certificate evidence.'));
  const appObservation = appCurrent ? {status: 'completed', evidence: [{kind: 'application_certificate',
    bindingHash: application.bindingHash, certificateSha256: application.certificate.sha256,
    packageManifestHash: application.packageManifestHash}]} : null;
  const binding=evidence.effectBinding;
  const coarse = buildDevelopmentTaskGraph({developmentInput: input, current, executionEvidence: evidence,
    semanticPlan:appCurrent ? plan : null});
  const observations=list(coarse.effectChecks);
  const phases = new Map(coarse.nodes.map(entry => [entry.kind, entry]));
  const generated = phases.get('implementation');
  gaps.push(...coarse.gaps);
  for (const entry of plan.nodes) {
    let observation = null;
    if (entry.id === 'development.input') observation = phases.get('input');
    else if (entry.stage === 'planning') observation = {status: 'completed', evidence: [{kind: 'deterministic_planning',
      contentHash: entry.outputs[0].contractHash, inputHash: input.inputHash}]};
    else if (['action', 'query', 'data'].includes(entry.kind)) {
      if (generated.status === 'completed') observation = observe(`rdl-binding:${entry.requirementObjectIds[0]}`);
    } else if (entry.kind === 'assembly') observation = generated;
    else if (['application-assembly', 'application-check', 'application-certificate'].includes(entry.kind)) observation = appObservation;
    else if (entry.kind === 'binding-check') {
      if (generated.status === 'completed') observation = observe(entry.checkIds[0]);
    } else if (entry.kind === 'scenario') {
      if (generated.status === 'completed') observation = observe(entry.checkIds[0]);
    } else if (['checks', 'publication', 'runtime'].includes(entry.kind)) observation = phases.get(entry.kind);
    entry.status = current ? observation?.status ?? 'pending' : 'stale';
    entry.evidence = current ? clone(observation?.evidence ?? []) : [];
    const observed=entry.effect && observations.find(row=>row.taskId===entry.id);
    if(observed){
      entry.status='completed';
      entry.evidence=[{kind:'independent_effect_check',runId:binding.runId,attempt:binding.attempt,
        effectHash:observed.effectHash,filesHash:observed.filesHash,checker:clone(observed.selected),
        expectedHash:observed.expectedHash,observedHash:observed.observedHash,evidenceHash:observed.evidenceHash}];
    }else if (current && entry.effect) {
      const implemented = entry.effect.templateSupported && profile?.schema==='aisep-generated-web-sqlite/3';
      if (!implemented) entry.status='blocked';
      gaps.push(issue(implemented?'TASK_PLAN_EFFECT_OBSERVATION_PENDING':'TASK_PLAN_EFFECT_IMPLEMENTATION_REQUIRED',
        `${entry.effect.id} (${entry.effect.queryId}) requires ${implemented?'':'implementation and '}independent verification.`,entry.id));
    }
    if (current && entry.unresolved?.length) {
      entry.status='blocked';entry.evidence=[];
      for(const item of entry.unresolved)gaps.push(issue('TASK_PLAN_UNANSWERED_QUESTION',`${item.sourceId} · ${item.reason}`,entry.id));
    }
  }
  // An observed successful checker can stand on its own even if another branch
  // failed. Only tasks without evidence become blocked by failed predecessors.
  const byId = new Map(plan.nodes.map(entry => [entry.id, entry]));
  const aggregate = byId.get('development.checks');
  if (aggregate.status === 'completed' && plan.nodes.some(entry => ['binding-check', 'scenario', 'application-certificate','presentation-effect-check'].includes(entry.kind) && entry.status !== 'completed')) {
    aggregate.status = 'pending'; aggregate.evidence = [];
    gaps.push(issue('TASK_PLAN_CHECK_COVERAGE_INCOMPLETE', 'The current report does not prove every declared task check.'));
  }
  const publication = byId.get('development.publication'), runtime = byId.get('development.runtime');
  if (aggregate.status !== 'completed' && publication.status === 'completed') { publication.status = 'pending'; publication.evidence = []; }
  if (publication.status !== 'completed' && runtime.status === 'completed') { runtime.status = 'pending'; runtime.evidence = []; }
  for (const entry of plan.nodes) if (entry.status === 'pending' && entry.predecessorIds.some(id =>
    ['failed', 'blocked', 'stopped', 'cancelled', 'interrupted'].includes(byId.get(id)?.status))) entry.status = 'blocked';
  return gaps;
}

export function buildDevelopmentTaskPlan({developmentInput, specification, current = true,
  executionEvidence = {}, planningContext = {}} = {}) {
  assertSource(developmentInput, specification);
  const plan = buildDefinition(developmentInput, specification, planningContext);
  plan.planHash = developmentTaskPlanHash(plan); plan.graphHash = plan.planHash;
  plan.current = current === true;
  plan.executionAuthority = 'existing_engine2_run'; plan.executionScheduled = false;
  plan.gaps = projectEvidence(plan, developmentInput, plan.current, executionEvidence);
  if (!list(developmentInput.acceptanceBindings).length) plan.gaps.push(issue('TASK_PLAN_INDEPENDENT_SCENARIOS_MISSING',
    'No independent scenario is declared; this plan cannot establish business acceptance.'));
  if (list(planningContext.platformBindings).length) plan.gaps.push(issue('TASK_PLAN_PLATFORM_BINDINGS_UNVERIFIED',
    'Platform binding metadata is not runtime verification; use the owning integration receipts.'));
  const validation = validateDevelopmentTaskPlan(plan);
  if (!validation.valid) throw fault('TASK_PLAN_INVALID', 'The semantic task plan failed structural verification.', {issues: validation.issues});
  return plan;
}

export function validateDevelopmentTaskPlan(plan, {developmentInput, specification} = {}) {
  const issues = [], add = (code, message, id) => issues.push(issue(code, message, id));
  if (!plan || plan.schema !== DEVELOPMENT_TASK_PLAN_SCHEMA || !Array.isArray(plan.nodes) || !Array.isArray(plan.edges)) {
    return {valid: false, issues: [issue('TASK_PLAN_SCHEMA_INVALID', 'A versioned semantic task plan is required.')]};
  }
  const byId = new Map(), producers = new Map(), paths = new Map();
  for (const entry of plan.nodes) {
    if (typeof entry.id !== 'string' || byId.has(entry.id)) add('TASK_PLAN_NODE_AMBIGUOUS', 'Tasks need unique identities.', entry.id);
    byId.set(entry.id, entry);
    try { if (entry.definitionHash !== developmentTaskDefinitionHash(entry)) add('TASK_PLAN_DEFINITION_CHANGED', 'Task definition bytes changed.', entry.id); }
    catch { add('TASK_PLAN_DEFINITION_INVALID', 'Task definitions must contain canonical JSON.', entry.id); }
    for (const artifact of list(entry.outputs)) {
      if (producers.has(artifact.id) || (artifact.path && paths.has(artifact.path))) add('TASK_PLAN_PRODUCER_AMBIGUOUS', 'An artifact has more than one producer.', entry.id);
      producers.set(artifact.id, {nodeId: entry.id, artifact});
      if (artifact.path) { paths.set(artifact.path, entry.id); if (!pathValid(artifact.path)) add('TASK_PLAN_PATH_INVALID', 'Artifact path is not project relative.', entry.id); }
      if (!hashText(artifact.contractHash) || typeof artifact.type !== 'string' || !artifact.type) add('TASK_PLAN_ARTIFACT_INVALID', 'Artifact declarations need a nominal type and semantic contract identity.', entry.id);
    }
  }
  const outgoing = new Map(plan.nodes.map(entry => [entry.id, []])), indegree = new Map(plan.nodes.map(entry => [entry.id, 0]));
  const dependencies = new Set();
  for (const edge of plan.edges) {
    const key=JSON.stringify([edge.source,edge.target,edge.artifactId]);
    if (dependencies.has(key)) add('TASK_PLAN_EDGE_DUPLICATE','A task cannot consume the same dependency twice.',edge.target);
    dependencies.add(key);
    if (edge.source===edge.target) add('TASK_PLAN_SELF_DEPENDENCY','A task cannot be its own prerequisite.',edge.target);
    const producer = producers.get(edge.artifactId);
    if (!byId.has(edge.source) || !byId.has(edge.target) || producer?.nodeId !== edge.source) add('TASK_PLAN_EDGE_INVALID', 'An edge must consume an artifact from its exact producer.', edge.target);
    else {
      outgoing.get(edge.source).push(edge.target); indegree.set(edge.target, indegree.get(edge.target) + 1);
      if (producer.artifact.type !== edge.type) add('TASK_PLAN_TYPE_MISMATCH', 'An edge nominal type differs from its producer.', edge.target);
      if (!list(byId.get(edge.target).inputs).some(input => input.sourceNodeId === edge.source && input.artifactId === edge.artifactId && input.type === edge.type && same(input.basis??null,edge.basis??null))) {
        add('TASK_PLAN_EDGE_UNDECLARED', 'An edge must correspond to an explicitly declared task input.', edge.target);
      }
    }
  }
  const effectChecks=plan.nodes.filter(n=>n.kind==='presentation-effect-check');
  if (effectChecks.length || plan.source?.presentationEffectsHash) {
    const applicationFiles=list(byId.get('application.assembly')?.outputs);
    const missing=effectChecks.some(node=>{
      const {effect}=node,inputs=list(node.inputs);
      if(!effect || !list(node.successorIds).includes('development.checks') || node.id!==`verify.${effect.id}` ||
        !inputs.some(i=>i.artifactId===`artifact.${effect.id}` && i.contractHash===canonicalHash(effect)))return true;
      const exported=effectChecks.filter(n=>n.effect?.rate?.exported && n.effect.queryId===effect.queryId && effect.kind==='download.csv');
      return !same(exported.map(n=>n.effect.id),list(effect.derivedEffectIds)) ||
        exported.some(n=>!inputs.some(i=>i.artifactId===`artifact.${n.effect.id}` && i.contractHash===canonicalHash(n.effect))) ||
        applicationFiles.some(file=>!inputs.some(i=>i.sourceNodeId==='application.assembly' && i.artifactId===file.id)) ||
        !inputs.some(i=>byId.get(i.sourceNodeId)?.kind==='query' && byId.get(i.sourceNodeId).requirementObjectIds.includes(effect.queryId));
    });
    if (!effectChecks.length || missing || canonicalHash(effectChecks.map(n=>n.effect))!==plan.source?.presentationEffectsHash) {
      add('TASK_PLAN_EFFECT_MISSING','The exact required interaction checks must feed the aggregate gate.');
    }
  }
  for (const entry of plan.nodes) {
    for (const pin of list(entry.sourcePins)) if (!pin || typeof pin.id !== 'string' || !pin.id || !hashText(pin.contentHash)) {
      add('TASK_PLAN_SOURCE_PIN_INVALID', 'Source pins require exact identities and content hashes.', entry.id);
    }
    const consumed=new Set();
    for (const input of list(entry.inputs)) {
      if(consumed.has(input.artifactId))add('TASK_PLAN_INPUT_DUPLICATE','A task input must have exactly one declared dependency.',entry.id);
      consumed.add(input.artifactId);
      const producer = producers.get(input.artifactId);
      if (producer?.nodeId !== input.sourceNodeId || !plan.edges.some(edge => edge.source === input.sourceNodeId && edge.target === entry.id && edge.artifactId === input.artifactId)) {
        add('TASK_PLAN_INPUT_UNBOUND', 'A task input has no explicit producer edge.', entry.id);
      } else if (producer.artifact.type !== input.type || producer.artifact.contractHash !== input.contractHash) {
        add('TASK_PLAN_TYPE_MISMATCH', 'A task input differs from its exact nominal artifact identity.', entry.id);
      }
    }
    if (!same(list(entry.predecessorIds), unique(plan.edges.filter(edge => edge.target === entry.id).map(edge => edge.source))) ||
      !same(list(entry.successorIds), unique(plan.edges.filter(edge => edge.source === entry.id).map(edge => edge.target)))) {
      add('TASK_PLAN_NEIGHBORS_CHANGED', 'Predecessor or successor declarations differ from artifact edges.', entry.id);
    }
  }
  const queue = [...indegree].filter(([, count]) => count === 0).map(([id]) => id).sort(), order = [];
  while (queue.length) {
    const id = queue.shift(); order.push(id);
    for (const target of outgoing.get(id)) { indegree.set(target, indegree.get(target) - 1); if (indegree.get(target) === 0) { queue.push(target); queue.sort(); } }
  }
  if (order.length !== byId.size) add('TASK_PLAN_CYCLE', 'Dependency cycles must be resolved explicitly; edges are never dropped.');
  try { if (plan.planHash !== developmentTaskPlanHash(plan) || plan.graphHash !== plan.planHash) add('TASK_PLAN_HASH_CHANGED', 'Task plan definition bytes changed.'); }
  catch { add('TASK_PLAN_HASH_INVALID', 'The plan must contain canonical JSON.'); }
  if (developmentInput) {
    try {
      if (!same(plan.source, developmentTaskGraphSource(developmentInput))) add('TASK_PLAN_SOURCE_STALE', 'The plan source differs from the current input.');
      if (specification) {
        assertSource(developmentInput, specification);
        const expected = buildDefinition(developmentInput, specification, {});
        // Optional integration context can affect characterization only; exact
        // business task declarations remain derived from the adopted RDL.
        const actualBusiness = plan.nodes.filter(entry => ['action', 'query', 'data', 'scenario'].includes(entry.kind));
        const expectedBusiness = expected.nodes.filter(entry => ['action', 'query', 'data', 'scenario'].includes(entry.kind));
        if (!same(actualBusiness.map(definitionOf), expectedBusiness.map(definitionOf))) add('TASK_PLAN_DECLARATIONS_CHANGED', 'Business task declarations differ from the adopted RDL.');
        const applicationKinds = ['application-assembly', 'application-check', 'application-certificate','presentation-effect-check'];
        if (!same(plan.nodes.filter(entry => applicationKinds.includes(entry.kind)).map(definitionOf),
          expected.nodes.filter(entry => applicationKinds.includes(entry.kind)).map(definitionOf))) {
          add('TASK_PLAN_APPLICATION_CHANGED', 'Application tasks differ from the adopted complete application profile.');
        }
      }
    } catch (error) { add(error.code ?? 'TASK_PLAN_SOURCE_INVALID', error.message); }
  }
  return {valid: issues.length === 0, issues, topologicalTaskIds: order};
}

function requirePlan(plan) {
  const validation = validateDevelopmentTaskPlan(plan);
  if (!validation.valid) throw fault('TASK_PLAN_INVALID', 'Task plan validation failed.', {issues: validation.issues});
  return validation;
}

export function developmentTaskImpact({previousPlan, nextPlan} = {}) {
  requirePlan(previousPlan); requirePlan(nextPlan);
  const before = new Map(previousPlan.nodes.map(entry => [entry.id, entry])), after = new Map(nextPlan.nodes.map(entry => [entry.id, entry]));
  const addedTaskIds = [...after.keys()].filter(id => !before.has(id)).sort();
  const removedTaskIds = [...before.keys()].filter(id => !after.has(id)).sort();
  const changedTaskIds = [...after].filter(([id, entry]) => before.has(id) && before.get(id).definitionHash !== entry.definitionHash).map(([id]) => id).sort();
  const invalidated = new Set([...addedTaskIds, ...changedTaskIds]), reasons = [];
  for (const id of invalidated) reasons.push({taskId: id, reason: before.has(id) ? 'definition_changed' : 'task_added'});
  // Compare the consumed artifact slice. An entity task can change because a
  // new field was added while existing field outputs remain identical.
  const changedOutputs = new Set();
  for (const [id, entry] of before) for (const artifact of entry.outputs) {
    const replacement = after.get(id)?.outputs.find(output => output.id === artifact.id);
    if (!replacement || !same(artifact, replacement)) changedOutputs.add(artifact.id);
  }
  for (const edge of nextPlan.edges) if (edge.propagatesChange && changedOutputs.has(edge.artifactId)) {
    invalidated.add(edge.target); reasons.push({taskId: edge.target, reason: 'consumed_artifact_changed', artifactId: edge.artifactId, predecessorId: edge.source});
  }
  return {schema: 'aisep-development-task-impact/1', previousPlanHash: previousPlan.planHash, nextPlanHash: nextPlan.planHash,
    addedTaskIds, removedTaskIds, changedTaskIds, invalidatedTaskIds: [...invalidated].sort(),
    unaffectedTaskIds: [...after.keys()].filter(id => before.has(id) && !invalidated.has(id)).sort(),
    tombstones: removedTaskIds.map(id => ({taskId: id, definitionHash: before.get(id).definitionHash})),
    reasons, reuseRequiresArtifactVerification: true, executionAuthorized: false};
}

export function selectDevelopmentTasks({plan, taskIds, includeDependencies = true} = {}) {
  const validation = requirePlan(plan), byId = new Map(plan.nodes.map(entry => [entry.id, entry]));
  if (!Array.isArray(taskIds) || !taskIds.length || taskIds.some(id => typeof id !== 'string' || !byId.has(id))) {
    throw fault('TASK_PLAN_TASK_UNKNOWN', 'Select at least one task from this exact plan.');
  }
  const requested = new Set(taskIds), selected = new Set(taskIds), pending = [...taskIds];
  if (includeDependencies) while (pending.length) for (const predecessor of byId.get(pending.pop()).predecessorIds) {
    if (!selected.has(predecessor)) { selected.add(predecessor); pending.push(predecessor); }
  }
  const selectedTaskIds = validation.topologicalTaskIds.filter(id => selected.has(id));
  return {schema: DEVELOPMENT_TASK_SELECTION_SCHEMA, source: clone(plan.source), planHash: plan.planHash,
    requestedTaskIds: unique(taskIds), selectedTaskIds, prerequisiteTaskIds: selectedTaskIds.filter(id => !requested.has(id)),
    omittedPrerequisiteTaskIds: unique(selectedTaskIds.flatMap(id => byId.get(id).predecessorIds).filter(id => !selected.has(id))),
    blockedTaskIds: selectedTaskIds.filter(id => ['blocked', 'stale'].includes(byId.get(id).status)),
    readOnly: true, executionAuthorized: false};
}

export function readDevelopmentTaskPlan({plan, taskId} = {}) {
  requirePlan(plan);
  const common = {schema: 'aisep-development-task-read/1', source: clone(plan.source), planHash: plan.planHash,
    readOnly: true, executionScheduled: false};
  if (taskId !== undefined) {
    const task = plan.nodes.find(entry => entry.id === taskId);
    if (!task) throw fault('TASK_PLAN_TASK_UNKNOWN', `Task ${String(taskId)} does not belong to this plan.`);
    return {...common, task: clone(task)};
  }
  return {...common, taskCount: plan.nodes.length, planning: clone(plan.planning), tasks: plan.nodes.map(entry => ({id: entry.id,
    kind: entry.kind, title: entry.title, stage: entry.stage, status: entry.status, definitionHash: entry.definitionHash,
    predecessorIds: [...entry.predecessorIds], successorIds: [...entry.successorIds], checkIds: [...entry.checkIds]}))};
}
