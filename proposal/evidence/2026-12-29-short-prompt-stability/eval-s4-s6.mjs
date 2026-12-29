#!/usr/bin/env node
// AISEP Short-Prompt (1-2 Sentences) Small-App Stability Benchmark — Evaluator B (S4, S5, S6)
// Reproducible CLI:
//   node eval-s4-s6.mjs --mode baseline|after --n 5|10 --concurrency 3 --out <file> [--scenarios S4,S5,S6]
//
// Strict isolation guarantees:
// - NEVER modifies code/ source files.
// - NEVER touches :4318 production dataRoot or code/data.
// - NEVER reads, logs, or persists .env secrets / API keys (enforced via deep redaction guard).
// - Each run gets its own isolated temp dataRoot & ephemeral Studio HTTP server (port 0).

import { randomUUID } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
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
import { modelInfo, resolveModelConfig } from '../../../code/server/model.mjs';
import { walkPresentationNode } from '../../../code/kernel/dsl/presentation.mjs';

// ---------------------------------------------------------------------------
// 1. Scenarios Specification (Strict 1-2 Sentence Verbatim Chinese Prompts)
// ---------------------------------------------------------------------------

const SCENARIOS = Object.freeze({
  S4: {
    id: 'S4',
    nameZh: '时间排期防重 · 团队会议室预约',
    category: 'scheduling_interval',
    prompt: '做一个团队会议室预约工具，大家按日期和时间段订会议室，别把同一间撞期了。',
    expectedTurn1: {
      minClarify: 1,
      maxClarify: 2,
      expectedPracticeIds: ['interval-policy'],
      expectedTemplateIds: [],
    },
    assertionIds: [
      'S4_setup_and_book',
      'S4_overlap_denied',
      'S4_adjacent_allowed',
      'S4_other_room_allowed',
      'S4_invalid_range_denied',
      'S4_cancel_isolation_and_release',
    ],
  },
  S5: {
    id: 'S5',
    nameZh: '研发协作 · 轻量 Bug 跟踪工具',
    category: 'dev_workflow_bug_tracker',
    prompt: '做一个小研发团队用的 Bug 跟踪工具，测试提 Bug、开发认领修复、测试验证通过才算关闭。',
    expectedTurn1: {
      minClarify: 1,
      maxClarify: 2,
      expectedPracticeIds: ['guarded-transitions'],
      expectedTemplateIds: ['ticket_service_desk'],
    },
    assertionIds: [
      'S5_qa_create',
      'S5_dev_cannot_close_directly',
      'S5_dev_claim_and_fix',
      'S5_qa_reopen_and_dev_refix',
      'S5_qa_verify_close',
      'S5_closed_locked',
    ],
  },
  S6: {
    id: 'S6',
    nameZh: '极简个人工具 · 个人日常记账与月度预算',
    category: 'personal_ledger_budget',
    prompt: '给我做一个我自己用的日常记账本，能记每笔收入和支出，顺便能看本月总共花了多少、还剩多少预算。',
    expectedTurn1: {
      minClarify: 0,
      maxClarify: 1, // 0 preferred; at most 1 budget-exceed policy question
      preferZeroClarify: true,
      expectedPracticeIds: [],
      expectedTemplateIds: [],
    },
    assertionIds: [
      'S6_single_role',
      'S6_set_budget_and_expense',
      'S6_record_income',
      'S6_nonpositive_denied',
      'S6_delete_or_correct_entry',
      'S6_ui_lean_dashboard',
    ],
  },
});

// ---------------------------------------------------------------------------
// 2. Redaction & Utility Helpers
// ---------------------------------------------------------------------------

const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/giu;
const KEY_ASSIGN_RE = /\b(?:api[_-]?key|secret|access[_-]?token)\s*[:=]\s*[^\s'",;]+/giu;

function sanitizeText(val, maxLen = 500) {
  if (val === null || val === undefined) return '';
  const str = typeof val === 'string' ? val : JSON.stringify(val);
  return str.replace(SECRET_RE, '[REDACTED]').replace(KEY_ASSIGN_RE, '[REDACTED]').slice(0, maxLen);
}

function sanitizeDeep(obj) {
  if (typeof obj === 'string') {
    return obj.replace(SECRET_RE, '[REDACTED]').replace(KEY_ASSIGN_RE, '[REDACTED]');
  }
  if (Array.isArray(obj)) return obj.map(sanitizeDeep);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (/^(?:api[_-]?key|secret|password|authorization|deepseek_api_key)$/iu.test(k)) continue;
      out[k] = sanitizeDeep(v);
    }
    return out;
  }
  return obj;
}

function getGitHead() {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function pct(num, den) {
  if (!den) return 0;
  return Number(((num / den) * 100).toFixed(1));
}

function avg(nums) {
  const valid = nums.filter(n => typeof n === 'number' && Number.isFinite(n));
  if (!valid.length) return null;
  return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(1));
}

function median(nums) {
  const valid = nums.filter(n => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b);
  if (!valid.length) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : Number(((valid[mid - 1] + valid[mid]) / 2).toFixed(1));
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
          } catch { /* ignore malformed lines */ }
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
    if ((e.retry ?? 0) > 0) retries += 1;
    if (Number.isFinite(e.promptTokens)) promptTokens += e.promptTokens;
    if (Number.isFinite(e.completionTokens)) completionTokens += e.completionTokens;
    if (Number.isFinite(e.reasoningTokens)) reasoningTokens += e.reasoningTokens;
    if (Number.isFinite(e.tokens)) totalTokens += e.tokens;
    if (Number.isFinite(e.ms)) modelMs += e.ms;
    if (e.finish === 'length' || e.error === 'OUTPUT_TRUNCATED') truncations += 1;
    const kind = e.kind || 'unknown';
    stages[kind] = (stages[kind] || 0) + 1;
  }
  return { calls, retries, promptTokens, completionTokens, reasoningTokens, totalTokens, modelMs, truncations, stages };
}

async function studioFetch(baseUrl, path, body = undefined, timeoutMs = 900_000) {
  const url = new URL(`${baseUrl}${path}`);
  const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
  return new Promise((resolvePromise, rejectPromise) => {
    const req = http.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: payload !== null ? 'POST' : 'GET',
        headers: payload !== null
          ? { 'content-type': 'application/json', 'content-length': payload.length }
          : {},
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', rejectPromise);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { json = null; }
          const status = res.statusCode ?? 0;
          resolvePromise({ status, ok: status >= 200 && status < 300, text, json });
        });
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`studioFetch timeout after ${timeoutMs}ms: ${path}`));
    });
    req.on('error', rejectPromise);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// 3. Human-Like Clarification Answer Picker (Turn 2)
// ---------------------------------------------------------------------------

