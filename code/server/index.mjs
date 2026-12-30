// server/index.mjs: loopback-only HTTP server for Kernel + React Studio.
// Zero third-party dependencies; modelClient can be injected for offline tests.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createHarnessRegistry } from '../kernel/adapters/harness-adapter.mjs';
import { compileDeliveryWorkflowSync } from '../kernel/orchestration/index.mjs';
import { deriveBaselineQualityContracts } from '../kernel/runtime/quality.mjs';
import {
  adaptProjectPractices,
  proposeLibraryCandidate,
  reviewLibraryCandidate,
} from './knowledge/practice-adaptation.mjs';
import {
  assembleGuidancePack,
  persistGuidancePack,
  readOrAssembleGuidancePack,
} from './knowledge/guidance-pack.mjs';
import { resolveDeepSeekHarnessRuntime } from '../kernel/adapters/deepseek-harness-runner.mjs';
import { createReleaseManager } from './core/release-manager.mjs';
import { send as sendKernelPage } from '../kernel/http.mjs';
import {
  PROJECT_TITLE_MAX_LENGTH,
  compactProjectTitle,
  limitProjectTitle,
  projectTitleTooLong,
} from '../shared/project-title.js';
import { readKernelKnowledge } from './core/kernel-knowledge-library.mjs';
import { readKernelRuns } from './core/kernel-orchestration.mjs';
import { readKernelSources } from './core/kernel-source-library.mjs';
import { createKernelTrial } from './core/kernel-trial.mjs';
import { version as readKernelVersion } from '../kernel/gen/change.mjs';
import {
  canAutoUpdateTitle,
  extractContractSummary,
  projectTitleForWorkingVersion,
  sanitizeSummarizedTitle,
  summarizeProjectTitle,
} from './core/project-title-summarizer.mjs';
import { trackedTitleClient } from './core/project-title-usage.mjs';
import { configureTrialBackend, trialBackend } from './core/trial-backend-storage.mjs';
import { createModelRegistry } from './model-registry.mjs';
import { loadRuntimePolicy, saveRuntimePolicy } from './policy.mjs';
import { ingestProjectAttachment, readAttachmentIndex, resolveAttachmentFile } from './skills/document-skill.mjs';
import { createModelClient, loadEnvFile, modelInfo, resolveModelConfig } from './model.mjs';
import { readDraftTranslations, translateProjectLabels } from './core/dsl-translations.mjs';
import { escapeHtml, isValidProjectId } from './safety.mjs';
import { Store, jsonText, nowIso } from './store.mjs';

export const SERVER_VERSION = '0.2.0-kernel';
export const DEFAULT_PORT = 5185;

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const AGENT_ROOT = path.resolve(SERVER_DIR, '..');

const MAX_BODY_BYTES = 20 * 1024 * 1024;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu;
const DIRECTIONAL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu;

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
});

const KERNEL_ERROR_HINTS = Object.freeze({
  STALE_BASE: '原型已更新，请刷新后重试。',
  STALE_CARD: '问题已更新，请刷新后重新作答。',
  STALE_REFERENCE: '这条记录已变更，请在原型中重新选择并发送修改要求。',
  STALE_VIEW: '这次续画已失效，请重新提交以复核规则。',
  MODEL_ERROR: '模型请求未完成，工作版已保留。请稍后重试。',
  MODEL_NOT_CONFIGURED: '尚未配置可用模型，请先检查本机模型配置。',
  PREVIEW_ACTIVE: '请先采用或放弃右侧预览。',
  NO_PREVIEW: '当前没有可操作的预览，请刷新后重试。',
  NO_TRIAL: '当前项目还没有可用的试用原型。',
  TARGET: '记录已不可用，请重新选择。',
  GAPS: '有要求暂时无法在本地实现，工作版未改变。',
  TEXT_ONLY: '当前试用支持纯文字需求，请保留文字后重试。',
  BUSY: '正在处理上一次修改，请稍后重试。',
  CONTRACT_INVALID: '生成的业务规则未通过检查，当前工作版与输入已保留，请调整说明或重试。',
  UNVERIFIED_CHANGE: '独立核对未能确认这次改动符合预期，当前工作版与回答已保留。',
  BUSINESS_REGRESSION: '这次改动影响了原有业务规则，未覆盖当前工作版，请确认范围后重试。',
  EXPECTATION_INVALID: '独立核对未能生成可用样例，当前工作版已保留，请稍后重试。',
  OUTPUT_TRUNCATED: '模型返回达到长度上限而被截断，当前工作版已保留，请重试。',
  VIEW_INTERRUPTED: '原型页面生成中断，已通过的业务规则已暂存，可直接续画。',
  UI_INVALID: '原型页面未通过检查，已通过的业务规则已暂存，可直接重试制页。',
  NO_BUSINESS_CHANGE: '当前工作版已满足该描述，没有产生新的业务规则变化。',
  UNIMPLEMENTED_CHANGE: '还有未落实的要求，请先解决或明确撤回后再导出应用。',
  QUESTION_UNANSWERED: '这次只读提问未返回直接答复，工作版与草稿未受影响，请重试。',
  CALL_LIMIT: '本轮模型调用已达上限，当前工作版已保留，请稍后重试。',
  TOKEN_LIMIT: '本轮模型用量已达上限，当前工作版已保留，请稍后重试。',
  CLEAR_CONFIRMATION: '此操作会清空当前试用记录，请确认后重试。',
  EXPORT_CONFIRMATION: '请先审阅当前版本并明确确认后再导出应用。',
  WITHDRAW_CONFIRMATION: '请明确确认后再撤回未落实的要求。',
  DEFAULT_NOT_FOUND: '未找到可关闭的默认规则。',
  PLAN_NOT_FOUND: '未找到待确认的执行方案，可能已处理或已过期。',
});

