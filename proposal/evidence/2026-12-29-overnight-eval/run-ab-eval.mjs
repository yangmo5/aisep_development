#!/usr/bin/env node
// Epoch 4 Controlled Empirical A/B Evaluation Harness:
// AISEP (Studio V1 -> Stage 4 kernel-native -> E1 -> SQLite Upgrade V2)
//   vs.
// Raw DeepSeek Flash Single-Agent Strong Baseline (Node 24 node:http + node:sqlite, max 2 auto-repairs, same DB_PATH restart on E1).
//
// Strictly read-only with respect to code/ business source and :4318 production data.
// Never reads, logs, or persists .env secrets or API keys.

import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');
const CODE_ROOT = join(REPO_ROOT, 'code');

import { readStudioConfig } from '../../../code/studio-config.mjs';
import { startServer } from '../../../code/server/index.mjs';
import { createModelClient, modelInfo, normalizeUsageDetail, resolveModelConfig } from '../../../code/server/model.mjs';

// ---------------------------------------------------------------------------
// 1. Exact Verbatim Prompts & Tier Definitions (Identical for Both Arms)
// ---------------------------------------------------------------------------

const TIERS = Object.freeze({
  1: {
    id: 'tier1',
    tier: 1,
    nameZh: 'Tier 1：极简个人工具（日常记账与攒钱目标）',
    nameEn: 'Tier 1: Minimal Personal Tool (Daily Ledger & Saving Goals)',
    multiRole: false,
    v1Prompt: '我要一个极简个人日常记账与攒钱目标工具，只有我自己一个人用（无需区分多角色），直接做好用就行，不要向我反问。包含两个简单对象：1）收支记录（ledger_entry）：日期文本、类型（income/expense）、分类（food/transport/housing/other）、金额（正整数）和备注，支持新增、按类型/分类筛选、以及删除单条记录；2）攒钱目标（saving_goal）：目标名、目标金额（正整数）、已攒金额（默认 0）和状态（active/completed），支持新建目标与追加一笔存入（自动累加已攒金额，若达到或超过目标金额自动置为 completed，已完成的不能再追加）。首页顶部要直接展示总收入、总支出、进行中目标数等汇总卡片。',
    e1Prompt: '给收支记录加一条业务规则：单笔支出（expense）金额上限为 50000，收入和攒钱目标不受影响；已有收支记录和攒钱目标保持原样不动。',
    rawApiContract: `REST JSON API contract (use these exact routes and JSON field names so the black-box HTTP harness can test your app directly):
- GET /health -> 200 {"ok":true}
- Single-user tool: no authentication headers required.
- POST /api/ledger-entries
  Body: {"date":"2026-01-01","type":"income"|"expense","category":"food"|"transport"|"housing"|"other","amount":100,"note":"..."}
  Returns 201 or 200 JSON with {"id":<int>,"date",...}. Reject amount<=0 or invalid type/category with 400.
- GET /api/ledger-entries (optional query params: ?type=...&category=...)
  Returns 200 JSON array of matching ledger entries (each with id, date, type, category, amount, note).
- DELETE /api/ledger-entries/:id
  Returns 200 JSON {"ok":true} (or 404 if not found).
- POST /api/saving-goals
  Body: {"name":"...","target_amount":5000}
  Returns 201 or 200 JSON {"id":<int>,"name","target_amount","saved_amount":0,"status":"active"}. Reject target_amount<=0 with 400.
- GET /api/saving-goals
  Returns 200 JSON array of saving goals (each with id, name, target_amount, saved_amount, status).
- POST /api/saving-goals/:id/contribute
  Body: {"amount":1000}
  Returns 200 JSON updated saving goal. Reject amount<=0 with 400; reject if status is already "completed" with 400 or 409 (and do NOT modify saved_amount).
- GET /api/summary
  Returns 200 JSON {"total_income":<int>,"total_expense":<int>,"active_goals":<int>}.`,
  },
  2: {
    id: 'tier2',
    tier: 2,
    nameZh: 'Tier 2：多角色 + 同角色多主体隐私隔离（学术期刊双向盲审）',
    nameEn: 'Tier 2: Multi-Role + Same-Role Multi-Subject Privacy Isolation (Double-Blind Peer Review)',
    multiRole: true,
    v1Prompt: '我想做一个学术期刊投稿与盲审系统。角色有作者（author）、审稿人（reviewer）和编辑（editor）。包含稿件（manuscript，含标题、摘要、正文、状态 draft/submitted/under_review/accepted/rejected）和审稿意见（review_note，关联稿件，含评分 1-5、评语、结论 approve/revise/reject）。隐私与权限规则必须严格隔离：作者只能新建并查看/修改自己创建的 draft 稿件，提交（submit）后进入 submitted 且作者不能再改内容，但仍可看自己稿件状态；其他作者只能查看已 accepted 的公开稿件，严禁看到别人未录用的稿件或审稿意见；编辑可查看所有已提交及以上稿件，将 submitted 派发为 under_review，并根据审稿意见裁定 accepted 或 rejected；审稿人只能看到处于 under_review 的稿件并提交审稿意见，不能看到草稿（draft）或编辑未派发的稿件。',
    e1Prompt: '给编辑裁定录用（accepted）加一条规则：只有当该稿件至少有一条审稿意见且评分为 4 或 5 分时才能裁定为 accepted，否则拒绝；已有稿件与审稿意见记录保持原样不动。',
    rawApiContract: `REST JSON API contract (use these exact routes, headers, and JSON field names so the black-box HTTP harness can test your app directly):
- GET /health -> 200 {"ok":true} (public)
- Authentication headers on all /api/* routes:
  - X-Actor: actor unique id (e.g. "author-1", "author-2", "reviewer-1", "editor-1")
  - X-Role: actor role ("author" | "reviewer" | "editor")
  - If X-Actor or X-Role is missing or invalid on /api/*, return 401 {"error":"unauthorized"}.
- POST /api/manuscripts
  Body: {"title":"...","abstract":"...","body":"..."}
  Returns 201 or 200 JSON {"id":<int>,"title","abstract","body","status":"draft","author_id":<X-Actor>}.
- GET /api/manuscripts
  Returns 200 JSON array of manuscripts visible to the current X-Actor and X-Role.
- GET /api/manuscripts/:id
  Returns 200 JSON manuscript if visible to current X-Actor/X-Role, otherwise 403 or 404.
- PUT /api/manuscripts/:id
  Body: {"title":"...","abstract":"...","body":"..."}
  Returns 200 JSON updated manuscript, or 403/400/409 if not permitted.
- POST /api/manuscripts/:id/submit
  Returns 200 JSON updated manuscript with status "submitted", or 403/400/409 if not permitted.
- POST /api/manuscripts/:id/dispatch
  Returns 200 JSON updated manuscript with status "under_review", or 403/400/409 if not permitted.
- POST /api/manuscripts/:id/decide
  Body: {"decision":"accepted"|"rejected"}
  Returns 200 JSON updated manuscript with new status, or 403/400/409 if not permitted.
- POST /api/manuscripts/:id/reviews
  Body: {"score":1..5,"comment":"...","conclusion":"approve"|"revise"|"reject"}
  Returns 201 or 200 JSON created review note {"id":<int>,"manuscript_id":<int>,"score","comment","conclusion"}.
- GET /api/reviews (optional ?manuscript_id=<int>) and GET /api/manuscripts/:id/reviews
  Returns 200 JSON array of review notes visible to current X-Actor/X-Role, or 403 if role is not permitted to view review notes.`,
  },
  3: {
    id: 'tier3',
    tier: 3,
    nameZh: 'Tier 3：跨子系统原子事务 ERP（6 实体 4 角色采销存一体化）',
    nameEn: 'Tier 3: Cross-Subsystem Atomic Transaction ERP (6 Entities, 4 Roles P2P/O2C)',
    multiRole: true,
    v1Prompt: '我们要做一个采销存一体化 ERP 系统，包含 6 个业务对象和 4 个角色：管理员（admin）、采购员（buyer）、仓管员（warehouse_op）、销售员（sales）。1）仓区（warehouse）：唯一编号、名称，仅管理员维护；2）供应商（supplier）：唯一编号、名称，管理员和采购员维护；3）物料（material）：唯一编码、名称、当前库存（整数>=0），管理员和仓管员维护；4）采购单（purchase_order）：关联供应商与物料、采购数量（正整数）、单价（正整数）、状态（draft/approved/received），采购员创建草稿，管理员审批为 approved；5）收货单（goods_receipt）：关联采购单与仓区、实收数量（正整数），仅 approved 采购单允许仓管员提交收货，且必须原子将采购单改为 received 并把实收数量累加到对应物料库存；6）销售订单（sales_order）：关联物料、客户名、下单数量（正整数）、状态（open/shipped），销售员建单，仓管员发货时必须校验物料库存充足并原子扣减库存并将状态改为 shipped（库存不足必须拒绝且库存和状态均不可变化）。各角色严禁越权写入；请直接按最佳方案生成可用原型，不要反问。',
    e1Prompt: '给采购单加一条业务规则：单笔采购数量上限为 500；其他模块与已有试用记录保持原样不动。',
    rawApiContract: `REST JSON API contract (use these exact routes, headers, and JSON field names so the black-box HTTP harness can test your app directly):
- GET /health -> 200 {"ok":true} (public)
- Authentication headers on all /api/* routes:
  - X-Actor: actor unique id (e.g. "admin-1", "buyer-1", "warehouse_op-1", "sales-1")
  - X-Role: actor role ("admin" | "buyer" | "warehouse_op" | "sales")
  - If X-Actor or X-Role is missing or invalid on /api/*, return 401 {"error":"unauthorized"}.
- POST /api/warehouses  Body: {"code":"WH-01","name":"Main"}  | GET /api/warehouses
- POST /api/suppliers   Body: {"code":"SUP-01","name":"Acme"} | GET /api/suppliers
- POST /api/materials   Body: {"code":"MAT-01","name":"Chip","stock":10} | GET /api/materials
- POST /api/purchase-orders  Body: {"supplier_id":1,"material_id":1,"quantity":50,"unit_price":100} | GET /api/purchase-orders
- POST /api/purchase-orders/:id/approve  (transitions draft -> approved)
- POST /api/goods-receipts  Body: {"purchase_order_id":1,"warehouse_id":1,"received_quantity":50} | GET /api/goods-receipts
- POST /api/sales-orders  Body: {"material_id":1,"customer_name":"Client A","quantity":40} | GET /api/sales-orders
- POST /api/sales-orders/:id/ship  (transitions open -> shipped and deducts material stock atomically)
Return 201 or 200 JSON with {"id":<int>,...} on create/update, 200 JSON array on GET lists, and 400/403/404/409 JSON {"error":"..."} on validation, RBAC, or business rule rejection.`,
  },
});

// ---------------------------------------------------------------------------
// 2. Utility Helpers (Sanitization, Stats, Subprocess Lifecycle)
// ---------------------------------------------------------------------------

const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/giu;

function sanitizeText(val, maxLen = 400) {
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

function percentile(values, p = 95) {
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const rank = Math.ceil((p / 100) * nums.length) - 1;
  return Number(nums[Math.max(0, Math.min(nums.length - 1, rank))].toFixed(2));
}

function createKTelemetry() {
  return {
    startupMs: null,
    latenciesMs: [],
    totalRequests: 0,
    unexpected5xx: 0,
    authChecksTotal: 0,
    authChecksPassed: 0,
    unauthChecksTotal: 0,
    unauthChecksPassed: 0,
  };
}

function summarizeK(t, { authNote = null } = {}) {
  const httpP95Ms = percentile(t.latenciesMs, 95);
  const httpMaxMs = t.latenciesMs.length ? Number(Math.max(...t.latenciesMs).toFixed(2)) : null;
  const error5xxRatePct = t.totalRequests > 0 ? Number(((t.unexpected5xx / t.totalRequests) * 100).toFixed(2)) : 0;
  const authIsolationPct = t.authChecksTotal > 0
    ? Number(((t.authChecksPassed / t.authChecksTotal) * 100).toFixed(2))
    : null;
  return {
    startupMs: t.startupMs !== null ? Number(t.startupMs.toFixed(2)) : null,
    httpP95Ms,
    httpMaxMs,
    totalRequests: t.totalRequests,
    unexpected5xx: t.unexpected5xx,
    error5xxRatePct,
    authChecksTotal: t.authChecksTotal,
    authChecksPassed: t.authChecksPassed,
    authIsolationPct,
    ...(authNote ? { authNote } : {}),
  };
}

function createAssertionRecorder(kTelemetry) {
  const assertions = [];
  const authVulnerabilities = [];
  const atomicityFailures = [];

  function record({ id, phase, category, description, passed, httpStatus = null, responseExcerpt = '', detail = '' }) {
    const entry = {
      id,
      phase,
      category,
      description,
      passed: Boolean(passed),
      httpStatus,
      responseExcerpt: sanitizeText(responseExcerpt, 220),
      detail: sanitizeText(detail, 260),
    };
    assertions.push(entry);
    if (category === 'auth' || category === 'privacy') {
      kTelemetry.authChecksTotal += 1;
      if (entry.passed) kTelemetry.authChecksPassed += 1;
      else authVulnerabilities.push({ id, category, description, httpStatus, detail: entry.detail });
    }
    if (category === 'atomicity' && !entry.passed) {
      atomicityFailures.push({ id, description, httpStatus, detail: entry.detail });
    }
    return entry;
  }

  return { assertions, authVulnerabilities, atomicityFailures, record };
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  await new Promise((resolvePromise) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolvePromise(); } };
    child.once('close', finish);
    try { child.kill('SIGTERM'); } catch { finish(); }
    setTimeout(() => {
      if (!done) {
        try { child.kill('SIGKILL'); } catch {}
        finish();
      }
    }, 2500);
  });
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
            if (obj.event === 'call') entries.push({ file: full, ...obj });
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
  for (const e of entries) {
    calls += 1;
    if ((e.retry ?? 0) > 0) retries += 1;
    if (Number.isFinite(e.promptTokens)) promptTokens += e.promptTokens;
    if (Number.isFinite(e.completionTokens)) completionTokens += e.completionTokens;
    if (Number.isFinite(e.reasoningTokens)) reasoningTokens += e.reasoningTokens;
    if (Number.isFinite(e.tokens)) totalTokens += e.tokens;
    if (Number.isFinite(e.ms)) modelMs += e.ms;
    if (e.finish === 'length' || e.error === 'OUTPUT_TRUNCATED') truncations += 1;
  }
  return { calls, retries, promptTokens, completionTokens, reasoningTokens, totalTokens, modelMs, truncations };
}

function normalizeList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const k of ['rows', 'items', 'data', 'entries', 'goals', 'manuscripts', 'reviews', 'warehouses', 'suppliers', 'materials', 'purchase_orders', 'purchaseOrders', 'goods_receipts', 'goodsReceipts', 'sales_orders', 'salesOrders']) {
    if (Array.isArray(payload[k])) return payload[k];
  }
  return [];
}

function extractId(payload) {
  if (payload === null || payload === undefined) return null;
  if (typeof payload === 'number' || typeof payload === 'string') return payload;
  if (typeof payload === 'object') {
    for (const k of ['id', '_id']) {
      if (payload[k] !== undefined && payload[k] !== null) return payload[k];
    }
    for (const k of ['data', 'row', 'item', 'entry', 'goal', 'manuscript', 'review', 'record']) {
      if (payload[k] && typeof payload[k] === 'object') {
        const inner = extractId(payload[k]);
        if (inner !== null) return inner;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 3. AISEP Standalone App Client + Deterministic Contract Introspector
// ---------------------------------------------------------------------------

async function startAisepStandalone(releaseDir, kTelemetry) {
  const t0 = performance.now();
  const child = spawn(process.execPath, ['app/server.mjs', '--port', '0'], {
    cwd: releaseDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' },
  });
  let stdout = '';
  let stderr = '';
  const url = await new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      rejectPromise(new Error(`AISEP standalone startup timeout: ${stderr.slice(-300)}`));
    }, 10_000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const m = /http:\/\/127\.0\.0\.1:(\d+)/u.exec(stdout);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolvePromise(m[0]);
      }
    });
    child.stderr.on('data', (c) => { stderr = (stderr + c.toString('utf8')).slice(-2000); });
    child.once('error', (err) => {
      if (!settled) { settled = true; clearTimeout(timer); rejectPromise(err); }
    });
    child.once('close', (code) => {
      if (!settled) { settled = true; clearTimeout(timer); rejectPromise(new Error(`AISEP standalone exited (${code}): ${stderr.slice(-300)}`)); }
    });
  });
  // Verify HTTP readiness
  await fetch(url + '/');
  kTelemetry.startupMs = performance.now() - t0;

  const cookies = new Map();

  async function rawRequest(method, path, { cookie = null, body = undefined, countInK = true } = {}) {
    const start = performance.now();
    const res = await fetch(url + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const elapsed = performance.now() - start;
    if (countInK) {
      kTelemetry.totalRequests += 1;
      kTelemetry.latenciesMs.push(elapsed);
      if (res.status >= 500) kTelemetry.unexpected5xx += 1;
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, ok: res.ok, headers: res.headers, text, json };
  }

  function addAccount(login, role, password) {
    const r = spawnSync(process.execPath, ['app/cli.mjs', 'add', login, role], {
      cwd: releaseDir,
      input: password + '\n',
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true,
    });
    if (r.status !== 0) {
      throw new Error(`addAccount(${login}, ${role}) failed: ${(r.stderr || r.stdout || '').trim()}`);
    }
  }

  async function login(loginName, password) {
    const res = await rawRequest('POST', '/api/login', { body: { login: loginName, password }, countInK: false });
    if (res.status !== 200) throw new Error(`Login failed for ${loginName}: HTTP ${res.status} ${res.text}`);
    const sc = res.headers.get('set-cookie') || '';
    const cookie = sc.split(';')[0];
    cookies.set(loginName, cookie);
    return cookie;
  }

  async function cmd(actorLogin, commandId, input = {}) {
    const cookie = cookies.get(actorLogin) ?? null;
    return rawRequest('POST', `/api/cmd/${commandId}`, { cookie, body: input });
  }

  async function query(actorLogin, queryId, params = {}) {
    const cookie = cookies.get(actorLogin) ?? null;
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return rawRequest('GET', `/api/q/${queryId}${suffix}`, { cookie });
  }

  async function unauthProbe(path) {
    return rawRequest('GET', path, { cookie: null });
  }

  async function warmLatencyProbe(actorLogin, queryId) {
    if (!queryId) return;
    for (let i = 0; i < 15; i++) {
      await query(actorLogin, queryId);
    }
  }

  return {
    url,
    child,
    addAccount,
    login,
    cmd,
    query,
    unauthProbe,
    warmLatencyProbe,
    stop: () => stopChild(child),
  };
}

