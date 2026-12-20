/* T10：交互观察轨迹（`aisep-rdl-interaction-trace/1`）与独立验收建议的纯合同。
 *
 * 设计边界（与 DESIGN §8.1、计划书 T10 一致）：
 * - 轨迹只保存 **实际观察（actual）**：初态、每步输入/主体/执行结果/世界 hash。
 *   这里刻意 **不提供** “把 actual 转写成 expect” 的辅助函数；不存在 actual→已批准
 *   expect 的一键路径。
 * - 验收预期是另一个人工动作：`buildAcceptanceSuggestion` 必须收到用户单独输入的
 *   `expected` 与 `basis`，并要求 `confirmed === true`；它只产出**待人工审阅的 draft
 *   场景建议**（`requiresHumanReview:true`、`autoApproved:false`），服务端仍需显式
 *   validate/approve 才有权威。
 * - 复位只返回该轨迹自己的初态，不修改候选模型、不产生新的 acceptance。
 * - 本模块无 DOM/Node 依赖（纯 ESM），浏览器面板与 Node 测试/服务端共用同一份规则，
 *   Node 入口是 `server/requirements/semantic-view.mjs`。
 */

export const INTERACTION_TRACE_SCHEMA = 'aisep-rdl-interaction-trace/1';
export const INTERACTION_TRACE_STEP_SCHEMA = 'aisep-rdl-interaction-trace-step/1';
export const ACCEPTANCE_SUGGESTION_SCHEMA = 'aisep-rdl-acceptance-suggestion/1';
export const SCENARIO_V2_SCHEMA = 'aisep-rdl-scenario/2';
export const INTERACTION_TRACE_MODES = Object.freeze(['synthetic', 'real_request']);
export const INTERACTION_TRACE_STATUSES = Object.freeze(['allowed', 'denied', 'blocked']);
export const INTERACTION_TRACE_LIMITS = Object.freeze({steps: 64, worldChars: 200000, resets: 32, traces: 16, basisChars: 8000});
export const TRACE_FORBIDDEN_ACTUAL_KEYS = Object.freeze(['expect', 'expected', 'expectations', 'acceptance', 'accepted', 'approved', 'approval', 'businessAcceptance']);

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const array = value => Array.isArray(value) ? value : [];
const str = value => typeof value === 'string' ? value : '';
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const HASH = /^[a-f0-9]{64}$/;

