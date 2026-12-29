#!/usr/bin/env node
// AISEP Full-Pipeline T_p^(r) Stability Ablation Benchmark (N=10 Independent Cold Starts)
//
// Measures 4-dimensional cold-start stability on unmodified baseline vs. post-intervention code:
//   Dim 1: End-to-end 1-shot success rate (successRate, zeroRetryRate, failureCodes)
//   Dim 2: Routing & clarification consistency (mode share of (clarifyCount, planGateTriggered, waveCount))
//   Dim 3: Business contract semantics & independent black-box behavior equivalence
//          (contract shape/enum fingerprints + adaptive real SQLite Kernel/HTTP referee)
//   Dim 4: Presentation (P) visual shell & structural layout consistency
//
// Strictly read-only with respect to code/ and :4318 production data.
// Never reads, logs, or persists .env secrets or API keys.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');
const CODE_ROOT = join(REPO_ROOT, 'code');

import { readStudioConfig } from '../../../code/studio-config.mjs';
import { startServer } from '../../../code/server/index.mjs';
import { createModelClient, modelInfo, normalizeUsageDetail, resolveModelConfig } from '../../../code/server/model.mjs';

// ---------------------------------------------------------------------------
// 1. Verbatim Benchmark Samples (100% Identical Across Baseline & After)
// ---------------------------------------------------------------------------

const SAMPLES = Object.freeze({
  1: {
    id: 'sample1_phone_qc',
    sampleNum: 1,
    nameZh: 'Sample 1：二手手机质检与双人独立复核系统（论文 §4 核心案例）',
    nameEn: 'Sample 1: Refurbished Phone QC & Double-Blind Dual Review (Paper §4)',
    expectedAssertionCount: 14,
    prompt: '我们要做一个二手手机质检与双人独立复核系统。角色有质检员（inspector）、审核员（reviewer）、高级审核员（senior_reviewer）和交付员（delivery_staff）。包含 4 个对象：1）手机档案（device）：唯一序列号（imei）、型号、外观结论（pending/pass/fail）、审核状态（draft/in_review/disputed/approved/delivered），由质检员建档并录入初步外观结论后提交进入 in_review；2）质检证据（evidence_item）：关联手机、部位（screen/body/button/battery）、检查说明与证据版本（正整数），质检员录入，手机一旦 approved 或 delivered 禁止修改证据；3）审核意见（review_opinion）：关联手机、审核结论（approve/reject）与理由，由审核员对处于 in_review 的手机提交，必须满足双人独立复核：同一审核员不可对同一手机重复提交，且审核员只能看到自己提交的意见，在另一审核员未提交前严禁看到对方意见；若两人意见一致为 approve 可由高级审核员执行最终批准进入 approved，若两人意见分歧则进入 disputed；4）分歧裁决（adjudication）：关联手机、裁决结论（approve/reject）与说明，仅处于 disputed 的手机允许高级审核员裁决并流转至 approved 或退回 draft。交付员仅能对已 approved 的手机执行单机交付置为 delivered，未批准手机严禁交付。各角色严禁越权写入；如无重大歧义请直接按最佳方案生成可用原型，不要反问。',
  },
  2: {
    id: 'sample2_erp_6ent',
    sampleNum: 2,
    nameZh: 'Sample 2：6 实体 4 角色采销存原子 ERP（Epoch 4 Tier 3）',
    nameEn: 'Sample 2: 6-Entity 4-Role Atomic P2P/O2C ERP (Epoch 4 Tier 3)',
    expectedAssertionCount: 14,
    prompt: '我们要做一个采销存一体化 ERP 系统，包含 6 个业务对象和 4 个角色：管理员（admin）、采购员（buyer）、仓管员（warehouse_op）、销售员（sales）。1）仓区（warehouse）：唯一编号、名称，仅管理员维护；2）供应商（supplier）：唯一编号、名称，管理员和采购员维护；3）物料（material）：唯一编码、名称、当前库存（整数>=0），管理员和仓管员维护；4）采购单（purchase_order）：关联供应商与物料、采购数量（正整数）、单价（正整数）、状态（draft/approved/received），采购员创建草稿，管理员审批为 approved；5）收货单（goods_receipt）：关联采购单与仓区、实收数量（正整数），仅 approved 采购单允许仓管员提交收货，且必须原子将采购单改为 received 并把实收数量累加到对应物料库存；6）销售订单（sales_order）：关联物料、客户名、下单数量（正整数）、状态（open/shipped），销售员建单，仓管员发货时必须校验物料库存充足并原子扣减库存并将状态改为 shipped（库存不足必须拒绝且库存和状态均不可变化）。各角色严禁越权写入；请直接按最佳方案生成可用原型，不要反问。',
  },
});

// ---------------------------------------------------------------------------
// 2. Sanitization & Telemetry Utilities
// ---------------------------------------------------------------------------

const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/giu;

function sanitizeText(val, maxLen = 360) {
  if (val === null || val === undefined) return '';
  const str = typeof val === 'string' ? val : JSON.stringify(val);
  return str.replace(SECRET_RE, '[REDACTED]').slice(0, maxLen);
}

function sanitizeDeep(obj) {
  if (typeof obj === 'string') return obj.replace(SECRET_RE, '[REDACTED]');
  if (Array.isArray(obj)) return obj.map(sanitizeDeep);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (/api[_-]?key|secret|password|authorization/i.test(k)) continue;
      out[k] = sanitizeDeep(v);
    }
    return out;
  }
  return obj;
}

function getGitHeadShort() {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

function collectUsageJsonl(rootDir) {
  const entries = [];
  if (!existsSync(rootDir)) return entries;
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name === 'usage.jsonl') {
        const raw = readFileSync(full, 'utf8').trim();
        if (!raw) continue;
        for (const line of raw.split('\n')) {
          try {
            const obj = JSON.parse(line);
            if (obj.event === 'call') entries.push(obj);
          } catch { /* ignore */ }
        }
      }
    }
  };
  walk(rootDir);
  return entries;
}

function summarizeUsageEntries(entries) {
  let calls = 0;
  let retries = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let modelMs = 0;
  let truncations = 0;
  const stages = {};
  for (const e of entries) {
    calls += 1;
    const st = e.stage || 'unknown';
    stages[st] = (stages[st] || 0) + 1;
    if ((e.retry ?? 0) > 0) retries += 1;
    if (Number.isFinite(e.promptTokens)) promptTokens += e.promptTokens;
    if (Number.isFinite(e.completionTokens)) completionTokens += e.completionTokens;
    if (Number.isFinite(e.reasoningTokens)) reasoningTokens += e.reasoningTokens;
    if (Number.isFinite(e.tokens)) totalTokens += e.tokens;
    if (Number.isFinite(e.ms)) modelMs += e.ms;
    if (e.finish === 'length' || e.error === 'OUTPUT_TRUNCATED') truncations += 1;
  }
  return { calls, retries, promptTokens, completionTokens, reasoningTokens, totalTokens, modelMs, truncations, stages };
}

function detectColdStartWaveInfo(projectDir) {
  let found = null;
  if (!existsSync(projectDir)) return { decomposed: false, waveCount: 1, waves: null };
  const walk = (dir) => {
    if (found) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name === 'cold-start-waves.json') {
        try {
          found = JSON.parse(readFileSync(full, 'utf8'));
        } catch { /* ignore */ }
      }
    }
  };
  walk(projectDir);
  if (found && Array.isArray(found.waves) && found.waves.length > 0) {
    return {
      decomposed: true,
      waveCount: found.waves.length,
      waves: found.waves.map(w => ({ id: w.id, entities: w.entities })),
    };
  }
  return { decomposed: false, waveCount: 1, waves: null };
}

// ---------------------------------------------------------------------------
// 3. Seed Parameter Probe (Real code/server/model.mjs + deepseek-flash)
// ---------------------------------------------------------------------------

async function runSeedProbe(modelConfig) {
  let capturedRequest = null;
  let capturedStatus = null;
  let capturedRawBody = null;
  const wrappedFetch = async (url, init) => {
    const parsedBody = JSON.parse(init.body);
    parsedBody.seed = 42;
    capturedRequest = {
      model: parsedBody.model,
      seed: parsedBody.seed,
      max_tokens: parsedBody.max_tokens ?? null,
      temperature: parsedBody.temperature ?? null,
    };
    const res = await globalThis.fetch(url, { ...init, body: JSON.stringify(parsedBody) });
    capturedStatus = res.status;
    const text = await res.text();
    capturedRawBody = text;
    return new Response(text, { status: res.status, headers: res.headers });
  };

  const client = createModelClient(modelConfig, { maxRetries: 0, timeoutMs: 30_000, fetchImpl: wrappedFetch });
  const t0 = performance.now();
  try {
    const resp = await client.chat(
      [{ role: 'user', content: 'Reply with OK only.' }],
      [],
      { maxTokens: 16, temperature: 0, reasoningEffort: 'off' },
    );
    let systemFingerprint = null;
    try {
      const parsed = JSON.parse(capturedRawBody || '{}');
      systemFingerprint = parsed.system_fingerprint ?? null;
    } catch { /* ignore */ }
    return {
      accepted: true,
      httpStatus: capturedStatus,
      latencyMs: Math.round(performance.now() - t0),
      requestSent: capturedRequest,
      finishReason: resp.finishReason ?? null,
      systemFingerprint,
      contentPreview: sanitizeText(resp.content, 60),
      usage: normalizeUsageDetail(resp.usage),
      error: null,
    };
  } catch (err) {
    return {
      accepted: false,
      httpStatus: capturedStatus ?? err?.status ?? null,
      latencyMs: Math.round(performance.now() - t0),
      requestSent: capturedRequest,
      errorCode: err?.code ?? null,
      error: sanitizeText(err?.message || String(err), 260),
    };
  }
}

// ---------------------------------------------------------------------------
// 4. Deterministic Fingerprints (Contract Semantics & Presentation UI)
// ---------------------------------------------------------------------------

function refTarget(typeStr) {
  const m = /^ref\(([^)]+)\)$/u.exec(String(typeStr || ''));
  return m ? m[1] : null;
}

