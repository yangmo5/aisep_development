import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readJsonFile, writeJsonAtomic } from '../store.mjs';

const directory = projectDir => resolve(projectDir, 'kernel', 'orchestration');
const now = () => new Date().toISOString();
const active = new Map();
const running = status => status === 'running' || status === 'pending';
const finalStatuses = new Set(['completed', 'failed', 'blocked', 'waiting', 'reused', 'superseded']);
const executors = new Set(['model', 'kernel', 'tool']);
const routes = new Set(['direct', 'delegate', 'graph', 'clarify']);
const methods = new Set(['explore', 'contract', 'migration']);
const stages = new Set([
  'received', 'intake', 'feedback', 'draft', 'productDraft', 'productReview', 'advice', 'clarify', 'question',
  'contract', 'semanticMap', 'expectation', 'ui', 'verify', 'render', 'inspectView', 'resumeView',
  'preview', 'install', 'preserve', 'assemble', 'package', 'checkPackage', 'deliver', 'coordinate',
  'reviseView', 'reviseChecks', 'reviseRules',
]);
const authoringStages = new Set(['intake', 'productDraft', 'contract']);
const artifacts = new Set([
  'contract.json', 'ui/index.html', 'tests/expectations.json', 'replay.json', 'ui-check.json', 'preservation.json',
  'comparison.json', 'ui-before-alignment/ui/index.html', 'release-manifest.json', 'version.json', 'checks/migration-preview.json',
]);
const codes = new Set([
  'MODEL_ERROR', 'MODEL_NOT_CONFIGURED', 'CONCURRENT_CALL', 'CALL_LIMIT', 'TOKEN_LIMIT', 'USAGE_UNKNOWN',
  'PRIVATE_OUTPUT', 'OUTPUT_WRITE_FAILED', 'OUTPUT_TRUNCATED', 'MODEL_RESPONSE_EMPTY', 'CONTRACT_INVALID',
  'EXPECTATION_MISMATCH', 'EXPECTATION_INVALID', 'UI_INVALID', 'UI_RECORD_PROJECTION', 'UI_RECORD_BINDING',
  'BUSINESS_REGRESSION', 'VIEW_INTERRUPTED', 'UNVERIFIED_CHANGE', 'NO_BUSINESS_CHANGE', 'QUESTION_UNANSWERED',
  'STALE_BASE', 'STALE_VIEW', 'STALE_REFERENCE', 'GAPS', 'RUN_INTERRUPTED', 'RUN_FAILED', 'NODE_REFERENCE_UNKNOWN',
  'PLAN_TASKS', 'PLAN_TASK', 'PLAN_FIELD', 'PLAN_CAPABILITY', 'PLAN_CAPABILITY_SCOPE', 'PLAN_CAPABILITY_UNAVAILABLE',
  'PLAN_DUPLICATE', 'PLAN_CYCLE', 'PLAN_STALE_INPUT', 'PLAN_UNKNOWN_DEPENDENCY', 'PLAN_WRITE_CONFLICT',
  'PLAN_RECORDER', 'PLAN_ACTUAL_ID', 'PLAN_DEPENDENCY_FAILED', 'PLAN_TASK_FAILED', 'PLAN_INPUT', 'PLAN_OUTPUT', 'PLAN_BUSY',
  'PLAN_SUPERSEDED', 'VERIFY_FAILED', 'CONTRACT_REALIGNED', 'CONTRACT_GAPS', 'RULE_EDIT_INVALID', 'TURN_INVALID',
  'TURN_PLAN_INVALID', 'PRODUCT_DRAFT_INVALID', 'PRODUCT_REVIEW_INVALID', 'UI_EDIT_BASE_REQUIRED',
  'DELIVERY_INPUT', 'DELIVERY_DESTINATION', 'DELIVERY_PACKAGE_MISMATCH', 'DELIVERY_INSTALLATION_INPUT',
  'DELIVERY_INSTALLATION_OCCUPIED', 'DELIVERY_SOURCE_RELEASE', 'DELIVERY_SOURCE_DATABASE',
  'DELIVERY_REHEARSAL_FAILED', 'DELIVERY_REHEARSAL_EVIDENCE',
]);
const reasons = new Set([
  'DIRECT_RESULT', 'LOCAL_CHANGE', 'INDEPENDENT_CHECK', 'OPEN_DECISION', 'DELIVERY_CONFIRMED',
  'CONTRACT_GAPS', 'VERIFY_THEN_VIEW', 'VERIFY_AND_VIEW', 'VIEW_DELEGATED', 'STYLE_REPLAN', 'CONTRACT_REALIGNED', 'VIEW_REPLAN',
  'PARALLEL_CHECK', 'AFTER_CHECK', 'VIEW_REVISED', 'STYLE_FALLBACK',
  'DELIVERY_TARGET_UNKNOWN', 'DELIVERY_CHECK_NEW_INSTALL', 'DELIVERY_MIGRATION_REQUIRED',
]);
const scopes = new Set([
  'answer', 'style', 'view', 'contract', 'rules', 'verification', 'data', 'release', 'clarification', 'gaps', 'bindings',
  '当前工作版', '问题卡', '契约缺项', '样式声明', '业务规则', '试用数据', '页面结构与操作绑定', '原型外观', '业务契约', '原型',
  'entities', 'commands', 'queries', 'invariants', 'scenarios',
]);
const ruleReference = /^(entities|commands|queries|invariants|scenarios)\.([a-zA-Z][a-zA-Z0-9_]{0,63})$/u;
const decisionFields = ['route', 'method', 'reason', 'source', 'targets', 'preserve'];
const safeCode = (code, fallback) => codes.has(code) ? code : fallback;
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;
const secretPrefix = /^(?:sk|api[-_]?key|secret|bearer)(?:[-_.]|$)/iu;
const identifier = value => typeof value === 'string' && safeId.test(value) && !secretPrefix.test(value);
const publicModel = value => typeof value === 'string' && value.split('/').every(identifier) && value.length <= 128;