class HttpError extends Error {
  constructor(status, message, code = 'error', recovery = undefined) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    if (recovery !== undefined) this.recovery = recovery;
  }
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'Request body is too large.', 'payload-too-large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'The request body must be a JSON object.', 'invalid-json'));
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'The request body is not valid JSON.', 'invalid-json'));
      }
    });
    req.on('error', (err) => reject(new HttpError(400, err.message || 'Failed to read the request.', 'bad-request')));
  });
}

function decodeSegments(pathname) {
  const rawSegments = pathname.split('/').filter((segment) => segment !== '');
  const segments = [];
  for (const raw of rawSegments) {
    let decoded;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      throw new HttpError(400, 'Invalid path encoding.', 'invalid-path');
    }
    if (decoded === '..' || decoded === '.' || decoded.includes('\0') || decoded.includes('/') || decoded.includes('\\')) {
      throw new HttpError(404, 'Route not found.', 'not-found');
    }
    segments.push(decoded);
  }
  return segments;
}

function requireSameOrigin(req) {
  const { origin, host, 'sec-fetch-site': site } = req.headers;
  if (site === 'cross-site' || (origin !== undefined && origin !== `http://${host}`)) {
    throw new HttpError(403, 'This view requires a same-origin request.', 'LOCAL_ONLY');
  }
}

function parseProjectId(raw) {
  if (!isValidProjectId(raw)) throw new HttpError(404, 'Project not found.', 'not-found');
  return raw;
}

function truncateUtf8(value, maxBytes) {
  const input = String(value || '');
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input;
  let used = 0;
  let output = '';
  for (const ch of input) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (used + size > maxBytes) break;
    output += ch;
    used += size;
  }
  return output;
}

function normalizePrototypeTitle(input) {
  const cleaned = String(input || '').replace(CONTROL, '').replace(DIRECTIONAL, '').replace(/\s+/gu, ' ').trim();
  return limitProjectTitle(truncateUtf8(cleaned, 80));
}

function kernelHttpError(error, trial) {
  if (error instanceof HttpError) return error;
  const code = /^[A-Z_]+$/u.test(error?.code) ? error.code : 'KERNEL_ERROR';
  const hint = KERNEL_ERROR_HINTS[code];
  return new HttpError(409, hint ?? `本次操作未完成（${code}），请检查后重试。`, code, trial?.recovery?.(error));
}

function readTurnsReadOnly(directory) {
  const journalFile = path.join(directory, 'kernel', 'conversation.json');
  if (!fs.existsSync(journalFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(journalFile, 'utf8'));
    return Array.isArray(parsed?.turns) ? parsed.turns : [];
  } catch {
    return [];
  }
}