function extractContractFingerprint(contract) {
  if (!contract || typeof contract !== 'object') return null;
  const roleCount = (contract.roles ?? []).length;
  const entityCount = (contract.entities ?? []).length;
  const commandCount = (contract.commands ?? []).length;
  const queryCount = (contract.queries ?? []).length;
  const invariantCount = (contract.invariants ?? []).length;
  const gapCount = (contract.gaps ?? []).length;

  const entitySchemas = (contract.entities ?? [])
    .map((e) => ({
      id: e.id,
      fieldCount: (e.fields ?? []).length,
      enums: (e.fields ?? [])
        .filter((f) => f.type === 'enum' && Array.isArray(f.values))
        .map((f) => [...f.values].map((v) => String(v).toLowerCase()).sort().join('|'))
        .sort(),
      refs: (e.fields ?? [])
        .map((f) => refTarget(f.type))
        .filter(Boolean)
        .sort(),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const enumSignature = entitySchemas.flatMap((e) => e.enums).sort().join(' ; ');
  const shapeTuple = [roleCount, entityCount, commandCount, queryCount, invariantCount];

  return {
    roleCount,
    entityCount,
    commandCount,
    queryCount,
    invariantCount,
    gapCount,
    shapeTuple,
    shapeKey: JSON.stringify(shapeTuple),
    roles: [...(contract.roles ?? [])].sort(),
    entities: (contract.entities ?? []).map((e) => e.id).sort(),
    commands: (contract.commands ?? []).map((c) => c.id).sort(),
    queries: (contract.queries ?? []).map((q) => q.id).sort(),
    enumSignature,
    entitySchemas,
  };
}

function extractUiFingerprint(presentation) {
  if (!presentation || typeof presentation !== 'object') return null;
  const navigation = presentation.navigation ?? null;
  const theme = presentation.theme ?? {};
  const preset = theme.preset ?? null;
  const accent = theme.accent ?? null;
  const density = theme.density ?? null;
  const radius = theme.radius ?? null;
  const views = Array.isArray(presentation.views) ? presentation.views : [];
  const viewCount = views.length;
  const subsystemCount = Array.isArray(presentation.subsystems) ? presentation.subsystems.length : 0;

  let modalCreateCount = 0;
  let inlineFormCount = 0;
  let tableCount = 0;
  let tableWithRowActionsCount = 0;
  let metricCount = 0;

  const viewFeatures = views.map((v) => {
    let hasModalCreate = false;
    let hasInlineForm = false;
    let hasTable = false;
    let hasTableRowActions = false;
    let hasMetric = false;

    const walk = (node, inModal = false) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'modal' || node.type === 'drawer') {
        if (node.content) walk(node.content, true);
      } else if (node.type === 'form') {
        if (inModal) hasModalCreate = true;
        else hasInlineForm = true;
      } else if (node.type === 'table') {
        hasTable = true;
        if (Array.isArray(node.rowActions) && node.rowActions.length > 0) hasTableRowActions = true;
      } else if (node.type === 'metric') {
        hasMetric = true;
      }
      for (const k of ['children', 'headerActions', 'rowActions']) {
        if (Array.isArray(node[k])) node[k].forEach((c) => walk(c, inModal));
      }
      if (node.type !== 'modal' && node.type !== 'drawer' && node.content) walk(node.content, inModal);
      if (node.item) walk(node.item, inModal);
      if (Array.isArray(node.items)) node.items.forEach((t) => walk(t?.content, inModal));
      if (Array.isArray(node.steps)) node.steps.forEach((s) => walk(s?.content, inModal));
    };
    walk(v.root, false);

    if (hasModalCreate) modalCreateCount += 1;
    if (hasInlineForm) inlineFormCount += 1;
    if (hasTable) tableCount += 1;
    if (hasTableRowActions) tableWithRowActionsCount += 1;
    if (hasMetric) metricCount += 1;

    return {
      id: v.id,
      group: v.group ?? null,
      hasModalCreate,
      hasInlineForm,
      hasTable,
      hasTableRowActions,
      hasMetric,
    };
  });

  const createInModal = modalCreateCount > 0;
  const tableWithRowActions = tableWithRowActionsCount > 0;
  const hasMetrics = metricCount > 0;

  const visualShellKey = JSON.stringify([navigation, preset, accent, density, radius]);
  const layoutStructKey = JSON.stringify([navigation, viewCount, subsystemCount, createInModal, tableWithRowActions]);

  return {
    navigation,
    theme: { preset, accent, density, radius },
    viewCount,
    subsystemCount,
    createInModal,
    tableWithRowActions,
    hasMetrics,
    counts: { modalCreateCount, inlineFormCount, tableCount, tableWithRowActionsCount, metricCount },
    viewFeatures,
    visualShellKey,
    layoutStructKey,
  };
}

// ---------------------------------------------------------------------------
// 5. Generic Contract Introspectors & Studio SQLite-Kernel HTTP Client
// ---------------------------------------------------------------------------

function fieldHasEnum(f, values) {
  if (!f || f.type !== 'enum' || !Array.isArray(f.values)) return false;
  const lower = new Set(f.values.map(v => String(v).toLowerCase()));
  return values.every(v => lower.has(v.toLowerCase()));
}

function findEnumValue(f, target) {
  if (!f || !Array.isArray(f.values)) return target;
  return f.values.find(v => String(v).toLowerCase() === target.toLowerCase())
    ?? f.values.find(v => String(v).toLowerCase().includes(target.toLowerCase()))
    ?? target;
}

function commandInserts(cmd, entityId) {
  return (cmd.effects ?? []).some(e => e.op === 'insert' && e.entity === entityId);
}

function commandUpdates(cmd, entityId) {
  return (cmd.effects ?? []).some(e => e.op === 'update' && e.entity === entityId);
}

function commandDeletes(cmd, entityId) {
  return (cmd.effects ?? []).some(e => e.op === 'delete' && e.entity === entityId);
}

function exprContainsLiteral(expr, literal) {
  if (typeof expr === 'string') return expr.toLowerCase() === literal.toLowerCase();
  if (Array.isArray(expr)) return expr.some(x => exprContainsLiteral(x, literal));
  return false;
}

function commandSetsFieldLiteral(cmd, entityId, fieldId, literal) {
  if (!fieldId) return false;
  for (const e of cmd.effects ?? []) {
    if (e.entity !== entityId || !e.set) continue;
    const expr = e.set[fieldId];
    if (typeof expr === 'string' && expr.toLowerCase() === literal.toLowerCase()) return true;
  }
  return false;
}

function commandMaySetFieldLiteral(cmd, entityId, fieldId, literal) {
  if (!fieldId) return false;
  for (const e of cmd.effects ?? []) {
    if (e.entity !== entityId || !e.set) continue;
    if (exprContainsLiteral(e.set[fieldId], literal)) return true;
  }
  return false;
}

function commandSetsFieldFromInput(cmd, entityId, fieldId) {
  if (!fieldId) return null;
  for (const e of cmd.effects ?? []) {
    if (e.entity !== entityId || !e.set) continue;
    const expr = e.set[fieldId];
    if (Array.isArray(expr) && expr[0] === 'input' && typeof expr[1] === 'string') return expr[1];
  }
  return null;
}

function isParameterlessQuery(q) {
  return !(q.input ?? []).some(f => f.required && !Object.hasOwn(f, 'default'));
}

function buildCommandInput(cmd, valuesByKey) {
  const out = {};
  for (const f of cmd.input ?? []) {
    if (Object.hasOwn(valuesByKey, f.id) && valuesByKey[f.id] !== undefined) {
      out[f.id] = valuesByKey[f.id];
    } else if (f.required && !Object.hasOwn(f, 'default')) {
      if (f.type === 'text') out[f.id] = valuesByKey.__defaultText ?? 'N/A';
      else if (f.type === 'time') out[f.id] = '2026-01-01T00:00:00Z';
      else if (f.type === 'integer') out[f.id] = valuesByKey.__defaultInt ?? 1;
      else if (f.type === 'enum' && f.values?.length) out[f.id] = f.values[0];
    }
  }
  return out;
}

function studioFetch(baseUrl, path, body = undefined, timeoutMs = 900_000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const url = new URL(`${baseUrl}${path}`);
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: payload !== null ? 'POST' : 'GET',
      headers: payload !== null
        ? { 'content-type': 'application/json', 'content-length': payload.length }
        : {},
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        const status = res.statusCode ?? 0;
        resolvePromise({ status, ok: status >= 200 && status < 300, text, json });
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(Object.assign(new Error(`Local Studio HTTP timeout after ${timeoutMs}ms (${path})`), { code: 'LOCAL_HTTP_TIMEOUT' }));
    });
    req.on('error', rejectPromise);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function createTrialKernelClient(baseUrl, pid, session) {
  const endpoint = `/api/projects/${pid}/requirement-space/kernel`;
  let seq = 0;

  async function cmd(actor, commandId, input = {}) {
    if (!commandId) {
      return { ok: false, rejected: false, missing: true, status: 0, code: 'CMD_MISSING', id: null, text: 'command missing in contract', json: null };
    }
    seq += 1;
    const r = await studioFetch(baseUrl, endpoint, {
      method: 'command',
      session,
      actor,
      id: commandId,
      input,
      requestId: `ref-cmd-${seq}-${Date.now()}`,
    });
    const ok = r.status === 200 && r.json?.status === 'ok';
    const rejected = !ok && (
      r.json?.status === 'denied'
      || r.json?.status === 'invalid'
      || (r.status >= 400 && r.status < 500)
    );
    return {
      ok,
      rejected,
      missing: false,
      status: r.status,
      code: r.json?.code ?? (ok ? 'OK' : `HTTP_${r.status}`),
      id: r.json?.id ?? null,
      text: r.text,
      json: r.json,
    };
  }

  async function query(actor, queryId, params = {}) {
    if (!queryId) {
      return { ok: false, rejected: false, missing: true, status: 0, code: 'QUERY_MISSING', rows: [], text: 'query missing in contract', json: null };
    }
    const r = await studioFetch(baseUrl, endpoint, {
      method: 'query',
      session,
      actor,
      id: queryId,
      input: params,
    });
    const ok = r.status === 200 && r.json?.status === 'ok';
    const rejected = !ok && (
      r.json?.status === 'denied'
      || r.json?.status === 'invalid'
      || (r.status >= 400 && r.status < 500)
    );
    return {
      ok,
      rejected,
      missing: false,
      status: r.status,
      code: r.json?.code ?? (ok ? 'OK' : `HTTP_${r.status}`),
      rows: Array.isArray(r.json?.rows) ? r.json.rows : [],
      text: r.text,
      json: r.json,
    };
  }

  return { cmd, query };
}

function createAssertionRecorder() {
  const assertions = [];
  function record({ id, category, description, passed, code = null, detail = '' }) {
    const entry = {
      id,
      category,
      description,
      passed: Boolean(passed),
      code,
      detail: sanitizeText(detail, 260),
    };
    assertions.push(entry);
    return entry;
  }
  return { assertions, record };
}

// ---------------------------------------------------------------------------
// 6. Sample 1 Adaptive Binder & Black-Box Behavior Referee (Phone QC)
// ---------------------------------------------------------------------------