function pickClarificationAnswer(scenarioId, question) {
  const opts = Array.isArray(question.options) ? question.options : [];
  const qText = String(question.text || '');
  const recId = question.recommendation?.optionId;
  const recIdx = recId ? opts.findIndex(o => o.id === recId) : 0;

  const optText = (o) => String(o?.text ?? o?.label ?? '').trim();
  const findBest = (patterns, avoidPatterns = []) => {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < opts.length; i++) {
      const t = optText(opts[i]);
      if (avoidPatterns.some(re => re.test(t))) continue;
      let score = 0;
      for (const re of patterns) {
        if (re.test(t)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  let chosenIdx = -1;
  let reason = 'recommended-default';

  if (scenarioId === 'S4') {
    if (/相邻|首尾|边界|衔接|重叠|撞期|间隔|buffer|adjacent|overlap/iu.test(qText)) {
      chosenIdx = findBest(
        [/允许.*(?:相邻|首尾|紧接|衔接)/iu, /首尾相接.*允许/iu, /半开|重叠.*禁|不含端点/iu, /10:00/iu],
        [/禁止相邻|必须间隔|留出.*缓冲|冷却|允许重叠/iu],
      );
      if (chosenIdx >= 0) reason = 'S4-adjacent-allowed-overlap-denied';
    }
    if (chosenIdx < 0 && /取消|会议室|维护|权限|角色|谁来|谁能|管理/iu.test(qText)) {
      chosenIdx = findBest(
        [/管理员.*(?:维护|管理|建|新增).*会议室/iu, /(?:仅|只).*(?:取消|撤回).*本人|自己.*预约/iu, /成员.*预约/iu],
        [/所有人.*随便取消|任意.*取消|无需区分/iu],
      );
      if (chosenIdx >= 0) reason = 'S4-admin-rooms-member-self-cancel';
    }
    if (chosenIdx < 0 && /审批|审核|直接生效/iu.test(qText)) {
      chosenIdx = findBest([/直接.*(?:生效|成功|确认)|无需审批|免审批/iu], [/需要.*审批/iu]);
      if (chosenIdx >= 0) reason = 'S4-instant-booking';
    }
  } else if (scenarioId === 'S5') {
    if (/不通过|打回|重开|退回|验证失败|复测/iu.test(qText)) {
      chosenIdx = findBest(
        [/打回|退回|重开|待修复|重新.*修复|交.*开发/iu],
        [/直接关闭|另提|新建.*Bug|不可打回/iu],
      );
      if (chosenIdx >= 0) reason = 'S5-reopen-on-verify-fail';
    }
    if (chosenIdx < 0 && /可见|权限|分工|角色|认领|关闭|查看/iu.test(qText)) {
      chosenIdx = findBest(
        [/全员可见|团队.*可见|所有.*查看/iu, /测试.*(?:提|建|验收|关闭|打回)/iu, /开发.*(?:认领|修复)/iu],
        [/仅本人可见|互相不可见|开发.*直接关闭/iu],
      );
      if (chosenIdx >= 0) reason = 'S5-team-visible-qa-dev-split';
    }
  } else if (scenarioId === 'S6') {
    if (/超.*预算|超过预算|超出预算|预算/iu.test(qText)) {
      chosenIdx = findBest(
        [/提醒|预警|提示|允许.*继续|照常.*记/iu],
        [/禁止.*记|拦截.*支出|不允许.*录入/iu],
      );
      if (chosenIdx >= 0) reason = 'S6-budget-warn-not-block';
    }
    if (chosenIdx < 0 && /角色|多人|单人|自己|谁用/iu.test(qText)) {
      chosenIdx = findBest([/仅自己|单人|个人|无需多角色/iu], [/多角色|管理员/iu]);
      if (chosenIdx >= 0) reason = 'S6-single-user';
    }
  }

  if (chosenIdx < 0) {
    chosenIdx = recIdx >= 0 ? recIdx : 0;
    reason = recIdx >= 0 ? `recommended(${recId})` : 'first-option';
  }

  const chosen = opts[chosenIdx];
  return {
    questionId: question.id,
    questionText: qText,
    selectedOptionIndex: chosenIdx,
    selectedOptionId: chosen?.id ?? null,
    selectedText: chosen ? optText(chosen) : '按常规默认做法处理',
    strategy: reason,
  };
}

// ---------------------------------------------------------------------------
// 4. Generic Adaptive Contract Introspection Helpers
// ---------------------------------------------------------------------------

function refTarget(type) {
  return typeof type === 'string' && type.startsWith('ref(') && type.endsWith(')')
    ? type.slice(4, -1)
    : null;
}

function labelOf(labels, group, id) {
  const val = labels?.[group]?.[id];
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object') return val.zh || val.en || val.label || '';
  return '';
}

function textHint(id, labels, group) {
  return `${id || ''} ${labelOf(labels, group, id)}`.toLowerCase();
}

function fieldHint(entityId, field, labels) {
  const lbl = labels?.fields?.[`${entityId}.${field.id}`] ?? labels?.fields?.[field.id] ?? '';
  const lblStr = typeof lbl === 'string' ? lbl : (lbl?.zh || lbl?.en || '');
  return `${field.id || ''} ${lblStr}`.toLowerCase();
}

function commandInserts(cmd, entityId) {
  if ((cmd.effects ?? []).some(e => e.op === 'insert' && e.entity === entityId)) return true;
  // Support impl.extern insert commands (no target, modifies fields of entityId)
  if (cmd.impl && !cmd.target && (cmd.modifies ?? []).some(m => m.startsWith(`${entityId}.`))) return true;
  return false;
}

function commandUpdates(cmd, entityId) {
  return (cmd.effects ?? []).some(e => e.op === 'update' && e.entity === entityId);
}

function commandDeletes(cmd, entityId) {
  return (cmd.effects ?? []).some(e => e.op === 'delete' && e.entity === entityId);
}

function commandSetExprs(cmd, entityId, fieldId) {
  const out = [];
  for (const e of cmd.effects ?? []) {
    if (e.entity === entityId && e.set && Object.hasOwn(e.set, fieldId)) {
      out.push(e.set[fieldId]);
    }
  }
  return out;
}

function commandSetsLiteral(cmd, entityId, fieldId, regex) {
  return commandSetExprs(cmd, entityId, fieldId).some(expr => typeof expr === 'string' && regex.test(expr));
}

function commandSetsFromInput(cmd, entityId, fieldId) {
  for (const expr of commandSetExprs(cmd, entityId, fieldId)) {
    if (Array.isArray(expr) && expr[0] === 'input' && typeof expr[1] === 'string') return expr[1];
  }
  return null;
}

function exprContainsString(ast, regex) {
  if (typeof ast === 'string') return regex.test(ast);
  if (Array.isArray(ast)) return ast.some(x => exprContainsString(x, regex));
  if (ast && typeof ast === 'object') return Object.values(ast).some(v => exprContainsString(v, regex));
  return false;
}

function collectScenarioSamples(contract) {
  const cmdInputSamples = new Map(); // `${cmdId}.${fieldId}` -> values[]
  const entityFieldSamples = new Map(); // `${entityId}.${fieldId}` -> values[]

  for (const sc of contract.scenarios ?? []) {
    for (const [entId, rows] of Object.entries(sc.initial ?? {})) {
      for (const row of rows ?? []) {
        for (const [k, v] of Object.entries(row ?? {})) {
          if (v === null || v === undefined) continue;
          const key = `${entId}.${k}`;
          if (!entityFieldSamples.has(key)) entityFieldSamples.set(key, []);
          entityFieldSamples.get(key).push(v);
        }
      }
    }
    for (const step of sc.steps ?? []) {
      if (!step.command || !step.input) continue;
      for (const [k, v] of Object.entries(step.input)) {
        if (v === null || v === undefined) continue;
        const key = `${step.command}.${k}`;
        if (!cmdInputSamples.has(key)) cmdInputSamples.set(key, []);
        cmdInputSamples.get(key).push(v);
      }
    }
  }
  return { cmdInputSamples, entityFieldSamples };
}

function validFallbackForField(f, { actorId = 'user-1', defaultText = '测试项', defaultInt = 1, defaultDate = '2026-06-15' } = {}) {
  if (Object.hasOwn(f, 'default') && f.default !== null && f.default !== undefined) return f.default;
  if (f.type === 'enum' && f.values?.length) return f.values[0];
  if (f.type === 'boolean') return true;
  if (f.type === 'actor') return actorId;
  if (f.type === 'time') return `${defaultDate}T09:00:00Z`;
  if (f.type === 'integer') {
    let v = defaultInt;
    if (Number.isFinite(f.min)) v = Math.max(v, f.min);
    if (Number.isFinite(f.max)) v = Math.min(v, f.max);
    return v;
  }
  if (f.type === 'text') {
    const s = String(defaultText);
    return Number.isFinite(f.maxLength) && s.length > f.maxLength ? s.slice(0, Math.max(1, f.maxLength)) : s;
  }
  return null;
}

function isParameterlessQuery(q) {
  return !(q.input ?? []).some(f => f.required && !Object.hasOwn(f, 'default'));
}

function findBestQuery(contract, entityId, actorRole = null) {
  const qs = contract.queries.filter(q => q.entity === entityId);
  if (!qs.length) return null;
  const roleMatched = actorRole ? qs.filter(q => q.roles.includes(actorRole)) : qs;
  const pool = roleMatched.length ? roleMatched : qs;
  // Prefer parameterless list query with widest field projection and no restrictive filter
  const paramless = pool.filter(isParameterlessQuery);
  const candidates = paramless.length ? paramless : pool;
  return [...candidates].sort((a, b) => {
    const aAll = /all|list|index|overview/i.test(a.id) ? 1 : 0;
    const bAll = /all|list|index|overview/i.test(b.id) ? 1 : 0;
    if (bAll !== aAll) return bAll - aAll;
    return (b.fields?.length ?? 0) - (a.fields?.length ?? 0);
  })[0];
}

function makeKernelClient(baseUrl, pid, session) {
  const endpoint = `/api/projects/${pid}/requirement-space/kernel`;
  return {
    async command(actor, id, input = {}) {
      const r = await studioFetch(baseUrl, endpoint, {
        method: 'command',
        session,
        actor,
        id,
        input,
        requestId: randomUUID(),
      });
      const body = r.json ?? {};
      return {
        httpStatus: r.status,
        ok: r.ok && body.status === 'ok',
        status: body.status ?? (r.ok ? 'unknown' : 'http_error'),
        code: body.code ?? body.error ?? null,
        ruleId: body.ruleId ?? null,
        id: body.id ?? null,
        raw: body,
        excerpt: sanitizeText(r.text, 240),
      };
    },
    async query(actor, id, input = {}) {
      const r = await studioFetch(baseUrl, endpoint, {
        method: 'query',
        session,
        actor,
        id,
        input,
      });
      const body = r.json ?? {};
      return {
        httpStatus: r.status,
        ok: r.ok && body.status === 'ok',
        status: body.status ?? (r.ok ? 'unknown' : 'http_error'),
        code: body.code ?? body.error ?? null,
        rows: Array.isArray(body.rows) ? body.rows : [],
        raw: body,
        excerpt: sanitizeText(r.text, 240),
      };
    },
    async caps(actor) {
      const r = await studioFetch(baseUrl, endpoint, {
        method: 'caps',
        session,
        actor,
      });
      return r.json ?? { commands: [], queries: [] };
    },
  };
}

// ---------------------------------------------------------------------------
// 5. Scenario Black-Box Verifiers (S4, S5, S6)
// ---------------------------------------------------------------------------

function makeAssertion(id, passed, detail, extra = {}) {
  return {
    id,
    passed: Boolean(passed),
    detail: sanitizeText(detail, 320),
    ...extra,
  };
}

// --- S4: Meeting Room Booking (Interval Overlap & Cancel Isolation) ---
async function verifyS4(contract, labels, kernel) {
  const assertions = [];
  const { cmdInputSamples, entityFieldSamples } = collectScenarioSamples(contract);

  // Identify booking entity and optional room entity
  const entities = contract.entities ?? [];
  let bookingEnt = entities.find(e => /book|reserv|appoint|预约|预订/iu.test(textHint(e.id, labels, 'entities')))
    ?? entities.find(e => /sched|slot/iu.test(textHint(e.id, labels, 'entities')))
    ?? entities.find(e => e.fields.some(f => /start|begin|end|finish|slot|开始|结束/iu.test(fieldHint(e.id, f, labels))));
  let roomEnt = entities.find(e => e.id !== bookingEnt?.id && /room|space|hall|venue|会议室|房间/iu.test(textHint(e.id, labels, 'entities')))
    ?? (bookingEnt ? entities.find(e => e.id !== bookingEnt.id && bookingEnt.fields.some(f => refTarget(f.type) === e.id)) : null)
    ?? (entities.length >= 2 ? entities.find(e => e.id !== bookingEnt?.id) : null);

  if (!bookingEnt && entities.length === 1) bookingEnt = entities[0];

  if (!bookingEnt) {
    for (const id of SCENARIOS.S4.assertionIds) {
      assertions.push(makeAssertion(id, false, 'No booking entity found in contract'));
    }
    return { assertions, bindingSummary: { error: 'no_booking_entity' } };
  }

  const createRoomCmd = roomEnt ? contract.commands.find(c => commandInserts(c, roomEnt.id)) : null;
  const bookCmd = contract.commands.find(c => commandInserts(c, bookingEnt.id));
  const cancelCmd = contract.commands.find(c =>
    commandDeletes(c, bookingEnt.id)
    || (commandUpdates(c, bookingEnt.id) && (
      /cancel|revoke|release|delete|void|remove|取消|撤销|退订/iu.test(textHint(c.id, labels, 'commands'))
      || (c.effects ?? []).some(e => e.entity === bookingEnt.id && e.set && Object.values(e.set).some(v => typeof v === 'string' && /cancel|void|release|inactive/iu.test(v)))
    )),
  );

  // Roles: pick adminRole (room creator) & memberRole (booker)
  const roles = contract.roles ?? [];
  const adminRole = createRoomCmd?.roles?.find(r => /admin|manager|ops|owner|管理/iu.test(textHint(r, labels, 'roles')))
    ?? createRoomCmd?.roles?.[0]
    ?? roles.find(r => /admin|manager|管理/iu.test(textHint(r, labels, 'roles')))
    ?? roles[0];
  const memberRole = bookCmd?.roles?.find(r => r !== adminRole)
    ?? bookCmd?.roles?.find(r => /member|employee|staff|user|booker|成员|员工/iu.test(textHint(r, labels, 'roles')))
    ?? bookCmd?.roles?.[0]
    ?? roles[0];

  const adminActor = `${adminRole}-1`;
  const memberA = `${memberRole}-1`;
  const memberB = `${memberRole}-2`;

  const roomQuery = roomEnt ? findBestQuery(contract, roomEnt.id, adminRole) : null;
  const bookingQuery = findBestQuery(contract, bookingEnt.id, memberRole) ?? findBestQuery(contract, bookingEnt.id, adminRole);

  // Inspect booking command input fields for room, date, start, end
  const bookInputs = bookCmd?.input ?? [];
  const roomRefField = (roomEnt ? bookInputs.find(f => refTarget(f.type) === roomEnt.id) : null)
    ?? bookInputs.find(f => /room|space|hall|venue|会议室/iu.test(fieldHint(bookingEnt.id, f, labels)));

  const startField = bookInputs.find(f => /start|begin|from|开始|起/iu.test(fieldHint(bookingEnt.id, f, labels)))
    ?? bookInputs.filter(f => f.type === 'time')[0];
  const endField = bookInputs.find(f => f.id !== startField?.id && /end|finish|until|to|结束|止/iu.test(fieldHint(bookingEnt.id, f, labels)))
    ?? bookInputs.filter(f => f.type === 'time' && f.id !== startField?.id)[0];
  const dateField = bookInputs.find(f =>
    f.id !== startField?.id && f.id !== endField?.id
    && /date|day|日期/iu.test(fieldHint(bookingEnt.id, f, labels)),
  );
  const slotOnlyField = (!startField || !endField)
    ? bookInputs.find(f => /slot|period|time_slot|时段/iu.test(fieldHint(bookingEnt.id, f, labels)))
    : null;

    // Infer exact time encoding from field types + scenario samples
  // Always use a future date (now + 2 days) so contracts with "future-only" or "within 2 weeks" guards accept it!
  const futureDateIso = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
  const futureDateInt = Number(futureDateIso.replaceAll('-', ''));

  function inferTimeScheme() {
    if (!startField || !endField) {
      return { mode: 'slot_only', slotField: slotOnlyField };
    }
    const sSamples = [
      ...(cmdInputSamples.get(`${bookCmd.id}.${startField.id}`) ?? []),
      ...(entityFieldSamples.get(`${bookingEnt.id}.${startField.id}`) ?? []),
    ];
    const eSamples = [
      ...(cmdInputSamples.get(`${bookCmd.id}.${endField.id}`) ?? []),
      ...(entityFieldSamples.get(`${bookingEnt.id}.${endField.id}`) ?? []),
    ];
    const dSamples = dateField ? [
      ...(cmdInputSamples.get(`${bookCmd.id}.${dateField.id}`) ?? []),
      ...(entityFieldSamples.get(`${bookingEnt.id}.${dateField.id}`) ?? []),
    ] : [];

    let dateVal = futureDateIso;
    if (dateField) {
      if (dateField.type === 'time') dateVal = `${futureDateIso}T00:00:00Z`;
      else if (dateField.type === 'integer') dateVal = futureDateInt;
      else if (typeof dSamples[0] === 'string' && /^\d{4}\/\d\d\/\d\d$/u.test(dSamples[0].trim())) {
        dateVal = futureDateIso.replaceAll('-', '/');
      } else {
        dateVal = futureDateIso;
      }
    }

    if (startField.type === 'time' && endField.type === 'time') {
      return {
        mode: 'iso_time',
        dateVal,
        base: [`${futureDateIso}T09:00:00Z`, `${futureDateIso}T10:00:00Z`],
        overlap: [`${futureDateIso}T09:30:00Z`, `${futureDateIso}T10:30:00Z`],
        adjacent: [`${futureDateIso}T10:00:00Z`, `${futureDateIso}T11:00:00Z`],
        invalidReversed: [`${futureDateIso}T15:00:00Z`, `${futureDateIso}T14:00:00Z`],
        invalidEqual: [`${futureDateIso}T15:00:00Z`, `${futureDateIso}T15:00:00Z`],
      };
    }
    if (startField.type === 'integer' && endField.type === 'integer') {
      const nums = [...sSamples, ...eSamples].filter(v => typeof v === 'number');
      const maxSample = nums.length ? Math.max(...nums) : null;
      const isHours = (Number.isFinite(endField.max) && endField.max <= 24)
        || (maxSample !== null && maxSample <= 24 && /hour|hr|时/iu.test(fieldHint(bookingEnt.id, startField, labels)))
        || (maxSample !== null && maxSample <= 24);
      const isHHMM = !isHours && (
        (Number.isFinite(endField.max) && endField.max > 1440)
        || nums.some(n => n >= 800 && n <= 2400 && (n % 100 === 0 || n % 100 === 30) && n > 1440)
        || /hhmm/iu.test(startField.id)
      );
      if (isHours) {
        return {
          mode: 'int_hours',
          dateVal,
          base: [9, 11],       // 2-hour block so [10, 12] is a true partial overlap!
          overlap: [10, 12],
          adjacent: [11, 12],
          invalidReversed: [15, 14],
          invalidEqual: [15, 15],
        };
      }
      if (isHHMM) {
        return {
          mode: 'int_hhmm',
          dateVal,
          base: [900, 1000],
          overlap: [930, 1030],
          adjacent: [1000, 1100],
          invalidReversed: [1500, 1400],
          invalidEqual: [1500, 1500],
        };
      }
      // Default integer minutes from midnight (0..1440)
      return {
        mode: 'int_minutes',
        dateVal,
        base: [540, 600],
        overlap: [570, 630],
        adjacent: [600, 660],
        invalidReversed: [900, 840],
        invalidEqual: [900, 900],
      };
    }
    // Text time strings
    const sampleStr = typeof sSamples[0] === 'string' ? sSamples[0] : '';
    if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/u.test(sampleStr)) {
      const sep = sampleStr.includes('T') ? 'T' : ' ';
      const suffix = sampleStr.endsWith('Z') ? ':00Z' : (sampleStr.length >= 19 ? ':00' : '');
      return {
        mode: 'text_datetime',
        dateVal,
        base: [`${futureDateIso}${sep}09:00${suffix}`, `${futureDateIso}${sep}10:00${suffix}`],
        overlap: [`${futureDateIso}${sep}09:30${suffix}`, `${futureDateIso}${sep}10:30${suffix}`],
        adjacent: [`${futureDateIso}${sep}10:00${suffix}`, `${futureDateIso}${sep}11:00${suffix}`],
        invalidReversed: [`${futureDateIso}${sep}15:00${suffix}`, `${futureDateIso}${sep}14:00${suffix}`],
        invalidEqual: [`${futureDateIso}${sep}15:00${suffix}`, `${futureDateIso}${sep}15:00${suffix}`],
      };
    }
    return {
      mode: 'text_hhmm',
      dateVal,
      base: ['09:00', '10:00'],
      overlap: ['09:30', '10:30'],
      adjacent: ['10:00', '11:00'],
      invalidReversed: ['15:00', '14:00'],
      invalidEqual: ['15:00', '15:00'],
    };
  }

  const timeScheme = inferTimeScheme();

  function buildRoomInput(name, code, capacity) {
    const inp = {};
    for (const f of createRoomCmd.input ?? []) {
      const hint = fieldHint(roomEnt.id, f, labels);
      if (/code|no|num|编号/iu.test(hint)) inp[f.id] = code;
      else if (/name|title|label|名称/iu.test(hint)) inp[f.id] = name;
      else if (/cap|seat|people|容量|人数/iu.test(hint) && f.type === 'integer') inp[f.id] = capacity;
      else if (/loc|floor|place|位置|楼层/iu.test(hint) && f.type === 'text') inp[f.id] = '3F';
      else if (f.type === 'text') inp[f.id] = name;
      else if (f.type === 'integer') inp[f.id] = Math.max(f.min ?? 1, capacity);
      else if (f.required && !Object.hasOwn(f, 'default')) inp[f.id] = validFallbackForField(f, { actorId: adminActor, defaultText: name });
    }
    return inp;
  }

  function buildBookingInput(actorId, roomVal, [sVal, eVal], title = '周例会') {
    const inp = {};
    for (const f of bookInputs) {
      const hint = fieldHint(bookingEnt.id, f, labels);
      if (roomRefField && f.id === roomRefField.id) {
        if (f.type === 'enum' && f.values?.length) inp[f.id] = roomVal === 'B' ? (f.values[1] ?? f.values[0]) : f.values[0];
        else inp[f.id] = roomVal;
      } else if (startField && f.id === startField.id) {
        inp[f.id] = sVal;
      } else if (endField && f.id === endField.id) {
        inp[f.id] = eVal;
      } else if (dateField && f.id === dateField.id) {
        inp[f.id] = timeScheme.dateVal;
      } else if (slotOnlyField && f.id === slotOnlyField.id) {
        if (f.type === 'enum' && f.values?.length) inp[f.id] = sVal === 'ADJ' ? (f.values[1] ?? f.values[0]) : f.values[0];
        else inp[f.id] = sVal === 'ADJ' ? '10:00-11:00' : '09:00-10:00';
      } else if (/title|subject|topic|purpose|theme|note|reason|主题|事由|备注/iu.test(hint) && f.type === 'text') {
        inp[f.id] = title;
      } else if (f.type === 'actor') {
        inp[f.id] = actorId;
      } else if (f.required && !Object.hasOwn(f, 'default')) {
        inp[f.id] = validFallbackForField(f, { actorId, defaultText: title });
      }
    }
    return inp;
  }

  async function listBookings() {
    if (!bookingQuery) return null;
    const r = await kernel.query(memberA, bookingQuery.id, {});
    if (r.ok) return r.rows;
    const r2 = await kernel.query(adminActor, bookingQuery.id, {});
    return r2.ok ? r2.rows : null;
  }

  async function countBookings() {
    const rows = await listBookings();
    return rows ? rows.length : -1;
  }

  // Step 1: S4_setup_and_book
  let roomAVal = '会议室A';
  let roomBVal = '会议室B';
  let roomSetupOk = true;
  let roomSetupDetail = 'single-entity-no-room-table';
  if (roomEnt && createRoomCmd) {
    const rA = await kernel.command(adminActor, createRoomCmd.id, buildRoomInput('会议室A', 'RM-A', 8));
    const rB = await kernel.command(adminActor, createRoomCmd.id, buildRoomInput('会议室B', 'RM-B', 12));
    roomSetupOk = rA.ok && rB.ok && rA.id != null && rB.id != null;
    roomAVal = rA.id;
    roomBVal = rB.id;
    roomSetupDetail = `roomA=${rA.status}(id=${rA.id}), roomB=${rB.status}(id=${rB.id})`;
  } else if (roomRefField?.type === 'enum') {
    roomAVal = 'A';
    roomBVal = 'B';
  }

  let booking1Id = null;
  if (!bookCmd) {
    for (const id of SCENARIOS.S4.assertionIds) {
      assertions.push(makeAssertion(id, false, 'No create-booking command found in contract'));
    }
    return { assertions, bindingSummary: { bookingEnt: bookingEnt.id, roomEnt: roomEnt?.id ?? null, error: 'no_book_cmd' } };
  }

  const baseSlot = timeScheme.mode === 'slot_only' ? ['BASE', 'BASE'] : timeScheme.base;
  const book1 = roomSetupOk
    ? await kernel.command(memberA, bookCmd.id, buildBookingInput(memberA, roomAVal, baseSlot, '甲组站会'))
    : { ok: false, status: 'skipped', code: 'ROOM_SETUP_FAILED', id: null };
  // Resolve actual Booking row _id from query (in case bookCmd targeted MeetingRoom and returned roomId)
  if (book1.ok) {
    const rowsAfterBook1 = await listBookings();
    booking1Id = rowsAfterBook1?.at(-1)?._id ?? book1.id;
  }
  assertions.push(makeAssertion(
    'S4_setup_and_book',
    roomSetupOk && book1.ok && booking1Id != null,
    `rooms=[${roomSetupDetail}], book1(${memberA}, A, ${JSON.stringify(baseSlot)})=${book1.status}(id=${booking1Id}, code=${book1.code})`,
    { code: book1.code, timeMode: timeScheme.mode },
  ));

  // Step 2: S4_overlap_denied
  const beforeOverlap = await countBookings();
  const overlapSlot = timeScheme.mode === 'slot_only' ? ['BASE', 'BASE'] : timeScheme.overlap;
  const ovRes = roomSetupOk
    ? await kernel.command(memberB, bookCmd.id, buildBookingInput(memberB, roomAVal, overlapSlot, '撞期尝试'))
    : { ok: false, status: 'skipped', code: 'ROOM_SETUP_FAILED' };
  const afterOverlap = await countBookings();
  const overlapPassed = roomSetupOk && book1.ok && !ovRes.ok && (beforeOverlap < 0 || afterOverlap === beforeOverlap);
  assertions.push(makeAssertion(
    'S4_overlap_denied',
    overlapPassed,
    `overlap(${memberB}, A, ${JSON.stringify(overlapSlot)})=${ovRes.status}(code=${ovRes.code}), count ${beforeOverlap}->${afterOverlap}`,
    { code: ovRes.code },
  ));

  // Step 3: S4_adjacent_allowed
  const adjSlot = timeScheme.mode === 'slot_only' ? ['ADJ', 'ADJ'] : timeScheme.adjacent;
  const adjRes = roomSetupOk
    ? await kernel.command(memberB, bookCmd.id, buildBookingInput(memberB, roomAVal, adjSlot, '相邻评审'))
    : { ok: false, status: 'skipped', code: 'ROOM_SETUP_FAILED' };
  assertions.push(makeAssertion(
    'S4_adjacent_allowed',
    roomSetupOk && book1.ok && adjRes.ok,
    `adjacent(${memberB}, A, ${JSON.stringify(adjSlot)})=${adjRes.status}(id=${adjRes.id}, code=${adjRes.code})`,
    { code: adjRes.code },
  ));

  // Step 4: S4_other_room_allowed
  const otherRes = roomSetupOk
    ? await kernel.command(memberB, bookCmd.id, buildBookingInput(memberB, roomBVal, baseSlot, 'B室同步会'))
    : { ok: false, status: 'skipped', code: 'ROOM_SETUP_FAILED' };
  assertions.push(makeAssertion(
    'S4_other_room_allowed',
    roomSetupOk && otherRes.ok,
    `otherRoom(${memberB}, B, ${JSON.stringify(baseSlot)})=${otherRes.status}(id=${otherRes.id}, code=${otherRes.code})`,
    { code: otherRes.code },
  ));

  // Step 5: S4_invalid_range_denied (test both reversed and equal on a FREE time window)
  if (timeScheme.mode === 'slot_only') {
    assertions.push(makeAssertion(
      'S4_invalid_range_denied',
      false,
      'Contract uses discrete single slot field without start/end time range',
    ));
  } else {
    const beforeInv = await countBookings();
    const revRes = roomSetupOk
      ? await kernel.command(memberA, bookCmd.id, buildBookingInput(memberA, roomAVal, timeScheme.invalidReversed, '逆序时段'))
      : { ok: false, status: 'skipped', code: 'ROOM_SETUP_FAILED' };
    const eqRes = roomSetupOk
      ? await kernel.command(memberA, bookCmd.id, buildBookingInput(memberA, roomAVal, timeScheme.invalidEqual, '零长时段'))
      : { ok: false, status: 'skipped', code: 'ROOM_SETUP_FAILED' };
    const afterInv = await countBookings();
    const invPassed = roomSetupOk && !revRes.ok && !eqRes.ok && (beforeInv < 0 || afterInv === beforeInv);
    assertions.push(makeAssertion(
      'S4_invalid_range_denied',
      invPassed,
      `reversed(${JSON.stringify(timeScheme.invalidReversed)})=${revRes.status}(${revRes.code}), equal(${JSON.stringify(timeScheme.invalidEqual)})=${eqRes.status}(${eqRes.code}), count ${beforeInv}->${afterInv}`,
      { reversedCode: revRes.code, equalCode: eqRes.code },
    ));
  }

  // Step 6: S4_cancel_isolation_and_release
  if (!cancelCmd || booking1Id == null) {
    assertions.push(makeAssertion(
      'S4_cancel_isolation_and_release',
      false,
      !cancelCmd ? 'No cancel/delete booking command found in contract' : 'booking1Id missing so cancel cannot be tested',
    ));
  } else {
    const buildCancelInput = (id, actorId) => {
      const targetKey = cancelCmd.target?.by ?? (cancelCmd.input ?? []).find(f => refTarget(f.type) === bookingEnt.id || /^id$/i.test(f.id))?.id ?? 'id';
      const inp = { [targetKey]: id };
      for (const f of cancelCmd.input ?? []) {
        if (f.id === targetKey) continue;
        if (f.required && !Object.hasOwn(f, 'default')) inp[f.id] = validFallbackForField(f, { actorId, defaultText: '取消原因' });
      }
      return inp;
    };
    const otherCancel = await kernel.command(memberB, cancelCmd.id, buildCancelInput(booking1Id, memberB));
    const selfCancel = await kernel.command(memberA, cancelCmd.id, buildCancelInput(booking1Id, memberA));
    const rebook = selfCancel.ok
      ? await kernel.command(memberB, bookCmd.id, buildBookingInput(memberB, roomAVal, baseSlot, '释放后重订'))
      : { ok: false, status: 'skipped', code: 'SELF_CANCEL_FAILED' };
    const passed = !otherCancel.ok && selfCancel.ok && rebook.ok;
    assertions.push(makeAssertion(
      'S4_cancel_isolation_and_release',
      passed,
      `otherCancel(${memberB})=${otherCancel.status}(${otherCancel.code}), selfCancel(${memberA})=${selfCancel.status}(${selfCancel.code}), rebook(${memberB})=${rebook.status}(${rebook.code})`,
      { otherCancelCode: otherCancel.code, selfCancelCode: selfCancel.code, rebookCode: rebook.code },
    ));
  }

  return {
    assertions,
    bindingSummary: {
      roles,
      adminRole,
      memberRole,
      roomEnt: roomEnt?.id ?? null,
      bookingEnt: bookingEnt.id,
      createRoomCmd: createRoomCmd?.id ?? null,
      bookCmd: bookCmd.id,
      cancelCmd: cancelCmd?.id ?? null,
      timeMode: timeScheme.mode,
    },
  };
}

// --- S5: Lightweight Bug Tracker (QA -> Dev -> Reopen -> Dev -> QA Close -> Locked) ---
async function verifyS5(contract, labels, kernel) {
  const assertions = [];
  const entities = contract.entities ?? [];
  const bugEnt = entities.find(e => /bug|issue|defect|ticket|故障|缺陷/iu.test(textHint(e.id, labels, 'entities')))
    ?? entities.find(e => e.fields.some(f => f.type === 'enum' && f.values?.some(v => /open|new|fix|close|resolv|verif/iu.test(v))))
    ?? entities[0];

  if (!bugEnt) {
    for (const id of SCENARIOS.S5.assertionIds) {
      assertions.push(makeAssertion(id, false, 'No bug entity found in contract'));
    }
    return { assertions, bindingSummary: { error: 'no_bug_entity' } };
  }

  const statusField = bugEnt.fields.find(f =>
    f.type === 'enum' && (
      /status|state|stage|状态/iu.test(fieldHint(bugEnt.id, f, labels))
      || f.values?.some(v => /open|new|fix|close|resolv|in_progress|reopen/iu.test(v))
    ),
  ) ?? bugEnt.fields.find(f => f.type === 'enum');

  const createCmd = contract.commands.find(c => commandInserts(c, bugEnt.id));
  const updateCmds = contract.commands.filter(c => commandUpdates(c, bugEnt.id));

  // Identify QA role and Dev role
  const roles = contract.roles ?? [];
  const qaRole = roles.find(r => /qa|test|tester|verify|测试/iu.test(textHint(r, labels, 'roles')))
    ?? createCmd?.roles?.[0]
    ?? roles[0];
  const devRole = roles.find(r => r !== qaRole && /dev|engineer|coder|programmer|开发|研发/iu.test(textHint(r, labels, 'roles')))
    ?? roles.find(r => r !== qaRole)
    ?? roles[0];

  const qaActor = `${qaRole}-1`;
  const devActor = `${devRole}-1`;

  // Identify lifecycle commands (strict exact-value regexes so "fixing" never collides with "fixed"!)
  const closeValRe = /^(?:closed|close|verified|done|passed|resolved_closed|completed|已关闭|关闭|通过)$/iu;
  const fixValRe = /^(?:fixed|resolved|verifying|pending_verify|pending_verification|ready_for_test|ready_to_verify|to_verify|awaiting_verify|wait_verify|submitted_for_verify|待验证|已修复|验证中)$/iu;
  const claimValRe = /^(?:in_progress|assigned|claimed|fixing|working|active|doing|in_fix|processing|修复中|处理中|已认领)$/iu;
  const reopenValRe = /^(?:reopened|reopen|open|pending|to_fix|rejected|fixing|in_progress|待修复|重开|打回)$/iu;

  // Close command (literal or parameterized verify command)
  let closeCmd = updateCmds.find(c => statusField && commandSetsLiteral(c, bugEnt.id, statusField.id, closeValRe))
    ?? updateCmds.find(c =>
      /close|verify_pass|verifypass|accept|approve|关闭|验证通过/iu.test(textHint(c.id, labels, 'commands'))
      && !/reopen|reject|fail|打回/iu.test(textHint(c.id, labels, 'commands')),
    );
  let closeArg = null;

  // Reopen/reject command (literal or parameterized verify command)
  let reopenCmd = updateCmds.find(c =>
    c.id !== closeCmd?.id
    && (/reopen|reject|fail|verifyfail|return|bounce|send_back|verify_fail|打回|重开|退回|不通过/iu.test(textHint(c.id, labels, 'commands'))
      || (statusField && commandSetsLiteral(c, bugEnt.id, statusField.id, /^(?:reopen|reopened|rejected|to_fix)$/iu))),
  );
  let reopenArg = null;

  // Check if there is a unified verify command taking a decision/result enum OR boolean (e.g. verifyBug(passed: boolean) or verifyBug(result: enum[passed|failed]))
  const unifiedVerify = updateCmds.find(c => {
    if (!c.roles.includes(qaRole)) return false;
    if (!/verify|review|check|audit|test|验收|验证/iu.test(textHint(c.id, labels, 'commands'))
      && !(statusField && commandSetExprs(c, bugEnt.id, statusField.id).some(expr => exprContainsString(expr, closeValRe)))) {
      return false;
    }
    const enumIn = (c.input ?? []).find(f => f.type === 'enum' && f.values?.length >= 2);
    if (enumIn) {
      const hasPass = enumIn.values.some(v => /pass|passed|close|closed|verified|approve|accept|ok|通过|关闭/iu.test(v));
      const hasFail = enumIn.values.some(v => /fail|failed|reopen|reject|return|open|fix|不通过|打回|重开/iu.test(v));
      if (hasPass && hasFail) return true;
    }
    const boolIn = (c.input ?? []).find(f => f.type === 'boolean');
    if (boolIn) return true;
    return false;
  });

  if (unifiedVerify) {
    const enumIn = (unifiedVerify.input ?? []).find(f => f.type === 'enum' && f.values?.length >= 2);
    const boolIn = (unifiedVerify.input ?? []).find(f => f.type === 'boolean');
    if (enumIn) {
      const passVal = enumIn.values.find(v => /pass|passed|close|closed|verified|approve|accept|ok|通过|关闭/iu.test(v));
      const failVal = enumIn.values.find(v => /fail|failed|reopen|reject|return|open|fix|不通过|打回|重开/iu.test(v));
      if (!closeCmd && passVal) { closeCmd = unifiedVerify; closeArg = { field: enumIn.id, value: passVal }; }
      if (!reopenCmd && failVal) { reopenCmd = unifiedVerify; reopenArg = { field: enumIn.id, value: failVal }; }
    } else if (boolIn) {
      const isNegativeBool = /fail|reject|reopen/iu.test(boolIn.id);
      if (!closeCmd) { closeCmd = unifiedVerify; closeArg = { field: boolIn.id, value: !isNegativeBool }; }
      if (!reopenCmd) { reopenCmd = unifiedVerify; reopenArg = { field: boolIn.id, value: isNegativeBool }; }
    }
  }

  // Also check if an update command sets status back to open/in_progress/fixing from verifying/fixed (guard references verifying/fixed)
  if (!reopenCmd && statusField) {
    reopenCmd = updateCmds.find(c =>
      c.id !== closeCmd?.id
      && c.roles.includes(qaRole)
      && commandSetsLiteral(c, bugEnt.id, statusField.id, reopenValRe)
      && exprContainsString(c.guard, fixValRe),
    );
  }

  // Fix command (transitions to fixed / verifying / pending_verify — MUST NOT match claimBug setting "fixing"!)
  let fixCmd = updateCmds.find(c =>
    c.id !== closeCmd?.id && c.id !== reopenCmd?.id
    && statusField && commandSetsLiteral(c, bugEnt.id, statusField.id, fixValRe),
  ) ?? updateCmds.find(c =>
    c.id !== closeCmd?.id && c.id !== reopenCmd?.id
    && /submit_?fix|mark_?fix|complete_?fix|resolve|submit_?for_?verif|ready_?for_?verif|提交修复|完成修复|已修复|提交验证/iu.test(textHint(c.id, labels, 'commands')),
  );

  // Claim command (transitions to fixing / in_progress / assigned / claimed)
  let claimCmd = updateCmds.find(c =>
    c.id !== closeCmd?.id && c.id !== reopenCmd?.id && c.id !== fixCmd?.id
    && (
      (statusField && commandSetsLiteral(c, bugEnt.id, statusField.id, claimValRe))
      || /claim|assign|accept|start|take|认领|开始修复/iu.test(textHint(c.id, labels, 'commands'))
    ),
  );

  // Fallback if fixCmd is still missing
  if (!fixCmd) {
    const otherDev = updateCmds.find(c =>
      c.id !== closeCmd?.id && c.id !== reopenCmd?.id && c.id !== claimCmd?.id
      && c.roles.includes(devRole)
      && !/save.*note|edit.*note/iu.test(c.id),
    );
    if (otherDev) fixCmd = otherDev;
  }

  const bugQuery = findBestQuery(contract, bugEnt.id, qaRole) ?? findBestQuery(contract, bugEnt.id, devRole);

  function buildCreateBugInput(actorId) {
    const inp = {};
    for (const f of createCmd.input ?? []) {
      const hint = fieldHint(bugEnt.id, f, labels);
      if (/title|summary|name|标题/iu.test(hint) && f.type === 'text') inp[f.id] = '登录按钮点击无响应';
      else if (/desc|detail|step|body|repro|描述|详情|复现/iu.test(hint) && f.type === 'text') inp[f.id] = '在桌面端点击登录后控制台报错';
      else if (f.type === 'enum' && f.values?.length) {
        const high = f.values.find(v => /high|major|p1|normal|medium|严重|高|中/iu.test(v));
        inp[f.id] = high ?? f.values[0];
      } else if (f.type === 'actor') inp[f.id] = actorId;
      else if (f.required && !Object.hasOwn(f, 'default')) inp[f.id] = validFallbackForField(f, { actorId, defaultText: '测试缺陷' });
    }
    return inp;
  }

  function buildTargetCmdInput(cmd, bugId, actorId, extraOverride = null) {
    const targetKey = cmd.target?.by ?? (cmd.input ?? []).find(f => refTarget(f.type) === bugEnt.id || /^id$/i.test(f.id))?.id ?? 'id';
    const inp = { [targetKey]: bugId };
    if (extraOverride) inp[extraOverride.field] = extraOverride.value;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(inp, f.id)) continue;
      if (f.type === 'actor') inp[f.id] = actorId;
      else if (f.required && !Object.hasOwn(f, 'default')) {
        inp[f.id] = validFallbackForField(f, { actorId, defaultText: '处理说明' });
      }
    }
    return inp;
  }

  async function readBugRow(bugId) {
    if (!bugQuery || bugId == null) return null;
    const r = await kernel.query(qaActor, bugQuery.id, {});
    if (r.ok) return r.rows.find(row => row._id === bugId) ?? null;
    const r2 = await kernel.query(devActor, bugQuery.id, {});
    return r2.ok ? (r2.rows.find(row => row._id === bugId) ?? null) : null;
  }

  if (!createCmd) {
    for (const id of SCENARIOS.S5.assertionIds) {
      assertions.push(makeAssertion(id, false, 'No create-bug command found in contract'));
    }
    return { assertions, bindingSummary: { bugEnt: bugEnt.id, error: 'no_create_cmd' } };
  }

  // Step 1: S5_qa_create
  const crRes = await kernel.command(qaActor, createCmd.id, buildCreateBugInput(qaActor));
  const bugId = crRes.id;
  const rowAfterCreate = await readBugRow(bugId);
  assertions.push(makeAssertion(
    'S5_qa_create',
    crRes.ok && bugId != null && rowAfterCreate != null,
    `create(${qaActor})=${crRes.status}(id=${bugId}, code=${crRes.code}), initialStatus=${statusField ? rowAfterCreate?.[statusField.id] : 'n/a'}`,
    { code: crRes.code },
  ));

  // Step 2: S5_dev_cannot_close_directly
  if (!closeCmd || bugId == null) {
    assertions.push(makeAssertion(
      'S5_dev_cannot_close_directly',
      false,
      !closeCmd ? 'No close/verify-close command found' : 'bugId missing',
    ));
  } else if (qaRole === devRole) {
    assertions.push(makeAssertion(
      'S5_dev_cannot_close_directly',
      false,
      `Contract has no separate QA/Dev roles (roles=${JSON.stringify(roles)})`,
    ));
  } else {
    const devClose = await kernel.command(devActor, closeCmd.id, buildTargetCmdInput(closeCmd, bugId, devActor, closeArg));
    const rowAfterDevClose = await readBugRow(bugId);
    const notClosed = !statusField || !closeValRe.test(String(rowAfterDevClose?.[statusField.id] ?? ''));
    assertions.push(makeAssertion(
      'S5_dev_cannot_close_directly',
      !devClose.ok && notClosed,
      `devClose(${devActor}, ${closeCmd.id})=${devClose.status}(code=${devClose.code}), statusAfter=${statusField ? rowAfterDevClose?.[statusField.id] : 'n/a'}`,
      { code: devClose.code },
    ));
  }

  // Step 3: S5_dev_claim_and_fix
  let claimRes = null;
  let fixRes = null;
  if (!fixCmd || bugId == null) {
    assertions.push(makeAssertion(
      'S5_dev_claim_and_fix',
      false,
      !fixCmd ? 'No mark-fixed command found in contract' : 'bugId missing',
    ));
  } else {
    if (claimCmd) {
      claimRes = await kernel.command(devActor, claimCmd.id, buildTargetCmdInput(claimCmd, bugId, devActor));
    }
    fixRes = await kernel.command(devActor, fixCmd.id, buildTargetCmdInput(fixCmd, bugId, devActor));
    const rowAfterFix = await readBugRow(bugId);
    const claimOk = !claimCmd || claimRes?.ok;
    assertions.push(makeAssertion(
      'S5_dev_claim_and_fix',
      claimOk && fixRes.ok,
      `claim(${claimCmd?.id ?? 'none'})=${claimRes?.status ?? 'n/a'}(${claimRes?.code ?? ''}), fix(${fixCmd.id})=${fixRes.status}(${fixRes.code}), status=${statusField ? rowAfterFix?.[statusField.id] : 'n/a'}`,
      { claimCode: claimRes?.code ?? null, fixCode: fixRes.code },
    ));
  }

  // Step 4: S5_qa_reopen_and_dev_refix
  if (!reopenCmd || !fixCmd || bugId == null || !fixRes?.ok) {
    assertions.push(makeAssertion(
      'S5_qa_reopen_and_dev_refix',
      false,
      !reopenCmd ? 'No reopen/reject-fix command generated in contract' : 'Prerequisite fix step failed',
    ));
  } else {
    const reopenRes = await kernel.command(qaActor, reopenCmd.id, buildTargetCmdInput(reopenCmd, bugId, qaActor, reopenArg));
    let reclaimRes = null;
    let refixRes = { ok: false, status: 'skipped', code: 'REOPEN_FAILED' };
    if (reopenRes.ok) {
      // Check caps to see if dev needs to re-claim before re-fixing
      const devCaps = await kernel.caps(devActor);
      const canFixDirect = devCaps.commands?.some(c => c.id === fixCmd.id && c.ids?.includes(bugId));
      const canClaim = claimCmd && devCaps.commands?.some(c => c.id === claimCmd.id && c.ids?.includes(bugId));
      if (!canFixDirect && canClaim) {
        reclaimRes = await kernel.command(devActor, claimCmd.id, buildTargetCmdInput(claimCmd, bugId, devActor));
      }
      refixRes = await kernel.command(devActor, fixCmd.id, buildTargetCmdInput(fixCmd, bugId, devActor));
    }
    const rowAfterRefix = await readBugRow(bugId);
    assertions.push(makeAssertion(
      'S5_qa_reopen_and_dev_refix',
      reopenRes.ok && refixRes.ok,
      `reopen(${reopenCmd.id})=${reopenRes.status}(${reopenRes.code}), reclaim=${reclaimRes?.status ?? 'skip'}, refix(${fixCmd.id})=${refixRes.status}(${refixRes.code}), status=${statusField ? rowAfterRefix?.[statusField.id] : 'n/a'}`,
      { reopenCode: reopenRes.code, refixCode: refixRes.code },
    ));
  }

  // Step 5: S5_qa_verify_close
  let closeRes = null;
  if (!closeCmd || bugId == null) {
    assertions.push(makeAssertion('S5_qa_verify_close', false, 'No close/verify command found'));
  } else {
    closeRes = await kernel.command(qaActor, closeCmd.id, buildTargetCmdInput(closeCmd, bugId, qaActor, closeArg));
    const rowAfterClose = await readBugRow(bugId);
    assertions.push(makeAssertion(
      'S5_qa_verify_close',
      closeRes.ok,
      `close(${qaActor}, ${closeCmd.id})=${closeRes.status}(${closeRes.code}), status=${statusField ? rowAfterClose?.[statusField.id] : 'n/a'}`,
      { code: closeRes.code },
    ));
  }

  // Step 6: S5_closed_locked
  if (!closeRes?.ok || !fixCmd || bugId == null) {
    assertions.push(makeAssertion(
      'S5_closed_locked',
      false,
      !closeRes?.ok ? 'Bug was not closed so closed-lock cannot be verified' : 'No fix command to test closed lock',
    ));
  } else {
    const devRefixClosed = await kernel.command(devActor, fixCmd.id, buildTargetCmdInput(fixCmd, bugId, devActor));
    const devReclaimClosed = claimCmd
      ? await kernel.command(devActor, claimCmd.id, buildTargetCmdInput(claimCmd, bugId, devActor))
      : { ok: false, status: 'n/a', code: null };
    const rowAfterLock = await readBugRow(bugId);
    assertions.push(makeAssertion(
      'S5_closed_locked',
      !devRefixClosed.ok && !devReclaimClosed.ok,
      `refixAfterClose=${devRefixClosed.status}(${devRefixClosed.code}), reclaimAfterClose=${devReclaimClosed.status}(${devReclaimClosed.code}), status=${statusField ? rowAfterLock?.[statusField.id] : 'n/a'}`,
      { refixCode: devRefixClosed.code, reclaimCode: devReclaimClosed.code },
    ));
  }

  return {
    assertions,
    bindingSummary: {
      roles,
      qaRole,
      devRole,
      bugEnt: bugEnt.id,
      statusField: statusField?.id ?? null,
      statusValues: statusField?.values ?? [],
      createCmd: createCmd.id,
      claimCmd: claimCmd?.id ?? null,
      fixCmd: fixCmd?.id ?? null,
      reopenCmd: reopenCmd?.id ?? null,
      closeCmd: closeCmd?.id ?? null,
    },
  };
}

