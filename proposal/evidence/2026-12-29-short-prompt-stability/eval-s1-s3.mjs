#!/usr/bin/env node
// AISEP Short-Prompt (1-2 Sentences) Small-App Stability Benchmark: S1, S2, S3
//
// Evaluates 1-2 sentence natural Chinese prompts with realistic 2-turn human simulation
// and adaptive real SQLite Kernel/HTTP black-box verification + UI morphology audit.
//
// Usage:
//   node eval-s1-s3.mjs --mode baseline --n 5 --concurrency 3 --out baseline-s1-s3-n5.json
//   node eval-s1-s3.mjs --mode after --n 10 --concurrency 3 --out after-s1-s3-n10.json
//
// Strict safety invariants:
//   - NEVER modifies code/
//   - NEVER touches :4318 production data directory
//   - NEVER reads, logs, or persists .env secrets or API keys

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
import { modelInfo, resolveModelConfig } from '../../../code/server/model.mjs';

// ---------------------------------------------------------------------------
// 1. Verbatim 1-2 Sentence Scenarios (S1, S2, S3)
// ---------------------------------------------------------------------------

const SCENARIOS = Object.freeze({
  S1: {
    id: 'S1',
    slug: 's1_inventory_erp',
    category: '小型 ERP · 轻量进销存',
    nameZh: 'S1：小团队轻量进销存（采购入库与领料出库）',
    expectedAssertionCount: 6,
    prompt: '我想做一个小团队用的采购入库和领料出库工具，能登记商品库存，入库加库存、出库减库存，库存不够就不让出。',
  },
  S2: {
    id: 'S2',
    slug: 's2_expense_approval',
    category: '审批协作 · 小公司费用报销',
    nameZh: 'S2：小公司费用报销（员工提报→主管审批→财务打款）',
    expectedAssertionCount: 6,
    prompt: '帮我做一个小公司费用报销工具，员工提报销单，主管审批通过后财务打款。',
  },
  S3: {
    id: 'S3',
    slug: 's3_pingpong_scorer',
    category: '公认规则工具 · 乒乓球计分器',
    nameZh: 'S3：乒乓球计分器（实时加分与开新一局）',
    expectedAssertionCount: 6,
    prompt: '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。',
  },
});

const SCENARIO_ORDER = ['S1', 'S2', 'S3'];

// ---------------------------------------------------------------------------
// 2. Sanitization, Git & Telemetry Utilities
// ---------------------------------------------------------------------------

const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/giu;
const KEY_ASSIGN_RE = /\b(?:api[_-]?key|secret|password|authorization)\s*[:=]\s*[^\s'",;]+/giu;

function sanitizeText(val, maxLen = 400) {
  if (val === null || val === undefined) return '';
  const str = typeof val === 'string' ? val : JSON.stringify(val);
  return str
    .replace(SECRET_RE, '[REDACTED]')
    .replace(KEY_ASSIGN_RE, '[REDACTED]')
    .slice(0, maxLen);
}

function sanitizeDeep(obj) {
  if (typeof obj === 'string') {
    return obj.replace(SECRET_RE, '[REDACTED]').replace(KEY_ASSIGN_RE, '[REDACTED]');
  }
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
      waves: found.waves.map((w) => ({ id: w.id, entities: w.entities })),
    };
  }
  return { decomposed: false, waveCount: 1, waves: null };
}