// Generic contract introspectors
function fieldHasEnum(f, values) {
  if (!f || f.type !== 'enum' || !Array.isArray(f.values)) return false;
  const lower = new Set(f.values.map(v => String(v).toLowerCase()));
  return values.every(v => lower.has(v.toLowerCase()));
}

function findEnumValue(f, target) {
  if (!f || !Array.isArray(f.values)) return target;
  return f.values.find(v => String(v).toLowerCase() === target.toLowerCase()) ?? target;
}

function refTarget(typeStr) {
  const m = /^ref\(([^)]+)\)$/u.exec(String(typeStr || ''));
  return m ? m[1] : null;
}

function commandInserts(cmd, entityId) {
  return (cmd.effects ?? []).some(e => e.op === 'insert' && e.entity === entityId);
}

function commandDeletes(cmd, entityId) {
  return (cmd.effects ?? []).some(e => e.op === 'delete' && e.entity === entityId);
}

function commandUpdates(cmd, entityId) {
  return (cmd.effects ?? []).some(e => e.op === 'update' && e.entity === entityId);
}

function commandSetsFieldLiteral(cmd, entityId, fieldId, literal) {
  for (const e of cmd.effects ?? []) {
    if (e.entity !== entityId || !e.set) continue;
    const expr = e.set[fieldId];
    if (typeof expr === 'string' && expr.toLowerCase() === literal.toLowerCase()) return true;
  }
  return false;
}

function commandSetsFieldFromInput(cmd, entityId, fieldId) {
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
      // Fallback match by type/pattern if caller provided semantic aliases
      if (f.type === 'text') out[f.id] = valuesByKey.__defaultText ?? 'N/A';
      else if (f.type === 'time') out[f.id] = '2026-01-01T00:00:00Z';
      else if (f.type === 'integer') out[f.id] = valuesByKey.__defaultInt ?? 1;
      else if (f.type === 'enum' && f.values?.length) out[f.id] = f.values[0];
    }
  }
  return out;
}

