// Read-only artifact dependencies, not an execution scheduler or a second task authority.
import {applicationReadback} from './business-release.mjs';
import {createHash} from 'node:crypto';
import {verifiedEffectRows} from './presentation-effect-evidence.mjs';
import {developmentInputHash, validateDevelopmentInput, GENERATED_CONTRACT_RELATIVE_PATH,
  DEVELOPMENT_INPUT_RELATIVE_PATH} from './requirements-package-adapter.mjs';

export const DEVELOPMENT_TASK_GRAPH_SCHEMA = 'aisep-development-task-graph/1';
const list = value => Array.isArray(value) ? value : [];
const hashText = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const unique = values => [...new Set(values)].sort();
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const same = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const issue = (code, message) => ({code, message});
const pathValid = value => typeof value === 'string' && Boolean(value) && !value.includes('\\') &&
  !value.startsWith('/') && !/^[a-z]:/iu.test(value) && !value.split('/').some(part => ['', '.', '..'].includes(part));

export function developmentTaskGraphSource(input) {
  const businessReadback=applicationReadback(input);
  return {inputHash: input?.inputHash ?? null, specHash: input?.packageIdentity?.specHash ?? null,
    ...(businessReadback?{businessReadback}:{}),
    ...(input?.presentationEffects ? {presentationEffectsHash:input.authority.presentationEffectsHash} : {}),
    verifiedPinsHash: input?.packageIdentity?.verifiedPinsHash ?? null,
    releaseHash: input?.packageIdentity?.releaseHash ?? null, baselineId: input?.packageIdentity?.baselineId ?? null};
}

function assertSource(input) {
  const result = validateDevelopmentInput(input);
  if (!result.valid || !hashText(input?.inputHash) || input.inputHash !== developmentInputHash(input)) {
    throw Object.assign(new Error('The task graph requires a verified, hash-bound development input.'),
      {code: 'TASK_GRAPH_SOURCE_INVALID', issues: result.issues});
  }
  const ids = list(input.tasks).map(task => task?.id);
  const bindings = [...list(input.contractBindings), ...list(input.acceptanceBindings)];
  const bindingIds = bindings.map(binding => binding?.id);
  if (ids.some(id => typeof id !== 'string' || !id) || unique(ids).length !== ids.length ||
      bindingIds.some(id => typeof id !== 'string' || !id) || unique(bindingIds).length !== bindingIds.length ||
      bindings.some(binding => !pathValid(binding.artifactPath)) ||
      list(input.tasks).some(task => !['commands', 'queries', 'data', 'acceptance'].includes(task.kind) ||
        list(task.artifactPaths).some(value => !pathValid(value)) ||
        [...list(task.contractBindingIds), ...list(task.acceptanceBindingIds)].some(id => !bindingIds.includes(id)))) {
    throw Object.assign(new Error('The task graph contains invalid task or artifact bindings.'), {code: 'TASK_GRAPH_SOURCE_INVALID'});
  }
}

const output = (id, type, path) => ({id, type, ...(path ? {path} : {})});
const consume = (producer, artifact) => ({artifactId: artifact.id, type: artifact.type, sourceNodeId: producer.id});
const node = (kind, values = {}) => ({id: `development.${kind}`, kind, taskIds: [], requirementObjectIds: [],
  contractBindingIds: [], acceptanceBindingIds: [], checkIds: [], inputs: [], outputs: [], ...values});