function verifiedRules(values) {
  return new Set((Array.isArray(values) ? values : []).filter(value =>
    typeof value === 'string' && identifier(ruleReference.exec(value)?.[2])));
}

function publicScopes(values, rules) {
  return [...new Set(values.filter(value => typeof value === 'string').map(value => {
    if (scopes.has(value) || artifacts.has(value) || rules.has(value)) return value;
    return ruleReference.exec(value)?.[1];
  }).filter(Boolean))];
}

function publicDecisionScopes({ targets, preserve }, rules) {
  return {
    ...(Array.isArray(targets) && { targets: publicScopes(targets, rules) }),
    ...(Array.isArray(preserve) && { preserve: publicScopes(preserve, rules) }),
  };
}

function processRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1 || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

export function readKernelRuns(projectDir) {
  const dir = directory(projectDir);
  let files;
  try { files = readdirSync(dir, { withFileTypes: true }); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    files = [];
  }
  const runs = new Map();
  for (const file of files) {
    if (!file.isFile() || !/^[0-9a-f-]{36}\.json$/u.test(file.name)) continue;
    const record = readJsonFile(join(dir, file.name));
    if (!record?.run || record.run.id + '.json' !== file.name || typeof record.run.startedAt !== 'string' ||
        !Array.isArray(record.run.nodes) || !Array.isArray(record.run.events)) continue;
    const { run, pid } = record;
    const rules = verifiedRules(record.verifiedRuleRefs);
    Object.assign(run, publicDecisionScopes(run, rules));
    for (const event of run.events) {
      if (event?.type === 'decision') Object.assign(event, publicDecisionScopes(event, rules));
    }
    if (running(run.status) && !active.has(run.id) && !processRunning(pid)) {
      // A process exit supplies no finish time. Keep the recorded events and
      // distinguish an interrupted attempt without inventing a final event.
      run.status = 'failed';
      run.nodes = run.nodes.map(node => running(node.status)
        ? { ...node, status: 'failed', code: 'RUN_INTERRUPTED' }
        : node);
    }
    runs.set(run.id, run);
  }
  for (const entry of active.values()) {
    if (entry.dir === dir) runs.set(entry.run.id, structuredClone(entry.run));
  }
  return [...runs.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

export function beginKernelRun(projectDir, { requestId, kind, mode }) {
  const dir = directory(projectDir), id = randomUUID(), startedAt = now();
  const run = { id, requestId: identifier(requestId) ? requestId : id, kind, startedAt, status: 'running', mode,
    nodes: [], events: [{ at: startedAt, type: 'run-start' }] };
  const nodes = new Map();
  const publishedRules = new Set();
  const file = join(dir, id + '.json');
  let warned = false, nextNode = 0, contractNode;
  active.set(id, { dir, run });
  function save() {
    try { writeJsonAtomic(file, { pid: process.pid, run, verifiedRuleRefs: [...publishedRules] }); }
    catch {
      if (!warned) process.emitWarning('Could not persist a Kernel collaboration run.', { code: 'KERNEL_RUN_WRITE' });
      warned = true;
    }
  }
  function record(type, info, at = now()) {
    run.events.push({ at, type, ...info });
    save();
  }
  function decide({ route, reason, method, source, targets, preserve, verifiedRuleRefs } = {}) {
    if (!running(run.status)) return;
    // The pipeline supplies these from its checked contract. A qualification
    // alone does not verify a rule ID from the model's proposed targets.
    const rules = verifiedRules(verifiedRuleRefs);
    const decision = {
      ...(routes.has(route) && { route }),
      ...(methods.has(method) && { method }),
      ...(reasons.has(reason) && { reason }),
      source: kind === 'turn' && source === 'model' ? 'model' : 'kernel',
      ...publicDecisionScopes({ targets, preserve }, rules),
    };
    const message = [decision.route, decision.method, decision.reason].filter(Boolean).join(' / ');
    if (!message) return;
    for (const reference of [...(decision.targets ?? []), ...(decision.preserve ?? [])]) {
      if (rules.has(reference)) publishedRules.add(reference);
    }
    for (const key of decisionFields) {
      if (Object.hasOwn(decision, key)) run[key] = decision[key];
      else delete run[key];
    }
    record('decision', { ...decision, message });
  }
  function start({ id: taskId, stage, executor, dependsOn = [], parentId, artifact, model, effort, status } = {}) {
    const id = `${run.id}.${++nextNode}`;
    if (!running(run.status)) return id;
    const at = now(), began = status === undefined || status === 'running';
    // B supplies later dependencies. These two root tasks consume the checked
    // initial contract that A published before dispatching the graph.
    const usesInitial = contractNode && !dependsOn.length && (taskId === 'verify' || taskId === 'render');
    const requested = new Set(usesInitial ? [contractNode] : dependsOn);
    const dependencies = [...requested].filter(dependency => nodes.has(dependency));
    const unknownEdge = dependencies.length !== requested.size || (parentId !== undefined && !nodes.has(parentId));
    const node = { id, stage: stages.has(stage) ? stage : 'coordinate',
      executor: executors.has(executor) ? executor : 'kernel',
      dependsOn: dependencies,
      ...(nodes.has(parentId) && { parentId }), status: began ? 'running' : 'pending',
      ...(began && { startedAt: at }),
      ...(began && artifacts.has(artifact) && { artifact }),
      ...(executor === 'model' && publicModel(model) && { model }),
      ...(executor === 'model' && ['low', 'high'].includes(effort) && { effort }) };
    nodes.set(id, node);
    run.nodes.push(node);
    record(began ? 'node-start' : 'node-pending', { nodeId: id,
      ...(unknownEdge && { code:'NODE_REFERENCE_UNKNOWN' }) }, at);
    return id;
  }
  function end(id, { status, code, artifact, tokens, ms } = {}) {
    const node = nodes.get(id);
    if (!running(run.status) || !node || node.status === 'superseded' || !finalStatuses.has(status)) return;
    const at = now(), diagnosis = safeCode(code, status === 'failed' ? 'RUN_FAILED' : undefined);
    if (status === 'superseded') {
      node.status = 'superseded';
      node.supersededAt = at;
      record('node-superseded', { nodeId:id, status, ...(diagnosis && { code:diagnosis }) }, at);
      return;
    }
    if (!running(node.status)) return;
    Object.assign(node, { status, finishedAt: at,
      ...(diagnosis && { code: diagnosis }),
      ...(artifacts.has(artifact) && { artifact }),
      ...(node.executor === 'model' && (tokens === null || Number.isSafeInteger(tokens) && tokens >= 0) && { tokens }),
      ...(node.executor === 'model' && Number.isSafeInteger(ms) && ms >= 0 && { ms }) });
    record('node-end', { nodeId: id, status, ...(diagnosis && { code: diagnosis }) }, at);
  }
  function acceptContract(callId) {
    const call = nodes.get(callId);
    if (contractNode || !running(run.status) || call?.executor !== 'model' || call.status !== 'completed' ||
        !authoringStages.has(call.stage) || call.parentId) return;
    contractNode = start({ stage:'contract', executor:'kernel', dependsOn:[callId] });
    end(contractNode, { status:'completed', artifact:'contract.json' });
  }
  function finish(status, code) {
    if (!running(run.status)) return;
    const at = now(), diagnosis = safeCode(code, status === 'failed' ? 'RUN_FAILED' : undefined);
    for (const node of run.nodes) {
      if (!running(node.status)) continue;
      node.status = node.status === 'pending' ? 'blocked' : 'failed';
      node.code = diagnosis ?? 'RUN_INTERRUPTED';
      node.finishedAt = at;
      run.events.push({ at, type: 'node-end', nodeId: node.id, status:node.status, code: node.code });
    }
    Object.assign(run, { status, finishedAt: at });
    record('run-end', { status, ...(diagnosis && { code:diagnosis }) }, at);
    active.delete(id);
  }
  save();
  return { api: { start, end, decide, acceptContract }, finish };
}