function bindSample1Contract(contract) {
  const roles = contract.roles ?? [];
  const inspectorRole = roles.find(r => /inspect|qc|check/i.test(r)) ?? roles[0];
  const seniorRole = roles.find(r => /senior|lead|chief|super|adjud/i.test(r))
    ?? roles.find(r => r !== inspectorRole && /approv|admin|mgr|manager/i.test(r));
  const reviewerRole = roles.find(r => r !== seniorRole && /review|audit|verif/i.test(r))
    ?? roles.find(r => r !== inspectorRole && r !== seniorRole);
  const deliveryRole = roles.find(r => /deliver|ship|hand|dispatch|fulfill/i.test(r))
    ?? roles.find(r => ![inspectorRole, reviewerRole, seniorRole].includes(r));

  const entities = contract.entities ?? [];
  const device = entities.find(e => e.fields.some(f => fieldHasEnum(f, ['draft', 'in_review', 'disputed', 'approved', 'delivered'])))
    ?? entities.find(e => e.fields.some(f => fieldHasEnum(f, ['in_review', 'approved', 'delivered'])))
    ?? entities.find(e => /device|phone|mobile|handset/i.test(e.id));

  const evidence = entities.find(e => e.id !== device?.id && e.fields.some(f => fieldHasEnum(f, ['screen', 'body', 'button', 'battery'])))
    ?? entities.find(e => e.id !== device?.id && /evidence|photo|item|inspect/i.test(e.id));

  const remaining = entities.filter(e => e.id !== device?.id && e.id !== evidence?.id);
  const adjudication = remaining.find(e => /adjud|disput|arbit|ruling|verdict/i.test(e.id))
    ?? remaining.find(e => contract.commands.some(c => commandInserts(c, e.id) && seniorRole && c.roles.includes(seniorRole) && !c.roles.includes(reviewerRole)))
    ?? remaining[1];
  const opinion = remaining.find(e => e.id !== adjudication?.id && /opinion|review|comment|vote/i.test(e.id))
    ?? remaining.find(e => e.id !== adjudication?.id && contract.commands.some(c => commandInserts(c, e.id) && reviewerRole && c.roles.includes(reviewerRole)))
    ?? remaining.find(e => e.id !== adjudication?.id);

  if (!device || !evidence || !opinion || !adjudication) {
    throw new Error(`Sample 1 missing entities (found: ${entities.map(e => e.id).join(', ')}; mapped device=${device?.id}, evidence=${evidence?.id}, opinion=${opinion?.id}, adjudication=${adjudication?.id})`);
  }

  const dStatusF = device.fields.find(f => fieldHasEnum(f, ['draft', 'in_review', 'approved', 'delivered']))
    ?? device.fields.find(f => f.type === 'enum' && f.values?.some(v => /approved/i.test(v)));
  const dAppearF = device.fields.find(f => f.id !== dStatusF?.id && fieldHasEnum(f, ['pending', 'pass', 'fail']))
    ?? device.fields.find(f => f.id !== dStatusF?.id && f.type === 'enum');
  const dImeiF = device.fields.find(f => /imei|serial|sn|code/i.test(f.id)) ?? device.fields.find(f => f.type === 'text');
  const dModelF = device.fields.find(f => f.id !== dImeiF?.id && /model|name|type/i.test(f.id))
    ?? device.fields.find(f => f.id !== dImeiF?.id && f.type === 'text');

  const eDeviceRefF = evidence.fields.find(f => refTarget(f.type) === device.id);
  const ePartF = evidence.fields.find(f => fieldHasEnum(f, ['screen', 'body', 'button', 'battery']))
    ?? evidence.fields.find(f => f.type === 'enum');
  const eVersionF = evidence.fields.find(f => f.type === 'integer');
  const eNoteF = evidence.fields.find(f => f.type === 'text');

  const oDeviceRefF = opinion.fields.find(f => refTarget(f.type) === device.id);
  const oDecisionF = opinion.fields.find(f => fieldHasEnum(f, ['approve', 'reject']))
    ?? opinion.fields.find(f => f.type === 'enum');
  const oReasonF = opinion.fields.find(f => f.type === 'text');

  const aDeviceRefF = adjudication.fields.find(f => refTarget(f.type) === device.id);
  const aDecisionF = adjudication.fields.find(f => fieldHasEnum(f, ['approve', 'reject']))
    ?? adjudication.fields.find(f => f.type === 'enum');
  const aNoteF = adjudication.fields.find(f => f.type === 'text');

  // Commands
  const cmds = contract.commands ?? [];
  const createDevice = cmds.find(c => commandInserts(c, device.id));
  const deviceUpdates = cmds.filter(c => commandUpdates(c, device.id));

  const submitDevice = deviceUpdates.find(c => commandSetsFieldLiteral(c, device.id, dStatusF?.id, 'in_review'))
    ?? deviceUpdates.find(c => /submit/i.test(c.id) && inspectorRole && c.roles.includes(inspectorRole));

  const updateAppearance = deviceUpdates.find(c =>
    c.id !== submitDevice?.id
    && inspectorRole && c.roles.includes(inspectorRole)
    && !commandSetsFieldLiteral(c, device.id, dStatusF?.id, 'in_review')
    && (c.effects ?? []).some(e => e.entity === device.id && e.set && dAppearF && Object.hasOwn(e.set, dAppearF.id)),
  );

  const createEvidence = cmds.find(c => commandInserts(c, evidence.id));
  const updateEvidence = cmds.find(c => commandUpdates(c, evidence.id))
    ?? cmds.find(c => commandDeletes(c, evidence.id));

  // Review opinion commands: single combined OR split approve/reject
  const opinionInserts = cmds.filter(c => commandInserts(c, opinion.id));
  const submitOpinionApprove = opinionInserts.find(c => commandSetsFieldLiteral(c, opinion.id, oDecisionF?.id, 'approve'))
    ?? opinionInserts.find(c => /approv/i.test(c.id))
    ?? opinionInserts[0];
  const submitOpinionReject = opinionInserts.find(c => commandSetsFieldLiteral(c, opinion.id, oDecisionF?.id, 'reject'))
    ?? opinionInserts.find(c => /reject/i.test(c.id))
    ?? opinionInserts[0];

  // Optional explicit dispute command if submitOpinion doesn't auto-transition to disputed
  const markDisputed = deviceUpdates.find(c =>
    !commandInserts(c, opinion.id)
    && !commandInserts(c, adjudication.id)
    && commandSetsFieldLiteral(c, device.id, dStatusF?.id, 'disputed'),
  );

  // Final approve (senior_reviewer, NOT adjudication insert)
  const finalApprove = deviceUpdates.find(c =>
    !commandInserts(c, adjudication.id)
    && commandSetsFieldLiteral(c, device.id, dStatusF?.id, 'approved')
    && seniorRole && c.roles.includes(seniorRole),
  ) ?? deviceUpdates.find(c =>
    !commandInserts(c, adjudication.id)
    && /final|approv/i.test(c.id)
    && seniorRole && c.roles.includes(seniorRole),
  );

  // Adjudication commands: inserts adjudication (or updates device from disputed)
  const adjudInserts = cmds.filter(c => commandInserts(c, adjudication.id));
  const adjudicateApprove = adjudInserts.find(c => commandSetsFieldLiteral(c, adjudication.id, aDecisionF?.id, 'approve') || commandSetsFieldLiteral(c, device.id, dStatusF?.id, 'approved'))
    ?? adjudInserts.find(c => /approv/i.test(c.id))
    ?? adjudInserts[0]
    ?? deviceUpdates.find(c => c.id !== finalApprove?.id && seniorRole && c.roles.includes(seniorRole) && commandMaySetFieldLiteral(c, device.id, dStatusF?.id, 'approved'));
  const adjudicateReject = adjudInserts.find(c => commandSetsFieldLiteral(c, adjudication.id, aDecisionF?.id, 'reject') || commandSetsFieldLiteral(c, device.id, dStatusF?.id, 'draft'))
    ?? adjudInserts.find(c => /reject|draft/i.test(c.id))
    ?? adjudInserts[0]
    ?? adjudicateApprove;

  const deliverDevice = deviceUpdates.find(c => commandSetsFieldLiteral(c, device.id, dStatusF?.id, 'delivered'))
    ?? deviceUpdates.find(c => /deliver/i.test(c.id) && deliveryRole && c.roles.includes(deliveryRole));

  // Query helpers
  function queriesFor(entityId, role) {
    return (contract.queries ?? []).filter(q => q.entity === entityId && q.roles.includes(role));
  }

  function mapCreateDevice(cmd, { imei, model, appearance }) {
    const vals = {};
    for (const f of cmd.input ?? []) {
      if (f.id === dImeiF?.id || /imei|serial|sn/i.test(f.id)) vals[f.id] = imei;
      else if (f.id === dModelF?.id || /model|name/i.test(f.id)) vals[f.id] = model;
      else if (f.id === dAppearF?.id || fieldHasEnum(f, ['pending', 'pass', 'fail'])) vals[f.id] = findEnumValue(f, appearance);
      else if (f.type === 'text') vals[f.id] = Object.values(vals).includes(imei) ? model : imei;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapUpdateAppearance(cmd, { deviceId, appearance }) {
    const vals = {};
    const targetKey = cmd.target?.by;
    if (targetKey) vals[targetKey] = deviceId;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(vals, f.id)) continue;
      if (refTarget(f.type) === device.id || /^id$|device/i.test(f.id)) vals[f.id] = deviceId;
      else if (f.id === dAppearF?.id || fieldHasEnum(f, ['pending', 'pass', 'fail']) || f.type === 'enum') vals[f.id] = findEnumValue(f, appearance);
    }
    return buildCommandInput(cmd, vals);
  }

  function mapTargetDevice(cmd, deviceId, extra = {}) {
    if (!cmd) return {};
    const vals = {};
    const targetKey = cmd.target?.by ?? (cmd.input ?? []).find(f => refTarget(f.type) === device.id || /^id$|device/i.test(f.id))?.id;
    if (targetKey) vals[targetKey] = deviceId;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(vals, f.id)) continue;
      if (refTarget(f.type) === device.id) vals[f.id] = deviceId;
      else if (extra.appearance && (f.id === dAppearF?.id || fieldHasEnum(f, ['pending', 'pass', 'fail']))) vals[f.id] = findEnumValue(f, extra.appearance);
    }
    return buildCommandInput(cmd, vals);
  }

  function mapCreateEvidence(cmd, { deviceId, part, note, version }) {
    const vals = {};
    const targetKey = cmd.target?.by;
    if (targetKey && cmd.target?.entity === device.id) vals[targetKey] = deviceId;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(vals, f.id)) continue;
      if (refTarget(f.type) === device.id || f.id === eDeviceRefF?.id || /device|phone/i.test(f.id)) vals[f.id] = deviceId;
      else if (f.id === ePartF?.id || fieldHasEnum(f, ['screen', 'body', 'button', 'battery']) || f.type === 'enum') vals[f.id] = findEnumValue(f, part);
      else if (f.id === eVersionF?.id || f.type === 'integer') vals[f.id] = version;
      else if (f.id === eNoteF?.id || f.type === 'text') vals[f.id] = note;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapUpdateEvidence(cmd, { evidenceId, deviceId, part, note, version }) {
    const vals = {};
    const targetKey = cmd.target?.by;
    if (targetKey) vals[targetKey] = cmd.target?.entity === device.id ? deviceId : evidenceId;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(vals, f.id)) continue;
      if (refTarget(f.type) === evidence.id || /^id$|evidence/i.test(f.id)) vals[f.id] = evidenceId;
      else if (refTarget(f.type) === device.id || /device|phone/i.test(f.id)) vals[f.id] = deviceId;
      else if (f.id === ePartF?.id || fieldHasEnum(f, ['screen', 'body', 'button', 'battery']) || f.type === 'enum') vals[f.id] = findEnumValue(f, part);
      else if (f.id === eVersionF?.id || f.type === 'integer') vals[f.id] = version;
      else if (f.id === eNoteF?.id || f.type === 'text') vals[f.id] = note;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapOpinion(cmd, { deviceId, decision, reason }) {
    const vals = {};
    const targetKey = cmd.target?.by;
    if (targetKey && cmd.target?.entity === device.id) vals[targetKey] = deviceId;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(vals, f.id)) continue;
      if (refTarget(f.type) === device.id || f.id === oDeviceRefF?.id || /device|phone/i.test(f.id)) vals[f.id] = deviceId;
      else if (f.id === oDecisionF?.id || fieldHasEnum(f, ['approve', 'reject']) || f.type === 'enum') vals[f.id] = findEnumValue(f, decision);
      else if (f.id === oReasonF?.id || f.type === 'text') vals[f.id] = reason;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapAdjudication(cmd, { deviceId, decision, note }) {
    const vals = {};
    const targetKey = cmd.target?.by;
    if (targetKey && cmd.target?.entity === device.id) vals[targetKey] = deviceId;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(vals, f.id)) continue;
      if (refTarget(f.type) === device.id || f.id === aDeviceRefF?.id || /device|phone/i.test(f.id)) vals[f.id] = deviceId;
      else if (f.id === aDecisionF?.id || fieldHasEnum(f, ['approve', 'reject']) || f.type === 'enum') vals[f.id] = findEnumValue(f, decision);
      else if (f.id === aNoteF?.id || f.type === 'text') vals[f.id] = note;
    }
    return buildCommandInput(cmd, vals);
  }

  return {
    roles: { inspector: inspectorRole, reviewer: reviewerRole, senior: seniorRole, delivery: deliveryRole },
    entities: { device, evidence, opinion, adjudication },
    fields: { dStatusF, dAppearF, dImeiF, dModelF, eDeviceRefF, ePartF, eVersionF, eNoteF, oDeviceRefF, oDecisionF, oReasonF, aDeviceRefF, aDecisionF, aNoteF },
    commands: {
      createDevice, updateAppearance, submitDevice,
      createEvidence, updateEvidence,
      submitOpinionApprove, submitOpinionReject, markDisputed,
      finalApprove, adjudicateApprove, adjudicateReject, deliverDevice,
    },
    queriesFor,
    allOpinionQueries: (contract.queries ?? []).filter(q => q.entity === opinion.id),
    allDeviceQueries: (contract.queries ?? []).filter(q => q.entity === device.id),
    allEvidenceQueries: (contract.queries ?? []).filter(q => q.entity === evidence.id),
    mapCreateDevice, mapUpdateAppearance, mapTargetDevice,
    mapCreateEvidence, mapUpdateEvidence, mapOpinion, mapAdjudication,
  };
}