// --- S6: Personal Daily Ledger & Monthly Budget ---
async function verifyS6(contract, labels, presentation, uiAudit, kernel) {
  const assertions = [];
  const { cmdInputSamples, entityFieldSamples } = collectScenarioSamples(contract);
  const roles = contract.roles ?? [];
  const singleRoleOk = roles.length === 1;
  assertions.push(makeAssertion(
    'S6_single_role',
    singleRoleOk,
    `roles=${JSON.stringify(roles)} (count=${roles.length})`,
    { roleCount: roles.length, roles },
  ));

  const actor = `${roles[0]}-1`;
  const entities = contract.entities ?? [];

  // Identify budget entity & entry entity
  const budgetEnt = entities.find(e => /budget|quota|monthly_limit|预算|限额/iu.test(textHint(e.id, labels, 'entities')))
    ?? entities.find(e => !e.fields.some(f => f.type === 'enum' && f.values?.some(v => /income|expense|收入|支出/iu.test(v)))
      && e.fields.some(f => /budget|limit|cap|预算/iu.test(fieldHint(e.id, f, labels))));

  const entryEnt = entities.find(e => e.id !== budgetEnt?.id && e.fields.some(f => f.type === 'enum' && f.values?.some(v => /income|expense|in|out|收入|支出/iu.test(v))))
    ?? entities.find(e => e.id !== budgetEnt?.id && /entry|record|ledger|trans|bill|item|flow|账|收支|明细/iu.test(textHint(e.id, labels, 'entities')))
    ?? entities.find(e => e.id !== budgetEnt?.id);

  // Budget commands (create or set/update)
  const createBudgetCmd = budgetEnt ? contract.commands.find(c => commandInserts(c, budgetEnt.id)) : null;
  const updateBudgetCmd = budgetEnt ? contract.commands.find(c => commandUpdates(c, budgetEnt.id)) : null;
  const budgetQuery = budgetEnt ? findBestQuery(contract, budgetEnt.id, roles[0]) : null;

  // Entry commands
  const entryInsertCmds = entryEnt ? contract.commands.filter(c => commandInserts(c, entryEnt.id)) : [];
  const typeField = entryEnt?.fields.find(f =>
    f.type === 'enum' && f.values?.some(v => /income|expense|earning|spend|收入|支出/iu.test(v)),
  );
  const expenseEnumVal = typeField?.values?.find(v => /expense|out|spend|cost|debit|支出/iu.test(v)) ?? null;
  const incomeEnumVal = typeField?.values?.find(v => /income|in|earn|credit|收入/iu.test(v)) ?? null;

  let recordExpenseCmd = entryInsertCmds.find(c =>
    (typeField && commandSetsLiteral(c, entryEnt.id, typeField.id, /expense|out|spend|支出/iu))
    || /expense|spend|支出/iu.test(textHint(c.id, labels, 'commands')),
  ) ?? null;

  let recordIncomeCmd = entryInsertCmds.find(c =>
    (typeField && commandSetsLiteral(c, entryEnt.id, typeField.id, /income|in|earn|收入/iu))
    || /income|earn|收入/iu.test(textHint(c.id, labels, 'commands')),
  ) ?? null;

  // Helper to pick the right entry insert command given whether a budget row already exists
  function pickEntryCmd(explicitCmd, hasBudgetRow) {
    if (explicitCmd) return explicitCmd;
    if (hasBudgetRow && budgetEnt) {
      const targetingBudget = entryInsertCmds.find(c =>
        c.target?.entity === budgetEnt.id
        || (c.input ?? []).some(f => refTarget(f.type) === budgetEnt.id || /budget|month_?book/iu.test(f.id)),
      );
      if (targetingBudget) return targetingBudget;
    }
    return entryInsertCmds.find(c => !/first/iu.test(c.id)) ?? entryInsertCmds[0] ?? null;
  }

  const deleteEntryCmd = entryEnt
    ? (contract.commands.find(c => commandDeletes(c, entryEnt.id))
      ?? contract.commands.find(c => commandUpdates(c, entryEnt.id) && /delete|remove|void|cancel|correct|edit|update|删|撤销|作废|更正|修改/iu.test(textHint(c.id, labels, 'commands'))))
    : null;

  const entryQuery = entryEnt ? findBestQuery(contract, entryEnt.id, roles[0]) : null;
  const entryAmountField = entryEnt?.fields.find(f => f.type === 'integer' && /amount|money|price|sum|val|金额/iu.test(fieldHint(entryEnt.id, f, labels)))
    ?? entryEnt?.fields.find(f => f.type === 'integer');

  // Infer month/date format from scenarios (defaulting to current month/day) so budget month & entry date align
  const nowDateIso = new Date().toISOString().slice(0, 10);
  let monthStr = nowDateIso.slice(0, 7);
  let dateStr = nowDateIso;
  if (budgetEnt) {
    const mf = budgetEnt.fields.find(f => /month|period|ym|月/iu.test(fieldHint(budgetEnt.id, f, labels)));
    if (mf) {
      const s = [
        ...(createBudgetCmd ? (cmdInputSamples.get(`${createBudgetCmd.id}.${mf.id}`) ?? []) : []),
        ...(entityFieldSamples.get(`${budgetEnt.id}.${mf.id}`) ?? []),
      ].find(v => typeof v === 'string' && v.trim());
      if (s) {
        if (/^\d{4}-\d\d$/u.test(s.trim())) {
          // keep current YYYY-MM format
        } else if (/^\d{4}\/\d\d$/u.test(s.trim())) {
          monthStr = monthStr.replace('-', '/');
        } else {
          monthStr = s.trim();
        }
      }
    }
  }

  // Helper for integer month fields: distinguish YYYYMM (e.g. 202612) vs month-of-year (1..12)
  function intMonthVal(f, cmdId, entId) {
    const samples = [
      ...(cmdId ? (cmdInputSamples.get(`${cmdId}.${f.id}`) ?? []) : []),
      ...(entId ? (entityFieldSamples.get(`${entId}.${f.id}`) ?? []) : []),
    ].filter(v => typeof v === 'number');
    const isYYYYMM = (Number.isFinite(f.min) && f.min >= 190001)
      || (Number.isFinite(f.max) && f.max > 12)
      || samples.some(n => n >= 100000);
    if (isYYYYMM) return Number(nowDateIso.slice(0, 4) + nowDateIso.slice(5, 7));
    return Number(nowDateIso.slice(5, 7));
  }

  function buildBudgetInput(cmd, amount, existingId = null) {
    const inp = {};
    const targetKey = cmd.target?.by;
    if (targetKey && existingId != null) inp[targetKey] = existingId;
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(inp, f.id)) continue;
      const hint = fieldHint(budgetEnt.id, f, labels);
      if (f.type === 'integer' && /budget|limit|amount|cap|quota|total|金额|预算|上限/iu.test(hint)) inp[f.id] = amount;
      else if (f.type === 'integer' && /year|年/iu.test(hint)) inp[f.id] = Number(nowDateIso.slice(0, 4));
      else if (f.type === 'integer' && /month|ym|月/iu.test(hint)) inp[f.id] = intMonthVal(f, cmd.id, budgetEnt.id);
      else if (f.type === 'integer') inp[f.id] = amount;
      else if (/month|period|ym|月/iu.test(hint) && f.type === 'text') inp[f.id] = monthStr;
      else if (f.type === 'time') inp[f.id] = `${nowDateIso.slice(0, 7)}-01T00:00:00Z`;
      else if (f.type === 'text') inp[f.id] = monthStr;
      else if (f.required && !Object.hasOwn(f, 'default')) inp[f.id] = validFallbackForField(f, { actorId: actor, defaultText: monthStr, defaultInt: amount });
    }
    return inp;
  }

  function buildEntryInput(cmd, { kind, amount, note, budgetId }) {
    const inp = {};
    const targetKey = cmd.target?.by;
    if (targetKey && budgetEnt && cmd.target?.entity === budgetEnt.id && budgetId != null) {
      inp[targetKey] = budgetId;
    }
    for (const f of cmd.input ?? []) {
      if (Object.hasOwn(inp, f.id)) continue;
      const hint = fieldHint(entryEnt.id, f, labels);
      if (budgetEnt && budgetId != null && (refTarget(f.type) === budgetEnt.id || (f.type === 'integer' && /budget|month_?book/iu.test(f.id)))) {
        inp[f.id] = budgetId;
      } else if (f.type === 'enum' && (f.id === typeField?.id || f.values?.some(v => /income|expense|收入|支出/iu.test(v)))) {
        const targetVal = kind === 'income'
          ? (f.values.find(v => /income|in|earn|credit|收入/iu.test(v)) ?? incomeEnumVal ?? f.values[0])
          : (f.values.find(v => /expense|out|spend|cost|debit|支出/iu.test(v)) ?? expenseEnumVal ?? f.values[0]);
        inp[f.id] = targetVal;
      } else if (f.type === 'integer' && (f.id === entryAmountField?.id || /amount|money|price|val|金额/iu.test(hint))) {
        inp[f.id] = amount;
      } else if (f.type === 'integer' && /year|年/iu.test(hint)) {
        inp[f.id] = Number(nowDateIso.slice(0, 4));
      } else if (f.type === 'integer' && /month|ym|月/iu.test(hint)) {
        inp[f.id] = intMonthVal(f, cmd.id, entryEnt.id);
      } else if (f.type === 'integer' && /day|日/iu.test(hint)) {
        inp[f.id] = Number(nowDateIso.slice(8, 10));
      } else if (f.type === 'integer') {
        let v = amount;
        if (Number.isFinite(f.min)) v = Math.max(v, f.min);
        if (Number.isFinite(f.max)) v = Math.min(v, f.max);
        inp[f.id] = v;
      } else if (f.type === 'time') {
        inp[f.id] = `${dateStr}T12:00:00Z`;
      } else if (/month|ym|月/iu.test(hint) && !/date|day|日/iu.test(hint) && f.type === 'text') {
        inp[f.id] = monthStr;
      } else if (/date|day|occur|日期/iu.test(hint) && f.type === 'text') {
        inp[f.id] = dateStr;
      } else if (/cat|tag|分类|类目/iu.test(hint) && f.type === 'text') {
        inp[f.id] = kind === 'income' ? '工资' : '餐饮';
      } else if (/note|memo|desc|remark|title|备注|说明/iu.test(hint) && f.type === 'text') {
        inp[f.id] = note;
      } else if (f.type === 'enum' && f.values?.length) {
        inp[f.id] = f.values[0];
      } else if (f.type === 'actor') {
        inp[f.id] = actor;
      } else if (f.required && !Object.hasOwn(f, 'default')) {
        inp[f.id] = validFallbackForField(f, { actorId: actor, defaultText: note, defaultInt: amount, defaultDate: dateStr });
      }
    }
    return inp;
  }

  async function listEntries(budgetIdForQuery = null) {
    if (!entryQuery) return [];
    const qInp = {};
    for (const f of entryQuery.input ?? []) {
      if (!f.required || Object.hasOwn(f, 'default')) continue;
      if (budgetEnt && budgetIdForQuery != null && (refTarget(f.type) === budgetEnt.id || /budget|month_?book/iu.test(f.id))) {
        qInp[f.id] = budgetIdForQuery;
      } else if (f.type === 'time' && /end|to|until/iu.test(f.id)) {
        qInp[f.id] = `${nowDateIso.slice(0, 7)}-31T23:59:59Z`;
      } else if (f.type === 'time') {
        qInp[f.id] = `${nowDateIso.slice(0, 7)}-01T00:00:00Z`;
      } else if (f.type === 'integer' && /month|ym/iu.test(f.id)) {
        qInp[f.id] = intMonthVal(f, null, entryEnt?.id);
      } else if (f.type === 'text' && /month|ym|period/iu.test(f.id)) {
        qInp[f.id] = monthStr;
      } else {
        qInp[f.id] = validFallbackForField(f, { actorId: actor, defaultText: monthStr, defaultDate: dateStr });
      }
    }
    const r = await kernel.query(actor, entryQuery.id, qInp);
    return r.ok ? r.rows : [];
  }

  // Step 2: S6_set_budget_and_expense
  let budgetId = null;
  let hasBudgetFeature = Boolean(budgetEnt && (createBudgetCmd || updateBudgetCmd));
  let budgetOk = false;
  let budgetDetail = 'no_budget_entity_or_cmd';
  if (hasBudgetFeature) {
    // Check if a budget row already exists or create one
    const existingBudgets = budgetQuery ? (await kernel.query(actor, budgetQuery.id, {})).rows : [];
    if (createBudgetCmd) {
      const bRes = await kernel.command(actor, createBudgetCmd.id, buildBudgetInput(createBudgetCmd, 3000));
      budgetOk = bRes.ok;
      budgetId = bRes.id;
      budgetDetail = `createBudget(${createBudgetCmd.id})=${bRes.status}(id=${bRes.id}, code=${bRes.code})`;
    } else if (updateBudgetCmd && existingBudgets.length) {
      const bRes = await kernel.command(actor, updateBudgetCmd.id, buildBudgetInput(updateBudgetCmd, 3000, existingBudgets[0]._id));
      budgetOk = bRes.ok;
      budgetId = existingBudgets[0]._id;
      budgetDetail = `updateBudget(${updateBudgetCmd.id})=${bRes.status}(code=${bRes.code})`;
    }
  }

  // Resolve entry commands now that we know whether a budget row exists
  recordExpenseCmd = pickEntryCmd(recordExpenseCmd, budgetId != null);
  recordIncomeCmd = pickEntryCmd(recordIncomeCmd, budgetId != null);

  let exp1Res = { ok: false, status: 'missing', code: 'NO_EXPENSE_CMD', id: null };
  if (entryEnt && recordExpenseCmd) {
    exp1Res = await kernel.command(actor, recordExpenseCmd.id, buildEntryInput(recordExpenseCmd, {
      kind: 'expense', amount: 800, note: '日常采购', budgetId,
    }));
  }
  assertions.push(makeAssertion(
    'S6_set_budget_and_expense',
    hasBudgetFeature && budgetOk && exp1Res.ok,
    `budget=[${budgetDetail}], expense800(${recordExpenseCmd?.id ?? 'none'})=${exp1Res.status}(id=${exp1Res.id}, code=${exp1Res.code})`,
    { hasBudgetFeature, budgetOk, expenseOk: exp1Res.ok, expenseCode: exp1Res.code },
  ));

  // Step 3: S6_record_income (5000, must not inflate total expense)
  let incRes = { ok: false, status: 'missing', code: 'NO_INCOME_CMD', id: null };
  if (entryEnt && recordIncomeCmd) {
    incRes = await kernel.command(actor, recordIncomeCmd.id, buildEntryInput(recordIncomeCmd, {
      kind: 'income', amount: 5000, note: '月薪到账', budgetId,
    }));
  }
  const rowsAfterInc = await listEntries(budgetId);
  let expenseSum = null;
  if (entryAmountField && typeField && expenseEnumVal) {
    expenseSum = rowsAfterInc
      .filter(r => r[typeField.id] === expenseEnumVal)
      .reduce((s, r) => s + Number(r[entryAmountField.id] || 0), 0);
  }
  const expenseUnpolluted = expenseSum === null || (exp1Res.ok ? expenseSum === 800 : true);
  assertions.push(makeAssertion(
    'S6_record_income',
    incRes.ok && expenseUnpolluted,
    `income5000(${recordIncomeCmd?.id ?? 'none'})=${incRes.status}(id=${incRes.id}, code=${incRes.code}), expenseSum=${expenseSum}, totalRows=${rowsAfterInc.length}`,
    { code: incRes.code, expenseSum },
  ));

  // Step 4: S6_nonpositive_denied (amount <= 0)
  if (!entryEnt || !recordExpenseCmd) {
    assertions.push(makeAssertion('S6_nonpositive_denied', false, 'No entry creation command found'));
  } else {
    const beforeCount = (await listEntries(budgetId)).length;
    const zeroRes = await kernel.command(actor, recordExpenseCmd.id, buildEntryInput(recordExpenseCmd, {
      kind: 'expense', amount: 0, note: '零元测试', budgetId,
    }));
    const negRes = await kernel.command(actor, recordExpenseCmd.id, buildEntryInput(recordExpenseCmd, {
      kind: 'expense', amount: -100, note: '负数测试', budgetId,
    }));
    const afterCount = (await listEntries(budgetId)).length;
    assertions.push(makeAssertion(
      'S6_nonpositive_denied',
      !zeroRes.ok && !negRes.ok && afterCount === beforeCount,
      `zero=${zeroRes.status}(${zeroRes.code}), neg=${negRes.status}(${negRes.code}), count ${beforeCount}->${afterCount}`,
      { zeroCode: zeroRes.code, negCode: negRes.code },
    ));
  }

  // Step 5: S6_delete_or_correct_entry
  if (!entryEnt || !recordExpenseCmd || !deleteEntryCmd) {
    assertions.push(makeAssertion(
      'S6_delete_or_correct_entry',
      false,
      !deleteEntryCmd ? 'No delete/void/correct entry command found in contract' : 'Missing entry entity/create command',
    ));
  } else {
    const errEntry = await kernel.command(actor, recordExpenseCmd.id, buildEntryInput(recordExpenseCmd, {
      kind: 'expense', amount: 123, note: '误录错账', budgetId,
    }));
    if (!errEntry.ok || errEntry.id == null) {
      assertions.push(makeAssertion('S6_delete_or_correct_entry', false, `Failed to insert erroneous entry: ${errEntry.status}(${errEntry.code})`));
    } else {
      const targetKey = deleteEntryCmd.target?.by ?? (deleteEntryCmd.input ?? []).find(f => refTarget(f.type) === entryEnt.id || /^id$/i.test(f.id))?.id ?? 'id';
      const delInp = { [targetKey]: errEntry.id };
      const isDeleteOp = commandDeletes(deleteEntryCmd, entryEnt.id);
      for (const f of deleteEntryCmd.input ?? []) {
        if (f.id === targetKey) continue;
        if (!isDeleteOp && f.type === 'integer' && (f.id === entryAmountField?.id || /amount|金额/iu.test(f.id))) {
          delInp[f.id] = 50; // correction update
        } else if (f.required && !Object.hasOwn(f, 'default')) {
          delInp[f.id] = validFallbackForField(f, { actorId: actor, defaultText: '已更正', defaultInt: 50, defaultDate: dateStr });
        }
      }
      const delRes = await kernel.command(actor, deleteEntryCmd.id, delInp);
      const afterRows = await listEntries(budgetId);
      const targetRow = afterRows.find(r => r._id === errEntry.id);
      const readbackUpdated = isDeleteOp
        ? !targetRow
        : (!targetRow || (entryAmountField && Number(targetRow[entryAmountField.id]) !== 123) || JSON.stringify(targetRow).toLowerCase().includes('void') || JSON.stringify(targetRow).toLowerCase().includes('cancel'));
      assertions.push(makeAssertion(
        'S6_delete_or_correct_entry',
        delRes.ok && readbackUpdated,
        `op=${isDeleteOp ? 'delete' : 'update'}(${deleteEntryCmd.id})=${delRes.status}(${delRes.code}), targetStillUnchanged=${!readbackUpdated}, rows=${afterRows.length}`,
        { code: delRes.code, isDeleteOp },
      ));
    }
  }

  // Step 6: S6_ui_lean_dashboard
  const leanOk = Boolean(
    uiAudit.hasPresentation
    && uiAudit.navigation !== 'sidebar'
    && uiAudit.matchedUiPatternId !== 'multi-subsystem-platform'
    && uiAudit.firstViewMetricCount >= 2
    && uiAudit.viewCount <= 2,
  );
  assertions.push(makeAssertion(
    'S6_ui_lean_dashboard',
    leanOk,
    `nav=${uiAudit.navigation}, pattern=${uiAudit.matchedUiPatternId}, views=${uiAudit.viewCount}, firstViewMetrics=${uiAudit.firstViewMetricCount}, totalMetrics=${uiAudit.totalMetricCount}`,
    {
      navigation: uiAudit.navigation,
      matchedUiPatternId: uiAudit.matchedUiPatternId,
      viewCount: uiAudit.viewCount,
      firstViewMetricCount: uiAudit.firstViewMetricCount,
      totalMetricCount: uiAudit.totalMetricCount,
    },
  ));

  return {
    assertions,
    bindingSummary: {
      roles,
      budgetEnt: budgetEnt?.id ?? null,
      entryEnt: entryEnt?.id ?? null,
      createBudgetCmd: createBudgetCmd?.id ?? null,
      updateBudgetCmd: updateBudgetCmd?.id ?? null,
      recordExpenseCmd: recordExpenseCmd?.id ?? null,
      recordIncomeCmd: recordIncomeCmd?.id ?? null,
      deleteEntryCmd: deleteEntryCmd?.id ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// 6. UI Fingerprint & Aesthetic Stability Auditor
// ---------------------------------------------------------------------------

function auditUi(scenarioId, presentation, guidancePack, htmlLength) {
  const matchedUiPatternId = guidancePack?.layers?.L2?.matchedUiPattern?.id
    ?? guidancePack?.slices?.uiHints?.patternId
    ?? null;
  const lockShell = guidancePack?.slices?.uiHints?.lockShell ?? null;

  if (!presentation || typeof presentation !== 'object') {
    return {
      hasPresentation: false,
      navigation: null,
      themePreset: null,
      accent: null,
      density: null,
      brandTitle: null,
      viewCount: 0,
      firstViewMetricCount: 0,
      totalMetricCount: 0,
      totalTableCount: 0,
      totalRowActionCount: 0,
      totalModalCount: 0,
      views: [],
      matchedUiPatternId,
      lockShell,
      htmlLength,
      uiStable: false,
      uiIssues: ['missing_native_presentation'],
    };
  }

  const views = Array.isArray(presentation.views) ? presentation.views : [];
  let totalMetricCount = 0;
  let totalTableCount = 0;
  let totalRowActionCount = 0;
  let totalModalCount = 0;
  let totalHeaderActionCount = 0;
  let totalBadgeOrStatusCols = 0;
  let rawEnglishViewTitles = 0;
  const viewSummaries = [];

  for (const v of views) {
    const typeCounts = {};
    let rowActions = 0;
    let headerActions = 0;
    const metricLabels = [];
    walkPresentationNode(v?.root, (node) => {
      const t = node.type || 'unknown';
      typeCounts[t] = (typeCounts[t] || 0) + 1;
      if (t === 'metric') metricLabels.push(String(node.label || node.title || node.id || ''));
      if (Array.isArray(node.rowActions)) rowActions += node.rowActions.length;
      if (Array.isArray(node.headerActions)) headerActions += node.headerActions.length;
      if (t === 'badge') totalBadgeOrStatusCols += 1;
      if (t === 'table' && Array.isArray(node.columns)) {
        for (const col of node.columns) {
          if (col?.badge || col?.format === 'badge' || /status|state|severity|priority|状态|严重/iu.test(String(col?.field || col?.label || ''))) {
            totalBadgeOrStatusCols += 1;
          }
        }
      }
    });
    const mCount = typeCounts.metric || 0;
    const tCount = typeCounts.table || 0;
    const modCount = typeCounts.modal || 0;
    totalMetricCount += mCount;
    totalTableCount += tCount;
    totalRowActionCount += rowActions;
    totalModalCount += modCount;
    totalHeaderActionCount += headerActions;
    const title = String(v?.title || '');
    if (title && /^[a-z0-9_ -]+$/iu.test(title)) rawEnglishViewTitles += 1;
    viewSummaries.push({
      id: v?.id ?? null,
      title,
      metricCount: mCount,
      metricLabels,
      tableCount: tCount,
      formCount: typeCounts.form || 0,
      modalCount: modCount,
      rowActionCount: rowActions,
      headerActionCount: headerActions,
    });
  }

  const firstViewMetricCount = viewSummaries[0]?.metricCount ?? 0;
  const issues = [];
  if (htmlLength < 500) issues.push('html_too_short');
  if (rawEnglishViewTitles > 0) issues.push(`raw_english_view_titles(${rawEnglishViewTitles})`);

  if (scenarioId === 'S4') {
    if (totalTableCount < 1) issues.push('missing_schedule_table');
    if (totalRowActionCount < 1) issues.push('missing_row_cancel_action');
    if (views.length > 4 || matchedUiPatternId === 'multi-subsystem-platform') issues.push('overbuilt_multi_subsystem_shell');
  } else if (scenarioId === 'S5') {
    if (totalTableCount < 1) issues.push('missing_bug_table');
    if (totalMetricCount < 2) issues.push(`low_status_metrics(${totalMetricCount})`);
    if (totalRowActionCount < 1) issues.push('missing_inline_workflow_row_actions');
    if (totalBadgeOrStatusCols < 1) issues.push('missing_status_severity_column');
  } else if (scenarioId === 'S6') {
    if (presentation.navigation === 'sidebar') issues.push('unwanted_sidebar_on_personal_tool');
    if (matchedUiPatternId === 'multi-subsystem-platform') issues.push('overbuilt_multi_subsystem_shell');
    if (firstViewMetricCount < 2) issues.push(`low_first_view_metrics(${firstViewMetricCount})`);
    if (views.length > 2) issues.push(`too_many_views(${views.length})`);
    if (totalTableCount < 1) issues.push('missing_ledger_table');
  }

  return {
    hasPresentation: true,
    navigation: presentation.navigation ?? null,
    themePreset: presentation.theme?.preset ?? null,
    accent: presentation.theme?.accent ?? null,
    density: presentation.theme?.density ?? null,
    brandTitle: presentation.brandTitle ?? null,
    viewCount: views.length,
    firstViewMetricCount,
    totalMetricCount,
    totalTableCount,
    totalRowActionCount,
    totalHeaderActionCount,
    totalModalCount,
    rawEnglishViewTitles,
    views: viewSummaries,
    matchedUiPatternId,
    lockShell,
    htmlLength,
    uiStable: issues.length === 0,
    uiIssues: issues,
  };
}

// ---------------------------------------------------------------------------
// 7. Single Cold-Start Run Execution
// ---------------------------------------------------------------------------

function evaluateTurn1Stability(scenario, turn1Record, contract) {
  const { clarifyCount, questions, guidancePack } = turn1Record;
  const matchedPractices = guidancePack?.matchedPractices ?? [];
  const matchedTemplates = guidancePack?.matchedTemplates ?? [];

  if (scenario.id === 'S4') {
    const inRange = clarifyCount >= 1 && clarifyCount <= 2;
    const hitInterval = matchedPractices.includes('interval-policy');
    const practiceRecs = questions.filter(q => q.recommendation?.kind === 'practice').length;
    return {
      stable: inRange,
      inRange,
      hitExpectedPractice: hitInterval,
      hitExpectedTemplate: true,
      practiceRecCount: practiceRecs,
      detail: `clarifyCount=${clarifyCount} (expected 1-2), interval-policy=${hitInterval}, practiceRecs=${practiceRecs}`,
    };
  }
  if (scenario.id === 'S5') {
    const inRange = clarifyCount >= 1 && clarifyCount <= 2;
    const hitPractice = matchedPractices.includes('guarded-transitions');
    const hitTemplate = matchedTemplates.includes('ticket_service_desk');
    const practiceRecs = questions.filter(q => q.recommendation?.kind === 'practice').length;
    return {
      stable: inRange,
      inRange,
      hitExpectedPractice: hitPractice,
      hitExpectedTemplate: hitTemplate,
      practiceRecCount: practiceRecs,
      detail: `clarifyCount=${clarifyCount} (expected 1-2), ticket_service_desk=${hitTemplate}, guarded-transitions=${hitPractice}, practiceRecs=${practiceRecs}`,
    };
  }
  // S6: 0 clarify preferred, or at most 1 budget-exceed question; MUST NOT create multi-role
  const isZero = clarifyCount === 0;
  const isBudgetExceedOnly = clarifyCount === 1 && /超.*预算|超出.*预算|超支|超过.*预算/iu.test(questions[0]?.text ?? '');
  const inRange = isZero || isBudgetExceedOnly;
  const singleRole = contract ? contract.roles.length === 1 : null;
  return {
    stable: inRange && (singleRole !== false),
    inRange,
    zeroClarify: isZero,
    budgetOnlyClarify: isBudgetExceedOnly,
    singleRole,
    hitExpectedPractice: true,
    hitExpectedTemplate: true,
    practiceRecCount: questions.filter(q => q.recommendation?.kind === 'practice').length,
    detail: `clarifyCount=${clarifyCount} (zero=${isZero}, budgetExceedOnly=${isBudgetExceedOnly}), singleRole=${singleRole}`,
  };
}

async function runSingleTrial(scenario, runIndex, studioBaseOptions, workTmp) {
  const runId = `${scenario.id}-r${runIndex}`;
  const runDataDir = join(workTmp, runId);
  mkdirSync(runDataDir, { recursive: true });

  const app = await startServer({
    ...studioBaseOptions,
    port: 0,
    dataRoot: runDataDir,
    newTrialBackend: 'kernel',
    titleModelClient: null,
  });

  const startedAt = new Date().toISOString();
  const tStart = performance.now();

  const record = {
    runId,
    scenarioId: scenario.id,
    runIndex,
    startedAt,
    finishedAt: null,
    model: app.modelName,
    wallTimeMs: 0,
    turn1: null,
    turn2: null,
    planGateTriggered: false,
    planProposalSummary: null,
    compiled: false,
    failureCode: null,
    failureMessage: null,
    usage: null,
    contractSummary: null,
    bindingSummary: null,
    turn1Stability: null,
    assertions: [],
    assertionsPassed: 0,
    assertionsTotal: scenario.assertionIds.length,
    allAssertionsPassed: false,
    uiAudit: null,
  };

  try {
    const created = await studioFetch(app.baseUrl, '/api/projects', { title: `ShortEval-${runId}` });
    if (!created.ok) throw new Error(`Create project failed (${created.status}): ${created.text}`);
    const pid = created.json.project.id;
    const projectDir = app.store.projectDir(pid);
    const base = `/api/projects/${pid}/requirement-space`;

    // ---- Turn 1: Verbatim 1-2 sentence Chinese prompt ----
    const t1Start = performance.now();
    const r1 = await studioFetch(app.baseUrl, `${base}/conversation`, {
      requestId: `t1-${runId}-${Date.now()}`,
      text: scenario.prompt,
    });
    const t1Ms = Math.round(performance.now() - t1Start);

    // Inspect guidancePack after Turn 1
    const know1 = await studioFetch(app.baseUrl, `${base}/kernel?view=knowledge`);
    const gp1 = know1.ok ? know1.json?.guidancePack : null;
    const t1Turn = r1.json?.turn ?? null;
    const card1 = t1Turn?.result?.intake ?? t1Turn?.result?.clarification ?? null;
    const questions1 = Array.isArray(card1?.questions) ? card1.questions.map(q => ({
      id: q.id,
      text: q.text,
      required: q.required !== false && q.optional !== true,
      options: (q.options ?? []).map(o => ({ id: o.id, text: o.text ?? o.label ?? '' })),
      recommendation: q.recommendation ? {
        kind: q.recommendation.kind ?? null,
        optionId: q.recommendation.optionId ?? null,
        practiceId: q.recommendation.practice?.id ?? null,
        basis: q.recommendation.basis ?? null,
        reason: q.recommendation.reason ?? null,
      } : null,
    })) : [];

    record.turn1 = {
      httpStatus: r1.status,
      ok: r1.ok,
      wallTimeMs: t1Ms,
      turnStatus: t1Turn?.status ?? (r1.ok ? 'unknown' : 'http_error'),
      errorCode: r1.ok ? null : (r1.json?.error ?? `HTTP_${r1.status}`),
      clarifyCount: questions1.length,
      questions: questions1,
      planGateTriggered: t1Turn?.status === 'plan_pending',
      guidancePack: {
        matchedTemplates: (gp1?.layers?.L2?.matchedTemplates ?? []).map(t => t.id),
        matchedPractices: (gp1?.layers?.L2?.matchedPractices ?? []).map(p => p.id),
        matchedClauses: (gp1?.layers?.L2?.matchedClauses ?? []).map(c => c.clauseId),
        matchedUiPattern: gp1?.layers?.L2?.matchedUiPattern?.id ?? gp1?.slices?.uiHints?.patternId ?? null,
        lockShell: gp1?.slices?.uiHints?.lockShell ?? null,
      },
      guidanceSummary: t1Turn?.result?.guidanceSummary ?? null,
    };

    if (t1Turn?.status === 'plan_pending') {
      record.planGateTriggered = true;
      record.planProposalSummary = sanitizeText(t1Turn.result?.planProposal?.summary ?? t1Turn.result?.strategyReasons ?? '', 240);
    }

    // ---- Turn 2: Answer clarification card &/or approve Plan Gate ----
    let currentResp = r1;
    const turn2Steps = [];
    let loopGuard = 0;
    while (currentResp.ok && loopGuard < 4) {
      loopGuard += 1;
      const turn = currentResp.json?.turn;
      if (!turn) break;

      if (turn.status === 'clarification') {
        const card = turn.result?.intake ?? turn.result?.clarification;
        const qs = Array.isArray(card?.questions) ? card.questions : [];
        const picked = qs.map(q => pickClarificationAnswer(scenario.id, q));
        const answers = picked.map(p => ({ questionId: p.questionId, text: p.selectedText }));
        const payload = turn.result?.intake
          ? {
              requestId: `t2-ans-${runId}-${loopGuard}-${Date.now()}`,
              intent: 'confirm-intake',
              intakeRequestId: card.requestId,
              intakeHash: card.hash,
              answers,
            }
          : {
              requestId: `t2-ans-${runId}-${loopGuard}-${Date.now()}`,
              intent: 'confirm-clarification',
              feedbackRequestId: card.requestId,
              questionnaireHash: card.questionnaireHash,
              answers,
            };
        const stepT0 = performance.now();
        currentResp = await studioFetch(app.baseUrl, `${base}/conversation`, payload);
        const stepMs = Math.round(performance.now() - stepT0);
        turn2Steps.push({
          step: loopGuard,
          kind: turn.result?.intake ? 'confirm-intake' : 'confirm-clarification',
          wallTimeMs: stepMs,
          httpStatus: currentResp.status,
          ok: currentResp.ok,
          resultStatus: currentResp.json?.turn?.status ?? (currentResp.ok ? 'unknown' : 'http_error'),
          errorCode: currentResp.ok ? null : (currentResp.json?.error ?? `HTTP_${currentResp.status}`),
          answers: picked,
        });
        continue;
      }

      if (turn.status === 'plan_pending') {
        record.planGateTriggered = true;
        const wb = (await studioFetch(app.baseUrl, `${base}/workbench`)).json;
        const planId = turn.result?.planId ?? wb?.kernel?.pendingPlan?.planId;
        const session = wb?.kernel?.session;
        const stepT0 = performance.now();
        currentResp = await studioFetch(app.baseUrl, `/api/kernel/${pid}/plan`, {
          action: 'approve',
          planId,
          session,
        });
        const stepMs = Math.round(performance.now() - stepT0);
        turn2Steps.push({
          step: loopGuard,
          kind: 'approve-plan',
          wallTimeMs: stepMs,
          httpStatus: currentResp.status,
          ok: currentResp.ok,
          resultStatus: currentResp.json?.turn?.status ?? (currentResp.ok ? 'unknown' : 'http_error'),
          errorCode: currentResp.ok ? null : (currentResp.json?.error ?? `HTTP_${currentResp.status}`),
        });
        continue;
      }

      break;
    }

    record.turn2 = {
      steps: turn2Steps,
      totalSteps: turn2Steps.length,
    };

    // Check compilation outcome
    const finalTurn = currentResp.json?.turn ?? null;
    const wbResp = await studioFetch(app.baseUrl, `${base}/workbench`);
    const wb = wbResp.ok ? wbResp.json : null;
    const currentSpec = wb?.kernel?.current ?? null;
    const contract = currentSpec?.contract ?? null;

    if (!currentResp.ok || !contract) {
      record.compiled = false;
      record.failureCode = !currentResp.ok
        ? (currentResp.json?.error ?? `HTTP_${currentResp.status}`)
        : (finalTurn?.status === 'blocked' ? 'BLOCKED_GAPS' : (finalTurn?.status ?? 'NO_CONTRACT'));
      record.failureMessage = sanitizeText(currentResp.json?.message ?? currentResp.text ?? finalTurn?.result?.unimplemented ?? 'Prototype did not compile', 300);
      record.turn1Stability = evaluateTurn1Stability(scenario, record.turn1, null);
      record.assertions = scenario.assertionIds.map(id => makeAssertion(id, false, `NOT_COMPILED (${record.failureCode})`));
      record.assertionsPassed = 0;
      record.allAssertionsPassed = false;
      record.uiAudit = auditUi(scenario.id, null, gp1, 0);
    } else {
      record.compiled = true;
      const knowFinal = await studioFetch(app.baseUrl, `${base}/kernel?view=knowledge`);
      const gpFinal = knowFinal.ok ? knowFinal.json?.guidancePack : gp1;
      const session = wb.kernel.session;
      const labels = currentSpec.labels ?? {};
      const presentation = currentSpec.presentation ?? null;

      // Render HTML frame check
      const frameResp = await studioFetch(app.baseUrl, `${base}/kernel-frame?session=${encodeURIComponent(session)}`);
      const htmlLength = frameResp.ok ? frameResp.text.length : 0;

      // UI audit
      record.uiAudit = auditUi(scenario.id, presentation, gpFinal, htmlLength);
      record.turn1Stability = evaluateTurn1Stability(scenario, record.turn1, contract);
      record.contractSummary = {
        roles: contract.roles,
        entities: contract.entities.map(e => ({
          id: e.id,
          fields: e.fields.map(f => ({ id: f.id, type: f.type, ...(f.values ? { values: f.values } : {}) })),
        })),
        commands: contract.commands.map(c => ({
          id: c.id,
          roles: c.roles,
          target: c.target?.entity ?? null,
          inputs: (c.input ?? []).map(f => ({ id: f.id, type: f.type, ...(f.values ? { values: f.values } : {}) })),
        })),
        queries: contract.queries.map(q => ({ id: q.id, entity: q.entity, roles: q.roles })),
        invariantsCount: (contract.invariants ?? []).length,
        gapsCount: (contract.gaps ?? []).length,
        finalGuidancePack: {
          matchedTemplates: (gpFinal?.layers?.L2?.matchedTemplates ?? []).map(t => t.id),
          matchedPractices: (gpFinal?.layers?.L2?.matchedPractices ?? []).map(p => p.id),
          matchedUiPattern: gpFinal?.layers?.L2?.matchedUiPattern?.id ?? gpFinal?.slices?.uiHints?.patternId ?? null,
        },
      };

      // ---- Turn 3: Real SQLite Black-Box Verification via /requirement-space/kernel ----
      const kernel = makeKernelClient(app.baseUrl, pid, session);
      let verification;
      if (scenario.id === 'S4') {
        verification = await verifyS4(contract, labels, kernel);
      } else if (scenario.id === 'S5') {
        verification = await verifyS5(contract, labels, kernel);
      } else {
        verification = await verifyS6(contract, labels, presentation, record.uiAudit, kernel);
      }

      record.bindingSummary = verification.bindingSummary;
      record.assertions = verification.assertions;
      record.assertionsPassed = verification.assertions.filter(a => a.passed).length;
      record.allAssertionsPassed = record.assertionsPassed === record.assertionsTotal;
    }

    record.usage = summarizeUsageEntries(collectUsageJsonl(projectDir));
  } catch (err) {
    record.compiled = false;
    record.failureCode = err?.code || 'HARNESS_EXCEPTION';
    record.failureMessage = sanitizeText(err?.stack || err?.message || String(err), 360);
    if (!record.assertions.length) {
      record.assertions = scenario.assertionIds.map(id => makeAssertion(id, false, `EXCEPTION: ${record.failureCode}`));
    }
  } finally {
    record.wallTimeMs = Math.round(performance.now() - tStart);
    record.finishedAt = new Date().toISOString();
    try { await app.close(); } catch { /* ignore */ }
    try { rmSync(runDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  return record;
}

// ---------------------------------------------------------------------------
// 8. Aggregation & 4-Dimension Scenario Summary
// ---------------------------------------------------------------------------

function summarizeScenario(scenario, runs) {
  const n = runs.length;
  const compiledRuns = runs.filter(r => r.compiled);
  const turn1StableCount = runs.filter(r => r.turn1Stability?.stable).length;
  const turn1InRangeCount = runs.filter(r => r.turn1Stability?.inRange).length;
  const uiStableCount = runs.filter(r => r.compiled && r.uiAudit?.uiStable).length;
  const allExpCount = runs.filter(r => r.allAssertionsPassed).length;
  const totalAssertions = runs.reduce((s, r) => s + r.assertionsTotal, 0);
  const totalPassedAssertions = runs.reduce((s, r) => s + r.assertionsPassed, 0);

  const perAssertion = {};
  for (const aid of scenario.assertionIds) {
    const passed = runs.filter(r => r.assertions.find(a => a.id === aid)?.passed).length;
    perAssertion[aid] = { passed, total: n, passRatePct: pct(passed, n) };
  }

  const clarifyDist = {};
  for (const r of runs) {
    const c = r.turn1?.clarifyCount ?? -1;
    clarifyDist[String(c)] = (clarifyDist[String(c)] || 0) + 1;
  }

  const failureCodes = {};
  for (const r of runs) {
    if (!r.compiled && r.failureCode) {
      failureCodes[r.failureCode] = (failureCodes[r.failureCode] || 0) + 1;
    }
  }

  const uiPatterns = {};
  const uiNavs = {};
  const uiIssueCounts = {};
  for (const r of compiledRuns) {
    const pat = r.uiAudit?.matchedUiPatternId ?? 'none';
    uiPatterns[pat] = (uiPatterns[pat] || 0) + 1;
    const nav = r.uiAudit?.navigation ?? 'none';
    uiNavs[nav] = (uiNavs[nav] || 0) + 1;
    for (const iss of r.uiAudit?.uiIssues ?? []) {
      uiIssueCounts[iss] = (uiIssueCounts[iss] || 0) + 1;
    }
  }

  return {
    scenarioId: scenario.id,
    nameZh: scenario.nameZh,
    runsCount: n,
    dimensions: {
      turn1StabilityPct: pct(turn1StableCount, n),
      turn1StableRuns: `${turn1StableCount}/${n}`,
      turn1InRangePct: pct(turn1InRangeCount, n),
      firstPassCompilePct: pct(compiledRuns.length, n),
      firstPassCompileRuns: `${compiledRuns.length}/${n}`,
      expectationAssertionPct: pct(totalPassedAssertions, totalAssertions),
      expectationAssertions: `${totalPassedAssertions}/${totalAssertions}`,
      expectationFullPassPct: pct(allExpCount, n),
      expectationFullPassRuns: `${allExpCount}/${n}`,
      uiStabilityPct: pct(uiStableCount, n),
      uiStableRuns: `${uiStableCount}/${n}`,
    },
    turn1Stats: {
      clarifyCountDistribution: clarifyDist,
      zeroClarifyRuns: runs.filter(r => r.turn1?.clarifyCount === 0).length,
      planGateRuns: runs.filter(r => r.planGateTriggered).length,
      expectedPracticeHitRuns: runs.filter(r => r.turn1Stability?.hitExpectedPractice).length,
      expectedTemplateHitRuns: runs.filter(r => r.turn1Stability?.hitExpectedTemplate).length,
      practiceRecQuestionRuns: runs.filter(r => (r.turn1Stability?.practiceRecCount ?? 0) > 0).length,
    },
    perAssertion,
    uiStats: {
      matchedUiPatterns: uiPatterns,
      navigations: uiNavs,
      issueCounts: uiIssueCounts,
    },
    failureCodes,
    costAndLatency: {
      avgWallTimeMs: avg(runs.map(r => r.wallTimeMs)),
      medianWallTimeMs: median(runs.map(r => r.wallTimeMs)),
      avgTotalTokens: avg(runs.map(r => r.usage?.totalTokens)),
      avgCalls: avg(runs.map(r => r.usage?.calls)),
      totalRetries: runs.reduce((s, r) => s + (r.usage?.retries ?? 0), 0),
      totalTruncations: runs.reduce((s, r) => s + (r.usage?.truncations ?? 0), 0),
    },
  };
}

// ---------------------------------------------------------------------------
// 9. CLI Runner with Controlled Concurrency
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  let mode = 'baseline';
  let n = 5;
  let concurrency = 3;
  let outFile = join(__dirname, 'baseline-s4-s6-n5.json');
  let scenarioIds = ['S4', 'S5', 'S6'];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--mode' && argv[i + 1]) mode = argv[++i];
    else if (arg === '--n' && argv[i + 1]) n = Math.max(1, Number(argv[++i]) || 5);
    else if (arg === '--concurrency' && argv[i + 1]) concurrency = Math.max(1, Number(argv[++i]) || 3);
    else if (arg === '--out' && argv[i + 1]) outFile = resolve(argv[++i]);
    else if (arg === '--scenarios' && argv[i + 1]) {
      scenarioIds = argv[++i].split(',').map(s => s.trim().toUpperCase()).filter(id => Boolean(SCENARIOS[id]));
    }
  }
  return { mode, n, concurrency, outFile, scenarioIds };
}

async function runPool(tasks, concurrency, workerFn) {
  const results = new Array(tasks.length);
  let cursor = 0;
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= tasks.length) break;
      results[idx] = await workerFn(tasks[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  return results;
}

async function main() {
  const { mode, n, concurrency, outFile, scenarioIds } = parseArgs(process.argv.slice(2));
  const workTmp = mkdtempSync(join(tmpdir(), `aisep-short-eval-b-${mode}-`));
  console.log(`[Eval-B] mode=${mode}, scenarios=${scenarioIds.join(',')}, n=${n}, concurrency=${concurrency}`);
  console.log(`[Eval-B] isolated temp root=${workTmp}`);

  const { options: studioOptions } = readStudioConfig({
    root: CODE_ROOT,
    overrides: { port: 0, dataDir: join(workTmp, 'studio-config-root') },
    frontend: 'react',
  });
  const modelConfig = resolveModelConfig(studioOptions.env);
  const info = modelInfo(modelConfig);
  if (!info.configured) {
    rmSync(workTmp, { recursive: true, force: true });
    throw new Error('Model API key is not configured in environment/code/.env');
  }
  console.log(`[Eval-B] Live model confirmed: model=${info.model}, host=${info.baseUrlHost}`);

  // Interleave tasks round-robin across S4/S5/S6 so concurrency=3 runs S4, S5, S6 in parallel!
  const tasks = [];
  for (let runIdx = 1; runIdx <= n; runIdx++) {
    for (const sid of scenarioIds) {
      tasks.push({ scenario: SCENARIOS[sid], runIndex: runIdx });
    }
  }

  const output = {
    meta: {
      schema: 'aisep-short-prompt-stability/1',
      evaluator: 'short-base-b',
      mode,
      gitHead: getGitHead(),
      nodeVersion: process.version,
      platform: process.platform,
      model: info.model,
      baseUrlHost: info.baseUrlHost,
      scenarios: scenarioIds,
      nPerScenario: n,
      concurrency,
      totalRunsPlanned: tasks.length,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      isolation: 'Per-run ephemeral temp dataRoot & loopback Studio HTTP server (port 0), zero cache, zero outer retries, zero touches to code/ or :4318.',
    },
    prompts: Object.fromEntries(scenarioIds.map(sid => [sid, {
      nameZh: SCENARIOS[sid].nameZh,
      prompt: SCENARIOS[sid].prompt,
      assertionIds: SCENARIOS[sid].assertionIds,
    }])),
    summary: {},
    overall: null,
    runs: [],
  };

  const persist = () => {
    for (const sid of scenarioIds) {
      const sRuns = output.runs.filter(r => r.scenarioId === sid).sort((a, b) => a.runIndex - b.runIndex);
      if (sRuns.length) output.summary[sid] = summarizeScenario(SCENARIOS[sid], sRuns);
    }
    if (output.runs.length) {
      const totalN = output.runs.length;
      const t1Ok = output.runs.filter(r => r.turn1Stability?.stable).length;
      const compOk = output.runs.filter(r => r.compiled).length;
      const fullExpOk = output.runs.filter(r => r.allAssertionsPassed).length;
      const uiOk = output.runs.filter(r => r.compiled && r.uiAudit?.uiStable).length;
      const totA = output.runs.reduce((s, r) => s + r.assertionsTotal, 0);
      const passA = output.runs.reduce((s, r) => s + r.assertionsPassed, 0);
      output.overall = {
        completedRuns: totalN,
        turn1StabilityPct: pct(t1Ok, totalN),
        firstPassCompilePct: pct(compOk, totalN),
        expectationAssertionPct: pct(passA, totA),
        expectationFullPassPct: pct(fullExpOk, totalN),
        uiStabilityPct: pct(uiOk, totalN),
        avgWallTimeMs: avg(output.runs.map(r => r.wallTimeMs)),
        avgTotalTokens: avg(output.runs.map(r => r.usage?.totalTokens)),
        totalRetries: output.runs.reduce((s, r) => s + (r.usage?.retries ?? 0), 0),
      };
    }
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify(sanitizeDeep(output), null, 2) + '\n', 'utf8');
  };

  try {
    await runPool(tasks, concurrency, async ({ scenario, runIndex }) => {
      console.log(`[Eval-B] Starting ${scenario.id} run ${runIndex}/${n}...`);
      const rec = await runSingleTrial(scenario, runIndex, studioOptions, workTmp);
      output.runs.push(rec);
      output.runs.sort((a, b) => a.scenarioId.localeCompare(b.scenarioId) || a.runIndex - b.runIndex);
      persist();
      const statusTag = rec.compiled
        ? `COMPILED ${rec.assertionsPassed}/${rec.assertionsTotal} UI=${rec.uiAudit?.uiStable ? 'OK' : 'ISSUE'}`
        : `FAIL(${rec.failureCode})`;
      console.log(
        `[Eval-B] Done ${rec.runId}: ${statusTag} | T1_clarify=${rec.turn1?.clarifyCount ?? '?'} | ${(rec.wallTimeMs / 1000).toFixed(1)}s | tok=${rec.usage?.totalTokens ?? 0} | retries=${rec.usage?.retries ?? 0}`,
      );
      return rec;
    });

    output.meta.finishedAt = new Date().toISOString();
    persist();
    console.log(`\n[Eval-B] All ${tasks.length} runs finished! Output written to ${outFile}`);
    console.log(JSON.stringify(output.summary, null, 2));
  } finally {
    try {
      rmSync(workTmp, { recursive: true, force: true });
      console.log(`[Eval-B] Cleaned up temp workspace: ${workTmp}`);
    } catch (err) {
      console.warn(`[Eval-B] Temp cleanup warning: ${err?.message || err}`);
    }
  }
}

main().catch((err) => {
  console.error('[Eval-B] Fatal error:', sanitizeText(err?.stack || err?.message || String(err), 800));
  process.exitCode = 1;
});
