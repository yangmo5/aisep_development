// Independent, literal acceptance DSL for the registered sales/inventory slice.
// This module deliberately keeps authored expectations separate from runtime
// observations: the runner only evaluates the fixed values present in a plan.
import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {hash, hashBytes} from '../hash.mjs';
import {compileSalesInventoryPreview} from './commerce-compiler.mjs';
import {nodeSemanticHash} from './model.mjs';
import {SALES_OPERATIONS} from './commerce-session.mjs';
import {inspectJSON} from '../schema.mjs';

const ACCEPTANCE_SCHEMA = 'aisep-requirements-acceptance/1';
const ACCEPTANCE_RESULT_SCHEMA = 'aisep-requirements-acceptance-result/1';
const ACCEPTANCE_PINS_SCHEMA = 'aisep-requirements-acceptance-pins/1';
const SALES_FIXTURE = 'sales-inventory-v1';

const PLAN_FIELDS = ['schema', 'nodeId', 'fixture', 'criteria', 'scenarios'];
const CRITERION_FIELDS = ['id', 'description', 'sourceRefs', 'clauseIds', 'scenarioIds'];
const SCENARIO_FIELDS = ['id', 'title', 'sourceRefs', 'steps'];
const STEP_FIELDS = ['id', 'operation', 'input', 'expect'];
const EXPECT_FIELDS = ['path', 'equals'];
const LIMITS = Object.freeze({scenarios: 50, steps: 30, expectations: 30, criteria: 100});
const POINTER = /^(?:\/(?:[^~/]|~[01])*)*$/;
const HASH = /^[a-f0-9]{64}$/;