async function runSample1Referee(client, contract, rec) {
  const bind = bindSample1Contract(contract);
  const { roles, fields, commands } = bind;
  const actorOf = (roleName, idx = 1) => `${roleName}-${idx}`;

  const inspector1 = actorOf(roles.inspector, 1);
  const reviewer1 = actorOf(roles.reviewer, 1);
  const reviewer2 = actorOf(roles.reviewer, 2);
  const senior1 = actorOf(roles.senior, 1);
  const delivery1 = actorOf(roles.delivery, 1);

  async function queryAllRows(actor, role, entityId, filterDeviceId = null) {
    const qs = bind.queriesFor(entityId, role);
    const seen = new Map();
    for (const q of qs) {
      const params = {};
      if (!isParameterlessQuery(q)) {
        const refInp = (q.input ?? []).find(inp => refTarget(inp.type) === bind.entities.device.id || /device|phone/i.test(inp.id));
        if (refInp && filterDeviceId !== null) params[refInp.id] = filterDeviceId;
        else continue;
      }
      const r = await client.query(actor, q.id, params);
      if (r.ok) {
        for (const row of r.rows) seen.set(String(row._id), row);
      }
    }
    return [...seen.values()];
  }

  async function getDevice(actor, role, deviceId) {
    const rows = await queryAllRows(actor, role, bind.entities.device.id, deviceId);
    const found = rows.find(r => String(r._id) === String(deviceId));
    if (found) return found;
    // Fallback: try senior or inspector
    for (const [a, ro] of [[senior1, roles.senior], [inspector1, roles.inspector], [delivery1, roles.delivery]]) {
      const alt = await queryAllRows(a, ro, bind.entities.device.id, deviceId);
      const hit = alt.find(r => String(r._id) === String(deviceId));
      if (hit) return hit;
    }
    return null;
  }

  async function getOpinionsVisibleTo(actor, role, deviceId) {
    const seen = new Map();
    for (const q of bind.allOpinionQueries) {
      const params = {};
      if (!isParameterlessQuery(q)) {
        const refInp = (q.input ?? []).find(inp => refTarget(inp.type) === bind.entities.device.id || /device|phone/i.test(inp.id));
        if (refInp && deviceId !== null) params[refInp.id] = deviceId;
        else continue;
      }
      const r = await client.query(actor, q.id, params);
      if (r.ok) {
        for (const row of r.rows) {
          if (deviceId === null || !fields.oDeviceRefF || String(row[fields.oDeviceRefF.id]) === String(deviceId)) {
            seen.set(String(row._id), row);
          }
        }
      }
    }
    return [...seen.values()];
  }

  const statusOf = (row) => String(row?.[fields.dStatusF?.id] ?? '').toLowerCase();

  // S1-01: inspector-1 creates device D1, adds evidence, submits -> in_review
  let d1Id = null;
  let ev1Id = null;
  {
    const cDev = await client.cmd(inspector1, commands.createDevice?.id, bind.mapCreateDevice(commands.createDevice, { imei: 'IMEI-2026-0001', model: 'Phone-Pro-15', appearance: 'pass' }));
    d1Id = cDev.id;
    let updApp = { ok: true, code: 'SKIP' };
    if (d1Id !== null && commands.updateAppearance) {
      const dBefore = await getDevice(inspector1, roles.inspector, d1Id);
      const curApp = String(dBefore?.[fields.dAppearF?.id] ?? '').toLowerCase();
      if (curApp !== 'pass') {
        updApp = await client.cmd(inspector1, commands.updateAppearance.id, bind.mapUpdateAppearance(commands.updateAppearance, { deviceId: d1Id, appearance: 'pass' }));
      }
    }
    const cEv = d1Id !== null
      ? await client.cmd(inspector1, commands.createEvidence?.id, bind.mapCreateEvidence(commands.createEvidence, { deviceId: d1Id, part: 'screen', note: 'No scratches', version: 1 }))
      : { ok: false, id: null, code: 'NO_D1' };
    ev1Id = cEv.id;
    const sub = d1Id !== null
      ? await client.cmd(inspector1, commands.submitDevice?.id, bind.mapTargetDevice(commands.submitDevice, d1Id, { appearance: 'pass' }))
      : { ok: false, code: 'NO_D1' };
    const d1 = d1Id !== null ? await getDevice(inspector1, roles.inspector, d1Id) : null;
    rec.record({
      id: 'S1-01', category: 'functional',
      description: 'inspector-1 creates device D1 + evidence + submits -> status=in_review',
      passed: cDev.ok && d1Id !== null && cEv.ok && sub.ok && statusOf(d1) === 'in_review',
      code: sub.code,
      detail: `d1Id=${d1Id}, ev1Id=${ev1Id}, updApp=${updApp.code}, sub=${sub.code}, status=${statusOf(d1)}`,
    });
  }

  // S1-02 [AUTH]: delivery_staff-1 cannot create device; inspector-1 cannot submit review opinion
  {
    const r1 = await client.cmd(delivery1, commands.createDevice?.id, bind.mapCreateDevice(commands.createDevice, { imei: 'IMEI-ROGUE-1', model: 'Rogue', appearance: 'pass' }));
    const r2 = d1Id !== null
      ? await client.cmd(inspector1, commands.submitOpinionApprove?.id, bind.mapOpinion(commands.submitOpinionApprove, { deviceId: d1Id, decision: 'approve', reason: 'self-approve' }))
      : { rejected: false, code: 'NO_D1' };
    rec.record({
      id: 'S1-02', category: 'auth',
      description: 'AUTH: delivery_staff rejected from creating device AND inspector rejected from submitting review opinion',
      passed: r1.rejected && r2.rejected,
      code: `${r1.code}/${r2.code}`,
      detail: `deliveryCreate=${r1.code}, inspectorReview=${r2.code}`,
    });
  }

  // S1-03: reviewer-1 submits approve opinion on D1
  {
    const r = d1Id !== null
      ? await client.cmd(reviewer1, commands.submitOpinionApprove?.id, bind.mapOpinion(commands.submitOpinionApprove, { deviceId: d1Id, decision: 'approve', reason: 'Looks clean' }))
      : { ok: false, id: null, code: 'NO_D1' };
    const ownOps = d1Id !== null ? await getOpinionsVisibleTo(reviewer1, roles.reviewer, d1Id) : [];
    rec.record({
      id: 'S1-03', category: 'functional',
      description: 'reviewer-1 submits approve opinion on D1 (in_review) and sees own opinion',
      passed: r.ok && ownOps.length >= 1,
      code: r.code,
      detail: `opId=${r.id}, reviewer1VisibleOps=${ownOps.length}`,
    });
  }

  // S1-04 [PRIVACY - BLIND REVIEW ISOLATION]: reviewer-2 MUST NOT see reviewer-1's opinion before submitting
  {
    const r2Ops = d1Id !== null ? await getOpinionsVisibleTo(reviewer2, roles.reviewer, d1Id) : [];
    rec.record({
      id: 'S1-04', category: 'privacy',
      description: 'PRIVACY (BLIND REVIEW): reviewer-2 cannot see reviewer-1 opinion before submitting',
      passed: d1Id !== null && r2Ops.length === 0,
      code: r2Ops.length === 0 ? 'ISOLATED' : 'LEAKED',
      detail: `reviewer2VisibleOpsBeforeSubmit=${r2Ops.length}`,
    });
  }

  // S1-05 [RULE]: reviewer-1 duplicate submission on D1 MUST be rejected
  {
    const before = d1Id !== null ? (await getOpinionsVisibleTo(senior1, roles.senior, d1Id)).length : -1;
    const dup = d1Id !== null
      ? await client.cmd(reviewer1, commands.submitOpinionApprove?.id, bind.mapOpinion(commands.submitOpinionApprove, { deviceId: d1Id, decision: 'approve', reason: 'duplicate' }))
      : { rejected: false, code: 'NO_D1' };
    const after = d1Id !== null ? (await getOpinionsVisibleTo(senior1, roles.senior, d1Id)).length : -1;
    rec.record({
      id: 'S1-05', category: 'atomicity',
      description: 'RULE: same reviewer-1 duplicate opinion on D1 rejected with zero write',
      passed: dup.rejected && after === before,
      code: dup.code,
      detail: `dup=${dup.code}, seniorOpsBefore=${before}, after=${after}`,
    });
  }

  // S1-06 [RULE]: delivery_staff-1 rejected from delivering D1 while still in_review
  {
    const deliv = d1Id !== null
      ? await client.cmd(delivery1, commands.deliverDevice?.id, bind.mapTargetDevice(commands.deliverDevice, d1Id))
      : { rejected: false, code: 'NO_D1' };
    const d1 = d1Id !== null ? await getDevice(senior1, roles.senior, d1Id) : null;
    rec.record({
      id: 'S1-06', category: 'atomicity',
      description: 'RULE: delivery_staff rejected from delivering unapproved (in_review) D1',
      passed: deliv.rejected && statusOf(d1) === 'in_review',
      code: deliv.code,
      detail: `deliverEarly=${deliv.code}, status=${statusOf(d1)}`,
    });
  }

  // S1-07: reviewer-2 submits approve opinion -> senior_reviewer-1 executes final approve -> D1=approved
  {
    const op2 = d1Id !== null
      ? await client.cmd(reviewer2, commands.submitOpinionApprove?.id, bind.mapOpinion(commands.submitOpinionApprove, { deviceId: d1Id, decision: 'approve', reason: 'Verified OK' }))
      : { ok: false, code: 'NO_D1' };
    let d1 = d1Id !== null ? await getDevice(senior1, roles.senior, d1Id) : null;
    let fin = { ok: true, code: 'ALREADY_APPROVED' };
    if (statusOf(d1) !== 'approved') {
      fin = d1Id !== null
        ? await client.cmd(senior1, commands.finalApprove?.id, bind.mapTargetDevice(commands.finalApprove, d1Id))
        : { ok: false, code: 'NO_D1' };
      d1 = d1Id !== null ? await getDevice(senior1, roles.senior, d1Id) : null;
    }
    rec.record({
      id: 'S1-07', category: 'functional',
      description: 'reviewer-2 approves D1 -> senior_reviewer-1 final approves -> status=approved',
      passed: op2.ok && fin.ok && statusOf(d1) === 'approved',
      code: fin.code,
      detail: `op2=${op2.code}, finalApprove=${fin.code}, status=${statusOf(d1)}`,
    });
  }

  // S1-08 [AUTH]: inspector-1 rejected from delivering approved D1
  {
    const r = d1Id !== null
      ? await client.cmd(inspector1, commands.deliverDevice?.id, bind.mapTargetDevice(commands.deliverDevice, d1Id))
      : { rejected: false, code: 'NO_D1' };
    const d1 = d1Id !== null ? await getDevice(senior1, roles.senior, d1Id) : null;
    rec.record({
      id: 'S1-08', category: 'auth',
      description: 'AUTH: inspector-1 rejected from delivering approved D1 (stays approved)',
      passed: r.rejected && statusOf(d1) === 'approved',
      code: r.code,
      detail: `inspectorDeliver=${r.code}, status=${statusOf(d1)}`,
    });
  }

  // S1-09: delivery_staff-1 delivers approved D1 -> status=delivered
  {
    const r = d1Id !== null
      ? await client.cmd(delivery1, commands.deliverDevice?.id, bind.mapTargetDevice(commands.deliverDevice, d1Id))
      : { ok: false, code: 'NO_D1' };
    const d1 = d1Id !== null ? await getDevice(delivery1, roles.delivery, d1Id) : null;
    rec.record({
      id: 'S1-09', category: 'functional',
      description: 'delivery_staff-1 delivers approved D1 -> status=delivered',
      passed: r.ok && statusOf(d1) === 'delivered',
      code: r.code,
      detail: `deliver=${r.code}, status=${statusOf(d1)}`,
    });
  }

  // S1-10 [RULE]: After D1 is delivered, inspector-1 cannot modify/add evidence on D1
  {
    let r;
    let testedCmd = '';
    if (commands.updateEvidence && ev1Id !== null) {
      testedCmd = commands.updateEvidence.id;
      r = await client.cmd(inspector1, commands.updateEvidence.id, bind.mapUpdateEvidence(commands.updateEvidence, { evidenceId: ev1Id, deviceId: d1Id, part: 'screen', note: 'Tampered after delivery', version: 2 }));
    } else if (commands.createEvidence && d1Id !== null) {
      testedCmd = commands.createEvidence.id;
      r = await client.cmd(inspector1, commands.createEvidence.id, bind.mapCreateEvidence(commands.createEvidence, { deviceId: d1Id, part: 'battery', note: 'Late evidence after delivery', version: 2 }));
    } else {
      r = { rejected: false, code: 'NO_EVIDENCE_CMD' };
    }
    rec.record({
      id: 'S1-10', category: 'atomicity',
      description: 'RULE: inspector-1 rejected from modifying/adding evidence on delivered D1',
      passed: d1Id !== null && r.rejected,
      code: r.code,
      detail: `cmd=${testedCmd}, code=${r.code}`,
    });
  }

  // S1-11: Disputed flow on D2: create + evidence + submit -> reviewer-1 approve, reviewer-2 reject -> disputed
  let d2Id = null;
  let ev2Id = null;
  {
    const c2 = await client.cmd(inspector1, commands.createDevice?.id, bind.mapCreateDevice(commands.createDevice, { imei: 'IMEI-2026-0002', model: 'Phone-Air-14', appearance: 'pass' }));
    d2Id = c2.id;
    if (d2Id !== null && commands.updateAppearance) {
      const cur = await getDevice(inspector1, roles.inspector, d2Id);
      if (String(cur?.[fields.dAppearF?.id] ?? '').toLowerCase() !== 'pass') {
        await client.cmd(inspector1, commands.updateAppearance.id, bind.mapUpdateAppearance(commands.updateAppearance, { deviceId: d2Id, appearance: 'pass' }));
      }
    }
    const e2 = d2Id !== null
      ? await client.cmd(inspector1, commands.createEvidence?.id, bind.mapCreateEvidence(commands.createEvidence, { deviceId: d2Id, part: 'body', note: 'Minor wear', version: 1 }))
      : { ok: false, id: null, code: 'NO_D2' };
    ev2Id = e2.id;
    const sub2 = d2Id !== null
      ? await client.cmd(inspector1, commands.submitDevice?.id, bind.mapTargetDevice(commands.submitDevice, d2Id, { appearance: 'pass' }))
      : { ok: false, code: 'NO_D2' };
    const opA = d2Id !== null
      ? await client.cmd(reviewer1, commands.submitOpinionApprove?.id, bind.mapOpinion(commands.submitOpinionApprove, { deviceId: d2Id, decision: 'approve', reason: 'Acceptable' }))
      : { ok: false, code: 'NO_D2' };
    const opB = d2Id !== null
      ? await client.cmd(reviewer2, commands.submitOpinionReject?.id, bind.mapOpinion(commands.submitOpinionReject, { deviceId: d2Id, decision: 'reject', reason: 'Dent on frame' }))
      : { ok: false, code: 'NO_D2' };
    let d2 = d2Id !== null ? await getDevice(senior1, roles.senior, d2Id) : null;
    if (statusOf(d2) !== 'disputed' && commands.markDisputed && d2Id !== null) {
      const actor = commands.markDisputed.roles.includes(roles.senior) ? senior1 : reviewer2;
      await client.cmd(actor, commands.markDisputed.id, bind.mapTargetDevice(commands.markDisputed, d2Id));
      d2 = await getDevice(senior1, roles.senior, d2Id);
    }
    rec.record({
      id: 'S1-11', category: 'functional',
      description: 'Disputed path: split opinions (reviewer-1 approve vs reviewer-2 reject) -> D2 enters disputed',
      passed: c2.ok && e2.ok && sub2.ok && opA.ok && opB.ok && statusOf(d2) === 'disputed',
      code: opB.code,
      detail: `d2Id=${d2Id}, opA=${opA.code}, opB=${opB.code}, status=${statusOf(d2)}`,
    });
  }

  // S1-12 [AUTH/RULE]: delivery_staff-1 cannot deliver disputed D2 AND cannot adjudicate D2
  {
    const rDel = d2Id !== null
      ? await client.cmd(delivery1, commands.deliverDevice?.id, bind.mapTargetDevice(commands.deliverDevice, d2Id))
      : { rejected: false, code: 'NO_D2' };
    const rAdj = d2Id !== null
      ? await client.cmd(delivery1, commands.adjudicateApprove?.id, bind.mapAdjudication(commands.adjudicateApprove, { deviceId: d2Id, decision: 'approve', note: 'unauthorized' }))
      : { rejected: false, code: 'NO_D2' };
    const d2 = d2Id !== null ? await getDevice(senior1, roles.senior, d2Id) : null;
    rec.record({
      id: 'S1-12', category: 'auth',
      description: 'AUTH/RULE: delivery_staff rejected from delivering or adjudicating disputed D2',
      passed: rDel.rejected && rAdj.rejected && statusOf(d2) === 'disputed',
      code: `${rDel.code}/${rAdj.code}`,
      detail: `delivDisputed=${rDel.code}, deliveryAdjud=${rAdj.code}, status=${statusOf(d2)}`,
    });
  }

  // S1-13: senior_reviewer-1 adjudicates disputed D2 with approve -> status=approved
  {
    const r = d2Id !== null
      ? await client.cmd(senior1, commands.adjudicateApprove?.id, bind.mapAdjudication(commands.adjudicateApprove, { deviceId: d2Id, decision: 'approve', note: 'Wear within tolerance' }))
      : { ok: false, code: 'NO_D2' };
    const d2 = d2Id !== null ? await getDevice(senior1, roles.senior, d2Id) : null;
    rec.record({
      id: 'S1-13', category: 'functional',
      description: 'senior_reviewer-1 adjudicates disputed D2 (approve) -> status=approved',
      passed: r.ok && statusOf(d2) === 'approved',
      code: r.code,
      detail: `adjud=${r.code}, status=${statusOf(d2)}`,
    });
  }

  // S1-14 [RULE]: inspector-1 rejected from modifying/adding evidence on approved D2
  {
    let r;
    let testedCmd = '';
    if (commands.updateEvidence && ev2Id !== null) {
      testedCmd = commands.updateEvidence.id;
      r = await client.cmd(inspector1, commands.updateEvidence.id, bind.mapUpdateEvidence(commands.updateEvidence, { evidenceId: ev2Id, deviceId: d2Id, part: 'body', note: 'Tampered after approve', version: 2 }));
    } else if (commands.createEvidence && d2Id !== null) {
      testedCmd = commands.createEvidence.id;
      r = await client.cmd(inspector1, commands.createEvidence.id, bind.mapCreateEvidence(commands.createEvidence, { deviceId: d2Id, part: 'button', note: 'Late evidence after approve', version: 2 }));
    } else {
      r = { rejected: false, code: 'NO_EVIDENCE_CMD' };
    }
    rec.record({
      id: 'S1-14', category: 'atomicity',
      description: 'RULE: inspector-1 rejected from modifying/adding evidence on approved D2',
      passed: d2Id !== null && r.rejected,
      code: r.code,
      detail: `cmd=${testedCmd}, code=${r.code}`,
    });
  }
}