function graphDefinition(input) {
  const tasks = list(input.tasks), implementationTasks = tasks.filter(task => task.kind !== 'acceptance');
  const bindings = list(input.contractBindings), acceptance = list(input.acceptanceBindings);
  const source = node('input', {outputs: [output('artifact.development-input', 'aisep-rdl-development-input/1', DEVELOPMENT_INPUT_RELATIVE_PATH)]});
  const paths = unique([...bindings.map(binding => binding.artifactPath), ...implementationTasks.flatMap(task => list(task.artifactPaths))]);
  const implementation = node('implementation', {
    taskIds: unique(implementationTasks.map(task => task.id)),
    requirementObjectIds: unique(bindings.map(binding => binding.requirementObjectId)),
    contractBindingIds: unique(bindings.map(binding => binding.id)),
    checkIds: unique(bindings.flatMap(binding => list(binding.checkIds))),
    inputs: [consume(source, source.outputs[0])],
    outputs: [...paths.filter(path => path !== GENERATED_CONTRACT_RELATIVE_PATH).map(path =>
      output(`artifact.source.${digest(path).slice(0, 16)}`, 'aisep-generated-source/1', path)),
    output('artifact.generated-contract', 'aisep-rdl-generated-contract/1', GENERATED_CONTRACT_RELATIVE_PATH)],
  });
  const checks = node('checks', {
    taskIds: unique(tasks.filter(task => task.kind === 'acceptance').map(task => task.id)),
    requirementObjectIds: unique([...bindings, ...acceptance].map(binding => binding.requirementObjectId)),
    contractBindingIds: implementation.contractBindingIds,
    acceptanceBindingIds: unique(acceptance.map(binding => binding.id)),
    checkIds: unique([...bindings, ...acceptance].flatMap(binding => list(binding.checkIds)).concat(list(input.presentationEffects).map(e=>e.checkId))),
    inputs: [consume(source, source.outputs[0]), ...implementation.outputs.map(artifact => consume(implementation, artifact))],
    outputs: [output('artifact.implementation-checks', 'aisep-rdl-checks/1', 'rdl/checks/rdl-checks.json')],
  });
  const publication = node('publication', {
    inputs: [consume(checks, checks.outputs[0]), ...implementation.outputs.map(artifact => consume(implementation, artifact))],
    outputs: [output('artifact.published-revision', 'aisep-published-revision/1')],
  });
  const runtime = node('runtime', {
    inputs: [consume(publication, publication.outputs[0]), consume(checks, checks.outputs[0])],
    outputs: [output('artifact.runtime-checks', 'aisep-runtime-verification/1', 'runtime-verification.json')],
  });
  const nodes = [source, implementation, checks, publication, runtime];
  const edges = nodes.flatMap(target => target.inputs.map(input => ({source: input.sourceNodeId, target: target.id,
    artifactId: input.artifactId, type: input.type})));
  return {schema: DEVELOPMENT_TASK_GRAPH_SCHEMA, source: developmentTaskGraphSource(input), nodes, edges};
}

export function developmentTaskGraphHash(graph) {
  return digest({schema: graph.schema, source: graph.source,
    nodes: list(graph.nodes).map(({status, evidence, ...definition}) => definition), edges: graph.edges});
}