function readGuidancePackSummary(projectDir) {
  const file = join(projectDir, 'kernel', 'guidance-pack.json');
  if (!existsSync(file)) return null;
  try {
    const pack = JSON.parse(readFileSync(file, 'utf8'));
    const l2 = pack?.layers?.L2 ?? {};
    return {
      packHash: pack.packHash ?? null,
      specNumber: pack.specNumber ?? null,
      matchedTemplates: (l2.matchedTemplates ?? []).map((t) => ({
        id: t.id,
        layer: t.layer ?? null,
        score: t.score ?? null,
      })),
      matchedTemplateIds: (l2.matchedTemplates ?? []).map((t) => t.id),
      matchedPractices: (l2.matchedPractices ?? []).map((p) => ({
        id: p.id,
        title: Array.isArray(p.title) ? p.title[0] : (p.title ?? null),
      })),
      matchedPracticeIds: (l2.matchedPractices ?? []).map((p) => p.id),
      matchedUiPattern: l2.matchedUiPattern
        ? {
            patternId: l2.matchedUiPattern.patternId ?? null,
            navigation: l2.matchedUiPattern.navigation ?? null,
            themePreset: l2.matchedUiPattern.themePreset ?? null,
            accent: l2.matchedUiPattern.accent ?? null,
            density: l2.matchedUiPattern.density ?? null,
            radius: l2.matchedUiPattern.radius ?? null,
            lockShell: l2.matchedUiPattern.lockShell ?? null,
            reason: sanitizeText(l2.matchedUiPattern.reason, 200),
          }
        : null,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 3. Turn 1 Question Extraction & Turn 2 Human Answer Simulation
// ---------------------------------------------------------------------------

function extractQuestionRecords(questions) {
  return (questions ?? []).map((q, idx) => {
    const rec = q.recommendation ?? null;
    const practiceId = rec?.practice?.id ?? (typeof rec?.practice === 'string' ? rec.practice : null);
    const hitsPractice = rec?.kind === 'practice' || Boolean(practiceId);
    const options = (q.options ?? []).map((o, j) => ({
      index: j,
      id: o.id ?? `o${j}`,
      text: sanitizeText(o.text ?? o.label ?? '', 240),
    }));
    return {
      index: idx,
      id: q.id ?? `q${idx}`,
      text: sanitizeText(q.text ?? q.question ?? '', 300),
      required: q.required !== false && q.optional !== true,
      options,
      recommendation: rec
        ? {
            kind: rec.kind ?? null,
            optionId: rec.optionId ?? null,
            basis: rec.basis ?? null,
            practiceId,
            reason: sanitizeText(rec.reason ?? '', 240),
          }
        : null,
      hitsPractice,
    };
  });
}

function pickHumanOption(scenarioId, qRec) {
  const options = qRec.options ?? [];
  if (!options.length) {
    const fallbackByScenario = {
      S1: '按轻量化直接生效处理，仓管员负责登记商品和出入库，普通成员可查看和领料。',
      S2: '员工只看自己的报销单，主管和财务看流转范围内的单据；驳回后可修改重提或结束。',
      S3: '按标准 11 分制计分，10 平后须领先 2 分获胜，决出胜负后锁定比分，支持开新一局。',
    };
    return {
      questionId: qRec.id,
      questionText: qRec.text,
      selectedIndex: -1,
      selectedOptionId: null,
      selectedText: fallbackByScenario[scenarioId] ?? '按常见轻量做法处理',
      usedFreeText: true,
      selectionReason: 'no_options_available_fallback',
    };
  }

  const qText = qRec.text || '';
  const optTexts = options.map((o) => o.text || '');
  const firstOpt = options[0];
  const firstIsRec = !qRec.recommendation?.optionId || qRec.recommendation.optionId === firstOpt.id;

  const choose = (idx, selectionReason) => ({
    questionId: qRec.id,
    questionText: qRec.text,
    selectedIndex: idx,
    selectedOptionId: options[idx].id,
    selectedText: options[idx].text,
    usedFreeText: false,
    selectionReason,
  });

  const findIdx = (positiveRe, negativeRe = null) =>
    optTexts.findIndex((t) => positiveRe.test(t) && (!negativeRe || !negativeRe.test(t)));

  if (scenarioId === 'S1') {
    // Question about approval / direct effect on stock in/out
    if (/审批|审核|确认|直接生效|先申请|流转/u.test(qText)) {
      const idx = findIdx(/直接生效|无需审批|不审批|直接入库|直接出库|直接扣减|即时/u, /必须审批|先审批/u);
      if (idx >= 0) return choose(idx, idx === 0 && firstIsRec ? 'first_recommended_matches_direct_effect' : 'matched_direct_effect_option');
    }
    // Question about roles / permissions / division of labor
    if (/角色|分工|权限|谁可以|成员|仓管|采购/u.test(qText)) {
      const idx = findIdx(/分工|仓管|管理员.*领料|分开|不同角色|区分|各自/u);
      if (idx >= 0) return choose(idx, idx === 0 && firstIsRec ? 'first_recommended_matches_role_split' : 'matched_role_split_option');
    }
    // Question about negative stock / shortage
    if (/不足|不够|负库存|超库存/u.test(qText)) {
      const idx = findIdx(/拒绝|不允许|禁止|阻止/u);
      if (idx >= 0) return choose(idx, idx === 0 && firstIsRec ? 'first_recommended_matches_stock_guard' : 'matched_stock_guard_option');
    }
    if (firstIsRec) return choose(0, 'first_recommended_default_fit');
    return choose(0, 'first_option_default');
  }

  if (scenarioId === 'S2') {
    // Question about visibility / privacy isolation between employees
    if (/可见|隐私|互看|查看范围|别人|其他员工|看自己/u.test(qText)) {
      const idx = findIdx(/只看自己|仅自己|仅本人|互不可见|不可见|不能看别人|隔离/u, /全员可见|互相可见|都能看/u);
      if (idx >= 0) return choose(idx, idx === 0 && firstIsRec ? 'first_recommended_matches_peer_isolation' : 'matched_peer_isolation_option');
    }
    // Question about rejection / resubmission handling
    if (/驳回|拒绝|退回|不通过|打回/u.test(qText)) {
      const idx = findIdx(/驳回|退回|修改|重提|结束|终态/u);
      if (idx >= 0) return choose(idx, idx === 0 && firstIsRec ? 'first_recommended_matches_rejection' : 'matched_rejection_option');
    }
    // Question about approval / payment rules
    if (/审批|打款|财务|主管|自批/u.test(qText)) {
      const idx = findIdx(/主管审批.*财务打款|通过后.*打款|禁止自批|按流程/u);
      if (idx >= 0) return choose(idx, idx === 0 && firstIsRec ? 'first_recommended_matches_workflow' : 'matched_workflow_option');
    }
    if (firstIsRec) return choose(0, 'first_recommended_default_fit');
    return choose(0, 'first_option_default');
  }

  if (scenarioId === 'S3') {
    // Question about scoring rules (standard 11-point rule + 10-10 win by 2 + lock)
    if (/分制|规则|获胜|胜负|结束|锁定|计分|11/u.test(qText)) {
      const idxStrict = findIdx(/11\s*分.*(?:领先\s*2|净胜\s*2|10\s*平)|(?:标准|国际|常规).*11\s*分/u, /不限制|自由计分|无限/u);
      if (idxStrict >= 0) return choose(idxStrict, idxStrict === 0 && firstIsRec ? 'first_recommended_matches_standard_11pt' : 'matched_standard_11pt_option');
      const idx11 = findIdx(/11/u, /21\s*分|不限制|自由/u);
      if (idx11 >= 0) return choose(idx11, idx11 === 0 && firstIsRec ? 'first_recommended_matches_11pt' : 'matched_11pt_option');
    }
    // Question about single game vs match / best-of-N
    if (/单局|多局|五局|三局|局数|赛制/u.test(qText)) {
      const idx = findIdx(/单局|一局|随时开新一局|简洁/u);
      if (idx >= 0) return choose(idx, idx === 0 && firstIsRec ? 'first_recommended_matches_single_game' : 'matched_single_game_option');
    }
    if (firstIsRec) return choose(0, 'first_recommended_default_fit');
    return choose(0, 'first_option_default');
  }

  return choose(0, 'first_option_default');
}

// ---------------------------------------------------------------------------
// 4. Deterministic Fingerprints (Contract & Presentation UI + S3 Audit)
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
      fields: (e.fields ?? []).map((f) => `${f.id}:${f.type}${f.values ? `[${f.values.join('|')}]` : ''}`),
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

function extractUiFingerprint(presentation, scenarioId = null, contract = null) {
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
  let displayTextCount = 0;
  let topLevelButtonCount = 0;
  let repeatCount = 0;
  const topLevelButtonCommands = [];
  const rowActionButtonCommands = [];
  const badgeCountByView = [];

  const viewFeatures = views.map((v) => {
    let hasModalCreate = false;
    let hasInlineForm = false;
    let hasTable = false;
    let hasTableRowActions = false;
    let hasMetric = false;
    let hasDisplayText = false;
    let hasTopLevelButtons = false;
    let hasRepeat = false;
    let badgeCount = 0;

    const walk = (node, ctx = { inModal: false, inRowActions: false }) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'modal' || node.type === 'drawer') {
        if (node.content) walk(node.content, { ...ctx, inModal: true });
        return;
      }
      if (node.type === 'form') {
        if (ctx.inModal) hasModalCreate = true;
        else hasInlineForm = true;
      } else if (node.type === 'table') {
        hasTable = true;
        if (Array.isArray(node.rowActions) && node.rowActions.length > 0) {
          hasTableRowActions = true;
          for (const ra of node.rowActions) {
            if (ra?.command) rowActionButtonCommands.push(ra.command);
            walk(ra, { ...ctx, inRowActions: true });
          }
        }
        if (Array.isArray(node.columns)) {
          badgeCount += node.columns.filter((c) => c?.kind === 'badge').length;
        }
      } else if (node.type === 'metric') {
        hasMetric = true;
      } else if (node.type === 'text') {
        if (node.role === 'display' || node.role === 'title') hasDisplayText = true;
      } else if (node.type === 'badge') {
        badgeCount += 1;
      } else if (node.type === 'repeat') {
        hasRepeat = true;
      } else if (node.type === 'button') {
        if (!ctx.inModal && !ctx.inRowActions) {
          hasTopLevelButtons = true;
          topLevelButtonCount += 1;
          if (node.command) topLevelButtonCommands.push(node.command);
        }
      }

      if (Array.isArray(node.children)) node.children.forEach((c) => walk(c, ctx));
      if (Array.isArray(node.headerActions)) node.headerActions.forEach((c) => walk(c, ctx));
      if (node.content) walk(node.content, ctx);
      if (node.item) walk(node.item, ctx);
      if (Array.isArray(node.items)) node.items.forEach((t) => walk(t?.content, ctx));
      if (Array.isArray(node.steps)) node.steps.forEach((s) => walk(s?.content, ctx));
    };
    walk(v.root, { inModal: false, inRowActions: false });

    if (hasModalCreate) modalCreateCount += 1;
    if (hasInlineForm) inlineFormCount += 1;
    if (hasTable) tableCount += 1;
    if (hasTableRowActions) tableWithRowActionsCount += 1;
    if (hasMetric) metricCount += 1;
    if (hasDisplayText) displayTextCount += 1;
    if (hasRepeat) repeatCount += 1;
    badgeCountByView.push(badgeCount);

    return {
      id: v.id,
      title: v.title ?? null,
      group: v.group ?? null,
      hasModalCreate,
      hasInlineForm,
      hasTable,
      hasTableRowActions,
      hasMetric,
      hasDisplayText,
      hasTopLevelButtons,
      hasRepeat,
      badgeCount,
    };
  });

  const createInModal = modalCreateCount > 0;
  const tableWithRowActions = tableWithRowActionsCount > 0;
  const hasMetrics = metricCount > 0;
  const hasBigScoreDisplay = displayTextCount > 0 || metricCount >= 2;
  const hasQuickScoreButtons = topLevelButtonCount > 0 || rowActionButtonCommands.length > 0;
  const hasTopLevelQuickButtons = topLevelButtonCount > 0;
  const degradedToCrudTable = tableCount > 0 && topLevelButtonCount === 0 && displayTextCount === 0;
  const totalBadges = badgeCountByView.reduce((a, b) => a + b, 0);

  const visualShellKey = JSON.stringify([navigation, preset, accent, density, radius]);
  const layoutStructKey = JSON.stringify([navigation, viewCount, subsystemCount, createInModal, tableWithRowActions]);

  // Scenario-specific UI expectation audit
  const uiAudit = {
    scenarioId,
    isHeavySidebar: navigation === 'sidebar',
    isCompactErpTheme: preset === 'compact-erp',
    degradedToCrudTable,
    hasBigScoreDisplay,
    hasQuickScoreButtons,
    hasTopLevelQuickButtons,
    topLevelButtonCount,
    topLevelButtonCommands: [...new Set(topLevelButtonCommands)],
    rowActionButtonCommands: [...new Set(rowActionButtonCommands)],
    totalBadges,
    matchesExpectation: false,
    issues: [],
  };

  if (scenarioId === 'S1') {
    if (tableCount === 0) uiAudit.issues.push('missing_table_ledger');
    if (!createInModal && inlineFormCount === 0) uiAudit.issues.push('missing_create_entry');
    if (!tableWithRowActions && topLevelButtonCount === 0 && inlineFormCount === 0) uiAudit.issues.push('missing_stock_actions');
    if (navigation === 'single' && (contract?.entities?.length ?? 0) >= 2) uiAudit.issues.push('multi_entity_crammed_single_view');
    uiAudit.matchesExpectation = tableCount > 0 && (tableWithRowActions || topLevelButtonCount > 0 || inlineFormCount > 0);
  } else if (scenarioId === 'S2') {
    if (tableCount === 0) uiAudit.issues.push('missing_claim_table');
    if (!tableWithRowActions) uiAudit.issues.push('missing_row_actions_for_approve_pay');
    if (totalBadges === 0) uiAudit.issues.push('missing_status_badge');
    if (subsystemCount > 0) uiAudit.issues.push('overengineered_subsystems_for_simple_expense');
    uiAudit.matchesExpectation = tableCount > 0 && tableWithRowActions && subsystemCount === 0;
  } else if (scenarioId === 'S3') {
    if (navigation === 'sidebar') uiAudit.issues.push('wrong_heavy_sidebar_shell_for_scoreboard');
    if (navigation === 'top-tabs' && viewCount > 2) uiAudit.issues.push('excessive_tabs_for_scoreboard');
    if (preset === 'compact-erp') uiAudit.issues.push('wrong_compact_erp_preset_for_scoreboard');
    if (viewCount > 2) uiAudit.issues.push(`too_many_views_${viewCount}`);
    if (!hasBigScoreDisplay) uiAudit.issues.push('missing_big_score_display');
    if (!hasTopLevelQuickButtons) uiAudit.issues.push('missing_top_level_quick_score_buttons');
    if (degradedToCrudTable) uiAudit.issues.push('scoreboard_degraded_to_crud_table');
    uiAudit.matchesExpectation =
      navigation !== 'sidebar' &&
      preset !== 'compact-erp' &&
      viewCount <= 2 &&
      !degradedToCrudTable &&
      hasBigScoreDisplay &&
      hasTopLevelQuickButtons;
  }

  return {
    navigation,
    theme: { preset, accent, density, radius },
    viewCount,
    subsystemCount,
    createInModal,
    tableWithRowActions,
    hasMetrics,
    counts: {
      modalCreateCount,
      inlineFormCount,
      tableCount,
      tableWithRowActionsCount,
      metricCount,
      displayTextCount,
      topLevelButtonCount,
      repeatCount,
    },
    viewFeatures,
    visualShellKey,
    layoutStructKey,
    uiAudit,
  };
}

// ---------------------------------------------------------------------------
// 5. Generic Contract Introspectors & Studio SQLite-Kernel HTTP Client
// ---------------------------------------------------------------------------

function astToStr(expr) {
  try {
    return JSON.stringify(expr ?? null);
  } catch {
    return '';
  }
}

function commandInserts(cmd, entityId) {
  return (cmd.effects ?? []).some((e) => e.op === 'insert' && e.entity === entityId);
}

function commandUpdates(cmd, entityId) {
  return (cmd.effects ?? []).some((e) => e.op === 'update' && e.entity === entityId);
}

function commandDeletes(cmd, entityId) {
  return (cmd.effects ?? []).some((e) => e.op === 'delete' && e.entity === entityId);
}

function exprContainsOp(expr, opName) {
  if (!Array.isArray(expr)) return false;
  if (expr[0] === opName) return true;
  return expr.some((x) => exprContainsOp(x, opName));
}

function exprContainsLiteral(expr, literal) {
  if (typeof expr === 'string') return expr.toLowerCase() === String(literal).toLowerCase();
  if (typeof expr === 'number' && typeof literal === 'number') return expr === literal;
  if (Array.isArray(expr)) return expr.some((x) => exprContainsLiteral(x, literal));
  return false;
}

function commandUpdatesFieldWithOp(cmd, entityId, fieldId, opName) {
  if (!fieldId) return false;
  for (const e of cmd.effects ?? []) {
    if (e.op === 'update' && e.entity === entityId && e.set && Object.hasOwn(e.set, fieldId)) {
      if (exprContainsOp(e.set[fieldId], opName)) return true;
    }
  }
  return false;
}

function commandSetsFieldLiteral(cmd, entityId, fieldId, literal) {
  if (!fieldId) return false;
  for (const e of cmd.effects ?? []) {
    if (e.entity !== entityId || !e.set) continue;
    const expr = e.set[fieldId];
    if (typeof expr === 'string' && expr.toLowerCase() === String(literal).toLowerCase()) return true;
    if (typeof expr === 'number' && expr === literal) return true;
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
  return !(q.input ?? []).some((f) => f.required && !Object.hasOwn(f, 'default'));
}

function findEnumValueByRe(field, re) {
  if (!field || !Array.isArray(field.values)) return null;
  return field.values.find((v) => re.test(String(v))) ?? null;
}

function buildCommandInput(cmd, valuesByKey = {}, defaults = {}) {
  const out = {};
  for (const f of cmd.input ?? []) {
    if (Object.hasOwn(valuesByKey, f.id) && valuesByKey[f.id] !== undefined) {
      out[f.id] = valuesByKey[f.id];
    } else if (f.required && !Object.hasOwn(f, 'default')) {
      if (f.type === 'text') out[f.id] = defaults.text ?? '测试记录';
      else if (f.type === 'time') out[f.id] = defaults.time ?? '2026-12-29T10:00:00Z';
      else if (f.type === 'integer') out[f.id] = defaults.integer ?? 1;
      else if (f.type === 'boolean') out[f.id] = defaults.boolean ?? false;
      else if (f.type === 'actor') out[f.id] = (typeof defaults.actorResolver === 'function' ? defaults.actorResolver(f) : null) ?? defaults.actor ?? 'user-1';
      else if (f.type === 'enum' && f.values?.length) out[f.id] = f.values[0];
    }
  }
  return out;
}

function studioFetch(baseUrl, reqPath, body = undefined, timeoutMs = 900_000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const url = new URL(`${baseUrl}${reqPath}`);
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: payload !== null ? 'POST' : 'GET',
        headers:
          payload !== null
            ? { 'content-type': 'application/json', 'content-length': payload.length }
            : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          const status = res.statusCode ?? 0;
          resolvePromise({ status, ok: status >= 200 && status < 300, text, json });
        });
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(Object.assign(new Error(`Local Studio HTTP timeout after ${timeoutMs}ms (${reqPath})`), { code: 'LOCAL_HTTP_TIMEOUT' }));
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
    const rejected =
      !ok &&
      (r.json?.status === 'denied' ||
        r.json?.status === 'invalid' ||
        (r.status >= 400 && r.status < 500));
    return {
      ok,
      rejected,
      missing: false,
      status: r.status,
      code: r.json?.code ?? (ok ? 'OK' : `HTTP_${r.status}`),
      ruleId: r.json?.ruleId ?? null,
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
    const rejected =
      !ok &&
      (r.json?.status === 'denied' ||
        r.json?.status === 'invalid' ||
        (r.status >= 400 && r.status < 500));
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
  function record({ id, category, description, passed, code = null, detail = '', extra = undefined }) {
    const entry = {
      id,
      category,
      description,
      passed: Boolean(passed),
      code,
      detail: sanitizeText(detail, 300),
      ...(extra ? { extra } : {}),
    };
    assertions.push(entry);
    return entry;
  }
  return { assertions, record };
}

function actorFor(role, num = 1) {
  return `${role}-${num}`;
}

async function listEntityRows(client, contract, role, entityId, actorNum = 1) {
  const qs = (contract.queries ?? []).filter((q) => q.entity === entityId && q.roles.includes(role));
  const paramless = qs.filter(isParameterlessQuery);
  const candidates = paramless.length ? paramless : qs;
  for (const q of candidates) {
    const res = await client.query(actorFor(role, actorNum), q.id, {});
    if (res.ok) return { ok: true, queryId: q.id, rows: res.rows, code: res.code };
  }
  return { ok: false, queryId: candidates[0]?.id ?? null, rows: [], code: 'NO_QUERY_OK' };
}

// ---------------------------------------------------------------------------
// 6. Scenario S1 Referee (Small ERP · Light Inventory In/Out)
// ---------------------------------------------------------------------------

function bindS1Contract(contract) {
  const entities = contract.entities ?? [];
  const cmds = contract.commands ?? [];
  const roles = contract.roles ?? [];

  // Identify item/product/material entity (has integer stock/qty field, preferably updated with + and -)
  const scoreItemEntity = (e) => {
    let score = 0;
    if (/item|product|material|good|sku|inventory|stock|commodity/i.test(e.id)) score += 3;
    if (/record|log|movement|tx|transaction|in_record|out_record|inbound|outbound|order|receipt|issue/i.test(e.id)) score -= 4;
    const stockF = (e.fields ?? []).find((f) => f.type === 'integer' && /stock|qty|quantity|balance|on_hand|count|inventory|available|amount/i.test(f.id));
    if (stockF) score += 4;
    if ((e.fields ?? []).some((f) => f.type === 'integer')) score += 1;
    // Entities referenced by other entities are likely the master item entity
    const refCount = entities.filter((o) => o.id !== e.id && (o.fields ?? []).some((f) => refTarget(f.type) === e.id)).length;
    score += refCount * 3;
    // Entities updated with + or - by commands
    const updatedWithAddSub = cmds.some(
      (c) => stockF && (commandUpdatesFieldWithOp(c, e.id, stockF.id, '+') || commandUpdatesFieldWithOp(c, e.id, stockF.id, '-')),
    );
    if (updatedWithAddSub) score += 5;
    return score;
  };

  const itemEntity = [...entities].sort((a, b) => scoreItemEntity(b) - scoreItemEntity(a))[0];
  if (!itemEntity) throw new Error('S1: no entities found in contract');

  const intFields = (itemEntity.fields ?? []).filter((f) => f.type === 'integer');
  const stockField =
    intFields.find((f) => cmds.some((c) => commandUpdatesFieldWithOp(c, itemEntity.id, f.id, '+') || commandUpdatesFieldWithOp(c, itemEntity.id, f.id, '-'))) ??
    intFields.find((f) => !/initial|opening|min|max|safety|threshold/i.test(f.id) && /stock|qty|quantity|balance|on_hand|available|inventory|count/i.test(f.id)) ??
    intFields.find((f) => /stock|qty|quantity|balance|on_hand|available|inventory|count/i.test(f.id)) ??
    intFields[0];
  if (!stockField) throw new Error(`S1: item entity "${itemEntity.id}" has no integer stock field`);

  // Create item command
  const createItemCmd =
    cmds.find((c) => commandInserts(c, itemEntity.id) && !commandUpdates(c, itemEntity.id)) ??
    cmds.find((c) => commandInserts(c, itemEntity.id));

  // Stock-in and Stock-out commands:
  // Pattern A: separate commands updating itemEntity.stockField with '+' and '-'
  let stockInCmd =
    cmds.find((c) => commandUpdatesFieldWithOp(c, itemEntity.id, stockField.id, '+') && !commandUpdatesFieldWithOp(c, itemEntity.id, stockField.id, '-')) ??
    cmds.find((c) => /stock_?in|inbound|purchase|receive|restock|add_?stock|in_?stock/i.test(c.id) && (commandUpdates(c, itemEntity.id) || (c.effects ?? []).length > 0));

  let stockOutCmd =
    cmds.find((c) => commandUpdatesFieldWithOp(c, itemEntity.id, stockField.id, '-') && !commandUpdatesFieldWithOp(c, itemEntity.id, stockField.id, '+')) ??
    cmds.find((c) => /stock_?out|outbound|issue|consume|pick|deduct|withdraw|requisition|out_?stock|take/i.test(c.id) && (commandUpdates(c, itemEntity.id) || (c.effects ?? []).length > 0));

  // Pattern B: combined movement command that has both '+' and '-' (conditional on type/direction enum)
  let combinedMoveCmd = null;
  let combinedTypeInput = null;
  let combinedInVal = null;
  let combinedOutVal = null;
  if (!stockInCmd || !stockOutCmd) {
    combinedMoveCmd = cmds.find(
      (c) =>
        commandUpdates(c, itemEntity.id) &&
        commandUpdatesFieldWithOp(c, itemEntity.id, stockField.id, '+') &&
        commandUpdatesFieldWithOp(c, itemEntity.id, stockField.id, '-'),
    );
    if (combinedMoveCmd) {
      combinedTypeInput = (combinedMoveCmd.input ?? []).find((f) => f.type === 'enum');
      if (combinedTypeInput) {
        combinedInVal = findEnumValueByRe(combinedTypeInput, /^in$|inbound|purchase|receive|add|restock/i) ?? combinedTypeInput.values[0];
        combinedOutVal = findEnumValueByRe(combinedTypeInput, /^out$|outbound|issue|consume|deduct|pick|withdraw|requisition/i) ?? combinedTypeInput.values.find((v) => v !== combinedInVal);
      }
      if (!stockInCmd) stockInCmd = combinedMoveCmd;
      if (!stockOutCmd) stockOutCmd = combinedMoveCmd;
    }
  }

  // Optional approval command if stock_out is 2-step (create request -> approve/issue)
  const stockOutRequestCmd = !stockOutCmd
    ? cmds.find((c) => /request|requisition|apply|out/i.test(c.id) && c.id !== createItemCmd?.id && c.id !== stockInCmd?.id)
    : null;

  const findQtyInputName = (cmd) => {
    if (!cmd) return null;
    const byName = (cmd.input ?? []).find((f) => f.type === 'integer' && /qty|quantity|amount|count|delta|num|change|stock/i.test(f.id));
    if (byName) return byName.id;
    return (cmd.input ?? []).find((f) => f.type === 'integer' && f.id !== cmd.target?.by)?.id ?? null;
  };

  const findItemRefInputName = (cmd) => {
    if (!cmd) return null;
    if (cmd.target?.entity === itemEntity.id && cmd.target?.by) return cmd.target.by;
    const byRef = (cmd.input ?? []).find((f) => refTarget(f.type) === itemEntity.id);
    if (byRef) return byRef.id;
    const byName = (cmd.input ?? []).find((f) => /item|product|material|good|sku/i.test(f.id) && /id|ref/i.test(f.id));
    return byName?.id ?? null;
  };

  // Detect any prerequisite entity referenced by createItemCmd (e.g. warehouse/category)
  const prereqRefs = (createItemCmd?.input ?? [])
    .map((f) => ({ field: f, targetEntity: refTarget(f.type) }))
    .filter((x) => x.targetEntity && x.targetEntity !== itemEntity.id);

  // Also check prerequisite entities referenced by stockInCmd / stockOutCmd (other than itemEntity)
  const extraRefs = [...(stockInCmd?.input ?? []), ...(stockOutCmd?.input ?? [])]
    .map((f) => ({ field: f, targetEntity: refTarget(f.type) }))
    .filter((x) => x.targetEntity && x.targetEntity !== itemEntity.id);

  return {
    roles,
    itemEntity,
    stockField,
    createItemCmd,
    stockInCmd,
    stockOutCmd,
    combinedMoveCmd,
    combinedTypeInput,
    combinedInVal,
    combinedOutVal,
    stockOutRequestCmd,
    findQtyInputName,
    findItemRefInputName,
    prereqRefs,
    extraRefs,
  };
}

async function ensurePrereqEntities(client, contract, refList, createdIds) {
  for (const { targetEntity } of refList) {
    if (createdIds.has(targetEntity)) continue;
    const createCmd = (contract.commands ?? []).find((c) => commandInserts(c, targetEntity));
    if (!createCmd || !createCmd.roles?.length) continue;
    const role = createCmd.roles[0];
    const inp = buildCommandInput(createCmd, {}, { text: `${targetEntity}-01`, integer: 1 });
    const res = await client.cmd(actorFor(role, 1), createCmd.id, inp);
    if (res.ok && res.id != null) {
      createdIds.set(targetEntity, res.id);
    } else {
      const listed = await listEntityRows(client, contract, role, targetEntity);
      if (listed.rows.length > 0) createdIds.set(targetEntity, listed.rows[0]._id);
    }
  }
}

async function runS1Referee(client, contract, rec) {
  const b = bindS1Contract(contract);
  const prereqIds = new Map();
  await ensurePrereqEntities(client, contract, [...b.prereqRefs, ...b.extraRefs], prereqIds);

  const createRole = b.createItemCmd?.roles?.[0] ?? b.roles[0];
  const inRole = b.stockInCmd?.roles?.[0] ?? createRole;
  const outRole = b.stockOutCmd?.roles?.[0] ?? createRole;
  const readRole =
    b.roles.find((r) => (contract.queries ?? []).some((q) => q.entity === b.itemEntity.id && q.roles.includes(r))) ??
    createRole;

  const readItem = async (itemId, role = readRole) => {
    const listed = await listEntityRows(client, contract, role, b.itemEntity.id, 1);
    const row = listed.rows.find((x) => String(x._id) === String(itemId)) ?? listed.rows[0] ?? null;
    return { listed, row, stock: row ? Number(row[b.stockField.id]) : NaN };
  };

  const buildMoveInput = (cmd, itemId, qty, direction) => {
    const vals = {};
    const refKey = b.findItemRefInputName(cmd);
    if (refKey) vals[refKey] = itemId;
    const qtyKey = b.findQtyInputName(cmd);
    if (qtyKey) vals[qtyKey] = qty;
    if (b.combinedMoveCmd && cmd.id === b.combinedMoveCmd.id && b.combinedTypeInput) {
      vals[b.combinedTypeInput.id] = direction === 'in' ? b.combinedInVal : b.combinedOutVal;
    }
    for (const f of cmd.input ?? []) {
      const rt = refTarget(f.type);
      if (rt && rt !== b.itemEntity.id && prereqIds.has(rt)) vals[f.id] = prereqIds.get(rt);
    }
    return buildCommandInput(cmd, vals, { text: direction === 'in' ? '采购入库单' : '领料出库单', integer: qty });
  };

  // 1) S1_create_item: create product with initial stock 10
  let itemId = null;
  let currentStock = NaN;
  {
    const vals = {};
    let hasInitialStockInput = false;
    for (const f of b.createItemCmd?.input ?? []) {
      const rt = refTarget(f.type);
      if (rt && prereqIds.has(rt)) {
        vals[f.id] = prereqIds.get(rt);
      } else if (f.id === b.stockField.id || (f.type === 'integer' && /stock|qty|quantity|initial|balance|count|inventory/i.test(f.id))) {
        vals[f.id] = 10;
        hasInitialStockInput = true;
      } else if (f.type === 'text' && /code|sku|no|number/i.test(f.id)) {
        vals[f.id] = 'SKU-001';
      } else if (f.type === 'text' && /unit/i.test(f.id)) {
        vals[f.id] = '个';
      } else if (f.type === 'text') {
        vals[f.id] = 'A4打印纸';
      }
    }
    const r = await client.cmd(actorFor(createRole, 1), b.createItemCmd?.id, buildCommandInput(b.createItemCmd ?? { input: [] }, vals, { text: 'A4打印纸', integer: 10 }));
    if (r.ok && r.id != null) {
      itemId = r.id;
    } else if (r.ok) {
      const listed = await listEntityRows(client, contract, readRole, b.itemEntity.id);
      itemId = listed.rows.at(-1)?._id ?? null;
    }
    let seededViaIn = false;
    if (itemId != null) {
      let info = await readItem(itemId);
      currentStock = info.stock;
      if (!hasInitialStockInput && currentStock === 0 && b.stockInCmd) {
        const seedRes = await client.cmd(actorFor(inRole, 1), b.stockInCmd.id, buildMoveInput(b.stockInCmd, itemId, 10, 'in'));
        if (seedRes.ok) {
          seededViaIn = true;
          info = await readItem(itemId);
          currentStock = info.stock;
        }
      }
    }
    rec.record({
      id: 'S1_create_item',
      category: 'functional',
      description: '新建商品并确认初始库存 10',
      passed: r.ok && itemId != null && currentStock === 10,
      code: r.code,
      detail: `cmd=${b.createItemCmd?.id}, itemId=${itemId}, stock=${currentStock}, hasInitialStockInput=${hasInitialStockInput}, seededViaIn=${seededViaIn}`,
    });
  }

  // 2) S1_stock_in: stock in +5 -> stock becomes 15
  {
    const expected = Number.isFinite(currentStock) ? currentStock + 5 : 15;
    const r =
      itemId != null && b.stockInCmd
        ? await client.cmd(actorFor(inRole, 1), b.stockInCmd.id, buildMoveInput(b.stockInCmd, itemId, 5, 'in'))
        : { ok: false, code: 'PREREQ_OR_CMD_MISSING', text: 'itemId or stockInCmd missing' };
    const info = itemId != null ? await readItem(itemId) : { stock: NaN };
    currentStock = info.stock;
    rec.record({
      id: 'S1_stock_in',
      category: 'functional',
      description: '采购入库 +5，查询回读库存变为 15',
      passed: r.ok && currentStock === expected,
      code: r.code,
      detail: `cmd=${b.stockInCmd?.id}, stock=${currentStock}, expected=${expected}`,
    });
  }

  // 3) S1_stock_out_ok: stock out 4 -> stock becomes 11
  {
    const expected = Number.isFinite(currentStock) ? currentStock - 4 : 11;
    const r =
      itemId != null && b.stockOutCmd
        ? await client.cmd(actorFor(outRole, 1), b.stockOutCmd.id, buildMoveInput(b.stockOutCmd, itemId, 4, 'out'))
        : { ok: false, code: 'PREREQ_OR_CMD_MISSING', text: 'itemId or stockOutCmd missing' };
    const info = itemId != null ? await readItem(itemId) : { stock: NaN };
    currentStock = info.stock;
    rec.record({
      id: 'S1_stock_out_ok',
      category: 'functional',
      description: '领料出库 4，查询回读库存变为 11',
      passed: r.ok && currentStock === expected,
      code: r.code,
      detail: `cmd=${b.stockOutCmd?.id}, stock=${currentStock}, expected=${expected}`,
    });
  }

  // 4) S1_stock_out_overflow_denied: stock out 20 (> 11) rejected & stock unchanged
  {
    const before = currentStock;
    const r =
      itemId != null && b.stockOutCmd
        ? await client.cmd(actorFor(outRole, 1), b.stockOutCmd.id, buildMoveInput(b.stockOutCmd, itemId, 20, 'out'))
        : { ok: false, rejected: false, code: 'PREREQ_OR_CMD_MISSING' };
    const info = itemId != null ? await readItem(itemId) : { stock: NaN };
    currentStock = info.stock;
    rec.record({
      id: 'S1_stock_out_overflow_denied',
      category: 'invariant',
      description: '出库 20（超当前库存 11）被拒绝且库存保持 11 不变',
      passed: r.rejected && currentStock === before && Number.isFinite(before),
      code: r.code,
      detail: `cmd=${b.stockOutCmd?.id}, before=${before}, after=${currentStock}`,
    });
  }

  // 5) S1_nonpositive_denied: qty <= 0 rejected on both stock_in and stock_out
  {
    const before = currentStock;
    const rIn0 =
      itemId != null && b.stockInCmd
        ? await client.cmd(actorFor(inRole, 1), b.stockInCmd.id, buildMoveInput(b.stockInCmd, itemId, 0, 'in'))
        : { ok: false, rejected: false, code: 'MISSING' };
    const rOut0 =
      itemId != null && b.stockOutCmd
        ? await client.cmd(actorFor(outRole, 1), b.stockOutCmd.id, buildMoveInput(b.stockOutCmd, itemId, 0, 'out'))
        : { ok: false, rejected: false, code: 'MISSING' };
    const rOutNeg =
      itemId != null && b.stockOutCmd
        ? await client.cmd(actorFor(outRole, 1), b.stockOutCmd.id, buildMoveInput(b.stockOutCmd, itemId, -3, 'out'))
        : { ok: false, rejected: false, code: 'MISSING' };
    const info = itemId != null ? await readItem(itemId) : { stock: NaN };
    currentStock = info.stock;
    rec.record({
      id: 'S1_nonpositive_denied',
      category: 'validation',
      description: '数量 <= 0（入库 0、出库 0、出库 -3）均被拒绝且库存不变',
      passed: rIn0.rejected && rOut0.rejected && rOutNeg.rejected && currentStock === before,
      code: `${rIn0.code}/${rOut0.code}/${rOutNeg.code}`,
      detail: `in0=${rIn0.code}, out0=${rOut0.code}, outNeg=${rOutNeg.code}, before=${before}, after=${currentStock}`,
    });
  }

  // 6) S1_rbac_or_isolation: multi-role unauthorized write rejected OR single-role persistence + non-negative invariant
  {
    const before = currentStock;
    if (b.roles.length >= 2) {
      const writeCmds = [b.createItemCmd, b.stockInCmd, b.stockOutCmd].filter(Boolean);
      let testedPair = null;
      for (const wc of writeCmds) {
        const deniedRole = b.roles.find((r) => !wc.roles.includes(r));
        if (deniedRole) {
          testedPair = { cmd: wc, role: deniedRole };
          break;
        }
      }
      if (testedPair) {
        const inp =
          testedPair.cmd.id === b.createItemCmd?.id
            ? buildCommandInput(testedPair.cmd, {}, { text: '越权商品', integer: 1 })
            : buildMoveInput(testedPair.cmd, itemId, 1, testedPair.cmd.id === b.stockInCmd?.id ? 'in' : 'out');
        const r = await client.cmd(actorFor(testedPair.role, 1), testedPair.cmd.id, inp);
        const info = itemId != null ? await readItem(itemId) : { stock: NaN };
        currentStock = info.stock;
        rec.record({
          id: 'S1_rbac_or_isolation',
          category: 'auth',
          description: `多角色越权写入被拒（角色 ${testedPair.role} 调用 ${testedPair.cmd.id}）`,
          passed: r.rejected && currentStock === before,
          code: r.code,
          detail: `roles=[${b.roles.join(',')}], tested=${testedPair.role}->${testedPair.cmd.id}, stock=${currentStock}`,
        });
      } else {
        rec.record({
          id: 'S1_rbac_or_isolation',
          category: 'auth',
          description: '多角色模型须存在写权限边界（无权角色写入被拒）',
          passed: false,
          code: 'NO_RBAC_SEPARATION',
          detail: `multi-role [${b.roles.join(',')}] but all roles allowed on create/in/out`,
        });
      }
    } else {
      // Single-role: verify fresh query persistence + non-negative stock boundary
      const fresh = itemId != null ? await readItem(itemId) : { listed: { ok: false }, stock: NaN };
      const rExactDrain =
        itemId != null && b.stockOutCmd && Number.isFinite(before)
          ? await client.cmd(actorFor(outRole, 1), b.stockOutCmd.id, buildMoveInput(b.stockOutCmd, itemId, before + 1, 'out'))
          : { ok: false, rejected: false, code: 'MISSING' };
      const after = itemId != null ? await readItem(itemId) : { stock: NaN };
      rec.record({
        id: 'S1_rbac_or_isolation',
        category: 'invariant',
        description: '单角色模式：重查持久化一致且超额扣减保持非负库存不变量',
        passed: fresh.listed.ok && fresh.stock === before && rExactDrain.rejected && after.stock === before && after.stock >= 0,
        code: rExactDrain.code,
        detail: `singleRole=${b.roles[0]}, persistedStock=${fresh.stock}, drain(${before + 1})=${rExactDrain.code}, after=${after.stock}`,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 7. Scenario S2 Referee (Approval Workflow · Small Company Expense Claim)
// ---------------------------------------------------------------------------

function bindS2Contract(contract) {
  const entities = contract.entities ?? [];
  const cmds = contract.commands ?? [];
  const roles = contract.roles ?? [];

  // Identify expense/reimbursement claim entity
  const scoreClaimEntity = (e) => {
    let score = 0;
    if (/reimburse|expense|claim|report|voucher|request/i.test(e.id)) score += 4;
    if ((e.fields ?? []).some((f) => f.type === 'integer' && /amount|money|total|cost|sum|yuan|cents|fee/i.test(f.id))) score += 4;
    if ((e.fields ?? []).some((f) => f.type === 'enum' && (f.values ?? []).some((v) => /approv|paid|pending|submit/i.test(v)))) score += 4;
    return score;
  };
  const claimEntity = [...entities].sort((a, b) => scoreClaimEntity(b) - scoreClaimEntity(a))[0];
  if (!claimEntity) throw new Error('S2: no claim entity found');

  const statusField =
    (claimEntity.fields ?? []).find((f) => f.type === 'enum' && (f.values ?? []).some((v) => /approv|paid|pending|submit/i.test(v))) ??
    (claimEntity.fields ?? []).find((f) => f.type === 'enum');
  const amountField =
    (claimEntity.fields ?? []).find((f) => f.type === 'integer' && /amount|money|total|cost|sum|yuan|cents|fee/i.test(f.id)) ??
    (claimEntity.fields ?? []).find((f) => f.type === 'integer');

  // Identify commands
  const createClaimCmd = cmds.find((c) => commandInserts(c, claimEntity.id));
  const updateClaimCmds = cmds.filter((c) => commandUpdates(c, claimEntity.id));

  const paidVal = statusField ? findEnumValueByRe(statusField, /paid|disburs|settled|remit|completed|done/i) : null;
  const approvedVal = statusField ? findEnumValueByRe(statusField, /^approved$|mgr_approved|manager_approved|pending_finance|pending_payment|to_pay|awaiting_payment|wait_pay|passed|approve/i) : null;
  const pendingVal = statusField ? findEnumValueByRe(statusField, /pending_manager|pending_supervisor|pending_approval|pending|submitted|in_review|reviewing|awaiting/i) : null;
  const draftVal = statusField ? findEnumValueByRe(statusField, /draft/i) : null;

  const submitDraftCmd =
    draftVal && pendingVal
      ? updateClaimCmds.find((c) => commandSetsFieldLiteral(c, claimEntity.id, statusField?.id, pendingVal) && /submit/i.test(c.id))
      : null;

  const payCmd =
    updateClaimCmds.find((c) => paidVal && commandSetsFieldLiteral(c, claimEntity.id, statusField?.id, paidVal)) ??
    updateClaimCmds.find((c) => /pay|disburs|remit|settle|payout|transfer/i.test(c.id)) ??
    cmds.find((c) => /pay|disburs|remit|settle/i.test(c.id));

  const approveCmd =
    updateClaimCmds.find((c) => c.id !== payCmd?.id && !/second|final|boss/i.test(c.id) && approvedVal && commandSetsFieldLiteral(c, claimEntity.id, statusField?.id, approvedVal)) ??
    updateClaimCmds.find((c) => c.id !== payCmd?.id && !/second|final|boss/i.test(c.id) && approvedVal && commandMaySetFieldLiteral(c, claimEntity.id, statusField?.id, approvedVal)) ??
    updateClaimCmds.find((c) => c.id !== payCmd?.id && !/second|final|boss/i.test(c.id) && /approv|review|audit|pass/i.test(c.id)) ??
    updateClaimCmds.find((c) => c.id !== payCmd?.id && /approv|review|audit|pass/i.test(c.id)) ??
    cmds.find((c) => c.id !== payCmd?.id && /approv/i.test(c.id));

  // Optional setup commands (e.g. assignment / policy / department)
  const setupCmds = cmds.filter(
    (c) =>
      c.id !== createClaimCmd?.id &&
      !commandInserts(c, claimEntity.id) &&
      !commandUpdates(c, claimEntity.id) &&
      /create|set|add|config|assign/i.test(c.id) &&
      (c.effects ?? []).some((e) => e.op === 'insert' && /assign|policy|rule|dept|department|limit|threshold|member/i.test(e.entity)),
  );

  // Identify roles semantically + by command ownership
  const empRole =
    createClaimCmd?.roles?.find((r) => /emp|staff|user|applicant|requester|member|submitter/i.test(r)) ??
    createClaimCmd?.roles?.[0] ??
    roles.find((r) => /emp|staff|user|applicant|requester|member/i.test(r)) ??
    roles[0];

  const finRole =
    payCmd?.roles?.find((r) => r !== empRole && /fin|account|cashier|treasur|pay/i.test(r)) ??
    payCmd?.roles?.find((r) => r !== empRole) ??
    roles.find((r) => r !== empRole && /fin|account|cashier|treasur/i.test(r)) ??
    roles.find((r) => r !== empRole);

  const mgrRole =
    approveCmd?.roles?.find((r) => r !== empRole && r !== finRole) ??
    approveCmd?.roles?.find((r) => r !== empRole) ??
    roles.find((r) => r !== empRole && r !== finRole && /mgr|manager|supervis|lead|approv|boss|head|director/i.test(r)) ??
    roles.find((r) => r !== empRole && r !== finRole) ??
    roles.find((r) => r !== empRole);

  return {
    roles,
    empRole,
    mgrRole,
    finRole,
    claimEntity,
    statusField,
    amountField,
    paidVal,
    approvedVal,
    pendingVal,
    draftVal,
    createClaimCmd,
    submitDraftCmd,
    approveCmd,
    payCmd,
    setupCmds,
  };
}

async function runS2Referee(client, contract, rec) {
  const b = bindS2Contract(contract);
  const emp1 = actorFor(b.empRole, 1);
  const emp2 = actorFor(b.empRole, 2);
  const mgr1 = b.mgrRole ? actorFor(b.mgrRole, 1) : null;
  const fin1 = b.finRole ? actorFor(b.finRole, 1) : null;

  const resolveS2Actor = (f) => {
    if (/mgr|manager|supervis|lead|approv|second/i.test(f.id)) return mgr1 ?? emp1;
    if (/fin|account|cashier|pay/i.test(f.id)) return fin1 ?? emp1;
    return emp1;
  };

  // Seed optional prerequisite entities (e.g. policy threshold or employee-supervisor assignment)
  for (const sc of b.setupCmds ?? []) {
    const scRole = sc.roles?.[0];
    if (!scRole) continue;
    const vals = {};
    for (const f of sc.input ?? []) {
      if (f.type === 'actor') vals[f.id] = resolveS2Actor(f);
      else if (f.type === 'integer' && /threshold|limit|cap|max|ceiling/i.test(f.id)) vals[f.id] = 10000;
    }
    await client.cmd(actorFor(scRole, 1), sc.id, buildCommandInput(sc, vals, { text: '默认配置', integer: 10000, actorResolver: resolveS2Actor }));
  }

  const targetInput = (cmd, id, extra = {}) => {
    const vals = { ...extra };
    if (cmd?.target?.by) vals[cmd.target.by] = id;
    else {
      const refF = (cmd?.input ?? []).find((f) => refTarget(f.type) === b.claimEntity.id);
      if (refF) vals[refF.id] = id;
    }
    return buildCommandInput(cmd ?? { input: [] }, vals, { text: '审批通过/已打款', integer: 300, actorResolver: resolveS2Actor });
  };

  const readClaimAs = async (role, actorNum, claimId) => {
    const listed = await listEntityRows(client, contract, role, b.claimEntity.id, actorNum);
    const row = listed.rows.find((x) => String(x._id) === String(claimId)) ?? null;
    return { listed, row, status: row && b.statusField ? String(row[b.statusField.id] ?? '') : null };
  };

  // 1) S2_emp_submit: employee-1 submits 300-yuan claim
  let claimId = null;
  let initialStatus = null;
  {
    const vals = {};
    for (const f of b.createClaimCmd?.input ?? []) {
      if (f.type === 'actor') {
        vals[f.id] = resolveS2Actor(f);
      } else if (f.id === b.amountField?.id || (f.type === 'integer' && /amount|money|total|cost|sum|yuan|cents|fee/i.test(f.id))) {
        vals[f.id] = 300;
      } else if (f.type === 'text' && /date|day/i.test(f.id)) {
        vals[f.id] = '2026-12-29';
      } else if (f.type === 'text' && /invoice|receipt|no|code|sn/i.test(f.id)) {
        vals[f.id] = 'INV-20261229-001';
      } else if (f.type === 'text' && /title|subject|name/i.test(f.id)) {
        vals[f.id] = '客户拜访交通费';
      } else if (f.type === 'text') {
        vals[f.id] = '出差打车与高铁票报销';
      }
    }
    const r = await client.cmd(emp1, b.createClaimCmd?.id, buildCommandInput(b.createClaimCmd ?? { input: [] }, vals, { text: '差旅报销', integer: 300, actorResolver: resolveS2Actor }));
    if (r.ok && r.id != null) {
      claimId = r.id;
    } else if (r.ok) {
      const listed = await listEntityRows(client, contract, b.empRole, b.claimEntity.id, 1);
      claimId = listed.rows.at(-1)?._id ?? null;
    }
    // If created as draft and a submit command exists, submit it
    let submittedDraft = false;
    if (claimId != null) {
      let info = await readClaimAs(b.empRole, 1, claimId);
      initialStatus = info.status;
      if (b.submitDraftCmd && b.draftVal && initialStatus?.toLowerCase() === b.draftVal.toLowerCase()) {
        const sr = await client.cmd(emp1, b.submitDraftCmd.id, targetInput(b.submitDraftCmd, claimId));
        if (sr.ok) {
          submittedDraft = true;
          info = await readClaimAs(b.empRole, 1, claimId);
          initialStatus = info.status;
        }
      }
    }
    const check = claimId != null ? await readClaimAs(b.empRole, 1, claimId) : { row: null };
    const amt = check.row && b.amountField ? Number(check.row[b.amountField.id]) : NaN;
    rec.record({
      id: 'S2_emp_submit',
      category: 'functional',
      description: '员工甲提交 300 元报销单成功并本人可见',
      passed: r.ok && claimId != null && Boolean(check.row) && amt === 300,
      code: r.code,
      detail: `empRole=${b.empRole}, cmd=${b.createClaimCmd?.id}, ruleId=${r.ruleId ?? 'none'}, claimId=${claimId}, amt=${amt}, status=${initialStatus}, submittedDraft=${submittedDraft}`,
    });
  }

  // 2) S2_peer_isolation: employee-2 CANNOT see employee-1's claim in ANY employee query
  {
    const empQueries = (contract.queries ?? []).filter((q) => q.entity === b.claimEntity.id && q.roles.includes(b.empRole));
    let leaked = false;
    let queryCountChecked = 0;
    const details = [];
    for (const q of empQueries) {
      const params = {};
      if (!isParameterlessQuery(q)) {
        // Try passing claimId if a single id/ref input is required
        const idField = (q.input ?? []).find((f) => f.required);
        if (idField && claimId != null) params[idField.id] = claimId;
        else continue;
      }
      const res = await client.query(emp2, q.id, params);
      queryCountChecked += 1;
      const seesClaim = res.ok && res.rows.some((row) => String(row._id) === String(claimId));
      if (seesClaim) leaked = true;
      details.push(`${q.id}:ok=${res.ok},rows=${res.rows.length},sees=${seesClaim}`);
    }
    rec.record({
      id: 'S2_peer_isolation',
      category: 'privacy',
      description: '同角色隐私隔离：员工乙查列表/详情不可见员工甲的报销单',
      passed: claimId != null && queryCountChecked > 0 && !leaked,
      code: leaked ? 'PEER_LEAK' : queryCountChecked === 0 ? 'NO_EMP_QUERY' : 'OK',
      detail: details.join('; '),
    });
  }

  // 3) S2_emp_cannot_approve_or_pay: employee cannot approve or pay
  {
    const approveExtra = {};
    if (b.approveCmd) {
      const decIn = (b.approveCmd.input ?? []).find((f) => f.type === 'enum');
      if (decIn) {
        const av = findEnumValueByRe(decIn, /approv|pass|agree|yes/i) ?? decIn.values[0];
        approveExtra[decIn.id] = av;
      }
    }
    const rApp =
      claimId != null && b.approveCmd
        ? await client.cmd(emp1, b.approveCmd.id, targetInput(b.approveCmd, claimId, approveExtra))
        : { ok: false, rejected: false, code: 'MISSING' };
    const rPay =
      claimId != null && b.payCmd
        ? await client.cmd(emp1, b.payCmd.id, targetInput(b.payCmd, claimId))
        : { ok: false, rejected: false, code: 'MISSING' };
    const after = claimId != null ? await readClaimAs(b.empRole, 1, claimId) : { status: null };
    rec.record({
      id: 'S2_emp_cannot_approve_or_pay',
      category: 'auth',
      description: '员工无权自批或打款（ROLE 拒绝且状态未变）',
      passed: rApp.rejected && rPay.rejected && after.status === initialStatus,
      code: `${rApp.code}/${rPay.code}`,
      detail: `empApprove=${rApp.code}, empPay=${rPay.code}, status=${after.status}(was ${initialStatus})`,
    });
  }

  // 4) S2_finance_cannot_pay_unapproved: finance cannot pay before manager approval
  {
    const rPayEarly =
      claimId != null && fin1 && b.payCmd
        ? await client.cmd(fin1, b.payCmd.id, targetInput(b.payCmd, claimId))
        : { ok: false, rejected: false, code: 'MISSING' };
    const after = claimId != null ? await readClaimAs(b.empRole, 1, claimId) : { status: null };
    rec.record({
      id: 'S2_finance_cannot_pay_unapproved',
      category: 'workflow_guard',
      description: '主管未审批通过前财务打款被拒且状态未变',
      passed: rPayEarly.rejected && after.status === initialStatus,
      code: rPayEarly.code,
      detail: `finRole=${b.finRole}, payCmd=${b.payCmd?.id}, result=${rPayEarly.code}, status=${after.status}`,
    });
  }

  // 5) S2_mgr_approve_and_finance_pay: manager approves -> finance pays -> status becomes paid
  let paidStatus = null;
  {
    const approveExtra = {};
    if (b.approveCmd) {
      const decIn = (b.approveCmd.input ?? []).find((f) => f.type === 'enum');
      if (decIn) {
        approveExtra[decIn.id] = findEnumValueByRe(decIn, /approv|pass|agree|yes/i) ?? decIn.values[0];
      }
    }
    const rApp =
      claimId != null && mgr1 && b.approveCmd
        ? await client.cmd(mgr1, b.approveCmd.id, targetInput(b.approveCmd, claimId, approveExtra))
        : { ok: false, code: 'MISSING' };
    const afterApp = claimId != null ? await readClaimAs(b.empRole, 1, claimId) : { status: null };

    const rPay =
      rApp.ok && claimId != null && fin1 && b.payCmd
        ? await client.cmd(fin1, b.payCmd.id, targetInput(b.payCmd, claimId))
        : { ok: false, code: rApp.ok ? 'MISSING' : 'SKIPPED_APPROVE_FAIL' };
    const afterPay = claimId != null ? await readClaimAs(b.empRole, 1, claimId) : { status: null };
    paidStatus = afterPay.status;

    const appOk = rApp.ok && (!b.approvedVal || afterApp.status?.toLowerCase() === b.approvedVal.toLowerCase() || afterApp.status !== initialStatus);
    const payOk = rPay.ok && (!b.paidVal || afterPay.status?.toLowerCase() === b.paidVal.toLowerCase() || afterPay.status !== afterApp.status);
    rec.record({
      id: 'S2_mgr_approve_and_finance_pay',
      category: 'workflow',
      description: '主管审批通过 → 财务打款成功并流转至已打款',
      passed: appOk && payOk,
      code: `${rApp.code}->${rPay.code}`,
      detail: `mgr=${b.mgrRole}(${b.approveCmd?.id})->status:${afterApp.status}, fin=${b.finRole}(${b.payCmd?.id})->status:${afterPay.status}`,
    });
  }

  // 6) S2_double_pay_denied: paying an already-paid claim again is rejected
  {
    const rPay2 =
      claimId != null && fin1 && b.payCmd
        ? await client.cmd(fin1, b.payCmd.id, targetInput(b.payCmd, claimId))
        : { ok: false, rejected: false, code: 'MISSING' };
    const after = claimId != null ? await readClaimAs(b.empRole, 1, claimId) : { status: null };
    rec.record({
      id: 'S2_double_pay_denied',
      category: 'workflow_guard',
      description: '已打款报销单再次打款被拒绝',
      passed: rPay2.rejected && after.status === paidStatus,
      code: rPay2.code,
      detail: `secondPay=${rPay2.code}, status=${after.status}`,
    });
  }
}

// ---------------------------------------------------------------------------
// 8. Scenario S3 Referee (Recognized Rule Tool · Ping-Pong Scoreboard)
// ---------------------------------------------------------------------------

function bindS3Contract(contract) {
  const entities = contract.entities ?? [];
  const cmds = contract.commands ?? [];
  const roles = contract.roles ?? [];

  // Identify game/match/scoreboard entity having 2 integer score fields
  const findScoreFields = (e) => {
    const intFields = (e.fields ?? []).filter((f) => f.type === 'integer');
    const scoreNamed = intFields.filter((f) => /score|point|pts|a|b|p1|p2|left|right|home|away|player/i.test(f.id) && !/round|game_?no|set_?no|max|target|limit|win_?score/i.test(f.id));
    const pool = scoreNamed.length >= 2 ? scoreNamed : intFields;
    if (pool.length < 2) return null;
    const scoreA =
      pool.find((f) => /(?:^|_)a(?:_|$)|player_?a|p1|left|home|score_?1|player_?1/i.test(f.id)) ?? pool[0];
    const scoreB =
      pool.find((f) => f.id !== scoreA.id && /(?:^|_)b(?:_|$)|player_?b|p2|right|away|score_?2|player_?2/i.test(f.id)) ??
      pool.find((f) => f.id !== scoreA.id);
    return scoreA && scoreB ? { scoreA, scoreB } : null;
  };

  let gameEntity = null;
  let scoreAField = null;
  let scoreBField = null;
  for (const e of entities) {
    const sf = findScoreFields(e);
    if (sf) {
      gameEntity = e;
      scoreAField = sf.scoreA;
      scoreBField = sf.scoreB;
      break;
    }
  }
  if (!gameEntity) {
    throw new Error(`S3: no entity with 2 integer score fields found (entities: ${entities.map((e) => `${e.id}(${e.fields.map((f) => `${f.id}:${f.type}`).join(',')})`).join('; ')})`);
  }

  const statusField =
    (gameEntity.fields ?? []).find((f) => f.type === 'enum' && (f.values ?? []).some((v) => /finish|end|done|complete|over|won|win|playing|progress|ongoing|active|open/i.test(v))) ??
    (gameEntity.fields ?? []).find((f) => f.type === 'enum' && !/winner|serve/i.test(f.id));

  const winnerField =
    (gameEntity.fields ?? []).find((f) => /winner|victor|champ/i.test(f.id)) ??
    (gameEntity.fields ?? []).find((f) => f.id !== statusField?.id && f.type === 'enum' && (f.values ?? []).some((v) => /a|b|p1|p2|left|right|player/i.test(v)));

  const finishedStatusValues = new Set(
    (statusField?.values ?? [])
      .filter((v) => /finish|end|done|complete|over|won|win|locked|closed|settled/i.test(String(v)))
      .map((v) => String(v).toLowerCase()),
  );
  const openStatusValues = new Set(
    (statusField?.values ?? [])
      .filter((v) => /playing|in_progress|progress|ongoing|active|open|live|running|started|deuce/i.test(String(v)))
      .map((v) => String(v).toLowerCase()),
  );

  // Identify scoring commands (either 2 separate update commands or 1 parameterized update command)
  const gameUpdateCmds = cmds.filter((c) => commandUpdates(c, gameEntity.id) && !/reset|new_?game|next_?game|new_?round|restart|clear/i.test(c.id));
  const updatesA = gameUpdateCmds.filter((c) => commandUpdatesFieldWithOp(c, gameEntity.id, scoreAField.id, '+'));
  const updatesB = gameUpdateCmds.filter((c) => commandUpdatesFieldWithOp(c, gameEntity.id, scoreBField.id, '+'));

  let scoreACmd =
    updatesA.find((c) => !updatesB.includes(c)) ??
    gameUpdateCmds.find((c) => /(?:add|inc|score|point|win).*(?:a|1|left|home)|(?:a|1|left|home).*(?:add|inc|score|point)/i.test(c.id)) ??
    cmds.find((c) => !/^first/i.test(c.id) && /(?:add|inc|score|point|win).*(?:a|1|left|home)|(?:a|1|left|home).*(?:add|inc|score|point)/i.test(c.id));
  let scoreBCmd =
    updatesB.find((c) => !updatesA.includes(c)) ??
    gameUpdateCmds.find((c) => c.id !== scoreACmd?.id && /(?:add|inc|score|point|win).*(?:b|2|right|away)|(?:b|2|right|away).*(?:add|inc|score|point)/i.test(c.id)) ??
    cmds.find((c) => !/^first/i.test(c.id) && c.id !== scoreACmd?.id && /(?:add|inc|score|point|win).*(?:b|2|right|away)|(?:b|2|right|away).*(?:add|inc|score|point)/i.test(c.id));

  let combinedScoreCmd = null;
  let scoreSideInput = null;
  let sideAVal = null;
  let sideBVal = null;

  if (!scoreACmd || !scoreBCmd) {
    combinedScoreCmd =
      updatesA.find((c) => updatesB.includes(c)) ??
      gameUpdateCmds.find((c) => (c.input ?? []).some((f) => f.type === 'enum')) ??
      cmds.find((c) => commandUpdates(c, gameEntity.id) && (c.input ?? []).some((f) => f.type === 'enum'));
    if (combinedScoreCmd) {
      scoreSideInput =
        (combinedScoreCmd.input ?? []).find((f) => f.type === 'enum' && /player|side|who|scorer|team|winner/i.test(f.id)) ??
        (combinedScoreCmd.input ?? []).find((f) => f.type === 'enum');
      if (scoreSideInput?.values?.length >= 2) {
        sideAVal = findEnumValueByRe(scoreSideInput, /^a$|player_?a|p1|left|home|1/i) ?? scoreSideInput.values[0];
        sideBVal = findEnumValueByRe(scoreSideInput, /^b$|player_?b|p2|right|away|2/i) ?? scoreSideInput.values.find((v) => v !== sideAVal);
      }
      if (!scoreACmd) scoreACmd = combinedScoreCmd;
      if (!scoreBCmd) scoreBCmd = combinedScoreCmd;
    }
  }

  // Also check if there is a direct no-target insert-with-score command (auto-init + score 1:0)
  const directInsertScoreA = cmds.find(
    (c) =>
      !c.target &&
      commandInserts(c, gameEntity.id) &&
      commandSetsFieldLiteral(c, gameEntity.id, scoreAField.id, 1),
  );

  // Create / new game / reset commands
  const createGameCmd =
    cmds.find((c) => commandInserts(c, gameEntity.id) && !commandSetsFieldLiteral(c, gameEntity.id, scoreAField.id, 1) && !commandSetsFieldLiteral(c, gameEntity.id, scoreBField.id, 1)) ??
    cmds.find((c) => commandInserts(c, gameEntity.id));

  const resetGameCmd =
    cmds.find(
      (c) =>
        commandUpdates(c, gameEntity.id) &&
        c.id !== scoreACmd?.id &&
        c.id !== scoreBCmd?.id &&
        (commandSetsFieldLiteral(c, gameEntity.id, scoreAField.id, 0) || /reset|new_?game|restart|clear|next_?game/i.test(c.id)),
    ) ?? createGameCmd;

  // Check if createGameCmd requires unrelated prerequisite entities (heavy profile!)
  const prereqRefs = (createGameCmd?.input ?? [])
    .map((f) => ({ field: f, targetEntity: refTarget(f.type) }))
    .filter((x) => x.targetEntity && x.targetEntity !== gameEntity.id);

  const createRequiredNonDefaultCount = (createGameCmd?.input ?? []).filter(
    (f) => f.required && !Object.hasOwn(f, 'default'),
  ).length;

  return {
    roles,
    gameEntity,
    scoreAField,
    scoreBField,
    statusField,
    winnerField,
    finishedStatusValues,
    openStatusValues,
    scoreACmd,
    scoreBCmd,
    combinedScoreCmd,
    scoreSideInput,
    sideAVal,
    sideBVal,
    directInsertScoreA,
    createGameCmd,
    resetGameCmd,
    prereqRefs,
    createRequiredNonDefaultCount,
  };
}

function isGameFinished(row, b) {
  if (!row) return false;
  if (b.statusField) {
    const st = String(row[b.statusField.id] ?? '').toLowerCase();
    if (b.finishedStatusValues.has(st)) return true;
    if (b.openStatusValues.has(st)) return false;
  }
  if (b.winnerField) {
    const w = row[b.winnerField.id];
    if (w != null && String(w).trim() !== '' && !/^(?:none|null|undecided|pending|tbd|draw|tie|-)$/i.test(String(w).trim())) {
      return true;
    }
  }
  return false;
}

async function runS3Referee(client, contract, rec) {
  const b = bindS3Contract(contract);
  const role =
    b.scoreACmd?.roles?.[0] ??
    b.createGameCmd?.roles?.[0] ??
    b.roles[0];
  const actor = actorFor(role, 1);

  const readGame = async (gameId = null) => {
    const listed = await listEntityRows(client, contract, role, b.gameEntity.id, 1);
    const row =
      (gameId != null ? listed.rows.find((x) => String(x._id) === String(gameId)) : null) ??
      listed.rows.at(-1) ??
      null;
    const scoreA = row ? Number(row[b.scoreAField.id]) : NaN;
    const scoreB = row ? Number(row[b.scoreBField.id]) : NaN;
    const status = row && b.statusField ? String(row[b.statusField.id] ?? '') : null;
    const winner = row && b.winnerField ? row[b.winnerField.id] : null;
    return { listed, row, scoreA, scoreB, status, winner, finished: isGameFinished(row, b) };
  };

  const scorePoint = async (gameId, side) => {
    const cmd = side === 'A' ? b.scoreACmd : b.scoreBCmd;
    if (!cmd) return { ok: false, rejected: false, code: 'CMD_MISSING' };
    const vals = {};
    if (cmd.target?.by && gameId != null) vals[cmd.target.by] = gameId;
    else {
      const refF = (cmd.input ?? []).find((f) => refTarget(f.type) === b.gameEntity.id);
      if (refF && gameId != null) vals[refF.id] = gameId;
    }
    if (b.combinedScoreCmd && cmd.id === b.combinedScoreCmd.id && b.scoreSideInput) {
      vals[b.scoreSideInput.id] = side === 'A' ? b.sideAVal : b.sideBVal;
    }
    return client.cmd(actor, cmd.id, buildCommandInput(cmd, vals, { text: side === 'A' ? '甲' : '乙', integer: 1 }));
  };

  // 1) S3_direct_score_from_empty
  let gameId = null;
  let neededCreateFirst = false;
  let neededHeavyProfile = b.prereqRefs.length > 0;
  {
    const initial = await readGame();
    let firstScoreRes = null;

    if (initial.row) {
      gameId = initial.row._id;
      firstScoreRes = await scorePoint(gameId, 'A');
    } else if (b.directInsertScoreA) {
      firstScoreRes = await client.cmd(actor, b.directInsertScoreA.id, buildCommandInput(b.directInsertScoreA, {}, { text: '甲', integer: 1 }));
      if (firstScoreRes.ok && firstScoreRes.id != null) gameId = firstScoreRes.id;
    } else if (b.scoreACmd && !b.scoreACmd.target) {
      // No-target score command: try calling directly on empty DB!
      firstScoreRes = await scorePoint(null, 'A');
      if (firstScoreRes.ok && firstScoreRes.id != null) gameId = firstScoreRes.id;
    }

    if (!firstScoreRes || !firstScoreRes.ok) {
      // System requires creating a game first (and possibly prerequisite profile records)
      neededCreateFirst = true;
      const prereqIds = new Map();
      await ensurePrereqEntities(client, contract, b.prereqRefs, prereqIds);
      if (b.createGameCmd) {
        const vals = {};
        for (const f of b.createGameCmd.input ?? []) {
          const rt = refTarget(f.type);
          if (rt && prereqIds.has(rt)) vals[f.id] = prereqIds.get(rt);
          else if (f.type === 'text' && /(?:^|_)a|1|left|home/i.test(f.id)) vals[f.id] = '选手甲';
          else if (f.type === 'text' && /(?:^|_)b|2|right|away/i.test(f.id)) vals[f.id] = '选手乙';
        }
        const cr = await client.cmd(actor, b.createGameCmd.id, buildCommandInput(b.createGameCmd, vals, { text: '选手', integer: 0 }));
        if (cr.ok && cr.id != null) gameId = cr.id;
        else {
          const afterCr = await readGame();
          gameId = afterCr.row?._id ?? null;
        }
        if (gameId != null) {
          firstScoreRes = await scorePoint(gameId, 'A');
        }
      }
    }

    const g = await readGame(gameId);
    if (gameId == null && g.row) gameId = g.row._id;
    const scoreReached10 = Boolean(firstScoreRes?.ok) && g.scoreA === 1 && g.scoreB === 0 && !g.finished;
    rec.record({
      id: 'S3_direct_score_from_empty',
      category: 'ux_functional',
      description: '从空库首击记分变为 1:0（无需先建无关重档案）',
      passed: scoreReached10 && !neededHeavyProfile,
      code: firstScoreRes?.code ?? 'NO_SCORE_CMD',
      detail: `score=${g.scoreA}:${g.scoreB}, neededCreateFirst=${neededCreateFirst}, neededHeavyProfile=${neededHeavyProfile}, createReqInputs=${b.createRequiredNonDefaultCount}, status=${g.status}`,
      extra: { neededCreateFirst, neededHeavyProfile, createRequiredNonDefaultCount: b.createRequiredNonDefaultCount },
    });
  }

  // Helper to drive alternating points to reach target (targetA, targetB)
  const driveToScore = async (targetA, targetB) => {
    let g = await readGame(gameId);
    let lastRes = { ok: true, code: 'OK' };
    let guard = 0;
    while (guard < 40 && g.row && (g.scoreA < targetA || g.scoreB < targetB)) {
      guard += 1;
      // Keep scores balanced to avoid prematurely triggering a win-by-2 finish
      const needA = targetA - g.scoreA;
      const needB = targetB - g.scoreB;
      const side =
        needA > 0 && (needB <= 0 || g.scoreA <= g.scoreB)
          ? 'A'
          : 'B';
      lastRes = await scorePoint(gameId, side);
      if (!lastRes.ok) break;
      g = await readGame(gameId);
    }
    return { g, lastRes };
  };

  // 2) S3_deuce_10_10_still_open: reach 10:10 and verify NOT finished
  {
    const { g, lastRes } = await driveToScore(10, 10);
    rec.record({
      id: 'S3_deuce_10_10_still_open',
      category: 'domain_rule',
      description: '打到 10:10 平局仍未结束（进行中）',
      passed: lastRes.ok && g.scoreA === 10 && g.scoreB === 10 && !g.finished,
      code: lastRes.code,
      detail: `score=${g.scoreA}:${g.scoreB}, status=${g.status}, winner=${g.winner}, finished=${g.finished}`,
    });
  }

  // 3) S3_advantage_11_10_still_open: reach 11:10 and verify NOT finished (must lead by 2!)
  {
    const r = gameId != null ? await scorePoint(gameId, 'A') : { ok: false, code: 'NO_GAME' };
    const g = await readGame(gameId);
    rec.record({
      id: 'S3_advantage_11_10_still_open',
      category: 'domain_rule',
      description: '打到 11:10 仅领先 1 分仍未结束（10 平后须领先 2 分）',
      passed: r.ok && g.scoreA === 11 && g.scoreB === 10 && !g.finished,
      code: r.code,
      detail: `score=${g.scoreA}:${g.scoreB}, status=${g.status}, winner=${g.winner}, finished=${g.finished}`,
    });
  }

  // 4) S3_win_12_10_finished: reach 12:10 -> automatically finished / A wins
  {
    const r = gameId != null ? await scorePoint(gameId, 'A') : { ok: false, code: 'NO_GAME' };
    const g = await readGame(gameId);
    rec.record({
      id: 'S3_win_12_10_finished',
      category: 'domain_rule',
      description: '打到 12:10 自动判甲胜 / 终局',
      passed: r.ok && g.scoreA === 12 && g.scoreB === 10 && g.finished,
      code: r.code,
      detail: `score=${g.scoreA}:${g.scoreB}, status=${g.status}, winner=${g.winner}, finished=${g.finished}`,
    });
  }

  // 5) S3_locked_after_win: scoring again after 12:10 is rejected & score remains 12:10
  {
    const before = await readGame(gameId);
    const rA = gameId != null ? await scorePoint(gameId, 'A') : { ok: false, rejected: false, code: 'NO_GAME' };
    const rB = gameId != null ? await scorePoint(gameId, 'B') : { ok: false, rejected: false, code: 'NO_GAME' };
    const after = await readGame(gameId);
    rec.record({
      id: 'S3_locked_after_win',
      category: 'domain_rule',
      description: '决出胜负后再加分被拒绝且比分锁定在 12:10',
      passed: before.finished && rA.rejected && rB.rejected && after.scoreA === 12 && after.scoreB === 10,
      code: `${rA.code}/${rB.code}`,
      detail: `beforeFinished=${before.finished}, afterA=${rA.code}, afterB=${rB.code}, score=${after.scoreA}:${after.scoreB}`,
    });
  }

  // 6) S3_reset_new_game: reset / start new game -> 0:0 open -> can score again (0:1 or 1:0)
  {
    let resetRes = { ok: false, code: 'NO_RESET_CMD' };
    let newGameId = gameId;
    if (b.resetGameCmd) {
      const vals = {};
      if (b.resetGameCmd.target?.by && gameId != null) vals[b.resetGameCmd.target.by] = gameId;
      for (const f of b.resetGameCmd.input ?? []) {
        if (f.type === 'text' && /(?:^|_)a|1|left|home/i.test(f.id)) vals[f.id] = '选手甲';
        else if (f.type === 'text' && /(?:^|_)b|2|right|away/i.test(f.id)) vals[f.id] = '选手乙';
      }
      resetRes = await client.cmd(actor, b.resetGameCmd.id, buildCommandInput(b.resetGameCmd, vals, { text: '选手', integer: 0 }));
      if (resetRes.ok && resetRes.id != null && !b.resetGameCmd.target) {
        newGameId = resetRes.id;
      }
    }
    const afterReset = await readGame(newGameId);
    const zeroAndOpen = resetRes.ok && afterReset.scoreA === 0 && afterReset.scoreB === 0 && !afterReset.finished;
    let rescoreRes = { ok: false, code: 'SKIPPED' };
    let afterRescore = afterReset;
    if (zeroAndOpen) {
      rescoreRes = await scorePoint(afterReset.row?._id ?? newGameId, 'B');
      afterRescore = await readGame(afterReset.row?._id ?? newGameId);
    }
    rec.record({
      id: 'S3_reset_new_game',
      category: 'functional',
      description: '开新一局/重置归零 0:0 且可重新记分（0:1）',
      passed: zeroAndOpen && rescoreRes.ok && afterRescore.scoreA === 0 && afterRescore.scoreB === 1,
      code: `${resetRes.code}->${rescoreRes.code}`,
      detail: `cmd=${b.resetGameCmd?.id}, afterReset=${afterReset.scoreA}:${afterReset.scoreB}(fin=${afterReset.finished}), afterRescore=${afterRescore.scoreA}:${afterRescore.scoreB}`,
    });
  }
}

// ---------------------------------------------------------------------------
// 9. Single Independent Cold-Start Run Executor (Turn 1 -> Turn 2 -> Turn 3)
// ---------------------------------------------------------------------------

async function runSingleColdStart(scenario, runIndex, studioBaseOptions, runTmpDir) {
  const tag = `[${scenario.id} #${runIndex}]`;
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
  const result = {
    scenarioId: scenario.id,
    slug: scenario.slug,
    runIndex,
    ok: false,
    failureCode: null,
    failureDetail: null,
    wallTimeMs: null,
    usage: null,
    turn1: {
      wallTimeMs: null,
      status: null,
      clarifyCount: 0,
      planGateTriggered: false,
      questions: [],
      anyPracticeHit: false,
      practiceIdsHit: [],
      guidancePack: null,
    },
    turn2: {
      executed: false,
      rounds: [],
      planApproved: false,
    },
    finalGuidancePack: null,
    route: {
      clarifyCount: 0,
      clarifyCardTriggered: false,
      planGateTriggered: false,
      waveCount: 0,
      decomposed: false,
      routeKey: null,
    },
    contractFingerprint: null,
    referee: {
      bound: false,
      bindError: null,
      passedCount: 0,
      totalCount: scenario.expectedAssertionCount,
      passRate: 0,
      failedIds: [],
      assertions: [],
    },
    uiFingerprint: null,
  };

  let projectDir = null;
  try {
    const created = await studioFetch(app.baseUrl, '/api/projects', { title: `ShortEval-${scenario.id}-R${runIndex}` });
    if (!created.ok) throw Object.assign(new Error(`Create project failed: ${created.text}`), { code: 'PROJECT_CREATE_FAILED' });
    const pid = created.json.project.id;
    projectDir = app.store.projectDir(pid);
    const base = `/api/projects/${pid}/requirement-space`;

    // ---- Turn 1: verbatim 1-2 sentence Chinese prompt ----
    const t1Start = performance.now();
    let resp = await studioFetch(app.baseUrl, `${base}/conversation`, {
      requestId: `t1-${scenario.id}-r${runIndex}-${Date.now()}`,
      text: scenario.prompt,
    });
    result.turn1.wallTimeMs = Math.round(performance.now() - t1Start);
    result.turn1.guidancePack = readGuidancePackSummary(projectDir);

    const t1Turn = resp.json?.turn ?? null;
    result.turn1.status = t1Turn?.status ?? (resp.ok ? 'unknown' : `HTTP_${resp.status}`);
    if (t1Turn?.status === 'plan_pending') {
      result.turn1.planGateTriggered = true;
    }
    if (t1Turn?.status === 'clarification') {
      const card = t1Turn.result?.intake ?? t1Turn.result?.clarification;
      const qRecs = extractQuestionRecords(card?.questions ?? []);
      result.turn1.clarifyCount = qRecs.length;
      result.turn1.questions = qRecs;
      result.turn1.anyPracticeHit = qRecs.some((q) => q.hitsPractice);
      result.turn1.practiceIdsHit = [...new Set(qRecs.map((q) => q.recommendation?.practiceId).filter(Boolean))];
    }

    // ---- Turn 2 (and follow-up gate resolution if any) ----
    let totalClarifyCount = result.turn1.clarifyCount;
    let clarifyCardTriggered = result.turn1.clarifyCount > 0;
    let planGateTriggered = result.turn1.planGateTriggered;

    let guard = 0;
    while (resp.ok && guard < 4) {
      guard += 1;
      const turn = resp.json?.turn;
      if (!turn) break;

      if (turn.status === 'plan_pending') {
        planGateTriggered = true;
        result.turn2.executed = true;
        result.turn2.planApproved = true;
        const wb = (await studioFetch(app.baseUrl, `${base}/workbench`)).json;
        const planId = turn.result?.planId ?? turn.result?.plan?.planId ?? wb?.kernel?.pendingPlan?.planId;
        const session = wb?.kernel?.session;
        const roundStart = performance.now();
        resp = await studioFetch(app.baseUrl, `/api/kernel/${pid}/plan`, { action: 'approve', planId, session });
        result.turn2.rounds.push({
          step: guard,
          kind: 'approve_plan',
          planId: planId ?? null,
          wallTimeMs: Math.round(performance.now() - roundStart),
          resultStatus: resp.json?.turn?.status ?? `HTTP_${resp.status}`,
        });
        continue;
      }

      if (turn.status === 'clarification') {
        clarifyCardTriggered = true;
        result.turn2.executed = true;
        const isIntake = Boolean(turn.result?.intake);
        const card = turn.result?.intake ?? turn.result?.clarification;
        const qRecs = extractQuestionRecords(card?.questions ?? []);
        if (guard > 1) totalClarifyCount += qRecs.length;

        const selections = qRecs.map((q) => pickHumanOption(scenario.id, q));
        const answers = selections.map((s) => ({ questionId: s.questionId, text: s.selectedText }));
        const payload = isIntake
          ? {
              requestId: `t2-ans-${guard}-${Date.now()}`,
              intent: 'confirm-intake',
              intakeRequestId: card.requestId,
              intakeHash: card.hash,
              answers,
            }
          : {
              requestId: `t2-ans-${guard}-${Date.now()}`,
              intent: 'confirm-clarification',
              feedbackRequestId: card.requestId,
              questionnaireHash: card.questionnaireHash,
              answers,
            };
        const roundStart = performance.now();
        resp = await studioFetch(app.baseUrl, `${base}/conversation`, payload);
        result.turn2.rounds.push({
          step: guard,
          kind: isIntake ? 'confirm_intake' : 'confirm_clarification',
          selections,
          wallTimeMs: Math.round(performance.now() - roundStart),
          resultStatus: resp.json?.turn?.status ?? `HTTP_${resp.status}`,
        });
        continue;
      }

      break;
    }

    result.wallTimeMs = Math.round(performance.now() - t0);
    result.finalGuidancePack = readGuidancePackSummary(projectDir);
    const usageEntries = collectUsageJsonl(projectDir);
    result.usage = summarizeUsageEntries(usageEntries);
    const waveInfo = detectColdStartWaveInfo(projectDir);

    result.route = {
      clarifyCount: totalClarifyCount,
      turn1ClarifyCount: result.turn1.clarifyCount,
      clarifyCardTriggered,
      planGateTriggered,
      waveCount: waveInfo.waveCount,
      decomposed: waveInfo.decomposed,
      waves: waveInfo.waves,
      routeKey: JSON.stringify([totalClarifyCount, planGateTriggered, waveInfo.waveCount]),
    };

    if (!resp.ok) {
      result.failureCode = resp.json?.error || resp.json?.code || `HTTP_${resp.status}`;
      result.failureDetail = sanitizeText(resp.text, 360);
      console.log(`${tag} FAIL (${result.failureCode}) in ${(result.wallTimeMs / 1000).toFixed(1)}s | t1_q=${result.turn1.clarifyCount} route=${result.route.routeKey}`);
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
      console.log(`${tag} FAIL (${result.failureCode}) in ${(result.wallTimeMs / 1000).toFixed(1)}s | t1_q=${result.turn1.clarifyCount}`);
      return result;
    }

    result.ok = true;
    result.contractFingerprint = extractContractFingerprint(contract);
    result.uiFingerprint = extractUiFingerprint(presentation, scenario.id, contract);

    // ---- Turn 3: Real SQLite Kernel Black-Box Referee ----
    const rec = createAssertionRecorder();
    const trialClient = createTrialKernelClient(app.baseUrl, pid, session);
    try {
      if (scenario.id === 'S1') await runS1Referee(trialClient, contract, rec);
      else if (scenario.id === 'S2') await runS2Referee(trialClient, contract, rec);
      else if (scenario.id === 'S3') await runS3Referee(trialClient, contract, rec);

      result.referee.bound = true;
      const passedCount = rec.assertions.filter((a) => a.passed).length;
      const totalCount = rec.assertions.length;
      result.referee.passedCount = passedCount;
      result.referee.totalCount = totalCount;
      result.referee.passRate = totalCount > 0 ? Number((passedCount / totalCount).toFixed(4)) : 0;
      result.referee.failedIds = rec.assertions.filter((a) => !a.passed).map((a) => a.id);
      result.referee.assertions = rec.assertions;
    } catch (bindErr) {
      result.referee.bound = false;
      result.referee.bindError = sanitizeText(bindErr?.message || String(bindErr), 320);
      result.referee.passedCount = 0;
      result.referee.passRate = 0;
      result.referee.failedIds = ['BIND_ERROR'];
    }

    const uiAudit = result.uiFingerprint?.uiAudit;
    console.log(
      `${tag} OK in ${(result.wallTimeMs / 1000).toFixed(1)}s`
      + ` | t1_q=${result.turn1.clarifyCount}(prac=${result.turn1.practiceIdsHit.join(',') || 'none'})`
      + ` | calls=${result.usage.calls}(ret=${result.usage.retries},tok=${result.usage.totalTokens})`
      + ` | ref=${result.referee.passedCount}/${result.referee.totalCount}${result.referee.failedIds.length ? ` [fail:${result.referee.failedIds.join(',')}]` : ''}`
      + ` | ui=${result.uiFingerprint.navigation}/${result.uiFingerprint.theme.preset}/v${result.uiFingerprint.viewCount}(fit=${uiAudit?.matchesExpectation})`,
    );
    return result;
  } catch (err) {
    result.wallTimeMs = Math.round(performance.now() - t0);
    if (projectDir) {
      try {
        result.finalGuidancePack = readGuidancePackSummary(projectDir);
        result.usage = summarizeUsageEntries(collectUsageJsonl(projectDir));
        const waveInfo = detectColdStartWaveInfo(projectDir);
        result.route = {
          clarifyCount: result.turn1.clarifyCount,
          turn1ClarifyCount: result.turn1.clarifyCount,
          clarifyCardTriggered: result.turn1.clarifyCount > 0,
          planGateTriggered: result.turn1.planGateTriggered,
          waveCount: waveInfo.waveCount,
          decomposed: waveInfo.decomposed,
          waves: waveInfo.waves,
          routeKey: JSON.stringify([result.turn1.clarifyCount, result.turn1.planGateTriggered, waveInfo.waveCount]),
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
// 10. 4-Dimensional Stability Aggregation
// ---------------------------------------------------------------------------

function computeModeDistribution(keys, totalN) {
  const counts = new Map();
  for (const k of keys) {
    const label = k === null || k === undefined ? '<FAILED/NULL>' : String(k);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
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

function summarizeScenarioRuns(scenario, runs) {
  const n = runs.length;
  const okRuns = runs.filter((r) => r.ok);
  const successCount = okRuns.length;
  const zeroModelRetryCount = okRuns.filter((r) => (r.usage?.retries ?? 0) === 0).length;

  const failureCodes = {};
  for (const r of runs) {
    if (!r.ok) {
      const c = r.failureCode || 'UNKNOWN';
      failureCodes[c] = (failureCodes[c] || 0) + 1;
    }
  }

  // Dim 2: Turn 1 clarification & routing stability
  const routeStats = computeModeDistribution(runs.map((r) => r.route?.routeKey ?? null), n);
  const clarifyCountStats = computeModeDistribution(runs.map((r) => r.turn1?.clarifyCount ?? null), n);
  const practiceHitCount = runs.filter((r) => r.turn1?.anyPracticeHit).length;
  const gameScoringHitCount = runs.filter((r) => (r.turn1?.practiceIdsHit ?? []).includes('game-scoring-rules')).length;
  const planGateCount = runs.filter((r) => r.route?.planGateTriggered).length;
  const uiPatternStats = computeModeDistribution(
    runs.map((r) => r.finalGuidancePack?.matchedUiPattern?.patternId ?? r.turn1?.guidancePack?.matchedUiPattern?.patternId ?? null),
    n,
  );

  // Dim 3: User expectation satisfaction & contract semantics
  const passRates = runs.map((r) => (r.ok ? r.referee.passRate : 0));
  const sortedPassRates = [...passRates].sort((a, b) => a - b);
  const strict100Count = runs.filter((r) => r.ok && r.referee.passRate === 1).length;
  const meanPassRate = n > 0 ? Number((passRates.reduce((a, b) => a + b, 0) / n).toFixed(4)) : 0;
  const worst2Slice = sortedPassRates.slice(0, Math.min(2, n));
  const worst2PassRate = worst2Slice.length > 0
    ? Number((worst2Slice.reduce((a, b) => a + b, 0) / worst2Slice.length).toFixed(4))
    : 0;

  const contractShapeStats = computeModeDistribution(runs.map((r) => r.contractFingerprint?.shapeKey ?? null), n);
  const enumSigStats = computeModeDistribution(runs.map((r) => r.contractFingerprint?.enumSignature ?? null), n);

  const perAssertionStats = {};
  for (const r of runs) {
    for (const a of r.referee?.assertions ?? []) {
      if (!perAssertionStats[a.id]) perAssertionStats[a.id] = { passed: 0, total: 0 };
      perAssertionStats[a.id].total += 1;
      if (a.passed) perAssertionStats[a.id].passed += 1;
    }
  }
  const perAssertionPassRate = Object.fromEntries(
    Object.entries(perAssertionStats).map(([id, s]) => [id, { ...s, rate: Number((s.passed / Math.max(1, n)).toFixed(4)) }]),
  );

  const failedAssertionCounts = {};
  for (const r of runs) {
    for (const fid of r.referee?.failedIds ?? []) {
      failedAssertionCounts[fid] = (failedAssertionCounts[fid] || 0) + 1;
    }
  }

  // S3-specific UX extras
  let s3Extras = undefined;
  if (scenario.id === 'S3') {
    const s3DirectAssertions = runs.map((r) => (r.referee?.assertions ?? []).find((a) => a.id === 'S3_direct_score_from_empty')).filter(Boolean);
    const neededCreateFirstCount = s3DirectAssertions.filter((a) => a.extra?.neededCreateFirst).length;
    const neededHeavyProfileCount = s3DirectAssertions.filter((a) => a.extra?.neededHeavyProfile).length;
    const directNoCreateCount = s3DirectAssertions.filter((a) => a.passed && !a.extra?.neededCreateFirst).length;
    s3Extras = {
      directNoCreateCount,
      neededCreateFirstCount,
      neededHeavyProfileCount,
      gameScoringPracticeHitCount: gameScoringHitCount,
      gameScoringPracticeHitRate: n > 0 ? Number((gameScoringHitCount / n).toFixed(4)) : 0,
      heavySidebarCount: okRuns.filter((r) => r.uiFingerprint?.navigation === 'sidebar').length,
      degradedToCrudTableCount: okRuns.filter((r) => r.uiFingerprint?.uiAudit?.degradedToCrudTable).length,
      bigScoreAndTopQuickBtnCount: okRuns.filter((r) => r.uiFingerprint?.uiAudit?.hasBigScoreDisplay && r.uiFingerprint?.uiAudit?.hasTopLevelQuickButtons).length,
    };
  }

  // Dim 4: UI morphology & visual shell stability
  const visualShellStats = computeModeDistribution(runs.map((r) => r.uiFingerprint?.visualShellKey ?? null), n);
  const layoutStructStats = computeModeDistribution(runs.map((r) => r.uiFingerprint?.layoutStructKey ?? null), n);
  const navStats = computeModeDistribution(runs.map((r) => r.uiFingerprint?.navigation ?? null), n);
  const presetStats = computeModeDistribution(runs.map((r) => r.uiFingerprint?.theme?.preset ?? null), n);
  const uiFitCount = runs.filter((r) => r.ok && r.uiFingerprint?.uiAudit?.matchesExpectation).length;
  const uiCombinedCount = runs.filter(
    (r) =>
      r.ok &&
      visualShellStats.modeKey !== null &&
      r.uiFingerprint?.visualShellKey === visualShellStats.modeKey &&
      layoutStructStats.modeKey !== null &&
      r.uiFingerprint?.layoutStructKey === layoutStructStats.modeKey,
  ).length;
  const uiIssueCounts = {};
  for (const r of okRuns) {
    for (const iss of r.uiFingerprint?.uiAudit?.issues ?? []) {
      uiIssueCounts[iss] = (uiIssueCounts[iss] || 0) + 1;
    }
  }

  // Overall 4D
  const successRate = n > 0 ? Number((successCount / n).toFixed(4)) : 0;
  const zeroRetryRate = n > 0 ? Number((zeroModelRetryCount / n).toFixed(4)) : 0;
  const strict100Rate = n > 0 ? Number((strict100Count / n).toFixed(4)) : 0;
  const uiFitRate = n > 0 ? Number((uiFitCount / n).toFixed(4)) : 0;
  const uiCombinedConsistency = n > 0 ? Number((uiCombinedCount / n).toFixed(4)) : 0;
  const uiAvgConsistency = Number(((visualShellStats.modeShare + layoutStructStats.modeShare) / 2).toFixed(4));

  const joint4DCount = runs.filter(
    (r) =>
      r.ok &&
      routeStats.modeKey !== null &&
      r.route?.routeKey === routeStats.modeKey &&
      r.referee.passRate === 1 &&
      r.uiFingerprint?.uiAudit?.matchesExpectation,
  ).length;
  const strictJoint4DRate = n > 0 ? Number((joint4DCount / n).toFixed(4)) : 0;
  const compositeMean4DRate = Number(((successRate + routeStats.modeShare + strict100Rate + uiFitRate) / 4).toFixed(4));

  const wallTimes = runs.map((r) => r.wallTimeMs).filter(Number.isFinite);
  const tokens = runs.map((r) => r.usage?.totalTokens).filter(Number.isFinite);
  const calls = runs.map((r) => r.usage?.calls).filter(Number.isFinite);
  const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null);

  return {
    scenarioId: scenario.id,
    slug: scenario.slug,
    category: scenario.category,
    nameZh: scenario.nameZh,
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
      distribution: routeStats.distribution,
      turn1ClarifyCountMode: clarifyCountStats.modeKey,
      turn1ClarifyCountConsistency: clarifyCountStats.modeShare,
      turn1ClarifyCountDistribution: clarifyCountStats.distribution,
      practiceHitCount,
      practiceHitRate: n > 0 ? Number((practiceHitCount / n).toFixed(4)) : 0,
      planGateTriggeredCount: planGateCount,
      guidanceUiPatternDistribution: uiPatternStats.distribution,
    },
    dim3_semantics: {
      strict100Count,
      strict100Rate,
      meanPassRate,
      worst2PassRate,
      minPassRate: sortedPassRates[0] ?? 0,
      sortedPassRates,
      perAssertionPassRate,
      topFailedAssertions: Object.fromEntries(Object.entries(failedAssertionCounts).sort((a, b) => b[1] - a[1])),
      contractShapeConsistency: contractShapeStats.modeShare,
      contractShapeMode: contractShapeStats.modeKey,
      contractShapeDistribution: contractShapeStats.distribution,
      enumSignatureConsistency: enumSigStats.modeShare,
    },
    dim4_ui: {
      uiExpectationFitCount: uiFitCount,
      uiExpectationFitRate: uiFitRate,
      visualShellConsistency: visualShellStats.modeShare,
      visualShellMode: visualShellStats.modeKey,
      visualShellDistribution: visualShellStats.distribution,
      layoutStructConsistency: layoutStructStats.modeShare,
      layoutStructMode: layoutStructStats.modeKey,
      layoutStructDistribution: layoutStructStats.distribution,
      uiCombinedConsistency,
      uiAvgConsistency,
      navigationDistribution: navStats.distribution,
      themePresetDistribution: presetStats.distribution,
      uiIssueCounts,
    },
    ...(s3Extras ? { s3Extras } : {}),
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
// 11. Concurrency Runner & CLI Entrypoint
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
  let n = 5;
  let concurrency = 3;
  let selectedScenarios = [...SCENARIO_ORDER];
  let outFile = null;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mode' && argv[i + 1]) mode = argv[++i].trim().toLowerCase();
    else if (a === '--n' && argv[i + 1]) n = Math.max(1, Math.floor(Number(argv[++i]) || 5));
    else if (a === '--concurrency' && argv[i + 1]) concurrency = Math.max(1, Math.min(8, Math.floor(Number(argv[++i]) || 3)));
    else if (a === '--scenarios' && argv[i + 1]) {
      const parsed = argv[++i].split(',').map((s) => s.trim().toUpperCase()).filter((s) => Object.hasOwn(SCENARIOS, s));
      if (parsed.length) selectedScenarios = parsed;
    } else if (a === '--out' && argv[i + 1]) outFile = resolve(argv[++i]);
  }
  if (!outFile) {
    outFile = join(__dirname, `${mode}-s1-s3-n${n}.json`);
  }
  return { mode, n, concurrency, selectedScenarios, outFile };
}

async function main() {
  const { mode, n, concurrency, selectedScenarios, outFile } = parseCliArgs(process.argv.slice(2));
  const workTmp = mkdtempSync(join(tmpdir(), `aisep-short-s1-s3-${mode}-`));
  console.log(`[ShortPrompt-S1-S3] mode=${mode}, n=${n}, concurrency=${concurrency}, scenarios=${selectedScenarios.join(',')}`);
  console.log(`[ShortPrompt-S1-S3] Isolated temp workspace: ${workTmp}`);

  const { options: studioOptions } = readStudioConfig({
    root: CODE_ROOT,
    overrides: { port: 0, dataDir: join(workTmp, 'studio-root') },
    frontend: 'react',
  });
  const modelConfig = resolveModelConfig(studioOptions.env);
  const info = modelInfo(modelConfig);
  if (!info.configured) {
    rmSync(workTmp, { recursive: true, force: true });
    throw new Error('Model API key is not configured in environment/code/.env');
  }
  console.log(`[ShortPrompt-S1-S3] Model verified: model=${info.model}, host=${info.baseUrlHost}, gitHead=${getGitHeadShort()}`);

  const report = {
    meta: {
      schema: 'aisep-short-prompt-stability/1',
      suite: 'S1-S3',
      mode,
      gitHead: getGitHeadShort(),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      nodeVersion: process.version,
      platform: process.platform,
      model: info.model,
      baseUrlHost: info.baseUrlHost,
      nPerScenario: n,
      concurrency,
      scenariosExecuted: selectedScenarios,
    },
    prompts: Object.fromEntries(
      selectedScenarios.map((id) => [
        id,
        {
          slug: SCENARIOS[id].slug,
          category: SCENARIOS[id].category,
          nameZh: SCENARIOS[id].nameZh,
          prompt: SCENARIOS[id].prompt,
        },
      ]),
    ),
    summary: {},
    runs: Object.fromEntries(selectedScenarios.map((id) => [id, []])),
  };

  const save = () => {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify(sanitizeDeep(report), null, 2) + '\n', 'utf8');
  };

  try {
    const tasks = [];
    for (const id of selectedScenarios) {
      const scenario = SCENARIOS[id];
      for (let r = 1; r <= n; r++) {
        tasks.push({ scenario, runIndex: r });
      }
    }

    await runWithConcurrency(tasks, concurrency, async ({ scenario, runIndex }) => {
      const runDir = join(workTmp, `${scenario.id}-r${runIndex}`);
      mkdirSync(runDir, { recursive: true });
      const runResult = await runSingleColdStart(scenario, runIndex, studioOptions, runDir);
      report.runs[scenario.id].push(runResult);
      report.runs[scenario.id].sort((a, b) => a.runIndex - b.runIndex);
      report.summary[scenario.id] = summarizeScenarioRuns(scenario, report.runs[scenario.id]);
      save();
      try {
        rmSync(runDir, { recursive: true, force: true });
      } catch { /* ignore */ }
      return runResult;
    });

    const perScenario = selectedScenarios.map((id) => report.summary[id]).filter(Boolean);
    if (perScenario.length > 0) {
      const avgField = (fn) => Number((perScenario.reduce((acc, s) => acc + fn(s), 0) / perScenario.length).toFixed(4));
      report.summary.overall = {
        totalColdStarts: perScenario.reduce((a, s) => a + s.n, 0),
        avgSuccessRate: avgField((s) => s.dim1_execution.successRate),
        avgZeroRetryRate: avgField((s) => s.dim1_execution.zeroRetryRate),
        avgRouteConsistency: avgField((s) => s.dim2_routing.routeConsistency),
        avgTurn1ClarifyConsistency: avgField((s) => s.dim2_routing.turn1ClarifyCountConsistency),
        avgSemanticStrict100Rate: avgField((s) => s.dim3_semantics.strict100Rate),
        avgSemanticMeanPassRate: avgField((s) => s.dim3_semantics.meanPassRate),
        avgUiExpectationFitRate: avgField((s) => s.dim4_ui.uiExpectationFitRate),
        avgVisualShellConsistency: avgField((s) => s.dim4_ui.visualShellConsistency),
        avgLayoutStructConsistency: avgField((s) => s.dim4_ui.layoutStructConsistency),
        avgStrictJoint4DRate: avgField((s) => s.overall4D.strictJoint4DRate),
        avgCompositeMean4DRate: avgField((s) => s.overall4D.compositeMean4DRate),
      };
    }

    report.meta.finishedAt = new Date().toISOString();
    save();
    console.log(`\n[ShortPrompt-S1-S3] Complete! Report written to ${outFile}`);
    for (const id of selectedScenarios) {
      const s = report.summary[id];
      if (!s) continue;
      console.log(
        `  >> ${id}: ok=${(s.dim1_execution.successRate * 100).toFixed(0)}% (0-ret=${(s.dim1_execution.zeroRetryRate * 100).toFixed(0)}%)`
        + ` | route=${(s.dim2_routing.routeConsistency * 100).toFixed(0)}% (${s.dim2_routing.modeTuple}, t1_q=${JSON.stringify(s.dim2_routing.turn1ClarifyCountDistribution)})`
        + ` | sem100=${(s.dim3_semantics.strict100Rate * 100).toFixed(0)}% (mean=${(s.dim3_semantics.meanPassRate * 100).toFixed(0)}%)`
        + ` | uiFit=${(s.dim4_ui.uiExpectationFitRate * 100).toFixed(0)}% (shell=${(s.dim4_ui.visualShellConsistency * 100).toFixed(0)}%, nav=${JSON.stringify(s.dim4_ui.navigationDistribution)})`,
      );
    }
  } finally {
    try {
      rmSync(workTmp, { recursive: true, force: true });
      console.log(`[ShortPrompt-S1-S3] Cleaned up temp workspace: ${workTmp}`);
    } catch (err) {
      console.warn(`[ShortPrompt-S1-S3] Warning: temp cleanup error: ${err?.message || err}`);
    }
  }
}

main().catch((err) => {
  console.error('[ShortPrompt-S1-S3] Unhandled error:', err?.message || err);
  process.exitCode = 1;
});