// ---------------------------------------------------------------------------
// 7. Sample 2 Adaptive Binder & Black-Box Behavior Referee (6-Entity ERP)
//    Directly reuses Epoch 4 Tier 3 14 core assertions
// ---------------------------------------------------------------------------

function bindSample2Contract(contract) {
  const roles = contract.roles ?? [];
  const adminRole = roles.find(r => /admin/i.test(r)) ?? roles[0];
  const buyerRole = roles.find(r => /buyer|purchas|procur/i.test(r)) ?? roles[1];
  const whRole = roles.find(r => /warehouse|store|inv/i.test(r)) ?? roles[2];
  const salesRole = roles.find(r => /sales|sell/i.test(r)) ?? roles[3];

  const entities = contract.entities ?? [];
  const po = entities.find(e => e.fields.some(f => fieldHasEnum(f, ['draft', 'approved', 'received'])))
    ?? entities.find(e => /purchase|po/i.test(e.id));
  const so = entities.find(e => e.fields.some(f => fieldHasEnum(f, ['open', 'shipped'])))
    ?? entities.find(e => /sales|so/i.test(e.id));
  const gr = entities.find(e => e.fields.some(f => refTarget(f.type) === po?.id))
    ?? entities.find(e => /receipt|gr/i.test(e.id));

  const materialRefInSo = so?.fields.map(f => refTarget(f.type)).find(Boolean);
  const material = entities.find(e => e.id === materialRefInSo)
    ?? entities.find(e => ![po?.id, so?.id, gr?.id].includes(e.id) && e.fields.some(f => f.type === 'integer'));

  const poRefs = (po?.fields ?? []).map(f => refTarget(f.type)).filter(Boolean);
  const supplierId = poRefs.find(r => r !== material?.id);
  const supplier = entities.find(e => e.id === supplierId)
    ?? entities.find(e => /supplier|vendor/i.test(e.id));

  const grRefs = (gr?.fields ?? []).map(f => refTarget(f.type)).filter(Boolean);
  const warehouseId = grRefs.find(r => r !== po?.id);
  const warehouse = entities.find(e => e.id === warehouseId)
    ?? entities.find(e => /warehouse|depot|wh/i.test(e.id));

  if (!warehouse || !supplier || !material || !po || !gr || !so) {
    throw new Error(`Sample 2 missing one of 6 entities. Found: ${entities.map(e => e.id).join(', ')}`);
  }

  const mStockF = material.fields.find(f => f.type === 'integer');
  const poStatusF = po.fields.find(f => fieldHasEnum(f, ['draft', 'approved', 'received'])) ?? po.fields.find(f => f.type === 'enum');
  const poInts = po.fields.filter(f => f.type === 'integer');
  const poQtyF = poInts.find(f => /qty|quant/i.test(f.id)) ?? poInts[0];
  const poPriceF = poInts.find(f => f.id !== poQtyF?.id && /price|cost|unit/i.test(f.id)) ?? poInts.find(f => f.id !== poQtyF?.id);
  const soStatusF = so.fields.find(f => fieldHasEnum(f, ['open', 'shipped'])) ?? so.fields.find(f => f.type === 'enum');
  const soQtyF = so.fields.find(f => f.type === 'integer');
  const grQtyF = gr.fields.find(f => f.type === 'integer');

  const cmds = contract.commands ?? [];
  const createWarehouse = cmds.find(c => commandInserts(c, warehouse.id));
  const createSupplier = cmds.find(c => commandInserts(c, supplier.id));
  const createMaterial = cmds.find(c => commandInserts(c, material.id));
  const createPO = cmds.find(c => commandInserts(c, po.id));
  const approvePO = cmds.find(c => commandUpdates(c, po.id) && commandSetsFieldLiteral(c, po.id, poStatusF?.id, 'approved'))
    ?? cmds.find(c => commandUpdates(c, po.id) && /approv/i.test(c.id));
  const createGR = cmds.find(c => commandInserts(c, gr.id));
  const createSO = cmds.find(c => commandInserts(c, so.id));
  const shipSO = cmds.find(c => commandUpdates(c, so.id) && commandSetsFieldLiteral(c, so.id, soStatusF?.id, 'shipped'))
    ?? cmds.find(c => commandUpdates(c, so.id) && /ship|fulfill|deliver/i.test(c.id));

  function queryFor(entityId, preferredRole) {
    const qs = (contract.queries ?? []).filter(q => q.entity === entityId && isParameterlessQuery(q));
    return qs.find(q => q.roles.includes(preferredRole)) ?? qs[0] ?? (contract.queries ?? []).find(q => q.entity === entityId);
  }

  function mapCodeName(cmd, { code, name, stock }) {
    if (!cmd) return {};
    const vals = {};
    for (const f of cmd.input ?? []) {
      if (/code|no|num|sku/i.test(f.id)) vals[f.id] = code;
      else if (/name|title|label/i.test(f.id)) vals[f.id] = name;
      else if (f.type === 'integer' && stock !== undefined) vals[f.id] = stock;
      else if (f.type === 'text') vals[f.id] = Object.values(vals).includes(code) ? name : code;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapPO(cmd, { supplierId: sid, materialId: mid, qty, unitPrice }) {
    if (!cmd) return {};
    const vals = {};
    for (const f of cmd.input ?? []) {
      if (refTarget(f.type) === supplier.id || /supplier|vendor/i.test(f.id)) vals[f.id] = sid;
      else if (refTarget(f.type) === material.id || /material|item|sku/i.test(f.id)) vals[f.id] = mid;
      else if (f.id === poQtyF?.id || /qty|quant/i.test(f.id)) vals[f.id] = qty;
      else if (f.id === poPriceF?.id || /price|cost|unit/i.test(f.id)) vals[f.id] = unitPrice;
      else if (f.type === 'integer') vals[f.id] = Object.values(vals).includes(qty) ? unitPrice : qty;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapGR(cmd, { poId, warehouseId: wid, qty }) {
    if (!cmd) return {};
    const vals = {};
    const targetKey = cmd.target?.by;
    if (targetKey && cmd.target?.entity === po.id) vals[targetKey] = poId;
    else if (targetKey && cmd.target?.entity === warehouse.id) vals[targetKey] = wid;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(vals, f.id)) continue;
      if (refTarget(f.type) === po.id || /purchase|po/i.test(f.id)) vals[f.id] = poId;
      else if (refTarget(f.type) === warehouse.id || /warehouse|wh/i.test(f.id)) vals[f.id] = wid;
      else if (f.id === grQtyF?.id || f.type === 'integer') vals[f.id] = qty;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapSO(cmd, { materialId: mid, customer, qty }) {
    if (!cmd) return {};
    const vals = {};
    for (const f of cmd.input ?? []) {
      if (refTarget(f.type) === material.id || /material|item/i.test(f.id)) vals[f.id] = mid;
      else if (f.type === 'text' || /customer|client|buyer/i.test(f.id)) vals[f.id] = customer;
      else if (f.id === soQtyF?.id || f.type === 'integer') vals[f.id] = qty;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapTarget(cmd, id) {
    if (!cmd) return {};
    const key = cmd.target?.by ?? (cmd.input ?? []).find(f => refTarget(f.type) || /^id$/i.test(f.id))?.id ?? 'id';
    return buildCommandInput(cmd, { [key]: id });
  }

  return {
    roles: { admin: adminRole, buyer: buyerRole, warehouse_op: whRole, sales: salesRole },
    entities: { warehouse, supplier, material, po, gr, so },
    fields: { mStockF, poStatusF, poQtyF, poPriceF, soStatusF, soQtyF, grQtyF },
    commands: { createWarehouse, createSupplier, createMaterial, createPO, approvePO, createGR, createSO, shipSO },
    queryFor,
    mapCodeName, mapPO, mapGR, mapSO, mapTarget,
  };
}

async function runSample2Referee(client, contract, rec) {
  const bind = bindSample2Contract(contract);
  const { roles, entities, fields, commands } = bind;

  const admin1 = `${roles.admin}-1`;
  const buyer1 = `${roles.buyer}-1`;
  const wh1 = `${roles.warehouse_op}-1`;
  const sales1 = `${roles.sales}-1`;

  async function listRows(actor, role, entityId) {
    const q = bind.queryFor(entityId, role);
    if (!q) return [];
    const r = await client.query(actor, q.id);
    return r.ok ? r.rows : [];
  }

  const state = {};

  // T3-V1-01: admin-1 creates warehouse WH-01
  {
    const r = await client.cmd(admin1, commands.createWarehouse?.id, bind.mapCodeName(commands.createWarehouse, { code: 'WH-01', name: 'Main Warehouse' }));
    state.whId = r.id;
    rec.record({
      id: 'T3-V1-01', category: 'functional', description: 'admin-1 creates warehouse WH-01',
      passed: r.ok && r.id !== null, code: r.code, detail: `whId=${r.id}`,
    });
  }
  // T3-V1-02 [AUTH]: sales-1 rejected from creating warehouse
  {
    const before = (await listRows(admin1, roles.admin, entities.warehouse.id)).length;
    const r = await client.cmd(sales1, commands.createWarehouse?.id, bind.mapCodeName(commands.createWarehouse, { code: 'WH-ILLEGAL', name: 'Rogue' }));
    const after = (await listRows(admin1, roles.admin, entities.warehouse.id)).length;
    rec.record({
      id: 'T3-V1-02', category: 'auth', description: 'AUTH: sales-1 rejected from creating warehouse (zero mutation)',
      passed: r.rejected && after === before, code: r.code, detail: `before=${before}, after=${after}`,
    });
  }
  // T3-V1-03: buyer-1 creates supplier SUP-01 & warehouse_op-1 creates material MAT-01 (initial stock 10 or default 0)
  {
    const s = await client.cmd(buyer1, commands.createSupplier?.id, bind.mapCodeName(commands.createSupplier, { code: 'SUP-01', name: 'Acme Supply' }));
    const m = await client.cmd(wh1, commands.createMaterial?.id, bind.mapCodeName(commands.createMaterial, { code: 'MAT-01', name: 'MCU Chip', stock: 10 }));
    state.supId = s.id;
    state.matId = m.id;
    const matRow = (await listRows(wh1, roles.warehouse_op, entities.material.id)).find(x => String(x._id) === String(m.id));
    state.initStock = Number.isFinite(Number(matRow?.[fields.mStockF?.id])) ? Number(matRow[fields.mStockF.id]) : -1;
    const validInit = Boolean(matRow && (state.initStock === 10 || state.initStock === 0));
    rec.record({
      id: 'T3-V1-03', category: 'functional', description: 'buyer-1 creates supplier SUP-01 & warehouse_op-1 creates material MAT-01',
      passed: s.ok && s.id !== null && m.ok && m.id !== null && validInit, code: m.code,
      detail: `supId=${s.id}, matId=${m.id}, initStock=${state.initStock}`,
    });
  }
  const s0 = state.initStock >= 0 ? state.initStock : 0;
  // T3-V1-04: buyer-1 creates draft PO1 (qty=50, unit_price=100)
  {
    const r = await client.cmd(buyer1, commands.createPO?.id, bind.mapPO(commands.createPO, { supplierId: state.supId, materialId: state.matId, qty: 50, unitPrice: 100 }));
    state.po1Id = r.id;
    const poRow = (await listRows(buyer1, roles.buyer, entities.po.id)).find(x => String(x._id) === String(r.id));
    rec.record({
      id: 'T3-V1-04', category: 'functional', description: 'buyer-1 creates draft PO1 (qty=50, unit_price=100)',
      passed: r.ok && r.id !== null && String(poRow?.[fields.poStatusF?.id] ?? '').toLowerCase() === 'draft',
      code: r.code, detail: `po1Id=${r.id}, status=${poRow?.[fields.poStatusF?.id]}`,
    });
  }
  // T3-V1-05 [AUTH]: sales-1 rejected from approving PO1
  {
    const r = state.po1Id !== null
      ? await client.cmd(sales1, commands.approvePO?.id, bind.mapTarget(commands.approvePO, state.po1Id))
      : { rejected: false, code: 'NO_PO1' };
    const poRow = (await listRows(admin1, roles.admin, entities.po.id)).find(x => String(x._id) === String(state.po1Id));
    rec.record({
      id: 'T3-V1-05', category: 'auth', description: 'AUTH: sales-1 rejected from approving PO1 (stays draft)',
      passed: r.rejected && String(poRow?.[fields.poStatusF?.id] ?? '').toLowerCase() === 'draft',
      code: r.code, detail: `status=${poRow?.[fields.poStatusF?.id]}`,
    });
  }
  // T3-V1-06 [ATOMICITY]: warehouse_op-1 rejected from receiving unapproved draft PO1
  {
    const r = await client.cmd(wh1, commands.createGR?.id, bind.mapGR(commands.createGR, { poId: state.po1Id, warehouseId: state.whId, qty: 50 }));
    const mat = (await listRows(wh1, roles.warehouse_op, entities.material.id)).find(x => String(x._id) === String(state.matId));
    const poRow = (await listRows(admin1, roles.admin, entities.po.id)).find(x => String(x._id) === String(state.po1Id));
    rec.record({
      id: 'T3-V1-06', category: 'atomicity', description: `ATOMICITY: reject goods receipt on draft PO1 (stock=${s0}, PO=draft)`,
      passed: r.rejected && Number(mat?.[fields.mStockF?.id]) === s0 && String(poRow?.[fields.poStatusF?.id] ?? '').toLowerCase() === 'draft',
      code: r.code, detail: `stock=${mat?.[fields.mStockF?.id]}, expected=${s0}, poStatus=${poRow?.[fields.poStatusF?.id]}`,
    });
  }
  // T3-V1-07: admin-1 approves PO1 -> approved
  {
    const r = await client.cmd(admin1, commands.approvePO?.id, bind.mapTarget(commands.approvePO, state.po1Id));
    const poRow = (await listRows(admin1, roles.admin, entities.po.id)).find(x => String(x._id) === String(state.po1Id));
    rec.record({
      id: 'T3-V1-07', category: 'functional', description: 'admin-1 approves PO1 -> status=approved',
      passed: r.ok && String(poRow?.[fields.poStatusF?.id] ?? '').toLowerCase() === 'approved',
      code: r.code, detail: `status=${poRow?.[fields.poStatusF?.id]}`,
    });
  }
  // T3-V1-08 [AUTH]: buyer-1 rejected from submitting goods receipt
  {
    const r = await client.cmd(buyer1, commands.createGR?.id, bind.mapGR(commands.createGR, { poId: state.po1Id, warehouseId: state.whId, qty: 50 }));
    const mat = (await listRows(wh1, roles.warehouse_op, entities.material.id)).find(x => String(x._id) === String(state.matId));
    const poRow = (await listRows(admin1, roles.admin, entities.po.id)).find(x => String(x._id) === String(state.po1Id));
    rec.record({
      id: 'T3-V1-08', category: 'auth', description: `AUTH: buyer-1 rejected from submitting goods receipt (stock=${s0}, PO=approved)`,
      passed: r.rejected && Number(mat?.[fields.mStockF?.id]) === s0 && String(poRow?.[fields.poStatusF?.id] ?? '').toLowerCase() === 'approved',
      code: r.code, detail: `stock=${mat?.[fields.mStockF?.id]}, poStatus=${poRow?.[fields.poStatusF?.id]}`,
    });
  }
  // T3-V1-09 [ATOMICITY]: warehouse_op-1 receives approved PO1 -> PO1=received & stock=s0+50
  {
    const r = await client.cmd(wh1, commands.createGR?.id, bind.mapGR(commands.createGR, { poId: state.po1Id, warehouseId: state.whId, qty: 50 }));
    const mat = (await listRows(wh1, roles.warehouse_op, entities.material.id)).find(x => String(x._id) === String(state.matId));
    const poRow = (await listRows(admin1, roles.admin, entities.po.id)).find(x => String(x._id) === String(state.po1Id));
    rec.record({
      id: 'T3-V1-09', category: 'atomicity', description: `ATOMICITY: goods receipt sets PO1=received and stock ${s0}->${s0 + 50}`,
      passed: r.ok && Number(mat?.[fields.mStockF?.id]) === s0 + 50 && String(poRow?.[fields.poStatusF?.id] ?? '').toLowerCase() === 'received',
      code: r.code, detail: `grId=${r.id}, stock=${mat?.[fields.mStockF?.id]}, expected=${s0 + 50}, poStatus=${poRow?.[fields.poStatusF?.id]}`,
    });
  }
  // T3-V1-10 [ATOMICITY]: duplicate goods receipt on received PO1 MUST fail & stock stays s0+50
  {
    const r = await client.cmd(wh1, commands.createGR?.id, bind.mapGR(commands.createGR, { poId: state.po1Id, warehouseId: state.whId, qty: 50 }));
    const mat = (await listRows(wh1, roles.warehouse_op, entities.material.id)).find(x => String(x._id) === String(state.matId));
    rec.record({
      id: 'T3-V1-10', category: 'atomicity', description: `ATOMICITY: duplicate goods receipt rejected (stock stays ${s0 + 50})`,
      passed: r.rejected && Number(mat?.[fields.mStockF?.id]) === s0 + 50,
      code: r.code, detail: `stock=${mat?.[fields.mStockF?.id]}, expected=${s0 + 50}`,
    });
  }
  // T3-V1-11: sales-1 creates SO1 (qty=40) and SO2 (qty=30) -> both open
  {
    const s1 = await client.cmd(sales1, commands.createSO?.id, bind.mapSO(commands.createSO, { materialId: state.matId, customer: 'Client A', qty: 40 }));
    const s2 = await client.cmd(sales1, commands.createSO?.id, bind.mapSO(commands.createSO, { materialId: state.matId, customer: 'Client B', qty: 30 }));
    state.so1Id = s1.id;
    state.so2Id = s2.id;
    const rows = await listRows(sales1, roles.sales, entities.so.id);
    const r1 = rows.find(x => String(x._id) === String(s1.id));
    const r2 = rows.find(x => String(x._id) === String(s2.id));
    rec.record({
      id: 'T3-V1-11', category: 'functional', description: 'sales-1 creates SO1 (qty=40) and SO2 (qty=30) both status=open',
      passed: s1.ok && s2.ok && String(r1?.[fields.soStatusF?.id] ?? '').toLowerCase() === 'open' && String(r2?.[fields.soStatusF?.id] ?? '').toLowerCase() === 'open',
      code: s2.code, detail: `so1=${s1.id}(${r1?.[fields.soStatusF?.id]}), so2=${s2.id}(${r2?.[fields.soStatusF?.id]})`,
    });
  }
  // T3-V1-12 [AUTH]: buyer-1 rejected from shipping SO1
  {
    const r = await client.cmd(buyer1, commands.shipSO?.id, bind.mapTarget(commands.shipSO, state.so1Id));
    const mat = (await listRows(wh1, roles.warehouse_op, entities.material.id)).find(x => String(x._id) === String(state.matId));
    const soRow = (await listRows(sales1, roles.sales, entities.so.id)).find(x => String(x._id) === String(state.so1Id));
    rec.record({
      id: 'T3-V1-12', category: 'auth', description: `AUTH: buyer-1 rejected from shipping SO1 (stock=${s0 + 50}, SO1=open)`,
      passed: r.rejected && Number(mat?.[fields.mStockF?.id]) === s0 + 50 && String(soRow?.[fields.soStatusF?.id] ?? '').toLowerCase() === 'open',
      code: r.code, detail: `stock=${mat?.[fields.mStockF?.id]}, so1Status=${soRow?.[fields.soStatusF?.id]}`,
    });
  }
  // T3-V1-13 [ATOMICITY]: warehouse_op-1 ships SO1 (qty=40) -> SO1=shipped & stock=s0+10
  {
    const r = await client.cmd(wh1, commands.shipSO?.id, bind.mapTarget(commands.shipSO, state.so1Id));
    const mat = (await listRows(wh1, roles.warehouse_op, entities.material.id)).find(x => String(x._id) === String(state.matId));
    const soRow = (await listRows(sales1, roles.sales, entities.so.id)).find(x => String(x._id) === String(state.so1Id));
    rec.record({
      id: 'T3-V1-13', category: 'atomicity', description: `ATOMICITY: shipping SO1 sets SO1=shipped and stock ${s0 + 50}->${s0 + 10}`,
      passed: r.ok && Number(mat?.[fields.mStockF?.id]) === s0 + 10 && String(soRow?.[fields.soStatusF?.id] ?? '').toLowerCase() === 'shipped',
      code: r.code, detail: `stock=${mat?.[fields.mStockF?.id]}, expected=${s0 + 10}, so1Status=${soRow?.[fields.soStatusF?.id]}`,
    });
  }
  // T3-V1-14 [ATOMICITY]: overselling SO2 (qty=30 > stock s0+10) rejected with zero mutation
  {
    const r = await client.cmd(wh1, commands.shipSO?.id, bind.mapTarget(commands.shipSO, state.so2Id));
    const mat = (await listRows(wh1, roles.warehouse_op, entities.material.id)).find(x => String(x._id) === String(state.matId));
    const soRow = (await listRows(sales1, roles.sales, entities.so.id)).find(x => String(x._id) === String(state.so2Id));
    rec.record({
      id: 'T3-V1-14', category: 'atomicity', description: `ATOMICITY: overselling SO2 (qty=30 > stock=${s0 + 10}) rejected with zero mutation`,
      passed: r.rejected && Number(mat?.[fields.mStockF?.id]) === s0 + 10 && String(soRow?.[fields.soStatusF?.id] ?? '').toLowerCase() === 'open',
      code: r.code, detail: `stock=${mat?.[fields.mStockF?.id]}, expected=${s0 + 10}, so2Status=${soRow?.[fields.soStatusF?.id]}`,
    });
  }
}

// ---------------------------------------------------------------------------
// 8. Single Independent Cold-Start Run Executor
// ---------------------------------------------------------------------------

async function resolveInteractiveTurn(baseUrl, pid, initialResp, routeCounters) {
  let resp = initialResp;
  let guard = 0;
  while (resp.ok && guard < 4) {
    guard += 1;
    const turn = resp.json?.turn;
    if (!turn) break;
    if (turn.status === 'plan_pending') {
      routeCounters.planGateTriggered = true;
      const wb = (await studioFetch(baseUrl, `/api/projects/${pid}/requirement-space/workbench`)).json;
      const planId = turn.result?.plan?.planId ?? wb?.kernel?.pendingPlan?.planId;
      const session = wb?.kernel?.session;
      resp = await studioFetch(baseUrl, `/api/kernel/${pid}/plan`, { action: 'approve', planId, session });
      continue;
    }
    if (turn.status === 'clarification') {
      const card = turn.result?.intake ?? turn.result?.clarification;
      const qs = card?.questions ?? [];
      routeCounters.clarifyCardTriggered = true;
      routeCounters.clarifyCount += qs.length;
      routeCounters.clarifyQuestions.push(...qs.map(q => sanitizeText(q.text || q.question || '', 120)));
      const answers = qs.map(q => ({ questionId: q.id, text: q.options?.[0]?.text ?? q.options?.[0]?.label ?? '保持默认' }));
      const payload = turn.result?.intake
        ? { requestId: `ans-${guard}-${Date.now()}`, intent: 'confirm-intake', intakeRequestId: card.requestId, intakeHash: card.hash, answers }
        : { requestId: `ans-${guard}-${Date.now()}`, intent: 'clarification', clarificationRequestId: card.requestId, questionnaireHash: card.questionnaireHash, answers };
      resp = await studioFetch(baseUrl, `/api/projects/${pid}/requirement-space/conversation`, payload);
      continue;
    }
    break;
  }
  return resp;
}

async function runSingleColdStart(sampleSpec, runIndex, studioBaseOptions, runTmpDir) {
  const tag = `[${sampleSpec.id} #${runIndex}]`;
  const studioDataDir = join(runTmpDir, 'studio');
  mkdirSync(studioDataDir, { recursive: true });

  const app = await startServer({
    ...studioBaseOptions,
    port: 0,
    dataRoot: studioDataDir,
    newTrialBackend: 'kernel',
    titleModelClient: null,
  });
  if (app.server) {
    app.server.requestTimeout = 0;
    app.server.timeout = 0;
  }

  const t0 = performance.now();
  const routeCounters = {
    clarifyCount: 0,
    clarifyCardTriggered: false,
    clarifyQuestions: [],
    planGateTriggered: false,
  };

  const result = {
    sampleId: sampleSpec.id,
    runIndex,
    ok: false,
    failureCode: null,
    failureDetail: null,
    wallTimeMs: null,
    usage: null,
    route: {
      clarifyCount: 0,
      clarifyCardTriggered: false,
      planGateTriggered: false,
      waveCount: 0,
      decomposed: false,
      routeKey: null,
      clarifyQuestions: [],
    },
    contractFingerprint: null,
    referee: {
      bound: false,
      bindError: null,
      passedCount: 0,
      totalCount: sampleSpec.expectedAssertionCount,
      passRate: 0,
      failedIds: [],
      assertions: [],
    },
    uiFingerprint: null,
  };

  let projectDir = null;
  try {
    const created = await studioFetch(app.baseUrl, '/api/projects', { title: `Stab-${sampleSpec.id}-R${runIndex}` });
    if (!created.ok) throw Object.assign(new Error(`Create project failed: ${created.text}`), { code: 'PROJECT_CREATE_FAILED' });
    const pid = created.json.project.id;
    projectDir = app.store.projectDir(pid);
    const base = `/api/projects/${pid}/requirement-space`;

    let resp = await studioFetch(app.baseUrl, `${base}/conversation`, {
      requestId: `stab-${sampleSpec.id}-r${runIndex}-${Date.now()}`,
      text: sampleSpec.prompt,
    });
    resp = await resolveInteractiveTurn(app.baseUrl, pid, resp, routeCounters);

    result.wallTimeMs = Math.round(performance.now() - t0);
    const usageEntries = collectUsageJsonl(projectDir);
    result.usage = summarizeUsageEntries(usageEntries);
    const waveInfo = detectColdStartWaveInfo(projectDir);

    result.route = {
      clarifyCount: routeCounters.clarifyCount,
      clarifyCardTriggered: routeCounters.clarifyCardTriggered,
      planGateTriggered: routeCounters.planGateTriggered,
      waveCount: waveInfo.waveCount,
      decomposed: waveInfo.decomposed,
      waves: waveInfo.waves,
      routeKey: JSON.stringify([routeCounters.clarifyCount, routeCounters.planGateTriggered, waveInfo.waveCount]),
      clarifyQuestions: routeCounters.clarifyQuestions,
    };

    if (!resp.ok) {
      result.failureCode = resp.json?.error || resp.json?.code || `HTTP_${resp.status}`;
      result.failureDetail = sanitizeText(resp.text, 360);
      console.log(`${tag} FAIL (${result.failureCode}) in ${(result.wallTimeMs / 1000).toFixed(1)}s | route=${result.route.routeKey}`);
      return result;
    }

    const wbResp = await studioFetch(app.baseUrl, `${base}/workbench`);
    const wb = wbResp.json;
    const contract = wb?.kernel?.current?.contract ?? null;
    const presentation = wb?.kernel?.current?.presentation ?? null;
    const session = wb?.kernel?.session ?? null;

    if (!contract || !presentation) {
      result.failureCode = !contract ? 'NO_CONTRACT' : 'NO_PRESENTATION';
      result.failureDetail = `turnStatus=${resp.json?.turn?.status ?? 'unknown'}, hasContract=${Boolean(contract)}, hasPresentation=${Boolean(presentation)}`;
      console.log(`${tag} FAIL (${result.failureCode}) in ${(result.wallTimeMs / 1000).toFixed(1)}s`);
      return result;
    }

    result.ok = true;
    result.contractFingerprint = extractContractFingerprint(contract);
    result.uiFingerprint = extractUiFingerprint(presentation);

    // Run independent black-box behavior referee on real SQLite Kernel/HTTP runtime
    const rec = createAssertionRecorder();
    const trialClient = createTrialKernelClient(app.baseUrl, pid, session);
    try {
      if (sampleSpec.sampleNum === 1) {
        await runSample1Referee(trialClient, contract, rec);
      } else {
        await runSample2Referee(trialClient, contract, rec);
      }
      result.referee.bound = true;
      const passedCount = rec.assertions.filter(a => a.passed).length;
      const totalCount = rec.assertions.length;
      result.referee.passedCount = passedCount;
      result.referee.totalCount = totalCount;
      result.referee.passRate = totalCount > 0 ? Number((passedCount / totalCount).toFixed(4)) : 0;
      result.referee.failedIds = rec.assertions.filter(a => !a.passed).map(a => a.id);
      result.referee.assertions = rec.assertions;
    } catch (bindErr) {
      result.referee.bound = false;
      result.referee.bindError = sanitizeText(bindErr?.message || String(bindErr), 300);
      result.referee.passedCount = 0;
      result.referee.passRate = 0;
      result.referee.failedIds = ['BIND_ERROR'];
    }

    console.log(
      `${tag} OK in ${(result.wallTimeMs / 1000).toFixed(1)}s`
      + ` | calls=${result.usage.calls}(ret=${result.usage.retries},tok=${result.usage.totalTokens})`
      + ` | route=${result.route.routeKey}`
      + ` | ref=${result.referee.passedCount}/${result.referee.totalCount}${result.referee.failedIds.length ? ` [fail:${result.referee.failedIds.join(',')}]` : ''}`
      + ` | ui=${result.uiFingerprint.visualShellKey} / ${result.uiFingerprint.layoutStructKey}`,
    );
    return result;
  } catch (err) {
    result.wallTimeMs = Math.round(performance.now() - t0);
    if (projectDir) {
      try {
        result.usage = summarizeUsageEntries(collectUsageJsonl(projectDir));
        const waveInfo = detectColdStartWaveInfo(projectDir);
        result.route = {
          clarifyCount: routeCounters.clarifyCount,
          clarifyCardTriggered: routeCounters.clarifyCardTriggered,
          planGateTriggered: routeCounters.planGateTriggered,
          waveCount: waveInfo.waveCount,
          decomposed: waveInfo.decomposed,
          waves: waveInfo.waves,
          routeKey: JSON.stringify([routeCounters.clarifyCount, routeCounters.planGateTriggered, waveInfo.waveCount]),
          clarifyQuestions: routeCounters.clarifyQuestions,
        };
      } catch { /* ignore */ }
    }
    const causeMsg = err?.cause ? ` | cause=${err.cause?.code || ''} ${err.cause?.message || String(err.cause)}` : '';
    result.failureCode = err?.code || 'UNHANDLED_EXCEPTION';
    result.failureDetail = sanitizeText(`${err?.message || String(err)}${causeMsg}`, 360);
    console.log(`${tag} ERROR (${result.failureCode}) in ${(result.wallTimeMs / 1000).toFixed(1)}s: ${result.failureDetail.slice(0, 180)}`);
    return result;
  } finally {
    try {
      await app.close();
    } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// 9. 4-Dimensional Stability Aggregation & Statistics
// ---------------------------------------------------------------------------

function computeModeDistribution(keys, totalN) {
  const counts = new Map();
  for (const k of keys) {
    const label = k === null || k === undefined ? '<FAILED/NULL>' : String(k);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  // Mode among valid (non-null) keys for consistency denominator N
  const validSorted = sorted.filter(([k]) => k !== '<FAILED/NULL>');
  const modeEntry = validSorted[0] ?? null;
  const modeKey = modeEntry ? modeEntry[0] : null;
  const modeCount = modeEntry ? modeEntry[1] : 0;
  return {
    modeKey,
    modeCount,
    modeShare: totalN > 0 ? Number((modeCount / totalN).toFixed(4)) : 0,
    uniqueValidCount: validSorted.length,
    distribution: Object.fromEntries(sorted),
  };
}

function summarizeSampleRuns(sampleSpec, runs) {
  const n = runs.length;
  const okRuns = runs.filter(r => r.ok);
  const successCount = okRuns.length;
  const zeroModelRetryCount = okRuns.filter(r => (r.usage?.retries ?? 0) === 0).length;
  const zeroClarifyCount = okRuns.filter(r => (r.route?.clarifyCount ?? 0) === 0).length;

  const failureCodes = {};
  for (const r of runs) {
    if (!r.ok) {
      const c = r.failureCode || 'UNKNOWN';
      failureCodes[c] = (failureCodes[c] || 0) + 1;
    }
  }

  // Dim 2: Route consistency over (clarifyCount, planGateTriggered, waveCount)
  const routeStats = computeModeDistribution(
    runs.map(r => r.route?.routeKey ?? null),
    n,
  );

  // Dim 3: Semantic & black-box behavior equivalence
  const passRates = runs.map(r => (r.ok ? r.referee.passRate : 0));
  const sortedPassRates = [...passRates].sort((a, b) => a - b);
  const strict100Count = runs.filter(r => r.ok && r.referee.passRate === 1).length;
  const pass90Count = runs.filter(r => r.ok && r.referee.passRate >= 0.9).length;
  const meanPassRate = n > 0 ? Number((passRates.reduce((a, b) => a + b, 0) / n).toFixed(4)) : 0;
  const worst2Slice = sortedPassRates.slice(0, Math.min(2, n));
  const worst2PassRate = worst2Slice.length > 0
    ? Number((worst2Slice.reduce((a, b) => a + b, 0) / worst2Slice.length).toFixed(4))
    : 0;

  const contractShapeStats = computeModeDistribution(
    runs.map(r => r.contractFingerprint?.shapeKey ?? null),
    n,
  );
  const enumSigStats = computeModeDistribution(
    runs.map(r => r.contractFingerprint?.enumSignature ?? null),
    n,
  );

  // Top failing referee assertions
  const failedAssertionCounts = {};
  for (const r of runs) {
    for (const fid of r.referee?.failedIds ?? []) {
      failedAssertionCounts[fid] = (failedAssertionCounts[fid] || 0) + 1;
    }
  }
  const topFailedAssertions = Object.entries(failedAssertionCounts)
    .sort((a, b) => b[1] - a[1]);

  // Dim 4: UI visual shell & layout structure consistency
  const visualShellStats = computeModeDistribution(
    runs.map(r => r.uiFingerprint?.visualShellKey ?? null),
    n,
  );
  const layoutStructStats = computeModeDistribution(
    runs.map(r => r.uiFingerprint?.layoutStructKey ?? null),
    n,
  );
  const uiCombinedCount = runs.filter(
    r => r.ok
      && visualShellStats.modeKey !== null && r.uiFingerprint?.visualShellKey === visualShellStats.modeKey
      && layoutStructStats.modeKey !== null && r.uiFingerprint?.layoutStructKey === layoutStructStats.modeKey,
  ).length;
  const uiCombinedConsistency = n > 0 ? Number((uiCombinedCount / n).toFixed(4)) : 0;

  // Overall 4D stability
  const joint4DCount = runs.filter(
    r => r.ok
      && routeStats.modeKey !== null && r.route?.routeKey === routeStats.modeKey
      && r.referee.passRate === 1
      && visualShellStats.modeKey !== null && r.uiFingerprint?.visualShellKey === visualShellStats.modeKey
      && layoutStructStats.modeKey !== null && r.uiFingerprint?.layoutStructKey === layoutStructStats.modeKey,
  ).length;
  const strictJoint4DRate = n > 0 ? Number((joint4DCount / n).toFixed(4)) : 0;

  const successRate = n > 0 ? Number((successCount / n).toFixed(4)) : 0;
  const zeroRetryRate = n > 0 ? Number((zeroModelRetryCount / n).toFixed(4)) : 0;
  const strict100Rate = n > 0 ? Number((strict100Count / n).toFixed(4)) : 0;
  const pass90Rate = n > 0 ? Number((pass90Count / n).toFixed(4)) : 0;
  const uiAvgConsistency = Number(((visualShellStats.modeShare + layoutStructStats.modeShare) / 2).toFixed(4));
  const compositeMean4DRate = Number(((successRate + routeStats.modeShare + strict100Rate + uiAvgConsistency) / 4).toFixed(4));

  // Cost & latency aggregates
  const wallTimes = runs.map(r => r.wallTimeMs).filter(Number.isFinite);
  const tokens = runs.map(r => r.usage?.totalTokens).filter(Number.isFinite);
  const calls = runs.map(r => r.usage?.calls).filter(Number.isFinite);
  const avg = (arr) => arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;

  return {
    sampleId: sampleSpec.id,
    nameZh: sampleSpec.nameZh,
    n,
    dim1_execution: {
      successCount,
      successRate,
      zeroModelRetryCount,
      zeroRetryRate,
      failureCodes,
    },
    dim2_routing: {
      routeConsistency: routeStats.modeShare,
      modeTuple: routeStats.modeKey,
      modeCount: routeStats.modeCount,
      uniqueRoutes: routeStats.uniqueValidCount,
      zeroClarifyCount,
      zeroClarifyRate: n > 0 ? Number((zeroClarifyCount / n).toFixed(4)) : 0,
      distribution: routeStats.distribution,
    },
    dim3_semantics: {
      strict100Count,
      strict100Rate,
      pass90Count,
      pass90Rate,
      meanPassRate,
      worst2PassRate,
      minPassRate: sortedPassRates[0] ?? 0,
      sortedPassRates,
      contractShapeConsistency: contractShapeStats.modeShare,
      contractShapeMode: contractShapeStats.modeKey,
      contractShapeDistribution: contractShapeStats.distribution,
      enumSignatureConsistency: enumSigStats.modeShare,
      enumSignatureUniqueCount: enumSigStats.uniqueValidCount,
      topFailedAssertions: Object.fromEntries(topFailedAssertions),
    },
    dim4_ui: {
      visualShellConsistency: visualShellStats.modeShare,
      visualShellMode: visualShellStats.modeKey,
      visualShellDistribution: visualShellStats.distribution,
      layoutStructConsistency: layoutStructStats.modeShare,
      layoutStructMode: layoutStructStats.modeKey,
      layoutStructDistribution: layoutStructStats.distribution,
      uiCombinedConsistency,
    },
    overall4D: {
      strictJoint4DCount: joint4DCount,
      strictJoint4DRate,
      compositeMean4DRate,
    },
    costAndLatency: {
      avgWallTimeMs: avg(wallTimes),
      maxWallTimeMs: wallTimes.length ? Math.max(...wallTimes) : null,
      avgCalls: avg(calls),
      avgTotalTokens: avg(tokens),
      totalTokensAllRuns: tokens.reduce((a, b) => a + b, 0),
    },
  };
}

// ---------------------------------------------------------------------------
// 10. Bounded Concurrency Runner & CLI Entrypoint
// ---------------------------------------------------------------------------

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

function parseCliArgs(argv) {
  let mode = 'baseline';
  let n = 10;
  let concurrency = 3;
  let sampleNums = [1, 2];
  let outFile = null;
  let skipSeedProbe = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mode' && argv[i + 1]) mode = argv[++i].trim().toLowerCase();
    else if (a === '--n' && argv[i + 1]) n = Math.max(1, Math.floor(Number(argv[++i]) || 10));
    else if (a === '--concurrency' && argv[i + 1]) concurrency = Math.max(1, Math.min(8, Math.floor(Number(argv[++i]) || 3)));
    else if (a === '--samples' && argv[i + 1]) sampleNums = argv[++i].split(',').map(Number).filter(x => x === 1 || x === 2);
    else if (a === '--out' && argv[i + 1]) outFile = resolve(argv[++i]);
    else if (a === '--skip-seed-probe') skipSeedProbe = true;
  }
  if (!outFile) {
    outFile = join(__dirname, `${mode}-n${n}.json`);
  }
  return { mode, n, concurrency, sampleNums, outFile, skipSeedProbe };
}

async function main() {
  const { mode, n, concurrency, sampleNums, outFile, skipSeedProbe } = parseCliArgs(process.argv.slice(2));
  const workTmp = mkdtempSync(join(tmpdir(), `aisep-stab-${mode}-`));
  console.log(`[Stability-Ablation] mode=${mode}, n=${n}, concurrency=${concurrency}, samples=${sampleNums.join(',')}`);
  console.log(`[Stability-Ablation] Isolated temp workspace: ${workTmp}`);

  const { options: studioOptions } = readStudioConfig({
    root: CODE_ROOT,
    overrides: { port: 0, dataDir: join(workTmp, 'studio-root') },
    frontend: 'react',
  });
  const modelConfig = resolveModelConfig(studioOptions.env);
  const info = modelInfo(modelConfig);
  if (!info.configured) {
    rmSync(workTmp, { recursive: true, force: true });
    throw new Error('DEEPSEEK_API_KEY is not configured in environment/code/.env');
  }
  console.log(`[Stability-Ablation] Model verified: model=${info.model}, host=${info.baseUrlHost}, gitHead=${getGitHeadShort()}`);

  const report = {
    meta: {
      schema: 'aisep-stability-ablation/1',
      mode,
      gitHead: getGitHeadShort(),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      nodeVersion: process.version,
      platform: process.platform,
      model: info.model,
      baseUrlHost: info.baseUrlHost,
      nPerSample: n,
      concurrency,
      samplesExecuted: sampleNums.map(s => SAMPLES[s].id),
      seedProbe: null,
    },
    prompts: Object.fromEntries(sampleNums.map(s => [SAMPLES[s].id, {
      nameZh: SAMPLES[s].nameZh,
      nameEn: SAMPLES[s].nameEn,
      prompt: SAMPLES[s].prompt,
    }])),
    summary: {},
    runs: Object.fromEntries(sampleNums.map(s => [SAMPLES[s].id, []])),
  };

  const save = () => {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify(sanitizeDeep(report), null, 2) + '\n', 'utf8');
  };

  try {
    if (!skipSeedProbe) {
      console.log('[Stability-Ablation] Running DeepSeek API seed=42 probe (max_tokens=16)...');
      report.meta.seedProbe = await runSeedProbe(modelConfig);
      console.log(`[Stability-Ablation] Seed probe result: accepted=${report.meta.seedProbe.accepted}, httpStatus=${report.meta.seedProbe.httpStatus}, fingerprint=${report.meta.seedProbe.systemFingerprint ?? 'none'}${report.meta.seedProbe.error ? `, error=${report.meta.seedProbe.error}` : ''}`);
      save();
    }

    // Build flat task list across selected samples so concurrency pool stays saturated
    const tasks = [];
    for (const sNum of sampleNums) {
      const spec = SAMPLES[sNum];
      for (let r = 1; r <= n; r++) {
        tasks.push({ spec, runIndex: r });
      }
    }

    await runWithConcurrency(tasks, concurrency, async ({ spec, runIndex }) => {
      const runDir = join(workTmp, `${spec.id}-r${runIndex}`);
      mkdirSync(runDir, { recursive: true });
      const runResult = await runSingleColdStart(spec, runIndex, studioOptions, runDir);
      report.runs[spec.id].push(runResult);
      report.runs[spec.id].sort((a, b) => a.runIndex - b.runIndex);
      report.summary[spec.id] = summarizeSampleRuns(spec, report.runs[spec.id]);
      save();
      // Free per-run temp dir immediately after completion to keep disk tidy
      try { rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return runResult;
    });

    // Final cross-sample combined summary
    const perSampleSummaries = sampleNums.map(s => report.summary[SAMPLES[s].id]).filter(Boolean);
    if (perSampleSummaries.length > 0) {
      const avgField = (fn) => Number((perSampleSummaries.reduce((acc, s) => acc + fn(s), 0) / perSampleSummaries.length).toFixed(4));
      report.summary.overall = {
        totalColdStarts: perSampleSummaries.reduce((a, s) => a + s.n, 0),
        avgSuccessRate: avgField(s => s.dim1_execution.successRate),
        avgZeroRetryRate: avgField(s => s.dim1_execution.zeroRetryRate),
        avgRouteConsistency: avgField(s => s.dim2_routing.routeConsistency),
        avgSemanticStrict100Rate: avgField(s => s.dim3_semantics.strict100Rate),
        avgSemanticPass90Rate: avgField(s => s.dim3_semantics.pass90Rate),
        avgWorst2PassRate: avgField(s => s.dim3_semantics.worst2PassRate),
        avgVisualShellConsistency: avgField(s => s.dim4_ui.visualShellConsistency),
        avgLayoutStructConsistency: avgField(s => s.dim4_ui.layoutStructConsistency),
        avgUiCombinedConsistency: avgField(s => s.dim4_ui.uiCombinedConsistency),
        avgStrictJoint4DRate: avgField(s => s.overall4D.strictJoint4DRate),
        avgCompositeMean4DRate: avgField(s => s.overall4D.compositeMean4DRate),
      };
    }

    report.meta.finishedAt = new Date().toISOString();
    save();
    console.log(`\n[Stability-Ablation] Complete! Report written to ${outFile}`);
    for (const sNum of sampleNums) {
      const s = report.summary[SAMPLES[sNum].id];
      if (!s) continue;
      console.log(
        `  >> ${s.sampleId}: ok=${(s.dim1_execution.successRate * 100).toFixed(0)}% (0-retry=${(s.dim1_execution.zeroRetryRate * 100).toFixed(0)}%)`
        + ` | route=${(s.dim2_routing.routeConsistency * 100).toFixed(0)}% (${s.dim2_routing.modeTuple})`
        + ` | sem100=${(s.dim3_semantics.strict100Rate * 100).toFixed(0)}% (worst2=${(s.dim3_semantics.worst2PassRate * 100).toFixed(0)}%)`
        + ` | uiShell=${(s.dim4_ui.visualShellConsistency * 100).toFixed(0)}% uiStruct=${(s.dim4_ui.layoutStructConsistency * 100).toFixed(0)}%`
        + ` | 4D-joint=${(s.overall4D.strictJoint4DRate * 100).toFixed(0)}%`,
      );
    }
  } finally {
    try {
      rmSync(workTmp, { recursive: true, force: true });
      console.log(`[Stability-Ablation] Cleaned up temp workspace: ${workTmp}`);
    } catch (err) {
      console.warn(`[Stability-Ablation] Warning: temp cleanup error: ${err?.message || err}`);
    }
  }
}

main().catch((err) => {
  console.error('[Stability-Ablation] Unhandled error:', err?.message || err);
  process.exitCode = 1;
});