/** Observations must be derived from the owning services' verified current bytes. */
export function buildDevelopmentTaskGraph({developmentInput, current = true, executionEvidence = {}, semanticPlan} = {}) {
  assertSource(developmentInput);
  const graph = graphDefinition(developmentInput);
  graph.graphHash = developmentTaskGraphHash(graph);
  graph.current = current === true;
  graph.gaps = [];
  const observations = {};
  for (const key of ['run', 'generated', 'checks', 'publication', 'runtime']) {
    const evidence = executionEvidence?.[key];
    if (!evidence) continue;
    if (!same(evidence.source, graph.source)) {
      graph.gaps.push(issue('TASK_GRAPH_EVIDENCE_STALE', `The ${key} observation belongs to a different development input.`));
    } else observations[key] = evidence;
  }
  const byKind = new Map(graph.nodes.map(node => [node.kind, node]));
  for (const entry of graph.nodes) { entry.status = graph.current ? 'pending' : 'stale'; entry.evidence = []; }
  if (!graph.current) return graph;
  const record = (kind, status, reference) => {
    const entry = byKind.get(kind); entry.status = status; entry.evidence = reference ? [reference] : [];
  };
  record('input', 'completed', {inputHash: graph.source.inputHash});
  const generated = observations.generated;
  const files = list(generated?.files);
  if (hashText(generated?.manifestHash) && files.length && files.every(file => pathValid(file.path) && hashText(file.sha256) && Number.isInteger(file.bytes) && file.bytes >= 0) &&
      byKind.get('implementation').outputs.every(artifact => files.some(file => file.path === artifact.path))) {
    record('implementation', 'completed', {manifestHash: generated.manifestHash, files});
  } else if (observations.run && ['running', 'failed', 'stopped', 'cancelled', 'interrupted'].includes(observations.run.status)) {
    record('implementation', observations.run.status, {runId: observations.run.id ?? null});
  }
  const checkStatus = evidence => hashText(evidence?.reportHash) && list(evidence.checks).length &&
    list(evidence.checks).every(check => ['pass', 'info', 'warn', 'fail'].includes(check.level))
    ? evidence.ok === false || evidence.checks.some(check => check.level === 'fail') ? 'failed' : evidence.ok === true ? 'completed' : null : null;
  const checks = observations.checks, checked = checkStatus(checks);
  // The coarse graph sees RDL reports only. The semantic plan owns the
  // independent application checks and their exact assembly dependencies.
  const {effectBinding:binding,verifiedEffectDispatch,application}=executionEvidence;
  const profile=developmentInput.applicationProfile;
  if (graph.source.presentationEffectsHash && semanticPlan?.current && same(semanticPlan.source,graph.source) &&
      profile && application?.ok && application.profileHash===profile.profileHash && same(application.source,graph.source) &&
      binding?.projectId && binding.runId && binding.runId===observations.run?.id && Number.isSafeInteger(binding.attempt) &&
      binding.attempt>0 && hashText(binding.developmentInputSha256)) {
    graph.effectChecks=verifiedEffectRows(semanticPlan,binding,verifiedEffectDispatch,list(application.files).map(file=>({
      path:`${profile.contract.package.root}/${file.path}`,sha256:file.sha256})));
  }
  const missingEffects=list(developmentInput.presentationEffects).some(effect=>!list(graph.effectChecks).some(row=>
    row.effectId===effect.id && row.effectHash===digest(effect)));
  if (missingEffects) graph.gaps.push(issue('TASK_GRAPH_EFFECT_EVIDENCE_REQUIRED',
    'Service checks do not cover presentation effects. Inspect the application tasks in the semantic plan.'));
  if (checked === 'failed' || !missingEffects && checked === 'completed' && byKind.get('implementation').status === 'completed') {
    record('checks', checked, {reportHash: checks.reportHash});
  }
  const publication = observations.publication;
  if (byKind.get('checks').status === 'completed' && typeof publication?.revision === 'string' && publication.revision && hashText(publication.buildHash)) {
    record('publication', 'completed', {revision: publication.revision, buildHash: publication.buildHash});
  }
  const runtime = observations.runtime, runtimeStatus = checkStatus(runtime);
  if (byKind.get('publication').status === 'completed' && runtimeStatus &&
      runtime.revision === publication.revision && runtime.buildHash === publication.buildHash) {
    const reference = {revision: runtime.revision, buildHash: runtime.buildHash, reportHash: runtime.reportHash};
    // Historical operational proof retains its own receipt and review boundary.
    if (runtime.kind === 'operational_integration') {
      for (const key of ['kind', 'path', 'scope', 'candidateStatus', 'humanReviewSubmitted', 'businessAcceptance', 'processLiveness']) {
        if (Object.hasOwn(runtime, key)) reference[key] = runtime[key];
      }
    }
    record('runtime', runtimeStatus, reference);
  }
  return graph;
}