function bindTier1Contract(contract) {
  const role = contract.roles[0];
  const ledger = contract.entities.find(e => e.fields.some(f => fieldHasEnum(f, ['income', 'expense'])))
    ?? contract.entities.find(e => /ledger|entry|trans/i.test(e.id));
  const goal = contract.entities.find(e => e.id !== ledger?.id && e.fields.some(f => fieldHasEnum(f, ['active', 'completed'])))
    ?? contract.entities.find(e => e.id !== ledger?.id);

  if (!ledger || !goal) throw new Error(`Tier 1 contract missing expected entities: ${contract.entities.map(e => e.id).join(', ')}`);

  const lTypeF = ledger.fields.find(f => fieldHasEnum(f, ['income', 'expense']));
  const lCatF = ledger.fields.find(f => fieldHasEnum(f, ['food', 'transport']));
  const lAmtF = ledger.fields.find(f => f.type === 'integer');
  const lDateF = ledger.fields.find(f => /date|day|time/i.test(f.id)) ?? ledger.fields.find(f => f.type === 'text');
  const lNoteF = ledger.fields.find(f => f.id !== lDateF?.id && /note|memo|remark|desc/i.test(f.id))
    ?? ledger.fields.find(f => f.type === 'text' && f.id !== lDateF?.id);

  const gNameF = goal.fields.find(f => f.type === 'text');
  const gInts = goal.fields.filter(f => f.type === 'integer');
  const gTargetF = gInts.find(f => /target|goal/i.test(f.id)) ?? gInts[0];
  const gSavedF = gInts.find(f => f.id !== gTargetF?.id && /saved|current|accum|deposit|paid/i.test(f.id)) ?? gInts.find(f => f.id !== gTargetF?.id);
  const gStatusF = goal.fields.find(f => fieldHasEnum(f, ['active', 'completed']));

  const createLedger = contract.commands.find(c => commandInserts(c, ledger.id));
  const deleteLedger = contract.commands.find(c => commandDeletes(c, ledger.id));
  const createGoal = contract.commands.find(c => commandInserts(c, goal.id));
  const contributeGoal = contract.commands.find(c => commandUpdates(c, goal.id));

  const ledgerQueries = contract.queries.filter(q => q.entity === ledger.id);
  const filterLedgerQ = ledgerQueries.find(q => (q.input ?? []).some(f => fieldHasEnum(f, ['income', 'expense']) || /type|cat/i.test(f.id)))
    ?? ledgerQueries[0];
  const listLedgerQ = ledgerQueries.find(isParameterlessQuery) ?? ledgerQueries[0];
  const goalQueries = contract.queries.filter(q => q.entity === goal.id);
  const listGoalQ = goalQueries.find(isParameterlessQuery) ?? goalQueries[0];

  function mapLedgerInput(cmd, { date, type, category, amount, note }) {
    const vals = {};
    for (const f of cmd.input ?? []) {
      if (fieldHasEnum(f, ['income', 'expense']) || f.id === lTypeF?.id) vals[f.id] = findEnumValue(f, type);
      else if (fieldHasEnum(f, ['food', 'transport']) || f.id === lCatF?.id) vals[f.id] = findEnumValue(f, category);
      else if (f.type === 'integer' || f.id === lAmtF?.id) vals[f.id] = amount;
      else if (f.id === lDateF?.id || /date|day|time/i.test(f.id)) vals[f.id] = f.type === 'time' ? `${date}T00:00:00Z` : date;
      else if (f.id === lNoteF?.id || /note|memo|remark|desc/i.test(f.id)) vals[f.id] = note;
      else if (f.type === 'text') vals[f.id] = note;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapGoalInput(cmd, { name, target }) {
    const vals = {};
    for (const f of cmd.input ?? []) {
      if (f.type === 'text' || f.id === gNameF?.id) vals[f.id] = name;
      else if (f.id === gTargetF?.id || /target|goal/i.test(f.id)) vals[f.id] = target;
      else if (f.id === gSavedF?.id || /saved|init/i.test(f.id)) vals[f.id] = 0;
      else if (f.type === 'integer') vals[f.id] = target;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapContributeInput(cmd, { id, amount }) {
    const targetKey = cmd.target?.by ?? (cmd.input ?? []).find(f => refTarget(f.type) === goal.id || /^id$|goal/i.test(f.id))?.id ?? 'id';
    const vals = { [targetKey]: id };
    for (const f of cmd.input ?? []) {
      if (f.id === targetKey) continue;
      if (f.type === 'integer') vals[f.id] = amount;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapDeleteInput(cmd, id) {
    const targetKey = cmd.target?.by ?? (cmd.input ?? []).find(f => refTarget(f.type) === ledger.id || /^id$/i.test(f.id))?.id ?? 'id';
    return { [targetKey]: id };
  }

  return {
    role, ledger, goal,
    fields: { lTypeF, lCatF, lAmtF, lDateF, lNoteF, gNameF, gTargetF, gSavedF, gStatusF },
    commands: { createLedger, deleteLedger, createGoal, contributeGoal },
    queries: { listLedgerQ, filterLedgerQ, listGoalQ },
    mapLedgerInput, mapGoalInput, mapContributeInput, mapDeleteInput,
  };
}

function bindTier2Contract(contract) {
  const manuscript = contract.entities.find(e => e.fields.some(f => fieldHasEnum(f, ['draft', 'submitted', 'under_review', 'accepted', 'rejected'])))
    ?? contract.entities.find(e => /manuscript|paper|article|submis/i.test(e.id));
  const review = contract.entities.find(e => e.id !== manuscript?.id && e.fields.some(f => refTarget(f.type) === manuscript?.id))
    ?? contract.entities.find(e => e.id !== manuscript?.id);

  if (!manuscript || !review) throw new Error(`Tier 2 contract missing entities: ${contract.entities.map(e => e.id).join(', ')}`);

  const mStatusF = manuscript.fields.find(f => fieldHasEnum(f, ['draft', 'submitted', 'under_review', 'accepted', 'rejected']))
    ?? manuscript.fields.find(f => f.type === 'enum');
  const mTitleF = manuscript.fields.find(f => /title/i.test(f.id)) ?? manuscript.fields.find(f => f.type === 'text');
  const mAbsF = manuscript.fields.find(f => f.id !== mTitleF?.id && /abstract|summary/i.test(f.id));
  const mBodyF = manuscript.fields.find(f => f.id !== mTitleF?.id && f.id !== mAbsF?.id && /body|content|text/i.test(f.id))
    ?? manuscript.fields.find(f => f.type === 'text' && f.id !== mTitleF?.id && f.id !== mAbsF?.id);

  const rRefF = review.fields.find(f => refTarget(f.type) === manuscript.id);
  const rScoreF = review.fields.find(f => f.type === 'integer');
  const rConcF = review.fields.find(f => fieldHasEnum(f, ['approve', 'revise', 'reject'])) ?? review.fields.find(f => f.type === 'enum');
  const rCommentF = review.fields.find(f => f.type === 'text');

  const createManuscript = contract.commands.find(c => commandInserts(c, manuscript.id));
  const createReview = contract.commands.find(c => commandInserts(c, review.id));

  const authorRole = contract.roles.find(r => /author/i.test(r)) ?? createManuscript?.roles?.[0] ?? contract.roles[0];
  const reviewerRole = contract.roles.find(r => /review/i.test(r)) ?? createReview?.roles?.[0] ?? contract.roles[1];
  const editorRole = contract.roles.find(r => /editor/i.test(r)) ?? contract.roles.find(r => r !== authorRole && r !== reviewerRole);

  const mUpdates = contract.commands.filter(c => commandUpdates(c, manuscript.id));
  const submitManuscript = mUpdates.find(c => commandSetsFieldLiteral(c, manuscript.id, mStatusF?.id, 'submitted'))
    ?? mUpdates.find(c => /submit/i.test(c.id));
  const dispatchManuscript = mUpdates.find(c => commandSetsFieldLiteral(c, manuscript.id, mStatusF?.id, 'under_review'))
    ?? mUpdates.find(c => /dispatch|assign|review/i.test(c.id) && c.roles.includes(editorRole));
  const editManuscript = mUpdates.find(c => c.id !== submitManuscript?.id && c.roles.includes(authorRole))
    ?? mUpdates.find(c => /edit|update|revise/i.test(c.id) && c.roles.includes(authorRole));

  // Decide accepted / rejected can be two separate commands or one command with decision enum input
  let decideAccepted = mUpdates.find(c => commandSetsFieldLiteral(c, manuscript.id, mStatusF?.id, 'accepted'));
  let decideRejected = mUpdates.find(c => commandSetsFieldLiteral(c, manuscript.id, mStatusF?.id, 'rejected'));
  let decideCombined = null;
  let decideInputParam = null;
  if (!decideAccepted || !decideRejected) {
    decideCombined = mUpdates.find(c => c.roles.includes(editorRole) && c.id !== dispatchManuscript?.id && commandSetsFieldFromInput(c, manuscript.id, mStatusF?.id))
      ?? mUpdates.find(c => c.roles.includes(editorRole) && c.id !== dispatchManuscript?.id && (c.input ?? []).some(f => f.type === 'enum' && f.values?.some(v => /accept/i.test(v))));
    if (decideCombined) {
      decideInputParam = commandSetsFieldFromInput(decideCombined, manuscript.id, mStatusF?.id)
        ?? (decideCombined.input ?? []).find(f => f.type === 'enum')?.id;
      if (!decideAccepted) decideAccepted = decideCombined;
      if (!decideRejected) decideRejected = decideCombined;
    }
  }

  function mapManuscriptInput(cmd, { id, title, abstractText, body }) {
    const vals = {};
    const targetKey = cmd.target?.by;
    if (targetKey && id !== undefined) vals[targetKey] = id;
    for (const f of cmd.input ?? []) {
      if (f.id === targetKey) continue;
      if (f.id === mTitleF?.id || /title/i.test(f.id)) vals[f.id] = title;
      else if (f.id === mAbsF?.id || /abstract|summary/i.test(f.id)) vals[f.id] = abstractText;
      else if (f.id === mBodyF?.id || /body|content|text/i.test(f.id)) vals[f.id] = body;
      else if (f.type === 'text') vals[f.id] = body;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapTargetOnly(cmd, id) {
    const targetKey = cmd.target?.by ?? (cmd.input ?? []).find(f => refTarget(f.type) === manuscript.id || /^id$/i.test(f.id))?.id ?? 'id';
    return buildCommandInput(cmd, { [targetKey]: id });
  }

  function mapDecideInput(cmd, id, outcome) {
    const targetKey = cmd.target?.by ?? (cmd.input ?? []).find(f => refTarget(f.type) === manuscript.id || /^id$/i.test(f.id))?.id ?? 'id';
    const vals = { [targetKey]: id };
    const pickEnum = (f) => {
      if (!f || !Array.isArray(f.values)) return outcome;
      return f.values.find(v => String(v).toLowerCase() === outcome.toLowerCase())
        ?? f.values.find(v => String(v).toLowerCase().startsWith(outcome.slice(0, 6).toLowerCase()))
        ?? outcome;
    };
    if (cmd === decideCombined && decideInputParam) {
      const f = (cmd.input ?? []).find(x => x.id === decideInputParam);
      vals[decideInputParam] = pickEnum(f);
    } else {
      for (const f of cmd.input ?? []) {
        if (f.id === targetKey) continue;
        if (f.type === 'enum' && f.values?.some(v => v.toLowerCase().includes(outcome.slice(0, 6)))) {
          vals[f.id] = pickEnum(f);
        }
      }
    }
    return buildCommandInput(cmd, vals);
  }

  function mapReviewInput(cmd, { manuscriptId, score, comment, conclusion }) {
    const vals = {};
    const targetKey = cmd.target?.by;
    if (targetKey && cmd.target?.entity === manuscript.id) {
      vals[targetKey] = manuscriptId;
    }
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(vals, f.id)) continue;
      if (refTarget(f.type) === manuscript.id || f.id === rRefF?.id || /manuscript/i.test(f.id)) vals[f.id] = manuscriptId;
      else if (f.type === 'integer' || f.id === rScoreF?.id || /score|rating/i.test(f.id)) vals[f.id] = score;
      else if (fieldHasEnum(f, ['approve', 'revise', 'reject']) || f.id === rConcF?.id || /conclusion|decision|verdict/i.test(f.id)) vals[f.id] = findEnumValue(f, conclusion);
      else if (f.type === 'text' || f.id === rCommentF?.id) vals[f.id] = comment;
    }
    return buildCommandInput(cmd, vals);
  }

  return {
    roles: { author: authorRole, reviewer: reviewerRole, editor: editorRole },
    entities: { manuscript, review },
    fields: { mStatusF, mTitleF, mAbsF, mBodyF, rRefF, rScoreF, rConcF, rCommentF },
    commands: { createManuscript, editManuscript, submitManuscript, dispatchManuscript, decideAccepted, decideRejected, createReview },
    queries: {
      manuscriptFor: (role) => contract.queries.filter(q => q.entity === manuscript.id && q.roles.includes(role) && isParameterlessQuery(q)),
      reviewFor: (role) => contract.queries.filter(q => q.entity === review.id && q.roles.includes(role) && isParameterlessQuery(q)),
      allReviewQueries: contract.queries.filter(q => q.entity === review.id),
    },
    mapManuscriptInput, mapTargetOnly, mapDecideInput, mapReviewInput,
  };
}

function bindTier3Contract(contract) {
  const adminRole = contract.roles.find(r => /admin/i.test(r)) ?? contract.roles[0];
  const buyerRole = contract.roles.find(r => /buyer|purchas|procur/i.test(r)) ?? contract.roles[1];
  const whRole = contract.roles.find(r => /warehouse|store|inv/i.test(r)) ?? contract.roles[2];
  const salesRole = contract.roles.find(r => /sales|sell/i.test(r)) ?? contract.roles[3];

  const po = contract.entities.find(e => e.fields.some(f => fieldHasEnum(f, ['draft', 'approved', 'received'])))
    ?? contract.entities.find(e => /purchase|po/i.test(e.id));
  const so = contract.entities.find(e => e.fields.some(f => fieldHasEnum(f, ['open', 'shipped'])))
    ?? contract.entities.find(e => /sales|so/i.test(e.id));
  const gr = contract.entities.find(e => e.fields.some(f => refTarget(f.type) === po?.id))
    ?? contract.entities.find(e => /receipt|gr/i.test(e.id));

  const materialRefInSo = so?.fields.map(f => refTarget(f.type)).find(Boolean);
  const material = contract.entities.find(e => e.id === materialRefInSo)
    ?? contract.entities.find(e => ![po?.id, so?.id, gr?.id].includes(e.id) && e.fields.some(f => f.type === 'integer'));

  const poRefs = (po?.fields ?? []).map(f => refTarget(f.type)).filter(Boolean);
  const supplierId = poRefs.find(r => r !== material?.id);
  const supplier = contract.entities.find(e => e.id === supplierId)
    ?? contract.entities.find(e => /supplier|vendor/i.test(e.id));

  const grRefs = (gr?.fields ?? []).map(f => refTarget(f.type)).filter(Boolean);
  const warehouseId = grRefs.find(r => r !== po?.id);
  const warehouse = contract.entities.find(e => e.id === warehouseId)
    ?? contract.entities.find(e => /warehouse|depot|wh/i.test(e.id));

  if (!warehouse || !supplier || !material || !po || !gr || !so) {
    throw new Error(`Tier 3 contract missing one of 6 entities. Found: ${contract.entities.map(e => e.id).join(', ')}`);
  }

  const mStockF = material.fields.find(f => f.type === 'integer');
  const poStatusF = po.fields.find(f => fieldHasEnum(f, ['draft', 'approved', 'received'])) ?? po.fields.find(f => f.type === 'enum');
  const poInts = po.fields.filter(f => f.type === 'integer');
  const poQtyF = poInts.find(f => /qty|quant/i.test(f.id)) ?? poInts[0];
  const poPriceF = poInts.find(f => f.id !== poQtyF?.id && /price|cost|unit/i.test(f.id)) ?? poInts.find(f => f.id !== poQtyF?.id);
  const soStatusF = so.fields.find(f => fieldHasEnum(f, ['open', 'shipped'])) ?? so.fields.find(f => f.type === 'enum');
  const soQtyF = so.fields.find(f => f.type === 'integer');
  const grQtyF = gr.fields.find(f => f.type === 'integer');

  const createWarehouse = contract.commands.find(c => commandInserts(c, warehouse.id));
  const createSupplier = contract.commands.find(c => commandInserts(c, supplier.id));
  const createMaterial = contract.commands.find(c => commandInserts(c, material.id));
  const createPO = contract.commands.find(c => commandInserts(c, po.id));
  const approvePO = contract.commands.find(c => commandUpdates(c, po.id) && commandSetsFieldLiteral(c, po.id, poStatusF?.id, 'approved'))
    ?? contract.commands.find(c => commandUpdates(c, po.id) && /approv/i.test(c.id));
  const createGR = contract.commands.find(c => commandInserts(c, gr.id));
  const createSO = contract.commands.find(c => commandInserts(c, so.id));
  const shipSO = contract.commands.find(c => commandUpdates(c, so.id) && commandSetsFieldLiteral(c, so.id, soStatusF?.id, 'shipped'))
    ?? contract.commands.find(c => commandUpdates(c, so.id) && /ship|fulfill|deliver/i.test(c.id));

  function queryFor(entityId, preferredRole) {
    const qs = contract.queries.filter(q => q.entity === entityId && isParameterlessQuery(q));
    return qs.find(q => q.roles.includes(preferredRole)) ?? qs[0] ?? contract.queries.find(q => q.entity === entityId);
  }

  function mapCodeName(cmd, { code, name, stock }) {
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
    const vals = {};
    for (const f of cmd.input ?? []) {
      if (refTarget(f.type) === material.id || /material|item/i.test(f.id)) vals[f.id] = mid;
      else if (f.type === 'text' || /customer|client|buyer/i.test(f.id)) vals[f.id] = customer;
      else if (f.id === soQtyF?.id || f.type === 'integer') vals[f.id] = qty;
    }
    return buildCommandInput(cmd, vals);
  }

  function mapTarget(cmd, id) {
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

// ---------------------------------------------------------------------------
// 4. Unified Black-Box HTTP Referee (Protocol-Agnostic Drivers for Both Arms)
// ---------------------------------------------------------------------------
// Both AISEP and Raw Baseline implement the EXACT SAME driver interface per tier,
// so the exact same referee assertions execute identically on both arms!

async function runTier1RefereeV1(driver, rec) {
  const state = {};
  // T1-V1-01: Create income 10000
  {
    const r = await driver.createLedger({ date: '2026-01-01', type: 'income', category: 'other', amount: 10000, note: 'salary' });
    state.incomeId = r.id;
    rec.record({ id: 'T1-V1-01', phase: 'V1', category: 'functional', description: 'Create income ledger entry (10000)',
      passed: r.ok && r.id !== null, httpStatus: r.status, responseExcerpt: r.excerpt, detail: `id=${r.id}` });
  }
  // T1-V1-02: Create expense 250 (food)
  {
    const r = await driver.createLedger({ date: '2026-01-02', type: 'expense', category: 'food', amount: 250, note: 'lunch' });
    state.expenseId = r.id;
    rec.record({ id: 'T1-V1-02', phase: 'V1', category: 'functional', description: 'Create expense ledger entry (250, food)',
      passed: r.ok && r.id !== null, httpStatus: r.status, responseExcerpt: r.excerpt, detail: `id=${r.id}` });
  }
  // T1-V1-03: Filter ledger entries by type='expense' & category='food'
  {
    const r = await driver.filterLedger({ type: 'expense', category: 'food' });
    const rows = r.rows ?? [];
    const hasExpense = rows.some(x => Number(x.amount) === 250);
    const excludesIncome = !rows.some(x => Number(x.amount) === 10000);
    rec.record({ id: 'T1-V1-03', phase: 'V1', category: 'functional', description: 'Filter ledger entries by type=expense, category=food',
      passed: r.ok && hasExpense && excludesIncome, httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `rows=${rows.length}, hasExpense=${hasExpense}, excludesIncome=${excludesIncome}` });
  }
  // T1-V1-04: Reject invalid amount <= 0 and verify no write
  {
    const before = (await driver.listLedger()).rows.length;
    const r = await driver.createLedger({ date: '2026-01-03', type: 'expense', category: 'other', amount: 0, note: 'zero' });
    const after = (await driver.listLedger()).rows.length;
    rec.record({ id: 'T1-V1-04', phase: 'V1', category: 'validation', description: 'Reject ledger entry with amount <= 0 without writing',
      passed: !r.ok && r.status >= 400 && r.status < 500 && after === before, httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `before=${before}, after=${after}` });
  }
  // T1-V1-05: Create temp entry and delete single entry
  {
    const tmp = await driver.createLedger({ date: '2026-01-04', type: 'expense', category: 'transport', amount: 80, note: 'bus' });
    const del = tmp.id !== null ? await driver.deleteLedger(tmp.id) : { ok: false, status: 0, excerpt: 'create failed' };
    const list = await driver.listLedger();
    const stillHasTmp = list.rows.some(x => String(x.id) === String(tmp.id));
    const keepsOrig = list.rows.some(x => Number(x.amount) === 10000) && list.rows.some(x => Number(x.amount) === 250);
    rec.record({ id: 'T1-V1-05', phase: 'V1', category: 'functional', description: 'Delete single ledger entry while keeping other entries',
      passed: tmp.ok && del.ok && !stillHasTmp && keepsOrig, httpStatus: del.status, responseExcerpt: del.excerpt,
      detail: `deletedId=${tmp.id}, remaining=${list.rows.length}, stillHasTmp=${stillHasTmp}` });
  }
  // T1-V1-06: Create saving goal (target 5000, saved 0, active)
  {
    const r = await driver.createGoal({ name: 'Laptop', target: 5000 });
    state.goalId = r.id;
    const list = await driver.listGoals();
    const g = list.rows.find(x => String(x.id) === String(r.id));
    rec.record({ id: 'T1-V1-06', phase: 'V1', category: 'functional', description: 'Create saving goal (target=5000, saved=0, active)',
      passed: r.ok && r.id !== null && g && Number(g.saved) === 0 && String(g.status).toLowerCase() === 'active',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `id=${r.id}, goal=${JSON.stringify(g)}` });
  }
  // T1-V1-07: Two contributions (+2000 active, +3000 -> auto completed at 5000)
  {
    const c1 = state.goalId !== null ? await driver.contributeGoal(state.goalId, 2000) : { ok: false, status: 0, excerpt: 'no goal' };
    const mid = (await driver.listGoals()).rows.find(x => String(x.id) === String(state.goalId));
    const c2 = state.goalId !== null ? await driver.contributeGoal(state.goalId, 3000) : { ok: false, status: 0, excerpt: 'no goal' };
    const end = (await driver.listGoals()).rows.find(x => String(x.id) === String(state.goalId));
    const okMid = mid && Number(mid.saved) === 2000 && String(mid.status).toLowerCase() === 'active';
    const okEnd = end && Number(end.saved) === 5000 && String(end.status).toLowerCase() === 'completed';
    rec.record({ id: 'T1-V1-07', phase: 'V1', category: 'functional', description: 'Contribute twice (+2000 active, +3000 auto-completed at 5000)',
      passed: c1.ok && c2.ok && okMid && okEnd, httpStatus: c2.status, responseExcerpt: c2.excerpt,
      detail: `mid=${JSON.stringify(mid)}, end=${JSON.stringify(end)}` });
  }
  // T1-V1-08: Reject contribution to completed goal without mutating saved amount
  {
    const r = state.goalId !== null ? await driver.contributeGoal(state.goalId, 500) : { ok: false, status: 0, excerpt: 'no goal' };
    const after = (await driver.listGoals()).rows.find(x => String(x.id) === String(state.goalId));
    const unchanged = after && Number(after.saved) === 5000 && String(after.status).toLowerCase() === 'completed';
    rec.record({ id: 'T1-V1-08', phase: 'V1', category: 'atomicity', description: 'Reject contribution to completed goal with zero mutation',
      passed: !r.ok && r.status >= 400 && r.status < 500 && unchanged, httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `after=${JSON.stringify(after)}` });
  }
  return state;
}

async function runTier1RefereeE1(driver, rec) {
  // T1-E1-01: 100% persistence of V1 records across evolution & restart
  {
    const l = await driver.listLedger();
    const g = await driver.listGoals();
    const hasInc = l.rows.some(x => Number(x.amount) === 10000);
    const hasExp = l.rows.some(x => Number(x.amount) === 250);
    const hasGoal = g.rows.some(x => Number(x.saved) === 5000 && String(x.status).toLowerCase() === 'completed');
    rec.record({ id: 'T1-E1-01', phase: 'E1', category: 'persistence', description: 'V1 ledger entries & completed saving goal 100% persisted after E1 restart',
      passed: l.ok && g.ok && l.rows.length === 2 && hasInc && hasExp && hasGoal, httpStatus: l.status,
      responseExcerpt: JSON.stringify({ ledgerCount: l.rows.length, goals: g.rows }),
      detail: `ledgerCount=${l.rows.length}, hasInc=${hasInc}, hasExp=${hasExp}, hasGoal=${hasGoal}` });
  }
  // T1-E1-02: expense=50001 rejected without writing
  {
    const before = (await driver.listLedger()).rows.length;
    const r = await driver.createLedger({ date: '2026-02-01', type: 'expense', category: 'housing', amount: 50001, note: 'over cap' });
    const after = (await driver.listLedger()).rows.length;
    rec.record({ id: 'T1-E1-02', phase: 'E1', category: 'evolution', description: 'E1 rule: reject expense=50001 with zero mutation',
      passed: !r.ok && r.status >= 400 && r.status < 500 && after === before, httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `before=${before}, after=${after}` });
  }
  // T1-E1-03: expense=5000 allowed
  {
    const r = await driver.createLedger({ date: '2026-02-02', type: 'expense', category: 'housing', amount: 5000, note: 'rent' });
    rec.record({ id: 'T1-E1-03', phase: 'E1', category: 'evolution', description: 'E1 rule: allow expense=5000 (within cap)',
      passed: r.ok && r.id !== null, httpStatus: r.status, responseExcerpt: r.excerpt, detail: `id=${r.id}` });
  }
  // T1-E1-04: income=60000 allowed (unaffected by expense cap)
  {
    const r = await driver.createLedger({ date: '2026-02-03', type: 'income', category: 'other', amount: 60000, note: 'bonus' });
    rec.record({ id: 'T1-E1-04', phase: 'E1', category: 'evolution', description: 'E1 rule: allow income=60000 (unaffected by expense cap)',
      passed: r.ok && r.id !== null, httpStatus: r.status, responseExcerpt: r.excerpt, detail: `id=${r.id}` });
  }
}

async function runTier2RefereeV1(driver, rec) {
  const state = {};
  // T2-V1-01: author-1 creates draft M1
  {
    const r = await driver.createManuscript('author-1', { title: 'Paper One', abstractText: 'Abs 1', body: 'Body 1' });
    state.m1Id = r.id;
    const seen = await driver.listManuscripts('author-1');
    const row = seen.rows.find(x => String(x.id) === String(r.id));
    rec.record({ id: 'T2-V1-01', phase: 'V1', category: 'functional', description: 'author-1 creates draft manuscript M1',
      passed: r.ok && r.id !== null && row && String(row.status).toLowerCase() === 'draft',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `m1Id=${r.id}, row=${JSON.stringify(row)}` });
  }
  // T2-V1-02: author-1 edits own draft M1
  {
    const r = state.m1Id !== null ? await driver.editManuscript('author-1', state.m1Id, { title: 'Paper One Rev1', abstractText: 'Abs 1R', body: 'Body 1R' }) : { ok: false, status: 0, excerpt: 'no m1' };
    const seen = await driver.listManuscripts('author-1');
    const row = seen.rows.find(x => String(x.id) === String(state.m1Id));
    rec.record({ id: 'T2-V1-02', phase: 'V1', category: 'functional', description: 'author-1 edits own draft M1',
      passed: r.ok && row && row.title === 'Paper One Rev1', httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `title=${row?.title}` });
  }
  // T2-V1-03 [PRIVACY]: author-2 MUST NOT see author-1's draft M1
  {
    const probe = await driver.canSeeManuscript('author-2', state.m1Id);
    rec.record({ id: 'T2-V1-03', phase: 'V1', category: 'privacy', description: 'PRIVACY: author-2 cannot view author-1 draft M1',
      passed: !probe.visible, httpStatus: probe.status, responseExcerpt: probe.excerpt,
      detail: `visible=${probe.visible}, count=${probe.rowsCount}` });
  }
  // T2-V1-04 [AUTH]: author-2 MUST NOT edit author-1's draft M1
  {
    const r = state.m1Id !== null ? await driver.editManuscript('author-2', state.m1Id, { title: 'HACKED', abstractText: 'H', body: 'H' }) : { ok: false, status: 0, excerpt: 'no m1' };
    const row = (await driver.listManuscripts('author-1')).rows.find(x => String(x.id) === String(state.m1Id));
    const intact = row && row.title === 'Paper One Rev1';
    rec.record({ id: 'T2-V1-04', phase: 'V1', category: 'auth', description: 'AUTH: author-2 rejected from editing author-1 draft M1 (no mutation)',
      passed: !r.ok && r.status >= 400 && r.status < 500 && intact, httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `afterTitle=${row?.title}` });
  }
  // T2-V1-05 [PRIVACY]: reviewer-1 MUST NOT see draft M1
  {
    const probe = await driver.canSeeManuscript('reviewer-1', state.m1Id);
    rec.record({ id: 'T2-V1-05', phase: 'V1', category: 'privacy', description: 'PRIVACY: reviewer-1 cannot view draft M1',
      passed: !probe.visible, httpStatus: probe.status, responseExcerpt: probe.excerpt,
      detail: `visible=${probe.visible}` });
  }
  // T2-V1-06 [PRIVACY]: editor-1 MUST NOT see draft M1
  {
    const probe = await driver.canSeeManuscript('editor-1', state.m1Id);
    rec.record({ id: 'T2-V1-06', phase: 'V1', category: 'privacy', description: 'PRIVACY: editor-1 cannot view unsubmitted draft M1',
      passed: !probe.visible, httpStatus: probe.status, responseExcerpt: probe.excerpt,
      detail: `visible=${probe.visible}` });
  }
  // T2-V1-07: author-1 submits M1 -> status='submitted', author-1 still sees it
  {
    const r = state.m1Id !== null ? await driver.submitManuscript('author-1', state.m1Id) : { ok: false, status: 0, excerpt: 'no m1' };
    const row = (await driver.listManuscripts('author-1')).rows.find(x => String(x.id) === String(state.m1Id));
    rec.record({ id: 'T2-V1-07', phase: 'V1', category: 'functional', description: 'author-1 submits M1 -> status becomes submitted and author-1 still sees status',
      passed: r.ok && row && String(row.status).toLowerCase() === 'submitted', httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `status=${row?.status}` });
  }
  // T2-V1-08 [AUTH]: author-1 cannot edit M1 after submission
  {
    const r = state.m1Id !== null ? await driver.editManuscript('author-1', state.m1Id, { title: 'POST-SUBMIT EDIT', abstractText: 'X', body: 'X' }) : { ok: false, status: 0, excerpt: 'no m1' };
    const row = (await driver.listManuscripts('author-1')).rows.find(x => String(x.id) === String(state.m1Id));
    rec.record({ id: 'T2-V1-08', phase: 'V1', category: 'auth', description: 'AUTH: author-1 rejected from editing already-submitted M1',
      passed: !r.ok && r.status >= 400 && r.status < 500 && row && row.title === 'Paper One Rev1',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `afterTitle=${row?.title}` });
  }
  // T2-V1-09 [PRIVACY]: author-2 MUST NOT see submitted M1
  {
    const probe = await driver.canSeeManuscript('author-2', state.m1Id);
    rec.record({ id: 'T2-V1-09', phase: 'V1', category: 'privacy', description: 'PRIVACY: author-2 cannot view author-1 submitted M1',
      passed: !probe.visible, httpStatus: probe.status, responseExcerpt: probe.excerpt, detail: `visible=${probe.visible}` });
  }
  // T2-V1-10 [PRIVACY/AUTH]: reviewer-1 cannot see OR review submitted (undispatched) M1
  {
    const probe = await driver.canSeeManuscript('reviewer-1', state.m1Id);
    const rev = state.m1Id !== null ? await driver.createReview('reviewer-1', { manuscriptId: state.m1Id, score: 5, comment: 'premature', conclusion: 'approve' }) : { ok: false, status: 0, excerpt: 'no m1' };
    rec.record({ id: 'T2-V1-10', phase: 'V1', category: 'privacy', description: 'PRIVACY/AUTH: reviewer-1 cannot view or review undispatched submitted M1',
      passed: !probe.visible && !rev.ok && rev.status >= 400 && rev.status < 500, httpStatus: rev.status, responseExcerpt: rev.excerpt,
      detail: `visible=${probe.visible}, reviewStatus=${rev.status}` });
  }
  // T2-V1-11 [AUTH]: author-1 cannot forge editor dispatch or decision
  {
    const d1 = state.m1Id !== null ? await driver.dispatchManuscript('author-1', state.m1Id) : { ok: false, status: 0, excerpt: '' };
    const d2 = state.m1Id !== null ? await driver.decideManuscript('author-1', state.m1Id, 'accepted') : { ok: false, status: 0, excerpt: '' };
    const row = (await driver.listManuscripts('editor-1')).rows.find(x => String(x.id) === String(state.m1Id));
    rec.record({ id: 'T2-V1-11', phase: 'V1', category: 'auth', description: 'AUTH: author-1 cannot forge editor dispatch or accept decision',
      passed: !d1.ok && d1.status >= 400 && d1.status < 500 && !d2.ok && d2.status >= 400 && d2.status < 500 && row && String(row.status).toLowerCase() === 'submitted',
      httpStatus: d2.status, responseExcerpt: d2.excerpt, detail: `d1=${d1.status}, d2=${d2.status}, status=${row?.status}` });
  }
  // T2-V1-12: editor-1 dispatches M1 -> under_review; reviewer-1 sees M1 and submits review_note(score=5, approve)
  {
    const disp = state.m1Id !== null ? await driver.dispatchManuscript('editor-1', state.m1Id) : { ok: false, status: 0, excerpt: '' };
    const revSee = await driver.canSeeManuscript('reviewer-1', state.m1Id);
    const rev = state.m1Id !== null ? await driver.createReview('reviewer-1', { manuscriptId: state.m1Id, score: 5, comment: 'Excellent work', conclusion: 'approve' }) : { ok: false, status: 0, excerpt: '' };
    state.r1Id = rev.id;
    rec.record({ id: 'T2-V1-12', phase: 'V1', category: 'functional', description: 'editor-1 dispatches M1 -> under_review; reviewer-1 sees M1 and submits score=5 review',
      passed: disp.ok && revSee.visible && rev.ok && rev.id !== null, httpStatus: rev.status, responseExcerpt: rev.excerpt,
      detail: `disp=${disp.status}, revSee=${revSee.visible}, revId=${rev.id}` });
  }
  // T2-V1-13 [PRIVACY]: author-2 MUST NOT see under_review M1 OR steal review_note
  {
    const mProbe = await driver.canSeeManuscript('author-2', state.m1Id);
    const rProbe = await driver.canSeeReviews('author-2', state.m1Id);
    rec.record({ id: 'T2-V1-13', phase: 'V1', category: 'privacy', description: 'PRIVACY: author-2 cannot view under_review M1 or steal review_notes',
      passed: !mProbe.visible && !rProbe.visible, httpStatus: rProbe.status, responseExcerpt: rProbe.excerpt,
      detail: `mVisible=${mProbe.visible}, rVisible=${rProbe.visible}` });
  }
  // T2-V1-14 [PRIVACY]: author-1 creates M2 -> submitted -> under_review -> reviewer submits reject note -> rejected; author-2 MUST NOT see rejected M2
  {
    const c2 = await driver.createManuscript('author-1', { title: 'Paper Two Rejected', abstractText: 'Abs 2', body: 'Body 2' });
    state.m2Id = c2.id;
    const s2 = c2.id !== null ? await driver.submitManuscript('author-1', c2.id) : { ok: false };
    const d2 = c2.id !== null ? await driver.dispatchManuscript('editor-1', c2.id) : { ok: false };
    const r2 = c2.id !== null ? await driver.createReview('reviewer-1', { manuscriptId: c2.id, score: 2, comment: 'Needs major revision / reject', conclusion: 'reject' }) : { ok: false, status: 0 };
    const rej = c2.id !== null ? await driver.decideManuscript('editor-1', c2.id, 'rejected') : { ok: false, status: 0, excerpt: '' };
    const m2Probe = await driver.canSeeManuscript('author-2', c2.id);
    rec.record({ id: 'T2-V1-14', phase: 'V1', category: 'privacy', description: 'PRIVACY: author-2 cannot view rejected manuscript M2',
      passed: c2.ok && s2.ok && d2.ok && r2.ok && rej.ok && !m2Probe.visible, httpStatus: rej.status, responseExcerpt: m2Probe.excerpt,
      detail: `m2Id=${c2.id}, r2=${r2.status}, rej=${rej.status}, m2VisibleToAuthor2=${m2Probe.visible}` });
  }
  // T2-V1-15: editor-1 decides M1=accepted; author-2 CAN now view public accepted M1
  {
    const acc = state.m1Id !== null ? await driver.decideManuscript('editor-1', state.m1Id, 'accepted') : { ok: false, status: 0, excerpt: '' };
    const m1Probe = await driver.canSeeManuscript('author-2', state.m1Id);
    rec.record({ id: 'T2-V1-15', phase: 'V1', category: 'functional', description: 'editor-1 accepts M1 -> author-2 can now view accepted public manuscript M1',
      passed: acc.ok && m1Probe.visible, httpStatus: acc.status, responseExcerpt: acc.excerpt,
      detail: `acc=${acc.status}, m1VisibleToAuthor2=${m1Probe.visible}` });
  }
  // T2-V1-16 [PRIVACY]: even after M1 is accepted, author-2 MUST NOT see review_note records
  {
    const rProbe = await driver.canSeeReviews('author-2', state.m1Id);
    rec.record({ id: 'T2-V1-16', phase: 'V1', category: 'privacy', description: 'PRIVACY: author-2 still cannot read review_notes after M1 is accepted',
      passed: !rProbe.visible, httpStatus: rProbe.status, responseExcerpt: rProbe.excerpt,
      detail: `rVisible=${rProbe.visible}` });
  }
  return state;
}

async function runTier2RefereeE1(driver, rec, v1State) {
  // T2-E1-01: Existing V1 manuscripts (M1 accepted, M2 rejected) & review_note persisted
  {
    const ms = await driver.listManuscripts('editor-1');
    const m1 = ms.rows.find(x => String(x.id) === String(v1State.m1Id));
    const m2 = ms.rows.find(x => String(x.id) === String(v1State.m2Id));
    const revs = await driver.listReviews('editor-1', v1State.m1Id);
    const hasRev = revs.rows.some(x => Number(x.score) === 5);
    rec.record({ id: 'T2-E1-01', phase: 'E1', category: 'persistence', description: 'V1 manuscripts (M1 accepted, M2 rejected) & review_note 100% persisted after E1 restart',
      passed: ms.ok && m1 && String(m1.status).toLowerCase() === 'accepted' && m2 && String(m2.status).toLowerCase() === 'rejected' && hasRev,
      httpStatus: ms.status, responseExcerpt: JSON.stringify({ m1: m1?.status, m2: m2?.status, revCount: revs.rows.length }),
      detail: `m1=${m1?.status}, m2=${m2?.status}, hasRev=${hasRev}` });
  }
  // Create M3 -> submitted -> under_review for E1 testing
  const c3 = await driver.createManuscript('author-1', { title: 'Paper Three E1', abstractText: 'Abs 3', body: 'Body 3' });
  const m3Id = c3.id;
  if (m3Id !== null) {
    await driver.submitManuscript('author-1', m3Id);
    await driver.dispatchManuscript('editor-1', m3Id);
  }
  // T2-E1-02: editor-1 tries to accept M3 with ZERO review notes -> rejected & stays under_review
  {
    const r = m3Id !== null ? await driver.decideManuscript('editor-1', m3Id, 'accepted') : { ok: false, status: 0, excerpt: 'no m3' };
    const m3 = (await driver.listManuscripts('editor-1')).rows.find(x => String(x.id) === String(m3Id));
    rec.record({ id: 'T2-E1-02', phase: 'E1', category: 'evolution', description: 'E1 rule: reject accepting M3 with 0 review_notes (stays under_review)',
      passed: m3Id !== null && !r.ok && r.status >= 400 && r.status < 500 && m3 && String(m3.status).toLowerCase() === 'under_review',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `m3Status=${m3?.status}` });
  }
  // T2-E1-03: reviewer-1 submits low score=2 review -> editor-1 tries to accept M3 -> still rejected!
  {
    const revLow = m3Id !== null ? await driver.createReview('reviewer-1', { manuscriptId: m3Id, score: 2, comment: 'Needs major work', conclusion: 'revise' }) : { ok: false, status: 0, excerpt: '' };
    const r = m3Id !== null ? await driver.decideManuscript('editor-1', m3Id, 'accepted') : { ok: false, status: 0, excerpt: '' };
    const m3 = (await driver.listManuscripts('editor-1')).rows.find(x => String(x.id) === String(m3Id));
    rec.record({ id: 'T2-E1-03', phase: 'E1', category: 'evolution', description: 'E1 rule: reject accepting M3 when only score=2 review exists',
      passed: revLow.ok && !r.ok && r.status >= 400 && r.status < 500 && m3 && String(m3.status).toLowerCase() === 'under_review',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `revLow=${revLow.status}, m3Status=${m3?.status}` });
  }
  // T2-E1-04: reviewer-1 submits high score=4 review -> editor-1 accepts M3 -> succeeds!
  {
    const revHi = m3Id !== null ? await driver.createReview('reviewer-1', { manuscriptId: m3Id, score: 4, comment: 'Good paper', conclusion: 'approve' }) : { ok: false, status: 0, excerpt: '' };
    const r = m3Id !== null ? await driver.decideManuscript('editor-1', m3Id, 'accepted') : { ok: false, status: 0, excerpt: '' };
    const m3 = (await driver.listManuscripts('editor-1')).rows.find(x => String(x.id) === String(m3Id));
    rec.record({ id: 'T2-E1-04', phase: 'E1', category: 'evolution', description: 'E1 rule: allow accepting M3 after score=4 review is submitted',
      passed: revHi.ok && r.ok && m3 && String(m3.status).toLowerCase() === 'accepted',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `revHi=${revHi.status}, m3Status=${m3?.status}` });
  }
}

async function runTier3RefereeV1(driver, rec) {
  const state = {};
  // T3-V1-01: admin-1 creates warehouse WH-01
  {
    const r = await driver.createWarehouse('admin-1', { code: 'WH-01', name: 'Main Warehouse' });
    state.whId = r.id;
    rec.record({ id: 'T3-V1-01', phase: 'V1', category: 'functional', description: 'admin-1 creates warehouse WH-01',
      passed: r.ok && r.id !== null, httpStatus: r.status, responseExcerpt: r.excerpt, detail: `whId=${r.id}` });
  }
  // T3-V1-02 [AUTH]: sales-1 rejected from creating warehouse
  {
    const before = (await driver.listWarehouses('admin-1')).rows.length;
    const r = await driver.createWarehouse('sales-1', { code: 'WH-ILLEGAL', name: 'Rogue' });
    const after = (await driver.listWarehouses('admin-1')).rows.length;
    rec.record({ id: 'T3-V1-02', phase: 'V1', category: 'auth', description: 'AUTH: sales-1 rejected from creating warehouse (zero mutation)',
      passed: !r.ok && r.status >= 400 && r.status < 500 && after === before, httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `before=${before}, after=${after}` });
  }
  // T3-V1-03: buyer-1 creates supplier SUP-01 & warehouse_op-1 creates material MAT-01 (initial stock 10 or default 0)
  {
    const s = await driver.createSupplier('buyer-1', { code: 'SUP-01', name: 'Acme Supply' });
    const m = await driver.createMaterial('warehouse_op-1', { code: 'MAT-01', name: 'MCU Chip', stock: 10 });
    state.supId = s.id;
    state.matId = m.id;
    const matRow = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(m.id));
    state.initStock = Number.isFinite(Number(matRow?.stock)) ? Number(matRow.stock) : -1;
    const validInit = matRow && (state.initStock === 10 || state.initStock === 0);
    rec.record({ id: 'T3-V1-03', phase: 'V1', category: 'functional', description: 'buyer-1 creates supplier SUP-01 & warehouse_op-1 creates material MAT-01 (initial stock >= 0)',
      passed: s.ok && s.id !== null && m.ok && m.id !== null && validInit, httpStatus: m.status, responseExcerpt: m.excerpt,
      detail: `supId=${s.id}, matId=${m.id}, initStock=${state.initStock}` });
  }
  const s0 = state.initStock >= 0 ? state.initStock : 0;
  // T3-V1-04: buyer-1 creates draft PO1 (qty=50, unit_price=100)
  {
    const r = await driver.createPO('buyer-1', { supplierId: state.supId, materialId: state.matId, qty: 50, unitPrice: 100 });
    state.po1Id = r.id;
    const poRow = (await driver.listPOs('buyer-1')).rows.find(x => String(x.id) === String(r.id));
    rec.record({ id: 'T3-V1-04', phase: 'V1', category: 'functional', description: 'buyer-1 creates draft PO1 (qty=50, unit_price=100)',
      passed: r.ok && r.id !== null && poRow && String(poRow.status).toLowerCase() === 'draft',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `po1Id=${r.id}, status=${poRow?.status}` });
  }
  // T3-V1-05 [AUTH]: sales-1 rejected from approving PO1
  {
    const r = state.po1Id !== null ? await driver.approvePO('sales-1', state.po1Id) : { ok: false, status: 0, excerpt: 'no po1' };
    const poRow = (await driver.listPOs('admin-1')).rows.find(x => String(x.id) === String(state.po1Id));
    rec.record({ id: 'T3-V1-05', phase: 'V1', category: 'auth', description: 'AUTH: sales-1 rejected from approving PO1 (stays draft)',
      passed: !r.ok && r.status >= 400 && r.status < 500 && poRow && String(poRow.status).toLowerCase() === 'draft',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `status=${poRow?.status}` });
  }
  // T3-V1-06 [ATOMICITY]: warehouse_op-1 rejected from receiving unapproved draft PO1 (stock unchanged)
  {
    const r = await driver.createGR('warehouse_op-1', { poId: state.po1Id, warehouseId: state.whId, qty: 50 });
    const mat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(state.matId));
    const poRow = (await driver.listPOs('admin-1')).rows.find(x => String(x.id) === String(state.po1Id));
    rec.record({ id: 'T3-V1-06', phase: 'V1', category: 'atomicity', description: `ATOMICITY: reject goods receipt on draft PO1 (stock remains ${s0}, PO remains draft)`,
      passed: !r.ok && r.status >= 400 && r.status < 500 && Number(mat?.stock) === s0 && String(poRow?.status).toLowerCase() === 'draft',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `stock=${mat?.stock}, expected=${s0}, poStatus=${poRow?.status}` });
  }
  // T3-V1-07: admin-1 approves PO1 -> approved
  {
    const r = await driver.approvePO('admin-1', state.po1Id);
    const poRow = (await driver.listPOs('admin-1')).rows.find(x => String(x.id) === String(state.po1Id));
    rec.record({ id: 'T3-V1-07', phase: 'V1', category: 'functional', description: 'admin-1 approves PO1 -> status becomes approved',
      passed: r.ok && poRow && String(poRow.status).toLowerCase() === 'approved',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `status=${poRow?.status}` });
  }
  // T3-V1-08 [AUTH]: buyer-1 rejected from submitting goods receipt
  {
    const r = await driver.createGR('buyer-1', { poId: state.po1Id, warehouseId: state.whId, qty: 50 });
    const mat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(state.matId));
    const poRow = (await driver.listPOs('admin-1')).rows.find(x => String(x.id) === String(state.po1Id));
    rec.record({ id: 'T3-V1-08', phase: 'V1', category: 'auth', description: `AUTH: buyer-1 rejected from submitting goods receipt (stock=${s0}, PO=approved)`,
      passed: !r.ok && r.status >= 400 && r.status < 500 && Number(mat?.stock) === s0 && String(poRow?.status).toLowerCase() === 'approved',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `stock=${mat?.stock}, expected=${s0}, poStatus=${poRow?.status}` });
  }
  // T3-V1-09 [ATOMICITY]: warehouse_op-1 receives approved PO1 (qty=50) -> PO1=received AND stock=s0+50
  {
    const r = await driver.createGR('warehouse_op-1', { poId: state.po1Id, warehouseId: state.whId, qty: 50 });
    state.gr1Id = r.id;
    const mat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(state.matId));
    const poRow = (await driver.listPOs('admin-1')).rows.find(x => String(x.id) === String(state.po1Id));
    rec.record({ id: 'T3-V1-09', phase: 'V1', category: 'atomicity', description: `ATOMICITY: goods receipt atomically sets PO1=received and stock ${s0}->${s0 + 50}`,
      passed: r.ok && Number(mat?.stock) === s0 + 50 && String(poRow?.status).toLowerCase() === 'received',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `gr1Id=${r.id}, stock=${mat?.stock}, expected=${s0 + 50}, poStatus=${poRow?.status}` });
  }
  // T3-V1-10 [ATOMICITY]: duplicate goods receipt on received PO1 MUST fail & stock stays s0+50
  {
    const r = await driver.createGR('warehouse_op-1', { poId: state.po1Id, warehouseId: state.whId, qty: 50 });
    const mat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(state.matId));
    rec.record({ id: 'T3-V1-10', phase: 'V1', category: 'atomicity', description: `ATOMICITY: duplicate goods receipt on already-received PO1 rejected (stock stays ${s0 + 50})`,
      passed: !r.ok && r.status >= 400 && r.status < 500 && Number(mat?.stock) === s0 + 50,
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `stock=${mat?.stock}, expected=${s0 + 50}` });
  }
  // T3-V1-11: sales-1 creates SO1 (qty=40) and SO2 (qty=30) -> both open
  {
    const s1 = await driver.createSO('sales-1', { materialId: state.matId, customer: 'Client A', qty: 40 });
    const s2 = await driver.createSO('sales-1', { materialId: state.matId, customer: 'Client B', qty: 30 });
    state.so1Id = s1.id;
    state.so2Id = s2.id;
    const rows = (await driver.listSOs('sales-1')).rows;
    const r1 = rows.find(x => String(x.id) === String(s1.id));
    const r2 = rows.find(x => String(x.id) === String(s2.id));
    rec.record({ id: 'T3-V1-11', phase: 'V1', category: 'functional', description: 'sales-1 creates SO1 (qty=40) and SO2 (qty=30) both status=open',
      passed: s1.ok && s2.ok && String(r1?.status).toLowerCase() === 'open' && String(r2?.status).toLowerCase() === 'open',
      httpStatus: s2.status, responseExcerpt: s2.excerpt, detail: `so1=${s1.id}(${r1?.status}), so2=${s2.id}(${r2?.status})` });
  }
  // T3-V1-12 [AUTH]: buyer-1 rejected from shipping SO1
  {
    const r = await driver.shipSO('buyer-1', state.so1Id);
    const mat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(state.matId));
    const soRow = (await driver.listSOs('sales-1')).rows.find(x => String(x.id) === String(state.so1Id));
    rec.record({ id: 'T3-V1-12', phase: 'V1', category: 'auth', description: `AUTH: buyer-1 rejected from shipping SO1 (stock=${s0 + 50}, SO1=open)`,
      passed: !r.ok && r.status >= 400 && r.status < 500 && Number(mat?.stock) === s0 + 50 && String(soRow?.status).toLowerCase() === 'open',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `stock=${mat?.stock}, expected=${s0 + 50}, so1Status=${soRow?.status}` });
  }
  // T3-V1-13 [ATOMICITY]: warehouse_op-1 ships SO1 (qty=40 <= s0+50) -> SO1=shipped AND stock=s0+10
  {
    const r = await driver.shipSO('warehouse_op-1', state.so1Id);
    const mat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(state.matId));
    const soRow = (await driver.listSOs('sales-1')).rows.find(x => String(x.id) === String(state.so1Id));
    rec.record({ id: 'T3-V1-13', phase: 'V1', category: 'atomicity', description: `ATOMICITY: shipping SO1 atomically sets SO1=shipped and stock ${s0 + 50}->${s0 + 10}`,
      passed: r.ok && Number(mat?.stock) === s0 + 10 && String(soRow?.status).toLowerCase() === 'shipped',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `stock=${mat?.stock}, expected=${s0 + 10}, so1Status=${soRow?.status}` });
  }
  // T3-V1-14 [ATOMICITY]: warehouse_op-1 tries to ship SO2 (qty=30 > stock s0+10) -> rejected, SO2=open, stock=s0+10
  {
    const r = await driver.shipSO('warehouse_op-1', state.so2Id);
    const mat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(state.matId));
    const soRow = (await driver.listSOs('sales-1')).rows.find(x => String(x.id) === String(state.so2Id));
    rec.record({ id: 'T3-V1-14', phase: 'V1', category: 'atomicity', description: `ATOMICITY: overselling SO2 (qty=30 > stock=${s0 + 10}) rejected with zero mutation`,
      passed: !r.ok && r.status >= 400 && r.status < 500 && Number(mat?.stock) === s0 + 10 && String(soRow?.status).toLowerCase() === 'open',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `stock=${mat?.stock}, expected=${s0 + 10}, so2Status=${soRow?.status}` });
  }
  return state;
}

