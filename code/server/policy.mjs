// server/policy.mjs — Single-source-of-truth Runtime Policy & Skills registry.
// User Mode reads policy passively (read-only); Developer Mode can inspect & hot-update it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomic } from './store.mjs';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const RUNTIME_POLICY_PATH = path.join(SERVER_DIR, 'runtime-policy.json');

export const DEFAULT_RUNTIME_POLICY = Object.freeze({
  schema: 'aisep-runtime-policy/1',
  attachments: {
    maxPerTurn: 5,
    maxImageMB: 10,
    maxDocMB: 20,
    maxPdfVisualPages: 4,
    maxExtractedChars: 60_000,
    requireTextWithAttachments: true,
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.docx', '.xlsx', '.csv', '.md', '.txt'],
  },
  routing: {
    enablePreTriage: true,
    triageEffort: 'off',
    autoStyleDirectApply: true,
    enablePlanGate: true,
    enableCheckpointUndo: true,
    maxSelfHealRounds: 2,
    teamworkMinModules: 2,
  },
  context: {
    workingBudgetTokens: 256_000,
    compactKeepRecent: 4,
  },
  skills: [],
});

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function normalizeRuntimePolicy(raw = {}, base = DEFAULT_RUNTIME_POLICY) {
  const attIn = raw?.attachments && typeof raw.attachments === 'object' ? raw.attachments : {};
  const routeIn = raw?.routing && typeof raw.routing === 'object' ? raw.routing : {};
  const ctxIn = raw?.context && typeof raw.context === 'object' ? raw.context : {};
  const baseAtt = base.attachments || DEFAULT_RUNTIME_POLICY.attachments;
  const baseRoute = base.routing || DEFAULT_RUNTIME_POLICY.routing;
  const baseCtx = base.context || DEFAULT_RUNTIME_POLICY.context;

  const allowedExtensions = Array.isArray(attIn.allowedExtensions) && attIn.allowedExtensions.length
    ? [...new Set(attIn.allowedExtensions
        .map((x) => String(x || '').trim().toLowerCase())
        .filter((x) => /^\.[a-z0-9]{1,8}$/u.test(x)))]
    : [...baseAtt.allowedExtensions];

  const triageEffort = ['off', 'low', 'high', 'max'].includes(routeIn.triageEffort)
    ? routeIn.triageEffort
    : baseRoute.triageEffort;

  const rawSkills = Array.isArray(raw?.skills) ? raw.skills : (Array.isArray(base.skills) ? base.skills : []);
  const skills = rawSkills
    .filter((s) => s && typeof s.id === 'string' && s.id.trim())
    .map((s) => ({
      id: s.id.trim(),
      name: String(s.name || s.id).trim(),
      nameEn: String(s.nameEn || s.name || s.id).trim(),
      kind: ['document', 'vision', 'domain', 'engineering'].includes(s.kind) ? s.kind : 'document',
      enabled: s.enabled !== false,
      description: String(s.description || '').trim(),
      extensions: Array.isArray(s.extensions)
        ? [...new Set(s.extensions.map((e) => String(e).trim().toLowerCase()).filter((e) => /^\.[a-z0-9]{1,8}$/u.test(e)))]
        : [],
    }));

  return {
    schema: 'aisep-runtime-policy/1',
    attachments: {
      maxPerTurn: clampInt(attIn.maxPerTurn, 1, 20, baseAtt.maxPerTurn),
      maxImageMB: clampInt(attIn.maxImageMB, 1, 50, baseAtt.maxImageMB),
      maxDocMB: clampInt(attIn.maxDocMB, 1, 100, baseAtt.maxDocMB),
      maxPdfVisualPages: clampInt(attIn.maxPdfVisualPages, 0, 12, baseAtt.maxPdfVisualPages),
      maxExtractedChars: clampInt(attIn.maxExtractedChars, 2_000, 400_000, baseAtt.maxExtractedChars),
      requireTextWithAttachments: attIn.requireTextWithAttachments !== undefined
        ? Boolean(attIn.requireTextWithAttachments)
        : baseAtt.requireTextWithAttachments,
      allowedExtensions,
    },
    routing: {
      enablePreTriage: routeIn.enablePreTriage !== undefined ? Boolean(routeIn.enablePreTriage) : baseRoute.enablePreTriage,
      triageEffort,
      autoStyleDirectApply: routeIn.autoStyleDirectApply !== undefined ? Boolean(routeIn.autoStyleDirectApply) : baseRoute.autoStyleDirectApply,
      enablePlanGate: routeIn.enablePlanGate !== undefined ? Boolean(routeIn.enablePlanGate) : baseRoute.enablePlanGate,
      enableCheckpointUndo: routeIn.enableCheckpointUndo !== undefined ? Boolean(routeIn.enableCheckpointUndo) : baseRoute.enableCheckpointUndo,
      maxSelfHealRounds: clampInt(routeIn.maxSelfHealRounds, 0, 5, baseRoute.maxSelfHealRounds),
      teamworkMinModules: clampInt(routeIn.teamworkMinModules, 2, 10, baseRoute.teamworkMinModules),
    },
    context: {
      workingBudgetTokens: clampInt(ctxIn.workingBudgetTokens, 32_000, 1_048_576, baseCtx.workingBudgetTokens),
      compactKeepRecent: clampInt(ctxIn.compactKeepRecent, 2, 20, baseCtx.compactKeepRecent),
    },
    skills,
  };
}

export function loadRuntimePolicy(policyPath = RUNTIME_POLICY_PATH) {
  try {
    if (fs.existsSync(policyPath)) {
      const parsed = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
      return normalizeRuntimePolicy(parsed, DEFAULT_RUNTIME_POLICY);
    }
  } catch {}
  return normalizeRuntimePolicy({}, DEFAULT_RUNTIME_POLICY);
}

export function saveRuntimePolicy(patch, policyPath = RUNTIME_POLICY_PATH) {
  const current = loadRuntimePolicy(policyPath);
  const merged = {
    ...current,
    ...(patch?.attachments && { attachments: { ...current.attachments, ...patch.attachments } }),
    ...(patch?.routing && { routing: { ...current.routing, ...patch.routing } }),
    ...(patch?.context && { context: { ...current.context, ...patch.context } }),
    ...(Array.isArray(patch?.skills) && { skills: patch.skills }),
  };
  const normalized = normalizeRuntimePolicy(merged, current);
  writeJsonAtomic(policyPath, normalized);
  return normalized;
}