export function validateDevelopmentTaskGraph(graph, {developmentInput} = {}) {
  const issues = [];
  const reject = (code, message) => issues.push(issue(code, message));
  if (!graph || graph.schema !== DEVELOPMENT_TASK_GRAPH_SCHEMA || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    return {valid: false, issues: [issue('TASK_GRAPH_INVALID', 'The task graph schema or structure is invalid.')]};
  }
  if (![graph.source?.inputHash, graph.source?.specHash, graph.source?.verifiedPinsHash].every(hashText)) {
    reject('TASK_GRAPH_SOURCE_INVALID', 'The graph source must contain exact development input pins.');
  }
  if (!hashText(graph.graphHash) || graph.graphHash !== developmentTaskGraphHash(graph)) reject('TASK_GRAPH_HASH_MISMATCH', 'The graph definition hash does not match.');
  if (developmentInput) {
    try {
      assertSource(developmentInput);
      const expected = graphDefinition(developmentInput);
      if (!same(graph.source, expected.source) || graph.graphHash !== developmentTaskGraphHash(expected)) {
        reject('TASK_GRAPH_SOURCE_MISMATCH', 'The graph is not derived from the supplied development input.');
      }
    } catch { reject('TASK_GRAPH_SOURCE_INVALID', 'The development input is invalid.'); }
  }
  const nodes = new Map(), producers = new Map(), adjacency = new Map();
  for (const node of graph.nodes) {
    if (!node?.id || nodes.has(node.id) || !Array.isArray(node.inputs) || !Array.isArray(node.outputs)) {
      reject('TASK_GRAPH_NODE_INVALID', 'Graph nodes need unique ids, inputs and outputs.'); continue;
    }
    nodes.set(node.id, node); adjacency.set(node.id, []);
    for (const artifact of node.outputs) {
      if (!artifact?.id || !artifact.type || artifact.path && !pathValid(artifact.path)) reject('TASK_GRAPH_ARTIFACT_INVALID', 'Artifact identity, type or path is invalid.');
      if (producers.has(artifact?.id) || artifact?.path && [...producers.values()].some(value => value.artifact.path === artifact.path)) {
        reject('TASK_GRAPH_PRODUCER_AMBIGUOUS', 'Each artifact identity and path must have exactly one producer.');
      }
      producers.set(artifact?.id, {node, artifact});
    }
  }
  const edgeKeys = new Set();
  for (const edge of graph.edges) {
    const key = `${edge?.source}:${edge?.target}:${edge?.artifactId}`;
    const producer = producers.get(edge?.artifactId);
    if (!nodes.has(edge?.source) || !nodes.has(edge?.target) || !producer || producer.node.id !== edge.source || edgeKeys.has(key)) {
      reject('TASK_GRAPH_EDGE_INVALID', 'An artifact edge is dangling, ambiguous or duplicated.');
    } else {
      adjacency.get(edge.source).push(edge.target);
      if (producer.artifact.type !== edge.type) reject('TASK_GRAPH_ARTIFACT_TYPE_MISMATCH', 'An edge type differs from its producer.');
    }
    edgeKeys.add(key);
  }
  for (const node of nodes.values()) for (const input of node.inputs) {
    const producer = producers.get(input?.artifactId);
    if (!producer || producer.node.id !== input.sourceNodeId || !edgeKeys.has(`${input.sourceNodeId}:${node.id}:${input.artifactId}`)) {
      reject('TASK_GRAPH_INPUT_UNRESOLVED', 'An input must name an explicit producer and artifact edge.');
    } else if (input.type !== producer.artifact.type) reject('TASK_GRAPH_ARTIFACT_TYPE_MISMATCH', 'An input type differs from its producer.');
  }
  for (const edge of graph.edges) if (nodes.has(edge?.target) && !nodes.get(edge.target).inputs.some(input =>
    input.sourceNodeId === edge.source && input.artifactId === edge.artifactId && input.type === edge.type)) {
    reject('TASK_GRAPH_EDGE_INVALID', 'An edge must resolve a declared typed input.');
  }
  const visiting = new Set(), visited = new Set();
  const visit = id => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const target of adjacency.get(id) ?? []) if (visit(target)) return true;
    visiting.delete(id); visited.add(id); return false;
  };
  if ([...nodes.keys()].some(visit)) reject('TASK_GRAPH_CYCLE', 'The artifact graph contains a cycle.');
  return {valid: issues.length === 0, issues};
}