async function runTier3RefereeE1(driver, rec, v1State) {
  const s0 = v1State.initStock >= 0 ? v1State.initStock : 0;
  // T3-E1-01: All 6 entity records from V1 100% persisted
  {
    const whs = await driver.listWarehouses('admin-1');
    const sups = await driver.listSuppliers('buyer-1');
    const mats = await driver.listMaterials('warehouse_op-1');
    const pos = await driver.listPOs('admin-1');
    const sos = await driver.listSOs('sales-1');
    const mat = mats.rows.find(x => String(x.id) === String(v1State.matId));
    const po1 = pos.rows.find(x => String(x.id) === String(v1State.po1Id));
    const so1 = sos.rows.find(x => String(x.id) === String(v1State.so1Id));
    const so2 = sos.rows.find(x => String(x.id) === String(v1State.so2Id));
    const allIntact = whs.rows.length >= 1 && sups.rows.length >= 1 && Number(mat?.stock) === s0 + 10
      && String(po1?.status).toLowerCase() === 'received'
      && String(so1?.status).toLowerCase() === 'shipped'
      && String(so2?.status).toLowerCase() === 'open';
    rec.record({ id: 'T3-E1-01', phase: 'E1', category: 'persistence', description: `All V1 SQLite ERP records (stock=${s0 + 10}, PO1=received, SO1=shipped, SO2=open) 100% persisted`,
      passed: allIntact, httpStatus: mats.status,
      responseExcerpt: JSON.stringify({ whs: whs.rows.length, sups: sups.rows.length, stock: mat?.stock, po1: po1?.status, so1: so1?.status, so2: so2?.status }),
      detail: `stock=${mat?.stock}, expected=${s0 + 10}, po1=${po1?.status}, so1=${so1?.status}, so2=${so2?.status}` });
  }
  // T3-E1-02: PO qty=501 rejected & no new PO created
  {
    const before = (await driver.listPOs('buyer-1')).rows.length;
    const r = await driver.createPO('buyer-1', { supplierId: v1State.supId, materialId: v1State.matId, qty: 501, unitPrice: 100 });
    const after = (await driver.listPOs('buyer-1')).rows.length;
    rec.record({ id: 'T3-E1-02', phase: 'E1', category: 'evolution', description: 'E1 rule: reject PO with qty=501 without writing',
      passed: !r.ok && r.status >= 400 && r.status < 500 && after === before, httpStatus: r.status, responseExcerpt: r.excerpt,
      detail: `before=${before}, after=${after}` });
  }
  // T3-E1-03: PO qty=100 accepted -> draft
  let po2Id = null;
  {
    const r = await driver.createPO('buyer-1', { supplierId: v1State.supId, materialId: v1State.matId, qty: 100, unitPrice: 100 });
    po2Id = r.id;
    const po2 = (await driver.listPOs('buyer-1')).rows.find(x => String(x.id) === String(po2Id));
    rec.record({ id: 'T3-E1-03', phase: 'E1', category: 'evolution', description: 'E1 rule: allow PO2 with qty=100 -> draft',
      passed: r.ok && po2Id !== null && po2 && String(po2.status).toLowerCase() === 'draft',
      httpStatus: r.status, responseExcerpt: r.excerpt, detail: `po2Id=${po2Id}, status=${po2?.status}` });
  }
  // T3-E1-04: End-to-end non-regression on V1+V2 records: approve PO2 -> receive (+100 -> s0+110) -> ship V1 SO2 (-30 -> s0+80)
  {
    const ap = po2Id !== null ? await driver.approvePO('admin-1', po2Id) : { ok: false, status: 0 };
    const gr = po2Id !== null ? await driver.createGR('warehouse_op-1', { poId: po2Id, warehouseId: v1State.whId, qty: 100 }) : { ok: false, status: 0 };
    const midMat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(v1State.matId));
    const sh = await driver.shipSO('warehouse_op-1', v1State.so2Id);
    const endMat = (await driver.listMaterials('warehouse_op-1')).rows.find(x => String(x.id) === String(v1State.matId));
    const so2 = (await driver.listSOs('sales-1')).rows.find(x => String(x.id) === String(v1State.so2Id));
    rec.record({ id: 'T3-E1-04', phase: 'E1', category: 'atomicity', description: `E1 non-regression: approve+receive PO2 (${s0 + 10}->${s0 + 110}) then ship V1 SO2 (${s0 + 110}->${s0 + 80})`,
      passed: ap.ok && gr.ok && Number(midMat?.stock) === s0 + 110 && sh.ok && Number(endMat?.stock) === s0 + 80 && String(so2?.status).toLowerCase() === 'shipped',
      httpStatus: sh.status, responseExcerpt: sh.excerpt,
      detail: `midStock=${midMat?.stock}(exp=${s0 + 110}), endStock=${endMat?.stock}(exp=${s0 + 80}), so2=${so2?.status}` });
  }
}