export function createApp(options = {}) {
  const dataRoot = path.resolve(options.dataRoot || process.env.AISEP_V1_DATA_ROOT || path.join(AGENT_ROOT, 'data'));
  const uiDir = path.resolve(options.uiDir || path.join(AGENT_ROOT, 'shared'));
  const offlineDemo = Boolean(options.demo);
  const env = offlineDemo ? { ...(options.env || {}) } : { ...process.env, ...(options.env || {}) };
  if (!offlineDemo && options.loadEnv !== false) {
    loadEnvFile(options.envFile || path.join(AGENT_ROOT, '.env'), env);
  }
  const config = resolveModelConfig(env);
  const injectedModelClient = Object.prototype.hasOwnProperty.call(options, 'modelClient');
  const modelClient = injectedModelClient ? options.modelClient : null;
  const injectedTitleClient = Object.prototype.hasOwnProperty.call(options, 'titleModelClient');
  const titleModelClient = injectedTitleClient
    ? options.titleModelClient
    : (!offlineDemo && !injectedModelClient && config.apiKey
      ? createModelClient(config, { timeoutMs: 12_000, maxRetries: 0 })
      : null);
  const titleMode = ['local', 'first-prompt', 'all-prompts'].includes(env.AISEP_TITLE_MODE)
    ? env.AISEP_TITLE_MODE : injectedTitleClient ? 'all-prompts' : 'local';
  const modelConfigured = offlineDemo ? false : (injectedModelClient ? Boolean(modelClient) : Boolean(config.apiKey));
  const modelName = options.modelName || (modelClient && typeof modelClient.model === 'string' && modelClient.model) || config.model;
  const baseUrlHost = modelInfo(config).baseUrlHost;
  const engine = options.engine === 'v2' ? 'v2' : 'v1';

  function detectLocalDeepSeekHarness() {
    if (offlineDemo) return false;
    if (resolveDeepSeekHarnessRuntime({ env }).available) return true;
    if (typeof env.AISEP_DSH_BIN === 'string' && env.AISEP_DSH_BIN.trim()) {
      try { return fs.existsSync(env.AISEP_DSH_BIN.trim()); } catch { return false; }
    }
    const pathVar = env.PATH || env.Path || '';
    const dirs = pathVar.split(path.delimiter).filter(Boolean);
    const names = process.platform === 'win32' ? ['dsh.cmd', 'dsh.ps1', 'dsh.exe', 'dsh'] : ['dsh'];
    for (const dir of dirs) {
      for (const name of names) {
        try {
          if (fs.existsSync(path.join(dir, name))) return true;
        } catch {
          // ignore unreadable PATH segments
        }
      }
    }
    return false;
  }

  const store = new Store({ dataRoot });
  const modelRegistry = createModelRegistry(env);
  const harnessRegistry = createHarnessRegistry({ deepseekDetected: detectLocalDeepSeekHarness(), env });
  const releaseManager = createReleaseManager();
  const kernelTrials = new Map();
  const state = { server: null, port: null, closed: false };

  function providersPayload() {
    return {
      activeModelId: modelName,
      activeHarnessId: harnessRegistry.getDefaultId(),
      capabilitiesUpdatedAt: modelRegistry.updatedAt,
      models: modelRegistry.list(),
      harnesses: harnessRegistry.list(),
    };
  }

  function requireProject(pid) {
    const valid = parseProjectId(pid);
    const project = store.readProject(valid);
    if (!project) throw new HttpError(404, 'Project not found.', 'not-found');
    return project;
  }

  function kernelForProject(pid) {
    if (!kernelTrials.has(pid)) {
      const modelMeta = modelRegistry.get(modelName);
      kernelTrials.set(pid, createKernelTrial(store.projectDir(pid), {
        authoring: options.kernelAuthoring,
        ...(options.nativePresentation !== undefined && { nativePresentation: options.nativePresentation }),
        modelClient: offlineDemo ? null : injectedModelClient ? modelClient : undefined,
        orchestration: !offlineDemo && (options.orchestration ?? !injectedModelClient),
        modelId: modelName,
        harnessId: harnessRegistry.getDefaultId(),
        harnessRegistry,
        env,
        contextWindow: modelMeta?.contextWindow ?? 256_000,
        dataRoot: store.dataDir,
      }));
    }
    return kernelTrials.get(pid);
  }

  function applyProjectTitleUpdate(pid, { title, source = 'ai', provider = null, requestId = null } = {}) {
    const project = store.readProject(pid);
    if (!project || !canAutoUpdateTitle(project)) return project;
    const normalized = sanitizeSummarizedTitle(title) || normalizePrototypeTitle(title);
    if (!normalized) return project;
    if (project.title === normalized && project.titleSource === source) return project;
    return store.updateProject(pid, (current) => ({
      ...current,
      title: normalized,
      titleSource: source,
      titleProvider: provider ?? null,
      titleBasisRequestId: requestId,
      titleMessageSeqs: [],
      titleUpdatedAt: nowIso(),
      updatedAt: nowIso(),
    }));
  }

  function displayProjectTitle(project, current = undefined, turns = undefined) {
    if (!project || !['ai', 'provider', 'prototype'].includes(project.titleSource) || project.titleBasisRequestId) return project;
    const directory = store.projectDir(project.id);
    const journal = turns ?? readTurnsReadOnly(directory);
    try {
      const spec = current === undefined ? readKernelVersion(path.join(directory, 'kernel', 'working.sqlite')) : current;
      return projectTitleForWorkingVersion(project, journal, spec);
    } catch {
      return project;
    }
  }

  async function refreshProjectTitleAfterTurn(pid, trial, turn, latestText = '') {
    const project = store.readProject(pid);
    if (!project) return null;
    if (!canAutoUpdateTitle(project)) {
      return store.updateProject(pid, (current) => ({ ...current, updatedAt: nowIso() }));
    }
    let contractSummary = null;
    let current = null;
    try {
      const view = trial.view();
      current = view?.kernel?.current ?? null;
      contractSummary = extractContractSummary(view?.kernel?.current ? {
        contract: view.kernel.current,
        labels: view.kernel.labels,
      } : null);
    } catch {
      contractSummary = null;
    }
    // Once there is an adopted version, later clarification, failed work and
    // previews do not rename it. An explicit user rename remains untouched.
    if (current && !turn?.initial) {
      const updated = store.updateProject(pid, (value) => ({ ...value, updatedAt: nowIso() }));
      return displayProjectTitle(updated, current, trial.turns());
    }
    const turns = trial.turns();
    const initialIndex = current && turn?.initial ? turns.findIndex((item) => item.requestId === turn.requestId) : -1;
    const effectiveTitleMode = project.titlePreference === 'ai' ? 'all-prompts' : titleMode;
    const askTitle = effectiveTitleMode === 'all-prompts' ||
      (effectiveTitleMode === 'first-prompt' && turns.find(item => item.text?.trim())?.requestId === turn?.requestId);
    const summarized = await summarizeProjectTitle({
      currentTitle: project.title,
      titleSource: project.titleSource,
      turns: initialIndex >= 0 ? turns.slice(0, initialIndex + 1) : turns,
      latestTurn: turn,
      latestText: latestText || turn?.text || '',
      contractSummary,
      modelClient: askTitle ? trackedTitleClient(titleModelClient, { projectDir:store.projectDir(pid),
        requestId:turn?.requestId, mode:injectedTitleClient ? 'simulated' : 'live' }) : null,
    });
    if (summarized?.title) {
      return applyProjectTitleUpdate(pid, { ...summarized, requestId: turn?.requestId });
    }
    return store.updateProject(pid, (current) => ({ ...current, updatedAt: nowIso() }));
  }

  function serveStaticFile(res, relative) {
    const root = path.resolve(uiDir);
    const target = path.resolve(root, relative);
    if (!target.startsWith(root + path.sep) && target !== root) {
      throw new HttpError(404, 'Not found.', 'not-found');
    }
    const ext = path.extname(target).toLowerCase();
    if (!MIME_TYPES[ext]) throw new HttpError(404, 'Not found.', 'not-found');
    let buffer;
    try {
      buffer = fs.readFileSync(target);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
        throw new HttpError(404, 'Not found.', 'not-found');
      }
      throw err;
    }
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext],
      'Content-Length': buffer.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buffer);
  }

  function handleUiRoot(res) {
    const studioPath = path.join(path.resolve(uiDir), 'studio', 'index.html');
    if (fs.existsSync(studioPath)) return serveStaticFile(res, 'studio/index.html');
    const indexPath = path.join(path.resolve(uiDir), 'index.html');
    if (fs.existsSync(indexPath)) return serveStaticFile(res, 'index.html');
    sendText(res, 404, 'AISEP Kernel API server is running. Check GET /api/health.');
  }

  function healthPayload() {
    return {
      ok: true,
      version: SERVER_VERSION,
      ...(options.studioInstanceId ? { studioInstanceId: options.studioInstanceId } : {}),
      engine,
      modelConfigured,
      model: modelName,
      baseUrlHost,
    };
  }

  function handleListProjects(res) {
    const all = store.listProjects().map((storedProject) => {
      const project = displayProjectTitle(storedProject);
      const dir = store.projectDir(project.id);
      const isKernel = trialBackend(dir) === 'kernel';
      const titleZh = ['prototype', 'provider', 'ai'].includes(project.titleSource) && /[a-z]/iu.test(project.title)
        ? readDraftTranslations(dir).entries.find((row) => row.text === project.title)?.translation
        : undefined;
      return {
        id: project.id,
        title: project.title,
        ...(isKernel && { trialBackend: 'kernel' }),
        ...(project.titleSource ? { titleSource: project.titleSource } : {}),
        ...(['prototype', 'provider', 'ai'].includes(project.titleSource) && titleZh ? { titleZh } : {}),
        updatedAt: project.updatedAt,
        archived: Boolean(project.archived),
        archivedAt: project.archivedAt || null,
        previewRevision: project.previewRevision || null,
      };
    });
    const projects = all.filter((p) => !p.archived);
    const archivedProjects = all.filter((p) => p.archived);
    sendJson(res, 200, { projects, archivedProjects });
  }

  async function handleProjectArchivePut(req, res, pid) {
    requireSameOrigin(req);
    requireProject(pid);
    const body = await readJsonBody(req);
    const archived = Boolean(body?.archived);
    const now = nowIso();
    const updated = store.updateProject(pid, (current) => ({
      ...current,
      archived,
      archivedAt: archived ? now : null,
      updatedAt: now,
    }));
    const dir = store.projectDir(pid);
    const isKernel = trialBackend(dir) === 'kernel';
    sendJson(res, 200, {
      ok: true,
      project: {
        id: updated.id,
        title: updated.title,
        updatedAt: updated.updatedAt,
        archived: Boolean(updated.archived),
        archivedAt: updated.archivedAt || null,
        ...(isKernel && { trialBackend: 'kernel' }),
      },
    });
  }

  function handleProjectDelete(req, res, pid) {
    requireSameOrigin(req);
    requireProject(pid);
    const trial = kernelTrials.get(pid);
    if (trial) {
      try { trial.close?.(); } catch {}
      kernelTrials.delete(pid);
    }
    store.deleteProject(pid);
    sendJson(res, 200, { ok: true, deletedId: pid });
  }

  async function handleCreateProject(req, res) {
    const body = await readJsonBody(req);
    const requestedTitle = typeof body.title === 'string' ? body.title.trim() : '';
    const project = store.createProject({
      title: requestedTitle || 'Untitled project',
      titleSource: !requestedTitle ? 'fallback' : body.titleSource === 'opening' ? 'opening' : 'user',
    });
    if (['rdl-v2', 'kernel'].includes(options.newTrialBackend)) {
      configureTrialBackend(store.projectDir(project.id), options.newTrialBackend);
    }
    const requestedMode = body?.mode === 'fast' ? 'fast' : 'strict';
    const next = store.updateProject(project.id, (current) => ({
      ...current,
      engine,
      irRequired: engine === 'v2',
      deliveryMode: requestedMode,
      updatedAt: nowIso(),
    }));
    sendJson(res, 200, {
      project: options.newTrialBackend === 'kernel' ? { ...next, trialBackend: 'kernel' } : next,
    });
  }

  async function handleProjectTitlePut(req, res, pid) {
    const existing = requireProject(pid);
    const body = await readJsonBody(req);
    if (body?.autoTitle === true) {
      const displayed = displayProjectTitle(existing);
      const unlocked = store.updateProject(pid, (current) => ({
        ...current,
        title: displayed.title,
        titleSource: 'ai',
        titlePreference: 'ai',
        titleBasisRequestId: null,
        titleUpdatedAt: nowIso(),
        updatedAt: nowIso(),
      }));
      const dir = store.projectDir(pid);
      if (trialBackend(dir) === 'kernel') {
        const trial = kernelForProject(pid);
        const turns = trial.turns();
        const latestTurn = trial.view()?.kernel?.current
          ? turns.find((turn) => turn.initial) ?? null
          : turns.at(-1) ?? null;
        if (latestTurn) {
          const refreshed = await refreshProjectTitleAfterTurn(pid, trial, latestTurn, latestTurn.text || '');
          return sendJson(res, 200, { ok: true, project: refreshed || unlocked });
        }
      }
      return sendJson(res, 200, { ok: true, project: unlocked });
    }
    const title = compactProjectTitle(body.title || '');
    if (!title) return sendJson(res, 400, { ok: false, error: 'invalid-title' });
    if (projectTitleTooLong(title)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'project-title-too-long',
        message: `Project names must be ${PROJECT_TITLE_MAX_LENGTH} characters or fewer.`,
      });
    }
    const updated = store.updateProject(pid, (current) => ({
      ...current,
      title,
      titleSource: 'user',
      titleProvider: null,
      titleBasisRequestId: null,
      titleMessageSeqs: [],
      titleUpdatedAt: nowIso(),
      updatedAt: nowIso(),
    }));
    sendJson(res, 200, { ok: true, project: updated });
  }

  async function route(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    const requestUrl = req.url || '/';
    const queryIndex = requestUrl.indexOf('?');
    const rawPath = queryIndex >= 0 ? requestUrl.slice(0, queryIndex) : requestUrl;
    const url = new URL(requestUrl, 'http://127.0.0.1');
    const segments = decodeSegments(rawPath);

    if (segments.length === 0) {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      return handleUiRoot(res);
    }
    if (segments[0] === 'ui') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      return serveStaticFile(res, segments.slice(1).join('/'));
    }
    if (segments[0] !== 'api') throw new HttpError(404, 'Route not found.', 'not-found');

    // GET /api/health
    if (segments.length === 2 && segments[1] === 'health') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      return sendJson(res, 200, healthPayload());
    }

    // GET /api/providers
    if (segments.length === 2 && segments[1] === 'providers') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      requireSameOrigin(req);
      return sendJson(res, 200, providersPayload());
    }

    // GET|PUT /api/system-policy (Developer-maintained runtime rules & Skills registry)
    if (segments.length === 2 && segments[1] === 'system-policy') {
      requireSameOrigin(req);
      if (method === 'GET') {
        return sendJson(res, 200, { ok: true, policy: loadRuntimePolicy() });
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const updated = saveRuntimePolicy(body?.policy || body);
        return sendJson(res, 200, { ok: true, policy: updated });
      }
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    }

    // POST /api/providers/sync
    if (segments.length === 3 && segments[1] === 'providers' && segments[2] === 'sync') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      requireSameOrigin(req);
      if (offlineDemo) throw new HttpError(409, '离线演示模式无法连接官方模型接口。', 'MODEL_NOT_CONFIGURED');
      try {
        const result = await modelRegistry.syncFromOfficial({
          persist: options.persistCapabilities !== false,
          ...(options.modelsFetchImpl ? { fetchImpl: options.modelsFetchImpl } : {}),
        });
        return sendJson(res, 200, {
          ok: true,
          syncedAt: result.syncedAt,
          added: result.added,
          updated: result.updated,
          ...providersPayload(),
        });
      } catch (error) {
        const code = error?.code || 'MODELS_SYNC_FAILED';
        const status = code === 'MODEL_NOT_CONFIGURED' ? 409 : 502;
        throw new HttpError(status, error?.message || '同步官方模型能力失败。', code);
      }
    }

    // POST /api/kernel/:projectId/{perspective|revoke-default|plan}
    if (segments[1] === 'kernel' && segments.length === 4 && ['perspective', 'revoke-default', 'plan'].includes(segments[3])) {
      if (method !== 'POST') throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
      requireSameOrigin(req);
      const kernelPid = parseProjectId(segments[2]);
      if (trialBackend(store.projectDir(requireProject(kernelPid).id)) !== 'kernel') {
        throw new HttpError(404, 'Project not found.', 'not-found');
      }
      const trial = kernelForProject(kernelPid);
      try {
        const body = await readJsonBody(req);
        if (segments[3] === 'perspective') return sendJson(res, 200, trial.perspective(body));
        if (segments[3] === 'plan') {
          const op = body?.action ?? body?.method;
          if (op === 'discard' || op === 'discardPlan') return sendJson(res, 200, trial.discardPlan(body));
          if (op === 'approve' || op === 'approvePlan') {
            const turn = await trial.approvePlan(body);
            const updated = await refreshProjectTitleAfterTurn(kernelPid, trial, turn, turn?.text || '');
            return sendJson(res, 200, {
              turn,
              workbench: trial.view(),
              ...(updated && { projectTitle: updated.title, titleSource: updated.titleSource, projectUpdatedAt: updated.updatedAt }),
            });
          }
          throw new HttpError(400, 'Invalid plan action.', 'PLAN_ACTION_INVALID');
        }
        const turn = await trial.revokeDefault(body);
        const updated = await refreshProjectTitleAfterTurn(kernelPid, trial, turn, turn?.text || '');
        return sendJson(res, 200, {
          turn,
          ...(updated && { projectTitle: updated.title, titleSource: updated.titleSource, projectUpdatedAt: updated.updatedAt }),
        });
      } catch (error) {
        throw kernelHttpError(error, trial);
      }
    }

    if (segments[1] !== 'projects') throw new HttpError(404, 'Route not found.', 'not-found');

    // GET|POST /api/projects
    if (segments.length === 2) {
      if (method === 'GET') return handleListProjects(res);
      if (method === 'POST') return handleCreateProject(req, res);
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    }

    const pid = segments[2];
    const sub = segments[3];

    // DELETE /api/projects/:id
    if (segments.length === 3) {
      if (method === 'DELETE') return handleProjectDelete(req, res, pid);
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    }

    // PUT /api/projects/:id/title
    if (segments.length === 4 && sub === 'title') {
      if (method !== 'PUT') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      return handleProjectTitlePut(req, res, pid);
    }

    // PUT /api/projects/:id/archive
    if (segments.length === 4 && sub === 'archive') {
      if (method !== 'PUT') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      return handleProjectArchivePut(req, res, pid);
    }

    // GET|POST /api/projects/:id/attachments  &  GET /api/projects/:id/attachments/:attId
    if (sub === 'attachments' && (segments.length === 4 || segments.length === 5)) {
      const project = requireProject(pid);
      const projectDir = store.projectDir(project.id);
      if (segments.length === 4 && method === 'GET') {
        return sendJson(res, 200, { ok: true, attachments: readAttachmentIndex(projectDir) });
      }
      if (segments.length === 4 && method === 'POST') {
        requireSameOrigin(req);
        const body = await readJsonBody(req);
        try {
          const policy = loadRuntimePolicy();
          const meta = ingestProjectAttachment({
            projectDir,
            projectId: project.id,
            name: body?.name,
            mimeType: body?.mimeType,
            dataBase64: body?.dataBase64,
            dataUrl: body?.dataUrl,
            policy,
          });
          return sendJson(res, 201, { ok: true, attachment: meta });
        } catch (err) {
          throw new HttpError(err?.status || 400, err?.message || '附件处理失败', err?.code || 'ATTACHMENT_FAILED');
        }
      }
      if (segments.length === 5 && method === 'GET') {
        const found = resolveAttachmentFile(projectDir, segments[4]);
        if (!found) throw new HttpError(404, 'Attachment not found.', 'not-found');
        const bytes = fs.readFileSync(found.fullPath);
        res.writeHead(200, {
          'Content-Type': found.meta.mimeType || 'application/octet-stream',
          'Content-Length': bytes.length,
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(bytes);
        return;
      }
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    }

    if (sub === 'requirement-space' && segments.length === 5) {
      const endpoint = segments[4];

      // GET /api/projects/:id/requirement-space/conversation?orchestration=1
      if (endpoint === 'conversation' && url.searchParams.get('orchestration') === '1') {
        if (method !== 'GET') throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
        requireSameOrigin(req);
        const directory = store.projectDir(requireProject(pid).id);
        try {
          const runs = trialBackend(directory) === 'kernel' ? readKernelRuns(directory) : [];
          return sendJson(res, 200, { runs });
        } catch {
          throw new HttpError(500, 'Collaboration runs could not be read.', 'ORCHESTRATION_UNAVAILABLE');
        }
      }

      // GET|POST /api/projects/:id/requirement-space/dsl-translations
      if (endpoint === 'dsl-translations') {
        requireProject(pid);
        const directory = store.projectDir(pid);
        if (method === 'GET') {
          return sendJson(res, 200, readDraftTranslations(directory, url.searchParams.get('locale') ?? undefined));
        }
        if (method === 'POST') {
          if (trialBackend(directory) !== 'kernel') throw new HttpError(404, 'Not found.', 'not-found');
          const body = await readJsonBody(req);
          const controller = new AbortController();
          res.once('close', () => { if (!res.writableFinished) controller.abort(); });
          try {
            const kernel = kernelForProject(pid);
            const result = await translateProjectLabels(directory, {
              working: body?.working,
              modelClient,
              signal: controller.signal,
              translateTerms: kernel.translateTerms,
              read: () => ({ ...kernel.translationBasis(), project: requireProject(pid) }),
            });
            return sendJson(res, 200, result);
          } catch (error) {
            const code = error.code?.startsWith('TRANSLATION_') ? error.code : 'TRANSLATION_FAILED';
            return sendJson(res, code === 'TRANSLATION_STALE' || code === 'TRANSLATION_BUSY' ? 409 : 422, { error: code, message: code });
          }
        }
        throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      }

      // POST /api/projects/:id/requirement-space/knowledge (Paper §3.2 Adapt & Curated Updates)
      if (endpoint === 'knowledge') {
        requireSameOrigin(req);
        const project = requireProject(pid);
        const directory = store.projectDir(project.id);
        if (trialBackend(directory) !== 'kernel') throw new HttpError(404, 'Not found.', 'not-found');
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const act = String(body?.action || '').trim();
          try {
            const trial = kernelForProject(pid);
            const activeSpec = trial?.view?.()?.kernel?.current ?? null;
            const turns = trial?.turns?.() ?? readTurnsReadOnly(directory);
            const latestText = turns.findLast((row) => typeof row?.text === 'string' && row.text.trim())?.text ?? '';
            let guidancePack = readOrAssembleGuidancePack(directory, {
              dataRoot: store.dataDir,
              activeSpec,
              turns,
            });
            const deliveryWorkflow = activeSpec?.contract
              ? compileDeliveryWorkflowSync(activeSpec, { guidancePack })
              : null;
            if (act === 'adapt') {
              if (!activeSpec?.contract) throw Object.assign(new Error('当前项目尚无已采用规格，无法执行实践适配。'), { code: 'NO_ACTIVE_SPEC', status: 400 });
              const adaptation = adaptProjectPractices(directory, {
                spec: activeSpec,
                workflow: deliveryWorkflow,
                feedback: body?.feedback || '',
                projectId: project.id,
              });
              guidancePack = assembleGuidancePack({
                text: latestText,
                spec: activeSpec,
                projectDir: directory,
                dataRoot: store.dataDir,
                workflow: deliveryWorkflow,
              });
              persistGuidancePack(directory, guidancePack);
              return sendJson(res, 200, { ok: true, adaptation, guidancePack });
            }
            if (act === 'proposeCandidate') {
              const out = proposeLibraryCandidate(store.dataDir, body?.candidate || {});
              return sendJson(res, 200, { ok: true, ...out });
            }
            if (act === 'reviewCandidate') {
              const out = reviewLibraryCandidate(store.dataDir, body?.candidateId, {
                decision: body?.decision,
                note: body?.note || '',
              });
              if (out.promoted && activeSpec?.contract) {
                guidancePack = assembleGuidancePack({
                  text: latestText,
                  spec: activeSpec,
                  projectDir: directory,
                  dataRoot: store.dataDir,
                  workflow: deliveryWorkflow,
                });
                persistGuidancePack(directory, guidancePack);
              }
              return sendJson(res, 200, { ok: true, ...out, guidancePack });
            }
            throw new HttpError(400, 'Unknown knowledge action.', 'KNOWLEDGE_ACTION_INVALID');
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(error.status || 400, error.message, error.code || 'KNOWLEDGE_ACTION_FAILED');
          }
        }
        throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      }

      // GET|POST /api/projects/:id/requirement-space/delivery (Stage 4 runtime, acceptance & handoff viewer)
      if (endpoint === 'delivery') {
        requireSameOrigin(req);
        const project = requireProject(pid);
        const directory = store.projectDir(project.id);
        if (trialBackend(directory) !== 'kernel') throw new HttpError(404, 'Not found.', 'not-found');
        if (method === 'GET') {
          const releaseId = url.searchParams.get('releaseId');
          const handoffFile = url.searchParams.get('file');
          if (releaseId && handoffFile) {
            try {
              return sendJson(res, 200, releaseManager.readReleaseHandoffFile(directory, releaseId, handoffFile));
            } catch (error) {
              throw new HttpError(error.status || 400, error.message, error.code || 'HANDOFF_READ_FAILED');
            }
          }
          let deliveryWorkflow = null;
          let qualityContracts = [];
          let guidancePack = null;
          try {
            const hasKernelDb = fs.existsSync(path.join(directory, 'kernel', 'working.sqlite'));
            const trial = hasKernelDb ? kernelForProject(pid) : null;
            const snap = trial?.view?.();
            const activeSpec = snap?.kernel?.current ?? snap?.current ?? null;
            const turns = trial?.turns?.() ?? readTurnsReadOnly(directory);
            guidancePack = readOrAssembleGuidancePack(directory, {
              dataRoot: store.dataDir,
              activeSpec,
              turns,
            });
            if (activeSpec?.contract) {
              deliveryWorkflow = compileDeliveryWorkflowSync(activeSpec, { guidancePack });
              qualityContracts = Array.isArray(activeSpec.contract.qualityContracts) && activeSpec.contract.qualityContracts.length
                ? activeSpec.contract.qualityContracts
                : deriveBaselineQualityContracts(activeSpec.contract);
            }
          } catch { /* non-fatal if project has no adopted spec yet */ }
          return sendJson(res, 200, {
            running: releaseManager.listRunningForProject(directory),
            harnesses: harnessRegistry.list(),
            deliveryWorkflow,
            qualityContracts,
            guidancePack,
          });
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const act = String(body?.action || '').trim();
          const releaseId = body?.releaseId;
          try {
            if (act === 'start') {
              return sendJson(res, 200, await releaseManager.startRelease(directory, releaseId, { port: body?.port ?? 0 }));
            }
            if (act === 'stop') {
              return sendJson(res, 200, await releaseManager.stopRelease(directory, releaseId));
            }
            if (act === 'verify') {
              return sendJson(res, 200, await releaseManager.verifyRelease(directory, releaseId));
            }
            if (act === 'createAccount') {
              return sendJson(res, 200, await releaseManager.createAccount(directory, releaseId, {
                login: body?.login,
                password: body?.password,
                roles: body?.roles,
              }));
            }
            throw new HttpError(400, 'Unknown delivery action.', 'DELIVERY_ACTION_INVALID');
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(error.status || 400, error.message, error.code || 'DELIVERY_ACTION_FAILED');
          }
        }
        throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      }

      // Kernel trial endpoints
      if (['workbench', 'conversation', 'kernel', 'kernel-frame', 'context-compact'].includes(endpoint)) {
        const project = requireProject(pid);
        const directory = store.projectDir(project.id);
        if (trialBackend(directory) !== 'kernel') throw new HttpError(404, 'Not found.', 'not-found');

        if (method === 'GET' && endpoint === 'kernel') {
          requireSameOrigin(req);
          const params = url.searchParams;
          const keys = [...params.keys()];
          const view = params.get('view');
          const requestId = params.get('requestId') ?? undefined;
          const file = params.get('file') ?? undefined;
          const compare = params.get('compare');
          if (
            new Set(keys).size !== keys.length ||
            !['sources', 'knowledge'].includes(view) ||
            keys.some((key) => !(view === 'sources' ? ['view', 'requestId', 'file', 'compare'] : ['view']).includes(key)) ||
            (requestId !== undefined && (!requestId.trim() || requestId.length > 512 || /\p{Cc}/u.test(requestId))) ||
            (file !== undefined && (!file || file.length > 256)) ||
            (compare !== null && (compare !== '1' || !file))
          ) {
            throw new HttpError(400, 'Invalid source view parameters.', 'SOURCE_INPUT_INVALID');
          }
          try {
            let result;
            if (view === 'knowledge') {
              let activeSpec = null;
              let deliveryWorkflow = null;
              const hasKernelDb = fs.existsSync(path.join(directory, 'kernel', 'working.sqlite'));
              if (hasKernelDb) {
                try {
                  activeSpec = kernelForProject(pid)?.view?.()?.kernel?.current ?? null;
                } catch { /* non-fatal */ }
              }
              const turns = hasKernelDb
                ? (kernelForProject(pid)?.turns?.() ?? [])
                : readTurnsReadOnly(directory);
              const guidancePack = readOrAssembleGuidancePack(directory, {
                dataRoot: store.dataDir,
                activeSpec,
                turns,
              });
              if (activeSpec?.contract) {
                try {
                  deliveryWorkflow = compileDeliveryWorkflowSync(activeSpec, { guidancePack });
                } catch { /* non-fatal */ }
              }
              result = readKernelKnowledge(directory, {
                dataRoot: store.dataDir,
                projectId: project.id,
                activeSpec,
                deliveryWorkflow,
                guidancePack,
              });
            } else {
              result = {
                ...readKernelSources(directory, { requestId, file, compare: compare === '1' }),
                runningReleases: releaseManager.listRunningForProject(directory),
                harnesses: harnessRegistry.list(),
              };
            }
            return sendJson(res, 200, result);
          } catch (error) {
            if (error.status === 404) throw new HttpError(404, 'Requested source is unavailable.', error.code);
            throw new HttpError(500, 'Workspace evidence could not be read.', 'SOURCE_UNAVAILABLE');
          }
        }

        const trial = kernelForProject(pid);
        try {
          if (method === 'GET') {
            if (endpoint === 'workbench') return sendJson(res, 200, trial.view());
            if (endpoint === 'conversation') {
              if (url.searchParams.has('progress')) return sendJson(res, 200, trial.progress(url.searchParams.get('progress')));
              if (url.searchParams.has('requestStatus')) {
                requireSameOrigin(req);
                let scope;
                try { scope = JSON.parse(url.searchParams.get('scope')); } catch { throw new HttpError(400, 'Invalid request scope.', 'REQUEST_SCOPE'); }
                return sendJson(res, 200, trial.requestStatus(url.searchParams.get('requestStatus'), scope));
              }
              const latestProject = displayProjectTitle(store.readProject(pid) || project, trial.view()?.kernel?.current, trial.turns());
              return sendJson(res, 200, {
                turns: trial.turns(),
                projectTitle: latestProject.title,
                titleSource: latestProject.titleSource,
                ...(['prototype', 'ai', 'provider'].includes(latestProject.titleSource) && { prototypeTitle: latestProject.title }),
              });
            }
            if (endpoint === 'kernel-frame') {
              return sendKernelPage(res, 200, ...trial.frame(url.searchParams.get('session')));
            }
          }
          if (method === 'POST' && endpoint === 'context-compact') {
            requireSameOrigin(req);
            const body = await readJsonBody(req);
            return sendJson(res, 200, trial.compactContext({ keepRecent: body?.keepRecent }));
          }
          if (method === 'POST' && endpoint === 'conversation') {
            const reqBody = await readJsonBody(req);
            if (reqBody?.method === 'stop') {
              requireSameOrigin(req);
              return sendJson(res, 200, trial.stopRequest(reqBody.requestId, reqBody.requestScope));
            }
            const hadTurn = Boolean(reqBody?.requestId && trial.turns().some((t) => t.requestId === reqBody.requestId));
            const turn = await trial.submit(reqBody);
            const updated = hadTurn
              ? displayProjectTitle(store.readProject(pid), trial.view()?.kernel?.current, trial.turns())
              : await refreshProjectTitleAfterTurn(pid, trial, turn, reqBody?.text || turn?.text || '');
            return sendJson(res, 200, {
              turn,
              ...(updated && { projectTitle: updated.title, titleSource: updated.titleSource, projectUpdatedAt: updated.updatedAt }),
            });
          }
          if (method === 'POST' && endpoint === 'kernel') {
            const body = await readJsonBody(req);
            if (body.method === 'revokeDefault') {
              const turn = await trial.revokeDefault(body);
              const updated = await refreshProjectTitleAfterTurn(pid, trial, turn, turn?.text || '');
              return sendJson(res, 200, {
                turn,
                ...(updated && { projectTitle: updated.title, titleSource: updated.titleSource, projectUpdatedAt: updated.updatedAt }),
              });
            }
            if (body.method === 'approvePlan') {
              const turn = await trial.approvePlan(body);
              const updated = await refreshProjectTitleAfterTurn(pid, trial, turn, turn?.text || '');
              return sendJson(res, 200, {
                turn,
                workbench: trial.view(),
                ...(updated && { projectTitle: updated.title, titleSource: updated.titleSource, projectUpdatedAt: updated.updatedAt }),
              });
            }
            if (body.method === 'discardPlan') return sendJson(res, 200, trial.discardPlan(body));
            return sendJson(res, 200, await trial.action(body));
          }
          throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
        } catch (error) {
          throw kernelHttpError(error, trial);
        }
      }
    }

    throw new HttpError(404, 'Route not found.', 'not-found');
  }

  async function handle(req, res) {
    try {
      await route(req, res);
    } catch (err) {
      if (res.headersSent) {
        try { res.end(); } catch { /* ignore */ }
        return;
      }
      if (err instanceof HttpError) {
        return sendJson(res, err.status, {
          error: err.code,
          message: err.message,
          ...(err.recovery && { recovery: err.recovery }),
        });
      }
      console.error('[aisep-kernel] Request processing error:', err?.message || err);
      sendJson(res, 500, { error: 'internal-error' });
    }
  }

  const server = http.createServer((req, res) => { handle(req, res); });
  server.keepAliveTimeoutBuffer = 30_000;
  state.server = server;

  async function listen({ host = '127.0.0.1', port = 0 } = {}) {
    if (state.server.listening) return state.port;
    await new Promise((resolve, reject) => {
      const onError = (err) => { state.server.removeListener('listening', onListening); reject(err); };
      const onListening = () => { state.server.removeListener('error', onError); resolve(); };
      state.server.once('error', onError);
      state.server.once('listening', onListening);
      state.server.listen(port, host);
    });
    state.port = state.server.address().port;
    return state.port;
  }

  async function close() {
    if (state.closed) return;
    state.closed = true;
    await releaseManager.stopAll();
    for (const trial of kernelTrials.values()) trial.close();
    const serverInstance = state.server;
    if (!serverInstance || !serverInstance.listening) return;
    await new Promise((resolve) => {
      serverInstance.close(() => resolve());
      if (typeof serverInstance.closeAllConnections === 'function') serverInstance.closeAllConnections();
    });
  }

  return {
    version: SERVER_VERSION,
    engine,
    dataRoot,
    uiDir,
    config,
    modelClient,
    modelName,
    modelConfigured,
    baseUrlHost,
    store,
    displayProjectTitle,
    state,
    recover: () => [],
    listen,
    close,
    handle,
    get server() { return state.server; },
    get port() {
      if (state.server?.listening) {
        const address = state.server.address();
        if (address && typeof address === 'object') return address.port;
      }
      return state.port;
    },
    get baseUrl() { return `http://127.0.0.1:${this.port}`; },
  };
}

export async function startServer(options = {}) {
  const app = createApp(options);
  app.recover();
  await app.listen({ host: options.host || '127.0.0.1', port: options.port === undefined ? 0 : options.port });
  return app;
}

async function main() {
  const env = { ...process.env };
  loadEnvFile(path.join(AGENT_ROOT, '.env'), env);
  const dataRoot = env.AISEP_V1_DATA_ROOT || path.join(AGENT_ROOT, 'data');
  const port = Number(env.AISEP_V1_PORT || DEFAULT_PORT);
  const app = createApp({ dataRoot, env, loadEnv: false, engine: 'v2', newTrialBackend: 'kernel' });
  await app.listen({ host: '127.0.0.1', port });
  console.log(`[aisep-kernel] server ${SERVER_VERSION} started: ${app.baseUrl}`);
  const shutdown = async () => {
    try { await app.close(); } finally { process.exit(0); }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[aisep-kernel] Startup failed: ${err?.message || err}`);
    process.exit(1);
  });
}

export { jsonText, escapeHtml, nowIso };