/* ---- 与 server/dsl/hash.mjs `hashBytes(JSON.stringify(value))` 同算法的纯 JS SHA-256 --- */
const SHA256_K = Object.freeze([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const SHA256_H = Object.freeze([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const rotateRight = (value, bits) => (value >>> bits) | (value << (32 - bits));

/** 纯 JS SHA-256；结果与 server `hashBytes(text)` 一致（UTF-8 + SHA-256）。 */
export function traceSha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const paddedLength = (((bytes.length + 9) + 63) >>> 6) << 6;
  const buffer = new Uint8Array(paddedLength);
  buffer.set(bytes);
  buffer[bytes.length] = 0x80;
  const view = new DataView(buffer.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bytes.length / 0x20000000));
  view.setUint32(paddedLength - 4, (bytes.length << 3) >>> 0);
  const hash = [...SHA256_H];
  const words = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) words[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotateRight(words[i - 15], 7) ^ rotateRight(words[i - 15], 18) ^ (words[i - 15] >>> 3);
      const s1 = rotateRight(words[i - 2], 17) ^ rotateRight(words[i - 2], 19) ^ (words[i - 2] >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }
    let a = hash[0]; let b = hash[1]; let c = hash[2]; let d = hash[3]; let e = hash[4]; let f = hash[5]; let g = hash[6]; let h = hash[7];
    for (let i = 0; i < 64; i += 1) {
      const t1 = (h + (rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)) + ((e & f) ^ ((~e) & g)) + SHA256_K[i] + words[i]) >>> 0;
      const t2 = ((rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0; hash[1] = (hash[1] + b) >>> 0; hash[2] = (hash[2] + c) >>> 0; hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0; hash[5] = (hash[5] + f) >>> 0; hash[6] = (hash[6] + g) >>> 0; hash[7] = (hash[7] + h) >>> 0;
  }
  return hash.map(value => value.toString(16).padStart(8, '0')).join('');
}
/** 对象 hash：与 T01 `canonicalHash`/local-edit `requirementObjectHash` 的字节口径一致。 */
export function traceObjectHash(value) {
  try { return traceSha256Hex(JSON.stringify(value)); } catch { return null; }
}
export const traceWorldHash = world => traceObjectHash(world);
export const traceInputHash = input => traceObjectHash(input);
export function traceStableStringify(value) {
  const sort = item => {
    if (Array.isArray(item)) return item.map(sort);
    if (plain(item)) return Object.fromEntries(Object.keys(item).sort().map(key => [key, sort(item[key])]));
    return item;
  };
  return JSON.stringify(sort(value));
}
export const traceDeepEqual = (left, right) => traceStableStringify(left) === traceStableStringify(right);

function uid(prefix = 'trace') {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return `${prefix}.${cryptoApi.randomUUID()}`;
  return `${prefix}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}`;
}
const issue = (code, path, message, severity = 'error') => ({code, path, message, severity});

/* ---- 轨迹构造：初态必须显式准备，绝不从模型/场景 expect 反推 actual ---- */
export function createInteractionTrace({
  revision = 0,
  specIdentity = null,
  specHash = null,
  baseModelHash = null,
  mode = 'synthetic',
  initialWorld = null,
  actorId = null,
  actorRoles = [],
  createdAt = null,
  id = null,
} = {}) {
  const diagnostics = [];
  if (!Number.isSafeInteger(revision) || revision < 0) diagnostics.push(issue('TRACE_REVISION_INVALID', '/revision', "The trace must bind a nonnegative integer revision."));
  if (!plain(specIdentity) || typeof specIdentity.specHash !== 'string' || !HASH.test(specIdentity.specHash)) diagnostics.push(issue('TRACE_SPEC_IDENTITY_REQUIRED', '/specIdentity', "The trace must bind the complete specification identity, including specHash, before it can be saved as evidence."));
  if (specHash !== null && (typeof specHash !== 'string' || !HASH.test(specHash))) diagnostics.push(issue('TRACE_SPEC_HASH_INVALID', '/specHash', "specHash must be a SHA-256 hash."));
  if (!INTERACTION_TRACE_MODES.includes(mode)) diagnostics.push(issue('TRACE_MODE_INVALID', '/mode', `mode must be ${INTERACTION_TRACE_MODES.join('|')}`));
  if (!plain(initialWorld)) diagnostics.push(issue('TRACE_INITIAL_WORLD_REQUIRED', '/initialWorld', "Explicitly prepare the initial world as a JSON object. Scenario expectations cannot be used to infer actual results."));
  if (plain(initialWorld) && JSON.stringify(initialWorld).length > INTERACTION_TRACE_LIMITS.worldChars) diagnostics.push(issue('TRACE_WORLD_TOO_LARGE', '/initialWorld', "The initial world exceeds the length limit."));
  if (actorId !== null && typeof actorId !== 'string') diagnostics.push(issue('TRACE_ACTOR_INVALID', '/actorId', "actorId must be a string or null."));
  if (!Array.isArray(actorRoles) || actorRoles.some(role => typeof role !== 'string' || !role)) diagnostics.push(issue('TRACE_ROLES_INVALID', '/actorRoles', "actorRoles must be an array of strings."));
  if (diagnostics.some(item => item.severity === 'error')) return {valid: false, diagnostics, trace: null};
  const identity = clone(specIdentity);
  return {
    valid: true,
    diagnostics,
    trace: {
      schema: INTERACTION_TRACE_SCHEMA,
      id: typeof id === 'string' && id ? id : uid('trace'),
      mode,
      specIdentity: identity,
      specHash: specHash ?? identity.specHash,
      baseRevision: revision,
      baseModelHash: baseModelHash ?? identity.modelSemanticHash ?? null,
      initialWorld: clone(initialWorld),
      world: clone(initialWorld),
      actorId,
      actorRoles: [...actorRoles],
      steps: [],
      resets: [],
      createdAt,
    },
  };
}

function stepId(trace, index) {
  return `trace-step.${String(trace.id).replace(/[^A-Za-z0-9._-]/g, '_')}.${index + 1}`;
}
function guardStep(trace, kind) {
  if (!plain(trace) || trace.schema !== INTERACTION_TRACE_SCHEMA) throw new Error("Appending a step requires an aisep-rdl-interaction-trace/1 trace.");
  if (array(trace.steps).length >= INTERACTION_TRACE_LIMITS.steps) throw new Error(`Trace step limit: ${INTERACTION_TRACE_LIMITS.steps}`);
  if (kind === 'command' && !plain(trace.world)) throw new Error("A command step requires the current world state.");
  return array(trace.steps).length;
}

/** 追加命令步骤：只收录执行器的实际结果（status/state/reasonCodes/notices/diagnostics）。 */
export function appendCommandStep(trace, {actionId, actorId = null, actorRoles = [], input = {}, observation} = {}) {
  const index = guardStep(trace, 'command');
  if (typeof actionId !== 'string' || !actionId) throw new Error("appendCommandStep requires actionId.");
  if (!plain(observation) || !INTERACTION_TRACE_STATUSES.includes(observation.status)) throw new Error("appendCommandStep requires an executor observation, including a three-state status.");
  const before = clone(trace.world);
  const after = observation.state && plain(observation.state) ? clone(observation.state) : before;
  const step = {
    schema: INTERACTION_TRACE_STEP_SCHEMA,
    id: stepId(trace, index),
    index,
    kind: 'command',
    actionId,
    actorId: typeof actorId === 'string' && actorId ? actorId : null,
    actorRoles: [...array(actorRoles).filter(role => typeof role === 'string' && role)],
    input: clone(plain(input) ? input : {}),
    status: observation.status,
    reasonCodes: [...new Set(array(observation.reasonCodes).filter(code => typeof code === 'string'))],
    notices: array(observation.notices).filter(notice => typeof notice === 'string').slice(0, 8),
    diagnostics: array(observation.diagnostics).map(item => clone(item)).slice(0, 32),
    beforeWorldHash: traceWorldHash(before),
    worldHash: traceWorldHash(after),
    worldUnchanged: traceDeepEqual(before, after),
    world: after,
  };
  return {
    ...trace,
    steps: [...array(trace.steps), step],
    world: after,
  };
}

/** 追加查询步骤：rows 来自查询投影结果，世界保持初态/前一步后态（纯观察）。 */
export function appendQueryStep(trace, {queryId, actorId = null, actorRoles = [], input = {}, observation} = {}) {
  const index = guardStep(trace, 'query');
  if (typeof queryId !== 'string' || !queryId) throw new Error("appendQueryStep requires queryId.");
  if (!plain(observation) || !INTERACTION_TRACE_STATUSES.includes(observation.status)) throw new Error("appendQueryStep requires an executeQuery result, including a three-state status.");
  const world = clone(trace.world);
  const allowed = observation.status === 'allowed';
  const step = {
    schema: INTERACTION_TRACE_STEP_SCHEMA,
    id: stepId(trace, index),
    index,
    kind: 'query',
    queryId,
    actorId: typeof actorId === 'string' && actorId ? actorId : null,
    actorRoles: [...array(actorRoles).filter(role => typeof role === 'string' && role)],
    input: clone(plain(input) ? input : {}),
    status: observation.status,
    rows: allowed ? clone(array(observation.rows)) : null,
    reasonCodes: [...new Set(array(observation.reasonCodes).filter(code => typeof code === 'string'))],
    diagnostics: array(observation.diagnostics).map(item => clone(item)).slice(0, 32),
    beforeWorldHash: traceWorldHash(world),
    worldHash: traceWorldHash(world),
    worldUnchanged: true,
  };
  return {...trace, steps: [...array(trace.steps), step], world};
}

/** 复位：返回该轨迹自己的初态；不删除已发生的实际步骤，不写模型/场景/验收。 */
export function resetInteractionTrace(trace) {
  if (!plain(trace) || trace.schema !== INTERACTION_TRACE_SCHEMA) throw new Error("Reset requires an aisep-rdl-interaction-trace/1 trace.");
  const resets = [...array(trace.resets), {index: array(trace.resets).length, initialWorldHash: traceWorldHash(trace.initialWorld), previousWorldHash: traceWorldHash(trace.world), worldHash: traceWorldHash(trace.initialWorld)}];
  return {...trace, world: clone(trace.initialWorld), resets: resets.slice(-INTERACTION_TRACE_LIMITS.resets)};
}

/* ---- 实际的校验：保存前必须证明轨迹里没有任何“预期/批准”字段 ---- */
export function validateTraceActualOnly(trace) {
  const diagnostics = [];
  const visit = (value, path) => {
    if (Array.isArray(value)) { value.forEach((item, index) => visit(item, `${path}/${index}`)); return; }
    if (!plain(value)) return;
    for (const key of Object.keys(value)) {
      if (TRACE_FORBIDDEN_ACTUAL_KEYS.includes(key)) diagnostics.push(issue('TRACE_ACTUAL_ONLY_VIOLATION', `${path}/${key}`, `A trace stores actual observations only; ${key} expectation or approval fields are not accepted.`));
      visit(value[key], `${path}/${key}`);
    }
  };
  visit(trace, '');
  if (!plain(trace) || trace.schema !== INTERACTION_TRACE_SCHEMA) diagnostics.push(issue('TRACE_SCHEMA_UNSUPPORTED', '/schema', `The trace schema must be ${INTERACTION_TRACE_SCHEMA}`));
  for (const [index, step] of array(trace?.steps).entries()) {
    if (!plain(step)) { diagnostics.push(issue('TRACE_STEP_INVALID', `/steps/${index}`, "A step must be an object.")); continue; }
    if (step.schema !== INTERACTION_TRACE_STEP_SCHEMA) diagnostics.push(issue('TRACE_STEP_SCHEMA_UNSUPPORTED', `/steps/${index}/schema`, `The step schema must be ${INTERACTION_TRACE_STEP_SCHEMA}`));
    if (!INTERACTION_TRACE_STATUSES.includes(step.status)) diagnostics.push(issue('TRACE_STEP_STATUS_INVALID', `/steps/${index}/status`, "Step status must be allowed, denied or blocked."));
    for (const key of ['actionId', 'queryId']) {
      if (step.kind === 'command' && key === 'actionId' && (typeof step.actionId !== 'string' || !step.actionId)) diagnostics.push(issue('TRACE_STEP_INVALID', `/steps/${index}/actionId`, "A command step must reference actionId."));
      if (step.kind === 'query' && key === 'queryId' && (typeof step.queryId !== 'string' || !step.queryId)) diagnostics.push(issue('TRACE_STEP_INVALID', `/steps/${index}/queryId`, "A query step must reference queryId."));
    }
    if (step.kind === 'query' && step.status !== 'allowed' && step.rows !== null) diagnostics.push(issue('TRACE_STEP_INVALID', `/steps/${index}/rows`, "A denied or blocked query step must have rows:null."));
  }
  return {valid: !diagnostics.some(item => item.severity === 'error'), diagnostics};
}

/** 保存到服务端的规范形状：只输出白名单字段（进一步防止把 UI 草稿里的 expect 带进去）。 */
export function serializeTraceForSave(trace) {
  const clean = clone(trace);
  const pickStep = step => {
    if (step?.kind === 'query') return {
      schema: INTERACTION_TRACE_STEP_SCHEMA, id: step.id, index: step.index, kind: 'query', queryId: step.queryId,
      actorId: step.actorId ?? null, actorRoles: array(step.actorRoles), input: plain(step.input) ? step.input : {},
      status: step.status, rows: step.status === 'allowed' ? array(step.rows) : null,
      reasonCodes: array(step.reasonCodes), diagnostics: array(step.diagnostics),
      beforeWorldHash: step.beforeWorldHash ?? null, worldHash: step.worldHash ?? null, worldUnchanged: step.worldUnchanged === true,
    };
    return {
      schema: INTERACTION_TRACE_STEP_SCHEMA, id: step?.id, index: step?.index, kind: 'command', actionId: step?.actionId,
      actorId: step?.actorId ?? null, actorRoles: array(step?.actorRoles), input: plain(step?.input) ? step.input : {},
      status: step?.status, reasonCodes: array(step?.reasonCodes), notices: array(step?.notices), diagnostics: array(step?.diagnostics),
      beforeWorldHash: step?.beforeWorldHash ?? null, worldHash: step?.worldHash ?? null, worldUnchanged: step?.worldUnchanged === true,
      world: plain(step?.world) ? step.world : null,
    };
  };
  return {
    schema: INTERACTION_TRACE_SCHEMA,
    id: clean.id,
    mode: clean.mode,
    specIdentity: plain(clean.specIdentity) ? clean.specIdentity : null,
    specHash: clean.specHash ?? null,
    baseRevision: clean.baseRevision ?? null,
    baseModelHash: clean.baseModelHash ?? null,
    initialWorld: plain(clean.initialWorld) ? clean.initialWorld : null,
    world: plain(clean.world) ? clean.world : null,
    actorId: clean.actorId ?? null,
    actorRoles: array(clean.actorRoles),
    steps: array(clean.steps).map(pickStep),
    resets: array(clean.resets).map(reset => clone(reset)),
    createdAt: clean.createdAt ?? null,
  };
}

/** 轨迹是否已因新修订/新规格身份变为只读旧轨迹（不做任何自动重放）。 */
export function traceStale(trace, {revision, specIdentity = null, specHash = null} = {}) {
  const reasons = [];
  if (!plain(trace)) return {stale: true, reasons: ['TRACE_MISSING']};
  if (Number.isSafeInteger(revision) && trace.baseRevision !== revision) reasons.push('REVISION_CHANGED');
  const currentSpecHash = specHash ?? specIdentity?.specHash ?? null;
  if (currentSpecHash && trace.specHash !== currentSpecHash) reasons.push('SPEC_HASH_CHANGED');
  return {stale: reasons.length > 0, reasons};
}

/* ---- 完整世界差异（不截断字段，用于“后态差异”展示） ---- */
export function diffWorlds(before, after, path = '') {
  const result = [];
  const keys = new Set([...Object.keys(plain(before) ? before : {}), ...Object.keys(plain(after) ? after : {})]);
  for (const key of [...keys].sort()) {
    const left = plain(before) ? before[key] : undefined;
    const right = plain(after) ? after[key] : undefined;
    const at = `${path}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;
    if (plain(left) && plain(right)) result.push(...diffWorlds(left, right, at));
    else if (Array.isArray(left) && Array.isArray(right)) result.push(...diffArrays(left, right, at));
    else if (!traceDeepEqual(left, right)) result.push({path: at, before: clone(left), after: clone(right)});
  }
  return result;
}
function diffArrays(left, right, path) {
  const result = [];
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const at = `${path}/${index}`;
    const before = left[index];
    const after = right[index];
    if (plain(before) && plain(after)) result.push(...diffWorlds(before, after, at));
    else if (Array.isArray(before) && Array.isArray(after)) result.push(...diffArrays(before, after, at));
    else if (!traceDeepEqual(before, after)) result.push({path: at, before: clone(before), after: clone(after)});
  }
  return result;
}

/* ---- 独立验收建议：必须单独输入 expected + basis + confirmed，且只产出 draft 建议 ---- */
export function buildAcceptanceSuggestion({
  trace = null,
  expected = null,
  basis = '',
  confirmed = false,
  scenarioId = '',
  name = '',
  sourceRefs = [],
  acceptanceIds = [],
} = {}) {
  const diagnostics = [];
  const checked = validateTraceActualOnly(trace);
  diagnostics.push(...checked.diagnostics);
  if (confirmed !== true) diagnostics.push(issue('ACCEPTANCE_CONFIRMATION_REQUIRED', '/confirmed', "Creating an acceptance suggestion requires explicit user confirmation (confirmed:true); a trace does not provide confirmation."));
  if (typeof basis !== 'string' || !basis.trim()) diagnostics.push(issue('ACCEPTANCE_BASIS_REQUIRED', '/basis', "Enter an independent expectation basis using original statements, confirmed policies or independently designed examples; copying execution results is insufficient."));
  if (basis.length > INTERACTION_TRACE_LIMITS.basisChars) diagnostics.push(issue('ACCEPTANCE_BASIS_LIMIT', '/basis', "The basis text exceeds the length limit."));
  if (!plain(expected) || !Array.isArray(expected.steps)) diagnostics.push(issue('ACCEPTANCE_EXPECTED_REQUIRED', '/expected', "Enter expectations independently for each step as status/state or status/rows. Automatic filling from actual observations is not accepted."));
  if (typeof scenarioId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(scenarioId)) diagnostics.push(issue('ACCEPTANCE_SCENARIO_ID_INVALID', '/scenarioId', "The scenario id must be a nonempty stable identifier."));
  if (typeof name !== 'string' || !name.trim()) diagnostics.push(issue('ACCEPTANCE_NAME_REQUIRED', '/name', "An acceptance suggestion requires a name."));
  if (!Array.isArray(sourceRefs) || sourceRefs.some(item => typeof item !== 'string')) diagnostics.push(issue('ACCEPTANCE_SOURCE_REFS_INVALID', '/sourceRefs', "sourceRefs must be an array of strings."));
  if (!Array.isArray(acceptanceIds) || !acceptanceIds.length || acceptanceIds.some(item => typeof item !== 'string')) diagnostics.push(issue('ACCEPTANCE_LINK_REQUIRED', '/acceptanceIds', "An acceptance suggestion must link at least one declared acceptance criterion."));
  if (plain(trace) && plain(expected) && Array.isArray(expected.steps) && expected.steps.length !== array(trace.steps).length) diagnostics.push(issue('ACCEPTANCE_EXPECTED_STEP_COUNT', '/expected/steps', `The expected step count must equal the observed step count (${array(trace.steps).length})`));
  const steps = [];
  if (plain(trace) && plain(expected) && Array.isArray(expected.steps) && expected.steps.length === array(trace.steps).length) {
    for (const [index, actual] of array(trace.steps).entries()) {
      const expectation = expected.steps[index];
      const at = `/expected/steps/${index}`;
      if (!plain(expectation)) { diagnostics.push(issue('ACCEPTANCE_EXPECTED_STEP_INVALID', at, "Each step expectation must be an object.")); continue; }
      if (!INTERACTION_TRACE_STATUSES.includes(expectation.status)) { diagnostics.push(issue('ACCEPTANCE_EXPECTED_STATUS_INVALID', `${at}/status`, "Expected status must be allowed, denied or blocked.")); continue; }
      if (expectation.kind !== undefined && expectation.kind !== actual.kind) diagnostics.push(issue('ACCEPTANCE_EXPECTED_KIND_MISMATCH', `${at}/kind`, `Step ${index + 1} observed ${actual.kind}, but expects ${String(expectation.kind)}`));
      const reasonCodes = array(expectation.reasonCodes).filter(code => typeof code === 'string' && code);
      if (actual.kind === 'command') {
        if (!plain(expectation.state)) { diagnostics.push(issue('ACCEPTANCE_EXPECTED_STATE_REQUIRED', `${at}/state`, "A command-step expectation must declare the complete post-state.")); continue; }
        steps.push({
          id: `suggestion.${String(scenarioId).replace(/[^A-Za-z0-9._-]/g, '_')}.${index + 1}`,
          kind: 'command',
          actionId: actual.actionId,
          actorRoles: [...array(actual.actorRoles)],
          input: clone(actual.input),
          expect: {
            status: expectation.status,
            state: clone(expectation.state),
            ...(reasonCodes.length ? {reasonCodes} : {}),
            ...(array(expectation.notices).some(item => typeof item === 'string') ? {notices: array(expectation.notices).filter(item => typeof item === 'string').slice(0, 8)} : {}),
          },
        });
      } else {
        const rows = expectation.rows;
        if (expectation.status === 'allowed' && !Array.isArray(rows)) { diagnostics.push(issue('ACCEPTANCE_EXPECTED_ROWS_REQUIRED', `${at}/rows`, "An allowed query expectation must declare an explicit rows list.")); continue; }
        if (expectation.status !== 'allowed' && rows !== null) { diagnostics.push(issue('ACCEPTANCE_EXPECTED_ROWS_NULL', `${at}/rows`, "A denied or blocked query expectation must have rows:null.")); continue; }
        if (typeof expectation.worldUnchanged !== 'boolean') { diagnostics.push(issue('ACCEPTANCE_EXPECTED_WORLD_REQUIRED', `${at}/worldUnchanged`, "A query expectation must explicitly declare worldUnchanged.")); continue; }
        steps.push({
          id: `suggestion.${String(scenarioId).replace(/[^A-Za-z0-9._-]/g, '_')}.${index + 1}`,
          kind: 'query',
          queryId: actual.queryId,
          actorRoles: [...array(actual.actorRoles)],
          actorId: typeof actual.actorId === 'string' ? actual.actorId : null,
          input: clone(actual.input),
          // The v2 query expectation is a closed four-field contract: reasonCodes is
          // mandatory even when empty (the user's independent expectation decides it).
          expect: {status: expectation.status, rows: expectation.status === 'allowed' ? clone(rows) : null, reasonCodes, worldUnchanged: expectation.worldUnchanged},
        });
      }
    }
  }
  if (diagnostics.some(item => item.severity === 'error')) return {valid: false, diagnostics, scenario: null, record: null};
  const scenario = {
    schema: SCENARIO_V2_SCHEMA,
    id: scenarioId,
    name,
    sourceRefs: [...new Set(sourceRefs)],
    acceptanceIds: [...new Set(acceptanceIds)],
    initialWorld: clone(trace.initialWorld),
    steps,
  };
  const record = {
    schema: ACCEPTANCE_SUGGESTION_SCHEMA,
    id: `acceptance-suggestion.${String(trace.id).replace(/[^A-Za-z0-9._-]/g, '_')}`,
    traceId: trace.id,
    traceSpecHash: trace.specHash,
    scenarioId,
    expectedHash: traceObjectHash(expected),
    basis,
    confirmed: true,
    requiresHumanReview: true,
    autoApproved: false,
    appliesChanges: true,
    authority: 'local_human_review_pending',
    note: "This record links independently entered user expectations and their basis into a draft scenario awaiting review. It grants no approval and does not pass validated, run or export gates.",
  };
  return {valid: true, diagnostics: [], scenario, record};
}

/** 轨迹摘要（UI/证据用）：不计算任何预期。 */
export function summarizeTrace(trace) {
  if (!plain(trace)) return null;
  const counts = {allowed: 0, denied: 0, blocked: 0};
  for (const step of array(trace.steps)) if (Object.hasOwn(counts, step?.status)) counts[step.status] += 1;
  return {
    schema: INTERACTION_TRACE_SCHEMA,
    id: trace.id ?? null,
    mode: trace.mode ?? null,
    specHash: trace.specHash ?? null,
    baseRevision: trace.baseRevision ?? null,
    stepCount: array(trace.steps).length,
    counts,
    initialWorldHash: traceWorldHash(trace.initialWorld),
    currentWorldHash: traceWorldHash(trace.world),
    resets: array(trace.resets).length,
    actualOnly: validateTraceActualOnly(trace).valid,
  };
}