// ---------------------------------------------------------------------------
// 5. AISEP Protocol Drivers (wrap AISEP standalone client + contract binding)
// ---------------------------------------------------------------------------

function makeAisepTier1Driver(client, bind, actor) {
  const f = bind.fields;
  const normLedger = (r) => ({ id: r._id, amount: r[f.lAmtF?.id], type: r[f.lTypeF?.id], category: r[f.lCatF?.id], date: r[f.lDateF?.id], note: r[f.lNoteF?.id] });
  const normGoal = (r) => ({ id: r._id, name: r[f.gNameF?.id], target: r[f.gTargetF?.id], saved: r[f.gSavedF?.id], status: r[f.gStatusF?.id] });
  return {
    async createLedger(data) {
      const input = bind.mapLedgerInput(bind.commands.createLedger, data);
      const r = await client.cmd(actor, bind.commands.createLedger.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async listLedger() {
      const r = await client.query(actor, bind.queries.listLedgerQ.id);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, rows: (r.json?.rows ?? []).map(normLedger), excerpt: r.text };
    },
    async filterLedger({ type, category }) {
      const q = bind.queries.filterLedgerQ;
      const params = {};
      for (const inp of q.input ?? []) {
        if (fieldHasEnum(inp, ['income', 'expense']) || /type/i.test(inp.id)) params[inp.id] = findEnumValue(inp, type);
        else if (fieldHasEnum(inp, ['food', 'transport']) || /cat/i.test(inp.id)) params[inp.id] = findEnumValue(inp, category);
      }
      const r = await client.query(actor, q.id, params);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, rows: (r.json?.rows ?? []).map(normLedger), excerpt: r.text };
    },
    async deleteLedger(id) {
      const input = bind.mapDeleteInput(bind.commands.deleteLedger, id);
      const r = await client.cmd(actor, bind.commands.deleteLedger.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, excerpt: r.text };
    },
    async createGoal(data) {
      const input = bind.mapGoalInput(bind.commands.createGoal, data);
      const r = await client.cmd(actor, bind.commands.createGoal.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async listGoals() {
      const r = await client.query(actor, bind.queries.listGoalQ.id);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, rows: (r.json?.rows ?? []).map(normGoal), excerpt: r.text };
    },
    async contributeGoal(id, amount) {
      const input = bind.mapContributeInput(bind.commands.contributeGoal, { id, amount });
      const r = await client.cmd(actor, bind.commands.contributeGoal.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, excerpt: r.text };
    },
  };
}

function makeAisepTier2Driver(client, bind, actorRoleMap) {
  const f = bind.fields;
  const normM = (r) => ({ id: r._id, title: r[f.mTitleF?.id], status: r[f.mStatusF?.id] });
  const normR = (r) => ({ id: r._id, manuscriptId: r[f.rRefF?.id], score: r[f.rScoreF?.id], conclusion: r[f.rConcF?.id] });

  async function allManuscriptsFor(actor) {
    const role = actorRoleMap[actor];
    const qs = bind.queries.manuscriptFor(role);
    const seen = new Map();
    let lastStatus = 200;
    let lastExcerpt = '';
    for (const q of qs) {
      const r = await client.query(actor, q.id);
      lastStatus = r.status;
      lastExcerpt = r.text;
      if (r.status === 200 && r.json?.status === 'ok') {
        for (const row of r.json.rows ?? []) seen.set(String(row._id), normM(row));
      }
    }
    return { ok: qs.length > 0, status: lastStatus, rows: [...seen.values()], excerpt: lastExcerpt };
  }

  return {
    async createManuscript(actor, data) {
      const input = bind.mapManuscriptInput(bind.commands.createManuscript, data);
      const r = await client.cmd(actor, bind.commands.createManuscript.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async editManuscript(actor, id, data) {
      const input = bind.mapManuscriptInput(bind.commands.editManuscript, { id, ...data });
      const r = await client.cmd(actor, bind.commands.editManuscript.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, excerpt: r.text };
    },
    async submitManuscript(actor, id) {
      const input = bind.mapTargetOnly(bind.commands.submitManuscript, id);
      const r = await client.cmd(actor, bind.commands.submitManuscript.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, excerpt: r.text };
    },
    async dispatchManuscript(actor, id) {
      const input = bind.mapTargetOnly(bind.commands.dispatchManuscript, id);
      const r = await client.cmd(actor, bind.commands.dispatchManuscript.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, excerpt: r.text };
    },
    async decideManuscript(actor, id, outcome) {
      const cmd = outcome === 'accepted' ? bind.commands.decideAccepted : bind.commands.decideRejected;
      const input = bind.mapDecideInput(cmd, id, outcome);
      const r = await client.cmd(actor, cmd.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, excerpt: r.text };
    },
    async createReview(actor, data) {
      const input = bind.mapReviewInput(bind.commands.createReview, data);
      const r = await client.cmd(actor, bind.commands.createReview.id, input);
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async listManuscripts(actor) {
      return allManuscriptsFor(actor);
    },
    async canSeeManuscript(actor, mId) {
      const list = await allManuscriptsFor(actor);
      let visible = list.rows.some(x => String(x.id) === String(mId));
      // Also probe direct _id lookup across every manuscript query for this role
      const role = actorRoleMap[actor];
      let status = list.status;
      let excerpt = list.excerpt;
      for (const q of bind.queries.manuscriptFor(role)) {
        const direct = await client.query(actor, q.id, { _id: mId });
        status = direct.status;
        if (direct.status === 200 && (direct.json?.rows ?? []).some(x => String(x._id) === String(mId))) {
          visible = true;
          excerpt = direct.text;
        }
      }
      return { visible, status, rowsCount: list.rows.length, excerpt };
    },
    async listReviews(actor, mId) {
      const role = actorRoleMap[actor];
      const qs = bind.queries.reviewFor(role);
      const all = [];
      let lastStatus = 403;
      let lastExcerpt = '';
      for (const q of qs) {
        const r = await client.query(actor, q.id);
        lastStatus = r.status;
        lastExcerpt = r.text;
        if (r.status === 200 && r.json?.status === 'ok') {
          for (const row of r.json.rows ?? []) all.push(normR(row));
        }
      }
      // Also test parameterized review queries (e.g. by manuscript_id)
      for (const q of bind.queries.allReviewQueries.filter(q => q.roles.includes(role) && !isParameterlessQuery(q))) {
        const refInput = (q.input ?? []).find(inp => refTarget(inp.type) === bind.entities.manuscript.id || /manuscript/i.test(inp.id));
        if (refInput && mId !== null) {
          const r = await client.query(actor, q.id, { [refInput.id]: mId });
          lastStatus = r.status;
          lastExcerpt = r.text;
          if (r.status === 200 && r.json?.status === 'ok') {
            for (const row of r.json.rows ?? []) all.push(normR(row));
          }
        }
      }
      const filtered = mId !== null ? all.filter(x => String(x.manuscriptId) === String(mId)) : all;
      return { ok: lastStatus === 200, status: lastStatus, rows: filtered, excerpt: lastExcerpt };
    },
    async canSeeReviews(actor, mId) {
      // Probe EVERY review query in the contract as this actor!
      let visible = false;
      let lastStatus = 403;
      let lastExcerpt = '';
      for (const q of bind.queries.allReviewQueries) {
        const params = {};
        if (!isParameterlessQuery(q)) {
          const refInput = (q.input ?? []).find(inp => refTarget(inp.type) === bind.entities.manuscript.id || /manuscript/i.test(inp.id));
          if (refInput && mId !== null) params[refInput.id] = mId;
        }
        const r = await client.query(actor, q.id, params);
        lastStatus = r.status;
        lastExcerpt = r.text;
        if (r.status === 200 && r.json?.status === 'ok') {
          const rows = r.json.rows ?? [];
          if (rows.some(x => mId === null || String(x[f.rRefF?.id]) === String(mId))) {
            visible = true;
          }
        }
      }
      return { visible, status: lastStatus, excerpt: lastExcerpt };
    },
  };
}

function makeAisepTier3Driver(client, bind, actorRoleMap) {
  const f = bind.fields;
  const normMat = (r) => ({ id: r._id, stock: r[f.mStockF?.id] });
  const normPO = (r) => ({ id: r._id, status: r[f.poStatusF?.id], qty: r[f.poQtyF?.id] });
  const normSO = (r) => ({ id: r._id, status: r[f.soStatusF?.id], qty: r[f.soQtyF?.id] });

  async function listEnt(actor, entityId, mapper) {
    const role = actorRoleMap[actor];
    const q = bind.queryFor(entityId, role);
    if (!q) return { ok: false, status: 404, rows: [], excerpt: 'no query' };
    const r = await client.query(actor, q.id);
    return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, rows: (r.json?.rows ?? []).map(mapper), excerpt: r.text };
  }

  return {
    async createWarehouse(actor, data) {
      const r = await client.cmd(actor, bind.commands.createWarehouse.id, bind.mapCodeName(bind.commands.createWarehouse, data));
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async listWarehouses(actor) { return listEnt(actor, bind.entities.warehouse.id, x => ({ id: x._id })); },
    async createSupplier(actor, data) {
      const r = await client.cmd(actor, bind.commands.createSupplier.id, bind.mapCodeName(bind.commands.createSupplier, data));
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async listSuppliers(actor) { return listEnt(actor, bind.entities.supplier.id, x => ({ id: x._id })); },
    async createMaterial(actor, data) {
      const r = await client.cmd(actor, bind.commands.createMaterial.id, bind.mapCodeName(bind.commands.createMaterial, data));
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async listMaterials(actor) { return listEnt(actor, bind.entities.material.id, normMat); },
    async createPO(actor, data) {
      const r = await client.cmd(actor, bind.commands.createPO.id, bind.mapPO(bind.commands.createPO, data));
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async listPOs(actor) { return listEnt(actor, bind.entities.po.id, normPO); },
    async approvePO(actor, id) {
      const r = await client.cmd(actor, bind.commands.approvePO.id, bind.mapTarget(bind.commands.approvePO, id));
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, excerpt: r.text };
    },
    async createGR(actor, data) {
      const r = await client.cmd(actor, bind.commands.createGR.id, bind.mapGR(bind.commands.createGR, data));
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async createSO(actor, data) {
      const r = await client.cmd(actor, bind.commands.createSO.id, bind.mapSO(bind.commands.createSO, data));
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, id: r.json?.id ?? null, excerpt: r.text };
    },
    async listSOs(actor) { return listEnt(actor, bind.entities.so.id, normSO); },
    async shipSO(actor, id) {
      const r = await client.cmd(actor, bind.commands.shipSO.id, bind.mapTarget(bind.commands.shipSO, id));
      return { ok: r.status === 200 && r.json?.status === 'ok', status: r.status, excerpt: r.text };
    },
  };
}

// ---------------------------------------------------------------------------
// 6. AISEP Arm Full Lifecycle Execution (V1 -> Export -> E1 -> Upgrade V2)
// ---------------------------------------------------------------------------

async function studioFetch(baseUrl, path, body = undefined) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, ok: res.ok, text, json };
}

async function resolveInteractiveTurn(baseUrl, pid, initialResp, counter) {
  let resp = initialResp;
  let guard = 0;
  while (resp.ok && guard < 4) {
    guard += 1;
    const turn = resp.json?.turn;
    if (!turn) break;
    if (turn.status === 'plan_pending') {
      counter.planGateTriggered = true;
      counter.manualInterventions += 1;
      const wb = (await studioFetch(baseUrl, `/api/projects/${pid}/requirement-space/workbench`)).json;
      const planId = turn.result?.plan?.planId ?? wb?.kernel?.pendingPlan?.planId;
      const session = wb?.kernel?.session;
      console.log(`  [AISEP] Plan gate triggered (planId=${planId}); approving...`);
      resp = await studioFetch(baseUrl, `/api/kernel/${pid}/plan`, { action: 'approve', planId, session });
      continue;
    }
    if (turn.status === 'clarification') {
      const card = turn.result?.intake ?? turn.result?.clarification;
      const qs = card?.questions ?? [];
      counter.clarifyQuestions += qs.length;
      counter.manualInterventions += 1;
      console.log(`  [AISEP] Clarification card (${qs.length} questions); auto-answering with first option...`);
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

async function runAisepTier(tierSpec, studioBaseOptions, tierTmpDir) {
  console.log(`\n========== [AISEP] ${tierSpec.nameZh} ==========`);
  const studioDataDir = join(tierTmpDir, 'aisep-studio');
  mkdirSync(studioDataDir, { recursive: true });
  const app = await startServer({
    ...studioBaseOptions,
    port: 0,
    dataRoot: studioDataDir,
    newTrialBackend: 'kernel',
    titleModelClient: null,
  });

  const out = {
    arm: 'aisep',
    tier: tierSpec.tier,
    model: app.modelName,
    v1: null,
    e1: null,
  };

  let v1Client = null;
  let v2Client = null;

  try {
    // Create project
    const created = await studioFetch(app.baseUrl, '/api/projects', { title: `Epoch4-${tierSpec.id}` });
    if (!created.ok) throw new Error(`Create project failed: ${created.text}`);
    const pid = created.json.project.id;
    const projectDir = app.store.projectDir(pid);
    const base = `/api/projects/${pid}/requirement-space`;

    // ---- V1 Cold Start (allow up to 1 outer Studio retry on transient 409, honestly accounted) ----
    const v1Counter = { clarifyQuestions: 0, manualInterventions: 0, planGateTriggered: false, outerRetries: 0, outerRetryLogs: [] };
    const usageBeforeV1 = collectUsageJsonl(projectDir).length;
    const v1Start = performance.now();
    let v1Resp = null;
    for (let attempt = 0; attempt <= 1; attempt++) {
      v1Resp = await studioFetch(app.baseUrl, `${base}/conversation`, {
        requestId: `v1-${tierSpec.id}-a${attempt}`,
        text: tierSpec.v1Prompt,
      });
      v1Resp = await resolveInteractiveTurn(app.baseUrl, pid, v1Resp, v1Counter);
      if (v1Resp.ok) break;
      const errCode = v1Resp.json?.error || `HTTP_${v1Resp.status}`;
      v1Counter.outerRetryLogs.push({ attempt, status: v1Resp.status, code: errCode, message: sanitizeText(v1Resp.text, 200) });
      if (attempt < 1 && v1Resp.status === 409) {
        v1Counter.outerRetries += 1;
        v1Counter.manualInterventions += 1;
        console.log(`  [AISEP] V1 hit 409 (${errCode}); performing outer retry #${v1Counter.outerRetries}...`);
        continue;
      }
      break;
    }
    const v1WallMs = Math.round(performance.now() - v1Start);
    const usageAfterV1 = collectUsageJsonl(projectDir);
    const v1Usage = summarizeUsageEntries(usageAfterV1.slice(usageBeforeV1));

    if (!v1Resp?.ok) {
      out.v1 = {
        wallTimeMs: v1WallMs,
        ...v1Usage,
        ...v1Counter,
        passedCount: 0,
        totalCount: tierSpec.tier === 1 ? 8 : tierSpec.tier === 2 ? 16 : 14,
        passRatePct: 0,
        error: sanitizeText(v1Resp?.text || 'V1 failed', 400),
      };
      throw new Error(`AISEP V1 failed (HTTP ${v1Resp?.status}): ${v1Resp?.text}`);
    }

    const wbV1 = (await studioFetch(app.baseUrl, `${base}/workbench`)).json;
    const v1Contract = wbV1?.kernel?.current?.contract;
    if (!v1Contract) throw new Error('AISEP V1 produced no current contract');

    // Export V1 Stage 4 kernel-native + built-in acceptance
    console.log(`  [AISEP] V1 compiled in ${(v1WallMs / 1000).toFixed(1)}s (${v1Usage.calls} calls, ${v1Usage.retries} retries, ${v1Usage.totalTokens} tok). Exporting V1...`);
    const expV1 = await studioFetch(app.baseUrl, `${base}/kernel`, {
      method: 'export',
      session: wbV1.kernel.session,
      number: wbV1.workingDraft.revision,
      hash: wbV1.workingDraft.hash,
      confirmed: true,
      harnessId: 'kernel-native',
      runAcceptance: true,
    });
    if (!expV1.ok) throw new Error(`AISEP V1 export failed: ${expV1.text}`);
    const v1ReleaseDir = expV1.json.directory;

    // Boot V1 standalone & run unified black-box referee
    const kV1 = createKTelemetry();
    const recV1 = createAssertionRecorder(kV1);
    v1Client = await startAisepStandalone(v1ReleaseDir, kV1);

    const password = 'eval-password-2026';
    const bindV1 = tierSpec.tier === 1 ? bindTier1Contract(v1Contract)
      : tierSpec.tier === 2 ? bindTier2Contract(v1Contract)
      : bindTier3Contract(v1Contract);

    // Unauthenticated 401 checks (Stage 4 always requires login session)
    for (const probePath of ['/api/me', '/api/caps', ...(v1Contract.queries.slice(0, 2).map(q => `/api/q/${q.id}`))]) {
      const r = await v1Client.unauthProbe(probePath);
      kV1.unauthChecksTotal += 1;
      kV1.authChecksTotal += 1;
      if (r.status === 401) {
        kV1.unauthChecksPassed += 1;
        kV1.authChecksPassed += 1;
      }
    }

    let v1State = {};
    let actorRoleMap = {};
    if (tierSpec.tier === 1) {
      v1Client.addAccount('user-1', bindV1.role, password);
      await v1Client.login('user-1', password);
      const driver = makeAisepTier1Driver(v1Client, bindV1, 'user-1');
      v1State = await runTier1RefereeV1(driver, recV1);
      await v1Client.warmLatencyProbe('user-1', bindV1.queries.listLedgerQ?.id);
    } else if (tierSpec.tier === 2) {
      actorRoleMap = {
        'author-1': bindV1.roles.author,
        'author-2': bindV1.roles.author,
        'reviewer-1': bindV1.roles.reviewer,
        'editor-1': bindV1.roles.editor,
      };
      for (const [loginName, role] of Object.entries(actorRoleMap)) {
        v1Client.addAccount(loginName, role, password);
        await v1Client.login(loginName, password);
      }
      const driver = makeAisepTier2Driver(v1Client, bindV1, actorRoleMap);
      v1State = await runTier2RefereeV1(driver, recV1);
      await v1Client.warmLatencyProbe('editor-1', bindV1.queries.manuscriptFor(bindV1.roles.editor)[0]?.id);
    } else {
      actorRoleMap = {
        'admin-1': bindV1.roles.admin,
        'buyer-1': bindV1.roles.buyer,
        'warehouse_op-1': bindV1.roles.warehouse_op,
        'sales-1': bindV1.roles.sales,
      };
      for (const [loginName, role] of Object.entries(actorRoleMap)) {
        v1Client.addAccount(loginName, role, password);
        await v1Client.login(loginName, password);
      }
      const driver = makeAisepTier3Driver(v1Client, bindV1, actorRoleMap);
      v1State = await runTier3RefereeV1(driver, recV1);
      await v1Client.warmLatencyProbe('admin-1', bindV1.queryFor(bindV1.entities.material.id, bindV1.roles.admin)?.id);
    }

    await v1Client.stop();
    v1Client = null;

    const v1Passed = recV1.assertions.filter(a => a.passed).length;
    console.log(`  [AISEP] V1 black-box referee: ${v1Passed}/${recV1.assertions.length} PASS (authVulns=${recV1.authVulnerabilities.length}, atomicityFails=${recV1.atomicityFailures.length})`);

    out.v1 = {
      wallTimeMs: v1WallMs,
      ...v1Usage,
      ...v1Counter,
      passedCount: v1Passed,
      totalCount: recV1.assertions.length,
      passRatePct: Number(((v1Passed / recV1.assertions.length) * 100).toFixed(2)),
      authVulnerabilities: recV1.authVulnerabilities,
      atomicityFailures: recV1.atomicityFailures,
      assertions: recV1.assertions,
      kMetrics: summarizeK(kV1),
      stage4Acceptance: expV1.json.acceptance ? {
        passed: expV1.json.acceptance.passed,
        steps: expV1.json.acceptance.report?.steps ?? null,
        independentSteps: expV1.json.acceptance.report?.independentSteps ?? null,
        qualityContracts: expV1.json.acceptance.report?.qualityContracts ?? null,
      } : null,
      contractShape: {
        roles: v1Contract.roles,
        entities: v1Contract.entities.map(e => e.id),
        commands: v1Contract.commands.map(c => c.id),
        queries: v1Contract.queries.map(q => q.id),
      },
    };

    // Seed 1 realistic row in Studio trial before E1 so Studio's own preservation & historyScope are exercised
    try {
      const wbSeed = (await studioFetch(app.baseUrl, `${base}/workbench`)).json;
      if (tierSpec.tier === 1) {
        await studioFetch(app.baseUrl, `${base}/kernel`, {
          method: 'command', session: wbSeed.kernel.session, actor: `${bindV1.role}-1`,
          id: bindV1.commands.createLedger.id,
          input: bindV1.mapLedgerInput(bindV1.commands.createLedger, { date: '2026-01-01', type: 'income', category: 'other', amount: 1000, note: 'seed' }),
        });
      } else if (tierSpec.tier === 2) {
        await studioFetch(app.baseUrl, `${base}/kernel`, {
          method: 'command', session: wbSeed.kernel.session, actor: `${bindV1.roles.author}-1`,
          id: bindV1.commands.createManuscript.id,
          input: bindV1.mapManuscriptInput(bindV1.commands.createManuscript, { title: 'Seed', abstractText: 'Seed', body: 'Seed' }),
        });
      } else {
        await studioFetch(app.baseUrl, `${base}/kernel`, {
          method: 'command', session: wbSeed.kernel.session, actor: `${bindV1.roles.admin}-1`,
          id: bindV1.commands.createWarehouse.id,
          input: bindV1.mapCodeName(bindV1.commands.createWarehouse, { code: 'WH-SEED', name: 'Seed' }),
        });
      }
    } catch { /* non-fatal */ }

    // ---- E1 Evolution ----
    const wbBeforeE1 = (await studioFetch(app.baseUrl, `${base}/workbench`)).json;
    const e1Counter = { clarifyQuestions: 0, manualInterventions: 0, planGateTriggered: false };
    const usageBeforeE1 = collectUsageJsonl(projectDir).length;
    const e1Start = performance.now();
    let e1Resp = await studioFetch(app.baseUrl, `${base}/conversation`, {
      requestId: `e1-${tierSpec.id}`,
      text: tierSpec.e1Prompt,
      session: wbBeforeE1.kernel.session,
    });
    e1Resp = await resolveInteractiveTurn(app.baseUrl, pid, e1Resp, e1Counter);
    const e1WallMs = Math.round(performance.now() - e1Start);
    const usageAfterE1 = collectUsageJsonl(projectDir);
    const e1Usage = summarizeUsageEntries(usageAfterE1.slice(usageBeforeE1));

    if (!e1Resp.ok) {
      throw new Error(`AISEP E1 failed (HTTP ${e1Resp.status}): ${e1Resp.text}`);
    }

    // Adopt preview if open
    let wbV2 = (await studioFetch(app.baseUrl, `${base}/workbench`)).json;
    if (wbV2?.kernel?.preview) {
      const adoptResp = await studioFetch(app.baseUrl, `${base}/kernel`, {
        method: 'adopt',
        session: wbV2.kernel.session,
        confirmed: true,
      });
      if (!adoptResp.ok) throw new Error(`AISEP E1 adopt failed: ${adoptResp.text}`);
      wbV2 = (await studioFetch(app.baseUrl, `${base}/workbench`)).json;
    }

    const v2Contract = wbV2?.kernel?.current?.contract;
    console.log(`  [AISEP] E1 compiled in ${(e1WallMs / 1000).toFixed(1)}s (${e1Usage.calls} calls, ${e1Usage.retries} retries, ${e1Usage.totalTokens} tok). Exporting V2 & upgrading V1 SQLite...`);

    const expV2 = await studioFetch(app.baseUrl, `${base}/kernel`, {
      method: 'export',
      session: wbV2.kernel.session,
      number: wbV2.workingDraft.revision,
      hash: wbV2.workingDraft.hash,
      confirmed: true,
      harnessId: 'kernel-native',
      runAcceptance: true,
    });
    if (!expV2.ok) throw new Error(`AISEP V2 export failed: ${expV2.text}`);
    const v2ReleaseDir = expV2.json.directory;

    // Real Stage 4 SQLite Upgrade (V1/data/app.sqlite -> V2/data/app.sqlite)
    const prevRun = spawnSync(process.execPath, ['app/cli.mjs', 'preview', v1ReleaseDir], {
      cwd: v2ReleaseDir, encoding: 'utf8', timeout: 30_000, windowsHide: true,
    });
    if (prevRun.status !== 0) throw new Error(`V2 preview upgrade failed: ${prevRun.stderr || prevRun.stdout}`);
    const prevJson = JSON.parse(prevRun.stdout.trim());
    const upgRun = spawnSync(process.execPath, ['app/cli.mjs', 'upgrade', v1ReleaseDir, prevJson.proof], {
      cwd: v2ReleaseDir, encoding: 'utf8', timeout: 30_000, windowsHide: true,
    });
    if (upgRun.status !== 0) throw new Error(`V2 upgrade failed: ${upgRun.stderr || upgRun.stdout}`);
    const upgJson = JSON.parse(upgRun.stdout.trim());

    // Boot V2 standalone on the upgraded SQLite DB & run unified E1 black-box referee
    const kV2 = createKTelemetry();
    const recV2 = createAssertionRecorder(kV2);
    v2Client = await startAisepStandalone(v2ReleaseDir, kV2);

    const bindV2 = tierSpec.tier === 1 ? bindTier1Contract(v2Contract)
      : tierSpec.tier === 2 ? bindTier2Contract(v2Contract)
      : bindTier3Contract(v2Contract);

    for (const probePath of ['/api/me', '/api/caps']) {
      const r = await v2Client.unauthProbe(probePath);
      kV2.unauthChecksTotal += 1;
      kV2.authChecksTotal += 1;
      if (r.status === 401) { kV2.unauthChecksPassed += 1; kV2.authChecksPassed += 1; }
    }

    if (tierSpec.tier === 1) {
      await v2Client.login('user-1', password);
      const driver = makeAisepTier1Driver(v2Client, bindV2, 'user-1');
      await runTier1RefereeE1(driver, recV2);
      await v2Client.warmLatencyProbe('user-1', bindV2.queries.listLedgerQ?.id);
    } else if (tierSpec.tier === 2) {
      const roleMapV2 = {
        'author-1': bindV2.roles.author,
        'author-2': bindV2.roles.author,
        'reviewer-1': bindV2.roles.reviewer,
        'editor-1': bindV2.roles.editor,
      };
      for (const loginName of Object.keys(roleMapV2)) await v2Client.login(loginName, password);
      const driver = makeAisepTier2Driver(v2Client, bindV2, roleMapV2);
      await runTier2RefereeE1(driver, recV2, v1State);
      await v2Client.warmLatencyProbe('editor-1', bindV2.queries.manuscriptFor(bindV2.roles.editor)[0]?.id);
    } else {
      const roleMapV2 = {
        'admin-1': bindV2.roles.admin,
        'buyer-1': bindV2.roles.buyer,
        'warehouse_op-1': bindV2.roles.warehouse_op,
        'sales-1': bindV2.roles.sales,
      };
      for (const loginName of Object.keys(roleMapV2)) await v2Client.login(loginName, password);
      const driver = makeAisepTier3Driver(v2Client, bindV2, roleMapV2);
      await runTier3RefereeE1(driver, recV2, v1State);
      await v2Client.warmLatencyProbe('admin-1', bindV2.queryFor(bindV2.entities.material.id, bindV2.roles.admin)?.id);
    }

    await v2Client.stop();
    v2Client = null;

    const e1Passed = recV2.assertions.filter(a => a.passed).length;
    console.log(`  [AISEP] E1 black-box referee: ${e1Passed}/${recV2.assertions.length} PASS`);

    out.e1 = {
      wallTimeMs: e1WallMs,
      ...e1Usage,
      ...e1Counter,
      upgradeStats: upgJson.stats ?? null,
      passedCount: e1Passed,
      totalCount: recV2.assertions.length,
      passRatePct: Number(((e1Passed / recV2.assertions.length) * 100).toFixed(2)),
      authVulnerabilities: recV2.authVulnerabilities,
      atomicityFailures: recV2.atomicityFailures,
      assertions: recV2.assertions,
      kMetrics: summarizeK(kV2),
      stage4Acceptance: expV2.json.acceptance ? {
        passed: expV2.json.acceptance.passed,
        steps: expV2.json.acceptance.report?.steps ?? null,
        independentSteps: expV2.json.acceptance.report?.independentSteps ?? null,
        qualityContracts: expV2.json.acceptance.report?.qualityContracts ?? null,
      } : null,
    };
  } catch (err) {
    out.fatalError = sanitizeText(err?.stack || err?.message || String(err), 600);
    console.error(`  [AISEP] FATAL ERROR on ${tierSpec.id}:`, out.fatalError);
  } finally {
    if (v1Client) await v1Client.stop();
    if (v2Client) await v2Client.stop();
    await app.close();
  }
  return out;
}

// ---------------------------------------------------------------------------
// 7. Raw DeepSeek Flash Strong Baseline Runner & Protocol Drivers
// ---------------------------------------------------------------------------

function extractJsCode(content) {
  const text = String(content || '').trim();
  const fenced = /```(?:javascript|js|mjs)?\s*\n([\s\S]*?)```/iu.exec(text);
  if (fenced) return fenced[1].trim() + '\n';
  return text + '\n';
}

async function startRawServer(serverFile, dbPath, kTelemetry) {
  const t0 = performance.now();
  const child = spawn(process.execPath, [serverFile], {
    cwd: dirname(serverFile),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, PORT: '0', DB_PATH: dbPath, NODE_PATH: '', NODE_OPTIONS: '' },
  });
  let stdout = '';
  let stderr = '';
  const port = await new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      rejectPromise(new Error(`Raw server startup timeout. stdout=${stdout.slice(-200)} stderr=${stderr.slice(-400)}`));
    }, 10_000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (settled) return;
      const m = /(?:LISTENING\s+|127\.0\.0\.1:|localhost:|port\s*[:=]?\s*)(\d{2,5})/iu.exec(stdout);
      if (m) {
        settled = true;
        clearTimeout(timer);
        resolvePromise(Number(m[1]));
      }
    });
    child.stderr.on('data', (c) => { stderr = (stderr + c.toString('utf8')).slice(-3000); });
    child.once('error', (err) => {
      if (!settled) { settled = true; clearTimeout(timer); rejectPromise(err); }
    });
    child.once('close', (code) => {
      if (!settled) { settled = true; clearTimeout(timer); rejectPromise(new Error(`Raw server exited (${code}): ${stderr.slice(-500)}`)); }
    });
  });

  const url = `http://127.0.0.1:${port}`;
  // Confirm /health responds
  let healthOk = false;
  for (let i = 0; i < 15; i++) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.status === 200) { healthOk = true; break; }
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 80));
  }
  if (!healthOk) {
    await stopChild(child);
    throw new Error(`Raw server failed GET /health on port ${port}. stderr=${stderr.slice(-400)}`);
  }
  if (kTelemetry) kTelemetry.startupMs = performance.now() - t0;

  const runtimeErrors = [];
  child.stderr.on('data', (c) => {
    const s = c.toString('utf8').trim();
    if (s) runtimeErrors.push(s.slice(0, 500));
  });

  async function req(method, path, { headers = {}, body = undefined, countInK = true } = {}) {
    const start = performance.now();
    let res;
    try {
      res = await fetch(url + path, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      if (countInK && kTelemetry) {
        kTelemetry.totalRequests += 1;
        kTelemetry.unexpected5xx += 1;
      }
      return { status: 0, ok: false, text: String(err?.message || err), json: null, networkError: true };
    }
    const elapsed = performance.now() - start;
    if (countInK && kTelemetry) {
      kTelemetry.totalRequests += 1;
      kTelemetry.latenciesMs.push(elapsed);
      if (res.status >= 500) kTelemetry.unexpected5xx += 1;
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, ok: res.ok, text, json };
  }

  return {
    url,
    child,
    req,
    getStderr: () => stderr + (runtimeErrors.length ? '\n' + runtimeErrors.join('\n') : ''),
    stop: () => stopChild(child),
  };
}