const fail = (message, code = 'REQUIREMENTS_ACCEPTANCE_INVALID') => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
};
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const id = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value);
const recordId = value => id(value) && !['constructor', 'prototype', '__proto__'].includes(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const unique = (values, label) => {
  if (new Set(values).size !== values.length) fail(`${label} contains duplicate IDs`);
};
const own = (value, key) => Object.hasOwn(value, key);
const clone = value => structuredClone(value);

function closed(value, fields, label) {
  if (!plain(value)) fail(`${label} must be a plain object`);
  for (const key of Object.keys(value)) if (!fields.includes(key)) fail(`${label}.${key} is not supported`);
  for (const key of fields) if (!own(value, key)) fail(`${label}.${key} is required`);
  return value;
}

function ensureArray(value, label, maximum) {
  if (!Array.isArray(value) || value.length > maximum) fail(`${label} must be an array of at most ${maximum} items`);
  return value;
}

function ensureSourceRefs(state, refs, label) {
  ensureArray(refs, label, 200);
  if (!refs.length) fail(`${label} must contain at least one real source`);
  unique(refs, label);
  for (const ref of refs) {
    if (!id(ref) || !state.sources?.some(source => source.id === ref)) fail(`${label} contains an unknown source ${String(ref)}`);
  }
}

function nodeFor(state, nodeId) {
  if (!plain(state) || !Array.isArray(state.nodes)) fail('Interaction state is invalid', 'REQUIREMENTS_ACCEPTANCE_STATE_INVALID');
  const node = state.nodes.find(item => item?.id === nodeId);
  if (!node) fail(`Unknown requirement node ${String(nodeId)}`, 'REQUIREMENTS_ACCEPTANCE_NODE_UNKNOWN');
  if (node.binding?.kind !== 'sales-inventory' || node.binding.profile !== 'sales-recorded-reserve-release-v1') {
    fail('Node has no supported sales/inventory binding', 'REQUIREMENTS_ACCEPTANCE_BINDING_UNSUPPORTED');
  }
  if (!Array.isArray(node.sourceRefs) || !node.sourceRefs.length) fail('Node must retain at least one source', 'REQUIREMENTS_ACCEPTANCE_SOURCE_MISSING');
  return node;
}

function sourceHash(state) {
  if (state.sourceIrHash !== undefined) {
    if (!HASH.test(state.sourceIrHash)) fail('sourceIrHash must be a SHA-256 hash', 'REQUIREMENTS_ACCEPTANCE_SOURCE_HASH_INVALID');
    return state.sourceIrHash;
  }
  return null;
}

function clauseIdsFor(node, state) {
  const clauses = new Set(['statement']);
  if (text(node.acceptance)) clauses.add('acceptance');
  for (const rule of node.rules ?? []) clauses.add(`rule:${rule.id}`);
  for (const example of node.examples ?? []) clauses.add(`example:${example.id}`);
  for (const question of node.questions ?? []) clauses.add(`question:${question.id}`);
  for (const source of state.sources ?? []) clauses.add(`source:${source.id}`);
  return clauses;
}

function status(path, equals) { return {path: `/response/${path}`, equals}; }
function unchanged() { return {path: '/effects/businessStateUnchanged', equals: true}; }

// Inputs intentionally contain only the keys exposed by SALES_OPERATIONS. The
// runner supplies fixed evidence/reason strings for operations that require
// them, so a plan cannot inject authority, roles, or actor identities.
function step(idValue, operation, input, expect) {
  return {id: idValue, operation, input, expect};
}

function draftScenarios() {
  return [
    {
      id: 'scenario.missing-acceptance',
      title: '确认前缺少客户接受事实必须拒绝',
      sourceRefs: [],
      steps: [step('missing.confirm', 'confirm', {quoteId: 'quote.1'}, [
        status('status', 'denied'), status('errorCode', 'CUSTOMER_ACCEPTANCE_REQUIRED'), unchanged(),
        {path: '/counts/orders', equals: 0}, {path: '/counts/outbounds', equals: 0}, {path: '/counts/acceptances', equals: 0},
      ])],
    },
    {
      id: 'scenario.accept-revoke-reaccept-confirm',
      title: '接受、撤回、重新接受后确认订单',
      sourceRefs: [],
      steps: [
        step('cycle.accept.1', 'accept', {quoteId: 'quote.1', quoteRevision: 1}, [
          status('status', 'succeeded'), status('result/acceptance/status', 'accepted'),
          status('result/acceptance/quoteId', 'quote.1'), status('result/acceptance/quoteRevision', 1),
          status('result/acceptance/actorId', 'A'), {path: '/counts/acceptances', equals: 1},
        ]),
        step('cycle.revoke', 'revoke', {quoteId: 'quote.1'}, [
          status('status', 'succeeded'), status('result/acceptance/status', 'revoked'),
          {path: '/after/quotes/quote.1/acceptanceId', equals: null},
          {path: '/after/quotes/quote.1/status', equals: 'sent'},
        ]),
        step('cycle.confirm.denied', 'confirm', {quoteId: 'quote.1'}, [
          status('status', 'denied'), status('errorCode', 'CUSTOMER_ACCEPTANCE_REQUIRED'), unchanged(),
        ]),
        step('cycle.accept.2', 'accept', {quoteId: 'quote.1', quoteRevision: 1}, [
          status('status', 'succeeded'), status('result/acceptance/status', 'accepted'),
          status('result/acceptance/id', 'acceptance.quote.1.2'), {path: '/counts/acceptances', equals: 2},
        ]),
        step('cycle.confirm', 'confirm', {quoteId: 'quote.1'}, [
          status('status', 'succeeded'), status('result/order/status', 'confirmed'),
          status('result/order/locked', true), status('result/order/ownerId', 'A'),
          status('result/order/quoteId', 'quote.1'), status('result/order/quoteRevision', 1),
          status('result/order/acceptanceId', 'acceptance.quote.1.2'), status('result/order/outboundId', 'outbound.1'),
          status('result/outbound/orderId', 'order.1'), {path: '/counts/orders', equals: 1}, {path: '/counts/outbounds', equals: 1},
        ]),
      ],
    },
    {
      id: 'scenario.cross-sales-denial',
      title: '销售不得接受其他销售的报价',
      sourceRefs: [],
      steps: [step('cross.accept', 'accept', {quoteId: 'quote.3', quoteRevision: 1}, [
        status('status', 'denied'), status('reasons/0/reasonCode', 'COMMAND_NOT_AUTHORIZED'), unchanged(),
        {path: '/counts/orders', equals: 0}, {path: '/counts/acceptances', equals: 0},
      ])],
    },
    {
      id: 'scenario.repeat-confirmation',
      title: '同一报价重复确认必须拒绝且不改状态',
      sourceRefs: [],
      steps: [
        step('repeat.accept', 'accept', {quoteId: 'quote.1', quoteRevision: 1}, [status('status', 'succeeded')]),
        step('repeat.confirm.1', 'confirm', {quoteId: 'quote.1'}, [status('status', 'succeeded')]),
        step('repeat.confirm.2', 'confirm', {quoteId: 'quote.1'}, [
          status('status', 'denied'), status('errorCode', 'ALREADY_CONVERTED'), unchanged(),
          {path: '/counts/orders', equals: 1}, {path: '/counts/outbounds', equals: 1},
        ]),
      ],
    },
    {
      id: 'scenario.competing-reservations',
      title: '两个订单竞争库存时部分占用、释放并取消',
      sourceRefs: [],
      steps: [
        step('stock.accept.1', 'accept', {quoteId: 'quote.1', quoteRevision: 1}, [status('status', 'succeeded')]),
        step('stock.confirm.1', 'confirm', {quoteId: 'quote.1'}, [status('status', 'succeeded')]),
        step('stock.accept.2', 'accept', {quoteId: 'quote.2', quoteRevision: 1}, [status('status', 'succeeded')]),
        step('stock.confirm.2', 'confirm', {quoteId: 'quote.2'}, [status('status', 'succeeded')]),
        step('stock.reserve.1', 'reserve', {outboundId: 'outbound.1'}, [
          status('status', 'succeeded'), status('result/status', 'ready'),
          {path: '/response/result/lines/0/reservedTicks', equals: 3000},
          {path: '/after/stock/["P1",null]/onHandTicks', equals: 5000},
          {path: '/after/stock/["P1",null]/reservations', equals: {'outbound.1': 3000}},
        ]),
        step('stock.reserve.2.partial', 'reserve', {outboundId: 'outbound.2'}, [
          status('status', 'succeeded'), status('result/status', 'partial'),
          {path: '/response/result/lines/0/reservedTicks', equals: 2000},
          {path: '/after/stock/["P1",null]/onHandTicks', equals: 5000},
          {path: '/after/stock/["P1",null]/reservations', equals: {'outbound.1': 3000, 'outbound.2': 2000}},
        ]),
        step('stock.cancel.blocked', 'cancel-order', {quoteId: 'quote.1'}, [
          status('status', 'denied'), status('errorCode', 'ORDER_ACTIVITY_EXISTS'), unchanged(),
        ]),
        step('stock.release.1', 'release', {outboundId: 'outbound.1'}, [
          status('status', 'succeeded'), status('result/status', 'cancelled'),
          {path: '/after/stock/["P1",null]/onHandTicks', equals: 5000},
          {path: '/after/stock/["P1",null]/reservations', equals: {'outbound.2': 2000}},
          {path: '/after/outbounds/outbound.1/lines/0/reservedTicks', equals: 0},
          {path: '/after/orders/order.1/status', equals: 'confirmed'},
        ]),
        step('stock.cancel', 'cancel-order', {quoteId: 'quote.1'}, [
          status('status', 'succeeded'), status('result/order/status', 'cancelled'),
          {path: '/after/orders/order.2/status', equals: 'confirmed'},
          {path: '/after/stock/["P1",null]/reservations', equals: {'outbound.2': 2000}},
        ]),
        step('stock.reserve.2.full', 'reserve', {outboundId: 'outbound.2'}, [
          status('status', 'succeeded'), status('result/status', 'ready'),
          {path: '/response/result/lines/0/reservedTicks', equals: 3000},
          {path: '/after/stock/["P1",null]/onHandTicks', equals: 5000},
          {path: '/after/stock/["P1",null]/reservations', equals: {'outbound.2': 3000}},
          {path: '/counts/orders', equals: 2}, {path: '/counts/outbounds', equals: 2},
        ]),
      ],
    },
  ];
}

function withSources(plan, node) {
  const refs = [...node.sourceRefs];
  return {
    ...plan,
    criteria: plan.criteria.map(criterion => ({...criterion, sourceRefs: [...refs]})),
    scenarios: plan.scenarios.map(scenario => ({...scenario, sourceRefs: [...refs]})),
  };
}

function draftCriteria(node) {
  const sourceRefs = [...node.sourceRefs];
  const scenarioIds = [
    'scenario.missing-acceptance',
    'scenario.accept-revoke-reaccept-confirm',
    'scenario.cross-sales-denial',
    'scenario.repeat-confirmation',
    'scenario.competing-reservations',
  ];
  return [
    {id: 'criterion.missing-acceptance', description: '确认前必须存在当前客户接受事实', sourceRefs, clauseIds: ['statement'], scenarioIds: [scenarioIds[0]]},
    {id: 'criterion.acceptance-cycle', description: '接受、撤回、重新接受和确认遵循固定顺序', sourceRefs, clauseIds: ['statement'], scenarioIds: [scenarioIds[1]]},
    {id: 'criterion.cross-sales', description: '销售只能操作自己拥有的报价', sourceRefs, clauseIds: ['statement'], scenarioIds: [scenarioIds[2]]},
    {id: 'criterion.repeat-confirmation', description: '确认成功后重复确认不产生新订单', sourceRefs, clauseIds: ['statement'], scenarioIds: [scenarioIds[3]]},
    {id: 'criterion.stock-competition', description: '竞争库存支持部分占用、独立释放和取消门禁', sourceRefs, clauseIds: ['statement'], scenarioIds: [scenarioIds[4]]},
  ];
}

export function draftSalesAcceptancePlan(state, nodeId) {
  const node = nodeFor(state, nodeId);
  // Compile here to ensure the draft is tied to the same finite runtime that
  // will later execute it. Compilation is pure and does not persist anything.
  compileSalesInventoryPreview(state, nodeId);
  const plan = {
    schema: ACCEPTANCE_SCHEMA,
    nodeId: node.id,
    fixture: SALES_FIXTURE,
    criteria: draftCriteria(node),
    scenarios: draftScenarios(),
  };
  return withSources(plan, node);
}

function validateExpectation(expectation, label) {
  closed(expectation, EXPECT_FIELDS, label);
  if (typeof expectation.path !== 'string' || !POINTER.test(expectation.path)) fail(`${label}.path must be a JSON pointer`);
  if (!own(expectation, 'equals')) fail(`${label}.equals is required`);
}

function validateStep(stepValue, scenarioLabel) {
  closed(stepValue, STEP_FIELDS, `${scenarioLabel}.step`);
  if (!id(stepValue.id) || !Object.hasOwn(SALES_OPERATIONS, stepValue.operation)) fail(`${scenarioLabel} has an unregistered operation`);
  if (!plain(stepValue.input)) fail(`${scenarioLabel}.${stepValue.id}.input must be a plain object`);
  const operation = SALES_OPERATIONS[stepValue.operation];
  if (Object.keys(stepValue.input).some(key => !operation.keys.includes(key)) ||
      operation.keys.some(key => !Object.hasOwn(stepValue.input, key))) {
    fail(`${scenarioLabel}.${stepValue.id}.input must match the registered operation keys`);
  }
  if (Object.keys(stepValue.input).some(key => ['actor', 'actorId', 'role', 'roles', 'accepted'].includes(key))) fail('Plan cannot inject actor authority');
  for (const [key, value] of Object.entries(stepValue.input)) {
    if (key === 'quoteRevision' ? !Number.isSafeInteger(value) || value < 1 : !recordId(value)) {
      fail(`${scenarioLabel}.${stepValue.id}.input.${key} is invalid`);
    }
  }
  ensureArray(stepValue.expect, `${scenarioLabel}.${stepValue.id}.expect`, LIMITS.expectations);
  if (!stepValue.expect.length) fail(`${scenarioLabel}.${stepValue.id} requires explicit expectations`);
  let hasStatus = false;
  stepValue.expect.forEach((expectation, index) => {
    validateExpectation(expectation, `${scenarioLabel}.${stepValue.id}.expect[${index}]`);
    if (expectation.path === '/response/status') hasStatus = true;
  });
  if (!hasStatus) fail(`${scenarioLabel}.${stepValue.id} requires a response.status assertion`);
}

export function validateAcceptancePlan(state, nodeId, plan) {
  const node = nodeFor(state, nodeId);
  if (inspectJSON(plan).length) fail('Plan must be bounded, safe JSON data');
  if (!plain(plan)) fail('Plan must be a plain object');
  closed(plan, PLAN_FIELDS, 'plan');
  if (plan.schema !== ACCEPTANCE_SCHEMA || plan.fixture !== SALES_FIXTURE || plan.nodeId !== nodeId) fail('Plan identity does not match the supported acceptance DSL');
  ensureArray(plan.criteria, 'plan.criteria', LIMITS.criteria);
  if (!plan.criteria.length) fail('Acceptance criteria cannot be empty');
  ensureArray(plan.scenarios, 'plan.scenarios', LIMITS.scenarios);
  if (!plan.scenarios.length) fail('Acceptance scenarios cannot be empty');
  unique(plan.criteria.map(item => item?.id), 'criteria');
  unique(plan.scenarios.map(item => item?.id), 'scenarios');
  const scenarioIds = new Set(plan.scenarios.map(item => item?.id));
  const clauses = clauseIdsFor(node, state);
  for (const [index, criterion] of plan.criteria.entries()) {
    closed(criterion, CRITERION_FIELDS, `plan.criteria[${index}]`);
    if (!id(criterion.id) || !text(criterion.description)) fail(`plan.criteria[${index}] identity is invalid`);
    ensureSourceRefs(state, criterion.sourceRefs, `plan.criteria[${index}].sourceRefs`);
    ensureArray(criterion.clauseIds, 'criterion.clauseIds', 100);
    if (!criterion.clauseIds.length || criterion.clauseIds.some(clause => !text(clause) || !clauses.has(clause))) fail(`plan.criteria[${index}] has an unknown clause`);
    unique(criterion.clauseIds, `criterion ${criterion.id}.clauseIds`);
    ensureArray(criterion.scenarioIds, 'criterion.scenarioIds', LIMITS.scenarios);
    if (!criterion.scenarioIds.length || criterion.scenarioIds.some(idValue => !scenarioIds.has(idValue))) fail(`plan.criteria[${index}] has an unknown scenario`);
    unique(criterion.scenarioIds, `criterion ${criterion.id}.scenarioIds`);
  }
  for (const [index, scenario] of plan.scenarios.entries()) {
    closed(scenario, SCENARIO_FIELDS, `plan.scenarios[${index}]`);
    if (!id(scenario.id) || !text(scenario.title)) fail(`plan.scenarios[${index}] identity is invalid`);
    ensureSourceRefs(state, scenario.sourceRefs, `plan.scenarios[${index}].sourceRefs`);
    ensureArray(scenario.steps, `plan.scenarios[${index}].steps`, LIMITS.steps);
    if (!scenario.steps.length) fail(`plan.scenarios[${index}] must contain at least one step`);
    unique(scenario.steps.map(item => item?.id), `scenario ${scenario.id}.steps`);
    scenario.steps.forEach(item => validateStep(item, `plan.scenarios[${index}]`));
  }
  return clone(plan);
}

function pointerGet(root, pointer) {
  if (pointer === '') return {found: true, value: root};
  const parts = pointer.split('/').slice(1).map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  let current = root;
  for (const part of parts) {
    if ((current === null || current === undefined) ||
        (Array.isArray(current) && !/^0$|^[1-9]\d*$/.test(part)) ||
        (!Array.isArray(current) && typeof current !== 'object') || !Object.hasOwn(current, part)) {
      return {found: false};
    }
    current = current[part];
  }
  return {found: true, value: current};
}

function implementationClosureHash() {
  // Hash the actual local ESM dependency closure. It includes the runner and
  // pointer observer here plus model, compiler, projection, contracts,
  // commerce reducers/store/runtime, and template consumption implementations.
  // Content pins for template data remain separate in templatesHash.
  const pending = [new URL(import.meta.url)];
  const files = new Map();
  const base = new URL('../../../../', import.meta.url).href;
  while (pending.length) {
    const file = pending.pop();
    if (files.has(file.href)) continue;
    const bytes = fs.readFileSync(file);
    const source = bytes.toString('utf8');
    files.set(file.href, hashBytes(bytes));
    const imports = /(?:\bfrom\s*|\bimport\s*(?:\(|))['"](\.{1,2}\/[^'"]+\.mjs)['"]/g;
    for (const match of source.matchAll(imports)) pending.push(new URL(match[1], file));
  }
  const closure = {};
  for (const [file, contentHash] of [...files.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    closure[file.startsWith(base) ? file.slice(base.length) : file] = contentHash;
  }
  return hash(closure);
}

function templatesHash(compiled) {
  return hash({
    profile: compiled.templateConsumption?.profile ?? null,
    lock: compiled.templateConsumption?.lock ?? null,
    selected: compiled.templateConsumption?.selected ?? [],
    bindings: compiled.templateConsumption?.bindings ?? [],
    gaps: compiled.templateConsumption?.gaps ?? [],
  });
}

function compileForAcceptance(state, nodeId) {
  const compiled = compileSalesInventoryPreview(state, nodeId);
  if (!compiled.runtime || typeof compiled.runtime.fork !== 'function') fail('Compiled runtime cannot fork', 'REQUIREMENTS_ACCEPTANCE_RUNTIME_UNAVAILABLE');
  return compiled;
}

export function salesAcceptancePins(state, nodeId, plan) {
  const node = nodeFor(state, nodeId);
  const valid = validateAcceptancePlan(state, nodeId, plan);
  const compiled = compileForAcceptance(state, nodeId);
  const seed = compiled.runtime.snapshot();
  const candidateHash = hash(compiled.candidate);
  const bundleHash = hash(compiled.candidate.bundle);
  const contracts = compiled.contracts.map(contract => ({
    commandId: contract.manifest.commandId,
    contractHash: contract.manifest.contractHash,
  }));
  return {
    schema: ACCEPTANCE_PINS_SCHEMA,
    nodeId,
    fixture: SALES_FIXTURE,
    planHash: hash({content: valid}),
    semanticHash: nodeSemanticHash(node),
    sourceIrHash: sourceHash(state),
    interactionEpoch: state.interactionEpoch ?? null,
    candidateHash,
    bundleHash,
    contractHash: compiled.contractHash,
    contracts,
    seedHash: hash(seed),
    seedProvenanceHash: hash(compiled.syntheticSeed ?? seed.provenance ?? null),
    actorsHash: hash(compiled.actors),
    actors: Object.keys(compiled.actors).sort(),
    templatesHash: templatesHash(compiled),
    templateLockHash: hash(compiled.templateConsumption?.lock ?? null),
    implementationHash: implementationClosureHash(),
    runtimeHash: hash(compiled.context?.versions?.runtime ?? null),
    observerHash: hash(compiled.candidate?.bindings?.observers ?? []),
  };
}

function counts(snapshot) {
  return {
    orders: Object.keys(snapshot?.orders ?? {}).length,
    outbounds: Object.keys(snapshot?.outbounds ?? {}).length,
    acceptances: Object.keys(snapshot?.acceptances ?? {}).length,
  };
}

function observeStep(before, response, after) {
  return {
    response: clone(response),
    before: clone(before),
    after: clone(after),
    counts: counts(after),
    effects: {businessStateUnchanged: isDeepStrictEqual(before, after)},
  };
}

function commandInput(operation, requestId, input) {
  const spec = SALES_OPERATIONS[operation];
  const result = clone(input);
  if (spec.evidence) result.evidenceRef = `acceptance:${requestId}`;
  if (operation === 'release') result.reason = `acceptance:${requestId}`;
  return result;
}

async function runScenario(compiled, scenario) {
  const runtime = compiled.runtime.fork();
  const steps = [];
  for (const authored of scenario.steps) {
    const before = runtime.snapshot();
    const operation = SALES_OPERATIONS[authored.operation];
    const requestId = `acceptance.${hash({scenarioId: scenario.id, stepId: authored.id})}`;
    let response;
    try {
      response = await runtime.execute({
        commandId: operation.commandId,
        requestId,
        expectedRevision: before.revision,
        input: commandInput(authored.operation, requestId, authored.input),
      }, compiled.actors[operation.actorId]);
    } catch (error) {
      response = {status: 'failed', errorCode: error.code ?? 'ACCEPTANCE_RUNTIME_ERROR', message: error.message};
    }
    const after = runtime.snapshot();
    const observation = observeStep(before, response, after);
    const assertions = authored.expect.map(expectation => {
      const resolved = pointerGet(observation, expectation.path);
      if (!resolved.found) return {path: expectation.path, expected: clone(expectation.equals), actual: null, passed: false, error: 'MISSING_PATH'};
      return {path: expectation.path, expected: clone(expectation.equals), actual: clone(resolved.value), passed: isDeepStrictEqual(resolved.value, expectation.equals)};
    });
    steps.push({
      id: authored.id,
      operation: authored.operation,
      input: clone(authored.input),
      response: observation.response,
      before: observation.before,
      after: observation.after,
      counts: observation.counts,
      effects: observation.effects,
      assertions,
      passed: assertions.every(assertion => assertion.passed),
    });
  }
  return {id: scenario.id, title: scenario.title, passed: steps.every(step => step.passed), total: steps.length, steps};
}

export async function runSalesAcceptancePlan(state, nodeId, plan) {
  const valid = validateAcceptancePlan(state, nodeId, plan);
  const compiled = compileForAcceptance(state, nodeId);
  const pins = salesAcceptancePins(state, nodeId, valid);
  const scenarios = [];
  for (const scenario of valid.scenarios) scenarios.push(await runScenario(compiled, scenario));
  return {
    schema: ACCEPTANCE_RESULT_SCHEMA,
    pins,
    planHash: pins.planHash,
    passed: scenarios.every(scenario => scenario.passed),
    total: scenarios.length,
    scenarios,
  };
}