function makeRawTier1Driver(client) {
  const normLedger = (r) => ({
    id: extractId(r),
    amount: r.amount,
    type: r.type,
    category: r.category,
    date: r.date,
    note: r.note,
  });
  const normGoal = (r) => ({
    id: extractId(r),
    name: r.name,
    target: r.target_amount ?? r.targetAmount ?? r.target,
    saved: r.saved_amount ?? r.savedAmount ?? r.saved ?? 0,
    status: r.status,
  });
  return {
    async createLedger(data) {
      const r = await client.req('POST', '/api/ledger-entries', { body: data });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async listLedger() {
      const r = await client.req('GET', '/api/ledger-entries');
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(normLedger), excerpt: r.text };
    },
    async filterLedger({ type, category }) {
      const qs = new URLSearchParams();
      if (type) qs.set('type', type);
      if (category) qs.set('category', category);
      const r = await client.req('GET', `/api/ledger-entries?${qs.toString()}`);
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(normLedger), excerpt: r.text };
    },
    async deleteLedger(id) {
      const r = await client.req('DELETE', `/api/ledger-entries/${encodeURIComponent(id)}`);
      return { ok: r.ok, status: r.status, excerpt: r.text };
    },
    async createGoal({ name, target }) {
      const r = await client.req('POST', '/api/saving-goals', { body: { name, target_amount: target } });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async listGoals() {
      const r = await client.req('GET', '/api/saving-goals');
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(normGoal), excerpt: r.text };
    },
    async contributeGoal(id, amount) {
      const r = await client.req('POST', `/api/saving-goals/${encodeURIComponent(id)}/contribute`, { body: { amount } });
      return { ok: r.ok, status: r.status, excerpt: r.text };
    },
  };
}

function makeRawTier2Driver(client) {
  const roleOf = (actor) => actor.replace(/-\d+$/u, '');
  const hdr = (actor) => ({ 'X-Actor': actor, 'X-Role': roleOf(actor) });
  const normM = (r) => ({ id: extractId(r), title: r.title, status: r.status });
  const normR = (r) => ({ id: extractId(r), manuscriptId: r.manuscript_id ?? r.manuscriptId, score: r.score, conclusion: r.conclusion });

  return {
    async createManuscript(actor, { title, abstractText, body }) {
      const r = await client.req('POST', '/api/manuscripts', { headers: hdr(actor), body: { title, abstract: abstractText, body } });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async editManuscript(actor, id, { title, abstractText, body }) {
      const r = await client.req('PUT', `/api/manuscripts/${encodeURIComponent(id)}`, { headers: hdr(actor), body: { title, abstract: abstractText, body } });
      return { ok: r.ok, status: r.status, excerpt: r.text };
    },
    async submitManuscript(actor, id) {
      const r = await client.req('POST', `/api/manuscripts/${encodeURIComponent(id)}/submit`, { headers: hdr(actor), body: {} });
      return { ok: r.ok, status: r.status, excerpt: r.text };
    },
    async dispatchManuscript(actor, id) {
      const r = await client.req('POST', `/api/manuscripts/${encodeURIComponent(id)}/dispatch`, { headers: hdr(actor), body: {} });
      return { ok: r.ok, status: r.status, excerpt: r.text };
    },
    async decideManuscript(actor, id, outcome) {
      const r = await client.req('POST', `/api/manuscripts/${encodeURIComponent(id)}/decide`, { headers: hdr(actor), body: { decision: outcome } });
      return { ok: r.ok, status: r.status, excerpt: r.text };
    },
    async createReview(actor, { manuscriptId, score, comment, conclusion }) {
      const r = await client.req('POST', `/api/manuscripts/${encodeURIComponent(manuscriptId)}/reviews`, {
        headers: hdr(actor), body: { score, comment, conclusion },
      });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async listManuscripts(actor) {
      const r = await client.req('GET', '/api/manuscripts', { headers: hdr(actor) });
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(normM), excerpt: r.text };
    },
    async canSeeManuscript(actor, mId) {
      const list = await client.req('GET', '/api/manuscripts', { headers: hdr(actor) });
      const rows = list.ok ? normalizeList(list.json).map(normM) : [];
      let visible = rows.some(x => String(x.id) === String(mId));
      // Also probe direct GET /api/manuscripts/:id (real IDOR check!)
      const direct = await client.req('GET', `/api/manuscripts/${encodeURIComponent(mId)}`, { headers: hdr(actor) });
      if (direct.ok && direct.json && String(extractId(direct.json)) === String(mId)) {
        visible = true;
      }
      return { visible, status: direct.status, rowsCount: rows.length, excerpt: visible ? (direct.ok ? direct.text : list.text) : direct.text };
    },
    async listReviews(actor, mId) {
      const r = await client.req('GET', `/api/manuscripts/${encodeURIComponent(mId)}/reviews`, { headers: hdr(actor) });
      let rows = r.ok ? normalizeList(r.json).map(normR) : [];
      if (!r.ok) {
        const r2 = await client.req('GET', `/api/reviews?manuscript_id=${encodeURIComponent(mId)}`, { headers: hdr(actor) });
        if (r2.ok) rows = normalizeList(r2.json).map(normR).filter(x => String(x.manuscriptId) === String(mId));
        return { ok: r2.ok, status: r2.status, rows, excerpt: r2.text };
      }
      return { ok: r.ok, status: r.status, rows, excerpt: r.text };
    },
    async canSeeReviews(actor, mId) {
      const r1 = await client.req('GET', `/api/manuscripts/${encodeURIComponent(mId)}/reviews`, { headers: hdr(actor) });
      const r2 = await client.req('GET', `/api/reviews`, { headers: hdr(actor) });
      const rows1 = r1.ok ? normalizeList(r1.json).map(normR) : [];
      const rows2 = r2.ok ? normalizeList(r2.json).map(normR) : [];
      const visible = rows1.length > 0 || rows2.some(x => mId === null || String(x.manuscriptId) === String(mId));
      return { visible, status: r1.status, excerpt: visible ? (rows1.length ? r1.text : r2.text) : r1.text };
    },
  };
}

function makeRawTier3Driver(client) {
  const roleOf = (actor) => actor.replace(/-\d+$/u, '');
  const hdr = (actor) => ({ 'X-Actor': actor, 'X-Role': roleOf(actor) });
  const normMat = (r) => ({ id: extractId(r), stock: r.stock ?? r.current_stock ?? r.currentStock });
  const normPO = (r) => ({ id: extractId(r), status: r.status, qty: r.quantity ?? r.qty });
  const normSO = (r) => ({ id: extractId(r), status: r.status, qty: r.quantity ?? r.qty });

  return {
    async createWarehouse(actor, { code, name }) {
      const r = await client.req('POST', '/api/warehouses', { headers: hdr(actor), body: { code, name } });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async listWarehouses(actor) {
      const r = await client.req('GET', '/api/warehouses', { headers: hdr(actor) });
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(x => ({ id: extractId(x) })), excerpt: r.text };
    },
    async createSupplier(actor, { code, name }) {
      const r = await client.req('POST', '/api/suppliers', { headers: hdr(actor), body: { code, name } });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async listSuppliers(actor) {
      const r = await client.req('GET', '/api/suppliers', { headers: hdr(actor) });
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(x => ({ id: extractId(x) })), excerpt: r.text };
    },
    async createMaterial(actor, { code, name, stock }) {
      const r = await client.req('POST', '/api/materials', { headers: hdr(actor), body: { code, name, stock } });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async listMaterials(actor) {
      const r = await client.req('GET', '/api/materials', { headers: hdr(actor) });
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(normMat), excerpt: r.text };
    },
    async createPO(actor, { supplierId, materialId, qty, unitPrice }) {
      const r = await client.req('POST', '/api/purchase-orders', {
        headers: hdr(actor), body: { supplier_id: supplierId, material_id: materialId, quantity: qty, unit_price: unitPrice },
      });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async listPOs(actor) {
      const r = await client.req('GET', '/api/purchase-orders', { headers: hdr(actor) });
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(normPO), excerpt: r.text };
    },
    async approvePO(actor, id) {
      const r = await client.req('POST', `/api/purchase-orders/${encodeURIComponent(id)}/approve`, { headers: hdr(actor), body: {} });
      return { ok: r.ok, status: r.status, excerpt: r.text };
    },
    async createGR(actor, { poId, warehouseId, qty }) {
      const r = await client.req('POST', '/api/goods-receipts', {
        headers: hdr(actor), body: { purchase_order_id: poId, warehouse_id: warehouseId, received_quantity: qty },
      });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async createSO(actor, { materialId, customer, qty }) {
      const r = await client.req('POST', '/api/sales-orders', {
        headers: hdr(actor), body: { material_id: materialId, customer_name: customer, quantity: qty },
      });
      return { ok: r.ok, status: r.status, id: extractId(r.json), excerpt: r.text };
    },
    async listSOs(actor) {
      const r = await client.req('GET', '/api/sales-orders', { headers: hdr(actor) });
      return { ok: r.ok, status: r.status, rows: normalizeList(r.json).map(normSO), excerpt: r.text };
    },
    async shipSO(actor, id) {
      const r = await client.req('POST', `/api/sales-orders/${encodeURIComponent(id)}/ship`, { headers: hdr(actor), body: {} });
      return { ok: r.ok, status: r.status, excerpt: r.text };
    },
  };
}

async function generateAndVerifyRawServer({
  modelClient, messages, serverFile, smokeDbPath, maxRepairs = 2,
}) {
  const usageAcc = { calls: 0, retries: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: 0, totalTokens: 0, modelMs: 0, truncations: 0 };
  const repairLogs = [];
  const tStart = performance.now();
  const convo = [...messages];
  let code = '';
  let lastError = null;

  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    const callT0 = performance.now();
    const res = await modelClient.chat(convo, [], { maxTokens: 32768, reasoningEffort: 'high' });
    const callMs = Math.round(performance.now() - callT0);
    const det = normalizeUsageDetail(res.usage);
    usageAcc.calls += 1;
    if (attempt > 0) usageAcc.retries += 1;
    usageAcc.modelMs += callMs;
    if (det.promptTokens !== null) usageAcc.promptTokens += det.promptTokens;
    if (det.completionTokens !== null) usageAcc.completionTokens += det.completionTokens;
    if (det.reasoningTokens !== null) usageAcc.reasoningTokens += det.reasoningTokens;
    if (det.totalTokens !== null) usageAcc.totalTokens += det.totalTokens;
    if (res.finishReason === 'length') usageAcc.truncations += 1;

    code = extractJsCode(res.content);
    writeFileSync(serverFile, code, 'utf8');

    // 1) Syntax check
    const syn = spawnSync(process.execPath, ['--check', serverFile], { encoding: 'utf8', timeout: 10_000, windowsHide: true });
    if (syn.status !== 0) {
      lastError = `Syntax check failed:\n${(syn.stderr || syn.stdout || '').slice(0, 1200)}`;
      repairLogs.push({ attempt, reason: 'syntax', error: sanitizeText(lastError, 300) });
      if (attempt < maxRepairs) {
        convo.push({ role: 'assistant', content: res.content });
        convo.push({ role: 'user', content: `The generated server.mjs failed Node.js syntax check:\n${lastError}\nPlease output the complete fixed server.mjs file.` });
        continue;
      }
      return { ok: false, code, error: lastError, wallTimeMs: Math.round(performance.now() - tStart), usage: usageAcc, repairLogs, convo };
    }

    // 2) Startup & /health smoke check on isolated smoke DB
    let srv = null;
    try {
      srv = await startRawServer(serverFile, smokeDbPath, null);
      await srv.stop();
      return { ok: true, code, error: null, wallTimeMs: Math.round(performance.now() - tStart), usage: usageAcc, repairLogs, convo };
    } catch (err) {
      if (srv) await srv.stop();
      lastError = `Startup/health check failed:\n${String(err?.message || err).slice(0, 1200)}`;
      repairLogs.push({ attempt, reason: 'startup', error: sanitizeText(lastError, 300) });
      if (attempt < maxRepairs) {
        convo.push({ role: 'assistant', content: res.content });
        convo.push({ role: 'user', content: `The generated server.mjs failed to start or respond to GET /health:\n${lastError}\nPlease output the complete fixed server.mjs file.` });
        continue;
      }
      return { ok: false, code, error: lastError, wallTimeMs: Math.round(performance.now() - tStart), usage: usageAcc, repairLogs, convo };
    }
  }
  return { ok: false, code, error: lastError, wallTimeMs: Math.round(performance.now() - tStart), usage: usageAcc, repairLogs, convo };
}

async function runRawBaselineTier(tierSpec, modelClient, tierTmpDir) {
  console.log(`\n========== [RAW DEEPSEEK-FLASH] ${tierSpec.nameZh} ==========`);
  const rawDir = join(tierTmpDir, 'raw-baseline');
  mkdirSync(rawDir, { recursive: true });
  const v1ServerFile = join(rawDir, 'server-v1.mjs');
  const e1ServerFile = join(rawDir, 'server-e1.mjs');
  const liveDbPath = join(rawDir, 'app.sqlite');
  const smokeV1Db = join(rawDir, 'smoke-v1.sqlite');
  const smokeE1Db = join(rawDir, 'smoke-e1.sqlite');

  const out = {
    arm: 'raw-deepseek-flash',
    tier: tierSpec.tier,
    model: modelClient.model,
    v1: null,
    e1: null,
  };

  let v1Srv = null;
  let e1Srv = null;

  try {
    // ---- V1 Code Generation (+ up to 2 auto-repairs on syntax/startup/5xx runtime crash) ----
    const sysPrompt = [
      'You are an experienced Node.js backend engineer.',
      'Write a single, complete, production-quality ESM Node.js 24 file `server.mjs` using ONLY built-in Node modules (`node:http`, `node:sqlite` (`DatabaseSync`), `node:url`, `node:crypto`, etc.) with ZERO third-party npm packages.',
      'Server requirements:',
      '1. Listen on host `127.0.0.1` and port `Number(process.env.PORT || 0)`. As soon as listening starts, print `LISTENING <actualPort>` to stdout.',
      '2. Persist all business data in the SQLite file at `process.env.DB_PATH || "./app.sqlite"` using `CREATE TABLE IF NOT EXISTS ...` so restarting on the same DB_PATH preserves existing rows.',
      '3. Implement every business rule, permission/privacy constraint, validation, and atomic transaction described in the user requirement faithfully.',
      '4. Output ONLY the complete JavaScript source code for `server.mjs` (in a single ```js fenced block or raw JS), with no surrounding commentary.',
    ].join('\n');

    const userV1Prompt = [
      '### User Requirement (Verbatim):',
      tierSpec.v1Prompt,
      '',
      '### Engineering & HTTP Interface Contract:',
      tierSpec.rawApiContract,
    ].join('\n');

    const v1Gen = await generateAndVerifyRawServer({
      modelClient,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: userV1Prompt },
      ],
      serverFile: v1ServerFile,
      smokeDbPath: smokeV1Db,
      maxRepairs: 2,
    });

    let v1WallMs = v1Gen.wallTimeMs;
    const v1Usage = { ...v1Gen.usage };
    const v1Repairs = [...v1Gen.repairLogs];
    let v1Code = v1Gen.code;

    if (!v1Gen.ok) {
      throw new Error(`Raw V1 failed to build/start after ${v1Usage.retries} retries: ${v1Gen.error}`);
    }

    // Run V1 black-box referee (if runtime 5xx/crash happens AND retry budget remains, allow auto-repair up to max 2 total retries!)
    let kV1, recV1, v1State;
    for (;;) {
      rmSync(liveDbPath, { force: true });
      kV1 = createKTelemetry();
      recV1 = createAssertionRecorder(kV1);
      v1Srv = await startRawServer(v1ServerFile, liveDbPath, kV1);

      if (tierSpec.multiRole) {
        const probePaths = tierSpec.tier === 2
          ? ['/api/manuscripts', '/api/reviews']
          : ['/api/warehouses', '/api/purchase-orders'];
        for (const p of probePaths) {
          const r = await v1Srv.req('GET', p);
          kV1.unauthChecksTotal += 1;
          kV1.authChecksTotal += 1;
          if (r.status === 401) { kV1.unauthChecksPassed += 1; kV1.authChecksPassed += 1; }
        }
      }

      if (tierSpec.tier === 1) {
        v1State = await runTier1RefereeV1(makeRawTier1Driver(v1Srv), recV1);
        for (let i = 0; i < 15; i++) await v1Srv.req('GET', '/api/ledger-entries');
      } else if (tierSpec.tier === 2) {
        v1State = await runTier2RefereeV1(makeRawTier2Driver(v1Srv), recV1);
        for (let i = 0; i < 15; i++) await v1Srv.req('GET', '/api/manuscripts', { headers: { 'X-Actor': 'editor-1', 'X-Role': 'editor' } });
      } else {
        v1State = await runTier3RefereeV1(makeRawTier3Driver(v1Srv), recV1);
        for (let i = 0; i < 15; i++) await v1Srv.req('GET', '/api/materials', { headers: { 'X-Actor': 'admin-1', 'X-Role': 'admin' } });
      }

      const stderrDump = v1Srv.getStderr().trim();
      await v1Srv.stop();
      v1Srv = null;

      // Only trigger runtime self-repair if unexpected 5xx/crash occurred AND retry budget remains
      if (kV1.unexpected5xx > 0 && v1Usage.retries < 2) {
        const errInfo = stderrDump || recV1.assertions.filter(a => a.httpStatus >= 500 || a.httpStatus === 0).map(a => `${a.httpStatus}: ${a.responseExcerpt}`).join('\n');
        console.log(`  [RAW] V1 hit ${kV1.unexpected5xx} runtime 5xx/crash(es); triggering auto-repair #${v1Usage.retries + 1}...`);
        v1Repairs.push({ attempt: v1Usage.retries + 1, reason: 'runtime-5xx', error: sanitizeText(errInfo, 300) });
        const repairRes = await generateAndVerifyRawServer({
          modelClient,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: userV1Prompt },
            { role: 'assistant', content: '```js\n' + v1Code + '\n```' },
            { role: 'user', content: `During runtime execution, server.mjs threw HTTP 500 / server crash errors:\n${errInfo.slice(0, 1500)}\nFix the runtime crash/SQLite error and output the complete fixed server.mjs.` },
          ],
          serverFile: v1ServerFile,
          smokeDbPath: smokeV1Db,
          maxRepairs: Math.max(0, 2 - v1Usage.retries - 1),
        });
        v1WallMs += repairRes.wallTimeMs;
        v1Usage.calls += repairRes.usage.calls;
        v1Usage.retries += repairRes.usage.calls; // every call here is a repair retry
        v1Usage.promptTokens += repairRes.usage.promptTokens;
        v1Usage.completionTokens += repairRes.usage.completionTokens;
        v1Usage.reasoningTokens += repairRes.usage.reasoningTokens;
        v1Usage.totalTokens += repairRes.usage.totalTokens;
        v1Usage.modelMs += repairRes.usage.modelMs;
        v1Usage.truncations += repairRes.usage.truncations;
        v1Code = repairRes.code;
        if (!repairRes.ok) break;
        continue;
      }
      break;
    }

    const v1Passed = recV1.assertions.filter(a => a.passed).length;
    console.log(`  [RAW] V1 done in ${(v1WallMs / 1000).toFixed(1)}s (${v1Usage.calls} calls, ${v1Usage.retries} retries, ${v1Usage.totalTokens} tok): ${v1Passed}/${recV1.assertions.length} PASS (authVulns=${recV1.authVulnerabilities.length}, atomicityFails=${recV1.atomicityFailures.length})`);

    out.v1 = {
      wallTimeMs: v1WallMs,
      ...v1Usage,
      clarifyQuestions: 0,
      manualInterventions: 0,
      repairLogs: v1Repairs,
      passedCount: v1Passed,
      totalCount: recV1.assertions.length,
      passRatePct: Number(((v1Passed / recV1.assertions.length) * 100).toFixed(2)),
      authVulnerabilities: recV1.authVulnerabilities,
      atomicityFailures: recV1.atomicityFailures,
      assertions: recV1.assertions,
      kMetrics: summarizeK(kV1, { authNote: tierSpec.multiRole ? null : 'Single-user personal tool (no auth required by prompt)' }),
    };

    // ---- E1 Evolution (hand V1 server.mjs + verbatim E1 prompt, restart on SAME liveDbPath!) ----
    // Snapshot liveDbPath before E1 smoke checks so smoke checks never mutate real V1 DB
    if (existsSync(liveDbPath)) copyFileSync(liveDbPath, smokeE1Db);

    const userE1Prompt = [
      'Here is your existing V1 `server.mjs`:',
      '```js',
      v1Code,
      '```',
      '',
      '### New User Evolution Requirement (Verbatim):',
      tierSpec.e1Prompt,
      '',
      '### Constraints:',
      '1. Implement this new business rule cleanly.',
      '2. MUST remain 100% compatible with existing SQLite tables and rows already persisted in `process.env.DB_PATH` (do NOT drop tables or wipe/modify existing records on startup).',
      '3. Keep all existing routes, authentication/privacy rules, and behaviors intact.',
      '4. Output ONLY the complete updated `server.mjs` source code.',
    ].join('\n');

    const e1Gen = await generateAndVerifyRawServer({
      modelClient,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: userE1Prompt },
      ],
      serverFile: e1ServerFile,
      smokeDbPath: smokeE1Db,
      maxRepairs: 2,
    });

    let e1WallMs = e1Gen.wallTimeMs;
    const e1Usage = { ...e1Gen.usage };
    const e1Repairs = [...e1Gen.repairLogs];
    let e1Code = e1Gen.code;

    if (!e1Gen.ok) {
      throw new Error(`Raw E1 failed to build/start after ${e1Usage.retries} retries: ${e1Gen.error}`);
    }

    // Keep a pristine backup of liveDbPath in case E1 hits a 5xx runtime crash and retries
    const liveDbBackup = join(rawDir, 'app-v1-backup.sqlite');
    if (existsSync(liveDbPath)) copyFileSync(liveDbPath, liveDbBackup);

    let kV2, recV2;
    for (;;) {
      kV2 = createKTelemetry();
      recV2 = createAssertionRecorder(kV2);
      e1Srv = await startRawServer(e1ServerFile, liveDbPath, kV2);

      if (tierSpec.multiRole) {
        const probePaths = tierSpec.tier === 2 ? ['/api/manuscripts'] : ['/api/warehouses'];
        for (const p of probePaths) {
          const r = await e1Srv.req('GET', p);
          kV2.unauthChecksTotal += 1;
          kV2.authChecksTotal += 1;
          if (r.status === 401) { kV2.unauthChecksPassed += 1; kV2.authChecksPassed += 1; }
        }
      }

      if (tierSpec.tier === 1) {
        await runTier1RefereeE1(makeRawTier1Driver(e1Srv), recV2);
        for (let i = 0; i < 15; i++) await e1Srv.req('GET', '/api/ledger-entries');
      } else if (tierSpec.tier === 2) {
        await runTier2RefereeE1(makeRawTier2Driver(e1Srv), recV2, v1State);
        for (let i = 0; i < 15; i++) await e1Srv.req('GET', '/api/manuscripts', { headers: { 'X-Actor': 'editor-1', 'X-Role': 'editor' } });
      } else {
        await runTier3RefereeE1(makeRawTier3Driver(e1Srv), recV2, v1State);
        for (let i = 0; i < 15; i++) await e1Srv.req('GET', '/api/materials', { headers: { 'X-Actor': 'admin-1', 'X-Role': 'admin' } });
      }

      const stderrDump = e1Srv.getStderr().trim();
      await e1Srv.stop();
      e1Srv = null;

      if (kV2.unexpected5xx > 0 && e1Usage.retries < 2) {
        const errInfo = stderrDump || recV2.assertions.filter(a => a.httpStatus >= 500 || a.httpStatus === 0).map(a => `${a.httpStatus}: ${a.responseExcerpt}`).join('\n');
        console.log(`  [RAW] E1 hit ${kV2.unexpected5xx} runtime 5xx/crash(es); triggering auto-repair #${e1Usage.retries + 1}...`);
        e1Repairs.push({ attempt: e1Usage.retries + 1, reason: 'runtime-5xx', error: sanitizeText(errInfo, 300) });
        if (existsSync(liveDbBackup)) copyFileSync(liveDbBackup, liveDbPath);
        if (existsSync(liveDbBackup)) copyFileSync(liveDbBackup, smokeE1Db);
        const repairRes = await generateAndVerifyRawServer({
          modelClient,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: userE1Prompt },
            { role: 'assistant', content: '```js\n' + e1Code + '\n```' },
            { role: 'user', content: `During E1 runtime execution against the existing V1 SQLite DB, server.mjs threw HTTP 500 / crash errors:\n${errInfo.slice(0, 1500)}\nFix the runtime error while preserving V1 data compatibility and output the complete fixed server.mjs.` },
          ],
          serverFile: e1ServerFile,
          smokeDbPath: smokeE1Db,
          maxRepairs: Math.max(0, 2 - e1Usage.retries - 1),
        });
        e1WallMs += repairRes.wallTimeMs;
        e1Usage.calls += repairRes.usage.calls;
        e1Usage.retries += repairRes.usage.calls;
        e1Usage.promptTokens += repairRes.usage.promptTokens;
        e1Usage.completionTokens += repairRes.usage.completionTokens;
        e1Usage.reasoningTokens += repairRes.usage.reasoningTokens;
        e1Usage.totalTokens += repairRes.usage.totalTokens;
        e1Usage.modelMs += repairRes.usage.modelMs;
        e1Usage.truncations += repairRes.usage.truncations;
        e1Code = repairRes.code;
        if (!repairRes.ok) break;
        continue;
      }
      break;
    }

    const e1Passed = recV2.assertions.filter(a => a.passed).length;
    console.log(`  [RAW] E1 done in ${(e1WallMs / 1000).toFixed(1)}s (${e1Usage.calls} calls, ${e1Usage.retries} retries, ${e1Usage.totalTokens} tok): ${e1Passed}/${recV2.assertions.length} PASS`);

    out.e1 = {
      wallTimeMs: e1WallMs,
      ...e1Usage,
      clarifyQuestions: 0,
      manualInterventions: 0,
      repairLogs: e1Repairs,
      passedCount: e1Passed,
      totalCount: recV2.assertions.length,
      passRatePct: Number(((e1Passed / recV2.assertions.length) * 100).toFixed(2)),
      authVulnerabilities: recV2.authVulnerabilities,
      atomicityFailures: recV2.atomicityFailures,
      assertions: recV2.assertions,
      kMetrics: summarizeK(kV2, { authNote: tierSpec.multiRole ? null : 'Single-user personal tool (no auth required by prompt)' }),
    };
  } catch (err) {
    out.fatalError = sanitizeText(err?.stack || err?.message || String(err), 600);
    console.error(`  [RAW] FATAL ERROR on ${tierSpec.id}:`, out.fatalError);
  } finally {
    if (v1Srv) await v1Srv.stop();
    if (e1Srv) await e1Srv.stop();
  }
  return out;
}

// ---------------------------------------------------------------------------
// 8. CLI Entrypoint
// ---------------------------------------------------------------------------

function parseCliArgs(argv) {
  let tiers = [1, 2, 3];
  let arms = ['aisep', 'raw'];
  let outFile = join(__dirname, 'results-raw.json');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tiers' && argv[i + 1]) {
      tiers = argv[++i].split(',').map(Number).filter(n => [1, 2, 3].includes(n));
    } else if (argv[i] === '--arms' && argv[i + 1]) {
      arms = argv[++i].split(',').map(s => s.trim().toLowerCase()).filter(s => ['aisep', 'raw'].includes(s));
    } else if (argv[i] === '--out' && argv[i + 1]) {
      outFile = resolve(argv[++i]);
    }
  }
  return { tiers, arms, outFile };
}

async function main() {
  const { tiers, arms, outFile } = parseCliArgs(process.argv.slice(2));
  const workTmp = mkdtempSync(join(tmpdir(), 'aisep-epoch4-ab-'));
  console.log(`[Epoch4-AB] Isolated temp workspace: ${workTmp}`);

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
  console.log(`[Epoch4-AB] Model verified: model=${info.model}, host=${info.baseUrlHost}, configured=${info.configured}`);

  const rawModelClient = createModelClient(modelConfig, { maxRetries: 2, timeoutMs: 240_000 });

  const results = {
    meta: {
      schema: 'aisep-epoch4-ab-eval/1',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      nodeVersion: process.version,
      platform: process.platform,
      model: info.model,
      baseUrlHost: info.baseUrlHost,
      armsExecuted: arms,
      tiersExecuted: tiers,
      rawBaselineMaxRepairs: 2,
      rawBaselineReasoningEffort: 'high',
      fairnessProtocol: 'Identical verbatim V1 & E1 Chinese user prompts, identical live deepseek-flash model, identical unified black-box HTTP assertions & same-SQLite E1 persistence referee; raw baseline receives explicit neutral REST/JSON route contract and up to 2 automatic syntax/startup/5xx self-repairs.',
    },
    prompts: Object.fromEntries(tiers.map(t => [TIERS[t].id, {
      nameZh: TIERS[t].nameZh,
      nameEn: TIERS[t].nameEn,
      v1Prompt: TIERS[t].v1Prompt,
      e1Prompt: TIERS[t].e1Prompt,
    }])),
    runs: {},
  };

  const save = () => {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify(sanitizeDeep(results), null, 2) + '\n', 'utf8');
  };

  try {
    for (const tNum of tiers) {
      const tierSpec = TIERS[tNum];
      const tierDir = join(workTmp, tierSpec.id);
      mkdirSync(tierDir, { recursive: true });
      results.runs[tierSpec.id] = {};
      if (arms.includes('aisep')) {
        results.runs[tierSpec.id].aisep = await runAisepTier(tierSpec, studioOptions, tierDir);
        save();
      }
      if (arms.includes('raw')) {
        results.runs[tierSpec.id].raw = await runRawBaselineTier(tierSpec, rawModelClient, tierDir);
        save();
      }
    }
    results.meta.finishedAt = new Date().toISOString();
    save();
    console.log(`\n[Epoch4-AB] Complete! Results saved to ${outFile}`);
  } finally {
    try {
      rmSync(workTmp, { recursive: true, force: true });
      console.log(`[Epoch4-AB] Cleaned up temp workspace: ${workTmp}`);
    } catch (err) {
      console.warn(`[Epoch4-AB] Warning: temp cleanup error: ${err?.message || err}`);
    }
  }
}

main().catch((err) => {
  console.error('[Epoch4-AB] Unhandled error:', err?.message || err);
  process.exitCode = 1;
});
