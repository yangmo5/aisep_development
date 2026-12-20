// agent-v1/server/demo/rdl-demo-session.mjs
//
// 离线演示会话控制器：一条命令进入隔离演示，六个业务阶段全部由**正式服务事实**推导。
//
// 纪律（与任务书 §1.2 一致）：
//   * 只调用既有 requirements 动作（initialize/migrate/migrate-specification/patch/feedback/
//     validate-candidate/review-verification-debt/approve/run/export/adopt/hard-checks/deliver）；
//   * 不在控制器里自写“批准/通过/已验证”，只投影服务返回的事实；
//   * 不接受自由项目路径、工具名或任意 payload；动作与字段都是闭合的；
//   * 每个动作有 operationId 去重；旧 revision/identity 返回 409；
//   * 演示身份由会话选择器决定，命令的借阅人由适配器绑定，不开放自由 borrowerId。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import {
  performRequirementsAction,
  readRequirementsModel,
  readComposedSpecification,
  proposeRequirementsObligations,
  exportRequirementsPackageV4,
} from '../requirements/service.mjs';
import { requirementChangeIdentity } from '../requirements/change-transaction.mjs';
import { requirementObjectHash } from '../requirements/local-edit.mjs';
import { executeQuery } from '../requirements/query-executor.mjs';
import { collectRequirementObjects } from '../requirements/model.mjs';
import { getCurrentRequirementsPins } from '../requirements/package-consumer-service.mjs';
import {
  createInteractionTrace,
  appendCommandStep,
  appendQueryStep,
} from '../../ui/requirements-trace.js';
import {
  DEMO_TITLE,
  SOURCE_ID,
  GOAL_CLAUSES,
  capNoticeText,
  clauseSpans,
  deriveLimitFromModel,
  interpretationPlan,
  readExpectations,
  readSeed,
  readSource,
  returnGuardCoversOwner,
  obligationsForModel,
  revisionPlan,
  revisionSummary,
  scenariosFor,
  sourceText,
} from '../../demo/rdl-library/template.mjs';
import { materializeLibraryApp, deriveLibraryConfig } from './rdl-demo-builder.mjs';
import { deriveDemoJourney } from './rdl-demo-journey.mjs';

export const SESSION_SCHEMA = 'aisep-rdl-demo-session/1';
export const MODE = 'offline-example';
export const MODE_LABEL = '离线示例：固定解析与模板实现';

export const DEMO_ACTIONS = Object.freeze([
  'load-interpretation',
  'validate',
  'review-expectation',
  'propose-limit-change',
  'apply-limit-change',
  'preview-limit-change',
  'discard-change-preview',
  'commit-limit-change',
  'approve',
  'run-verification',
  'build',
  'check-and-publish',
]);

const OBSERVE_KINDS = Object.freeze(['select-actor', 'command', 'query']);
const REVISION_TEXT = '每位读者最多同时借 4 本';
const REVISION_LIMIT = 4;
const INITIAL_LIMIT = 3;
const STAGES = Object.freeze(['source', 'interpretation', 'prototype', 'revision', 'handoff', 'delivery']);
const MAX_TERMINAL_OPERATIONS = 50;
const OPERATION_SCHEMA = 'aisep-rdl-demo-operation/1';
const PREVIEW_SCHEMA = 'aisep-rdl-demo-change-preview/1';
const COMMIT_PHASES = Object.freeze(['feedback', 'model-patch', 'spec-patch', 'obligations']);

const demoError = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const clone = (value) => JSON.parse(JSON.stringify(value));
const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const stable = (value) => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.keys(item).sort().reduce((acc, name) => { acc[name] = item[name]; return acc; }, {})
  : item));
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

/**
 * @param {{
 *   store: import('../store.mjs').Store,
 *   events: import('../events.mjs').EventLog,
 *   workspaceService?: object,
 *   createToolRunner?: (input: {projectId: string, runId: string}) => object|null,
 *   publishPreview?: (input: {projectId: string, runId: string}) => Promise<object>,
 *   now?: () => string,
 * }} options
 */
export function createRdlDemoController({
  store,
  events,
  workspaceService = null,
  createToolRunner = null,
  publishPreview = null,
  commitPhaseHook = null,
  now = () => new Date().toISOString(),
} = {}) {
  if (!store || typeof store.projectDir !== 'function') throw new TypeError('createRdlDemoController requires a Store');
  const sessionsPath = path.join(store.dataRoot, 'demo-rdl', 'sessions.json');
  const locks = new Map();
  let closed = false;
  // 启动即核对遗留的 running 操作：只标 interrupted，不猜结果、不自动重放。
  try {
    reconcileInterruptedOperations();
  } catch {
    /* sidecar 不可读时不影响启动 */
  }

  // ---------- 会话 sidecar ----------
  function readSessions() {
    const data = readJson(sessionsPath, null);
    if (!data || data.schema !== 'aisep-rdl-demo-sessions/1' || typeof data.sessions !== 'object') {
      return { schema: 'aisep-rdl-demo-sessions/1', sessions: {} };
    }
    return data;
  }
  function writeSessions(data) {
    fs.mkdirSync(path.dirname(sessionsPath), { recursive: true });
    const tmp = `${sessionsPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, sessionsPath);
  }
  function loadRecord(sessionId) {
    if (typeof sessionId !== 'string' || !/^demo_[A-Za-z0-9_-]{4,64}$/.test(sessionId)) {
      throw demoError('DEMO_SESSION_INVALID', '演示会话 id 不合法', { httpStatus: 400 });
    }
    const data = readSessions();
    const record = data.sessions[sessionId];
    if (!record) throw demoError('DEMO_SESSION_UNKNOWN', '找不到这个演示会话', { httpStatus: 404 });
    return { data, record };
  }
  function saveRecord(data, record) {
    record.updatedAt = now();
    data.sessions[record.sessionId] = record;
    writeSessions(data);
  }
  function withLock(sessionId, work) {
    const previous = locks.get(sessionId) ?? Promise.resolve();
    const next = previous.then(work, work);
    locks.set(sessionId, next.catch(() => {}));
    return next;
  }

  // ---------- 操作记录（U04/U05） ----------
  //
  // 长操作在 handler 开始前就落盘 running；每个真实阶段保存 before/after 身份收据。
  // GET 会话不等待写锁，因此页面在检查/发布期间仍能读到当前阶段。

  const isTerminal = (status) => status === 'done' || status === 'failed' || status === 'interrupted' || status === 'partial';

  function pruneOperations(record) {
    const entries = Object.entries(record.operations ?? {});
    if (entries.length <= MAX_TERMINAL_OPERATIONS + 5) return;
    const terminal = entries.filter(([, op]) => isTerminal(op?.status)).sort((a, b) => String(a[1].finishedAt ?? a[1].updatedAt ?? '').localeCompare(String(b[1].finishedAt ?? b[1].updatedAt ?? '')));
    const overflow = terminal.slice(0, Math.max(0, terminal.length - MAX_TERMINAL_OPERATIONS));
    for (const [operationId] of overflow) delete record.operations[operationId];
  }

  function newOperation({ operationId, sessionId, action, task, request, resumeOf = null }) {
    return {
      schema: OPERATION_SCHEMA,
      operationId,
      sessionId,
      action,
      task: task ?? null,
      status: 'running',
      phase: 'queued',
      completedPhases: [],
      receipts: [],
      intent: [],
      startedAt: now(),
      updatedAt: now(),
      finishedAt: null,
      resultRevision: null,
      error: null,
      request,
      result: null,
      resumeOf,
      resumedBy: null,
    };
  }

  /** 阶段收据：before/after 用正式 revision + 规格身份，不是页面上的标签。 */
  function headOf(record) {
    const view = readView(record);
    let identity = null;
    try {
      identity = identityOf(record, view);
    } catch {
      identity = null;
    }
    return {
      revision: view.revision,
      specHash: identity?.specHash ?? null,
      sourceSetHash: identity?.sourceSetHash ?? null,
      limit: deriveLimitFromModel(view.model),
    };
  }

  function sameHead(left, right) {
    return Boolean(left && right)
      && left.revision === right.revision
      && left.specHash === right.specHash
      && left.sourceSetHash === right.sourceSetHash;
  }

  function markOperation(record, operation, patch) {
    if (!operation) return operation;
    Object.assign(operation, patch, { updatedAt: now() });
    record.operations = record.operations ?? {};
    record.operations[operation.operationId] = operation;
    record.lastOperationId = operation.operationId;
    return operation;
  }

  function finishOperation(record, operation, { status, result = null, error = null, revision = null }) {
    if (!operation) return;
    markOperation(record, operation, {
      status,
      phase: status === 'done' ? 'finished' : (operation.phase ?? 'reconcile'),
      finishedAt: now(),
      resultRevision: revision,
      result,
      error,
    });
    pruneOperations(record);
  }

  /** 启动时把遗留 running 标成 interrupted：没有事实证实就不能当作完成。 */
  function reconcileInterruptedOperations() {
    const data = readSessions();
    let changed = false;
    for (const record of Object.values(data.sessions ?? {})) {
      for (const operation of Object.values(record.operations ?? {})) {
        if (operation && operation.status === 'running') {
          operation.status = 'interrupted';
          operation.phase = 'reconcile';
          operation.updatedAt = now();
          operation.finishedAt = now();
          operation.error = { code: 'DEMO_OPERATION_INTERRUPTED', message: '服务在操作进行中停止；请核对已完成阶段后再继续。' };
          record.lastOperationId = operation.operationId;
          changed = true;
        }
      }
    }
    if (changed) writeSessions(data);
  }

  // ---------- 正式服务访问 ----------
  function projectDirOf(record) {
    const dir = store.projectDir(record.projectId);
    if (!fs.existsSync(dir)) throw demoError('DEMO_PROJECT_MISSING', '演示项目已不存在', { httpStatus: 410 });
    return dir;
  }
  function readView(record) {
    return readRequirementsModel(projectDirOf(record));
  }
  async function perform(record, action, body = {}) {
    const dir = projectDirOf(record);
    const revision = readRequirementsModel(dir).revision;
    try {
      return await performRequirementsAction(dir, { action, expectedRevision: revision, ...body }, { trustedUser: true });
    } catch (error) {
      if (error && error.code === 'REVISION_CONFLICT') {
        throw demoError('DEMO_STALE_REVISION', '演示状态已更新，请刷新后重试', { httpStatus: 409, cause: error });
      }
      throw error;
    }
  }

  /** 当前正式身份：只来自组合规格快照。 */
  function identityOf(record, view) {
    if (!view.specification) return null;
    const dir = projectDirOf(record);
    const composed = readComposedSpecification(dir);
    const head = requirementChangeIdentity(composed.specification, { revision: view.revision });
    return { revision: view.revision, specHash: head.identity.specHash, sourceSetHash: head.sourceSetHash };
  }

  function obligationsFor(view) {
    return obligationsForModel(view.model);
  }

  /**
   * 只读地找出最近一次导出的规格包（不重新导出、不写任何文件）。
   * GET 会话视图因此没有写副作用；包是否“当前”由后续比对当前头决定。
   */
  function readLatestExportedPackage(projectDir) {
    const packagesDir = path.join(projectDir, 'requirements-packages');
    let names = [];
    try {
      names = fs.readdirSync(packagesDir);
    } catch {
      return null;
    }
    const candidates = names
      .filter((name) => /^requirements-package-v4.*\.json$/.test(name))
      .map((name) => {
        const full = path.join(packagesDir, name);
        try {
          return { name, full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const candidate of candidates) {
      try {
        const pkg = JSON.parse(fs.readFileSync(candidate.full, 'utf8'));
        return {
          fileName: candidate.name,
          exportedAt: new Date(candidate.mtimeMs).toISOString(),
          packageId: pkg.packageId ?? null,
          revision: Number.isSafeInteger(pkg.revision) ? pkg.revision : null,
          specHash: pkg.pins?.specHash ?? pkg.specHash ?? null,
        };
      } catch {
        /* 坏文件跳过，继续找下一个 */
      }
    }
    return null;
  }

  // ---------- 事实 ----------
  function developmentFacts(record, view) {
    const dir = projectDirOf(record);
    const project = store.readProject(record.projectId);
    const workspaceDir = path.join(dir, 'workspace');
    const rdlMode = project?.rdlMode ?? null;
    const developmentInputPath = path.join(dir, 'development', 'development-input.json');
    const developmentInput = readJson(developmentInputPath, null);
    const identity = readJson(path.join(workspaceDir, 'rdl', 'generated', 'library-identity.json'), null);
    const contract = readJson(path.join(workspaceDir, 'rdl', 'generated', 'generated-contract.json'), null);
    const checks = readJson(path.join(dir, 'rdl', 'checks', 'rdl-checks.json'), null);
    const release = readJson(path.join(dir, 'release.json'), null);
    const planPath = path.join(workspaceDir, 'PLAN.md');
    let exportedPackage = null;
    try {
      exportedPackage = readLatestExportedPackage(dir);
    } catch {
      exportedPackage = null;
    }
    let pins = null;
    try {
      pins = getCurrentRequirementsPins(dir);
    } catch {
      pins = null;
    }
    const currentSpecHash = view.specification?.identity?.specHash ?? pins?.specHash ?? null;
    const currentRevision = view.revision;
    const adopted = rdlMode?.mode === 'rdl' && Boolean(developmentInput);
    const adoptedSameSpec = adopted && Boolean(currentSpecHash) && rdlMode?.packageIdentity?.specHash === currentSpecHash;
    const built = Boolean(identity && contract);
    const implementationSpecHash = identity?.specHash ?? contract?.packageIdentity?.specHash ?? null;
    const implementationBuildKey = identity?.buildKey ?? null;
    const implementationCurrent = built && adoptedSameSpec && Boolean(currentSpecHash) && implementationSpecHash === currentSpecHash;
    const checksOk = checks?.ok === true && (checks?.checks ?? []).every((item) => item.level !== 'fail');
    const failedChecks = (checks?.checks ?? []).filter((item) => item.level === 'fail').map((item) => item.id);
    const packageCurrent = Boolean(exportedPackage && currentSpecHash)
      && exportedPackage.specHash === currentSpecHash
      && (exportedPackage.revision === null || exportedPackage.revision === currentRevision);
    // 发布身份：release.json 只有 revision/buildHash；会话在发布时额外保存当次的规格与构建身份。
    // 没有该收据时退化为“当前工作区快照就是当前实现”，但仍然要求实现本身是当前版本。
    const publishReceipt = record.publish ?? null;
    const publishedRevision = project?.previewRevision ?? null;
    const releaseMatchesPreview = Boolean(release && publishedRevision && release.revision === publishedRevision);
    const publishCurrent = implementationCurrent && releaseMatchesPreview && (
      publishReceipt && publishReceipt.specHash
        ? publishReceipt.specHash === currentSpecHash
          && (publishReceipt.buildKey === null || publishReceipt.buildKey === implementationBuildKey)
        : true
    );
    const deliveredCurrent = release?.verified === true && publishCurrent;
    return {
      package: {
        exported: Boolean(exportedPackage),
        current: packageCurrent,
        fileName: exportedPackage?.fileName ?? null,
        sha256: null,
        packageId: exportedPackage?.packageId ?? null,
        exportedAt: exportedPackage?.exportedAt ?? null,
        revision: exportedPackage?.revision ?? pins?.revision ?? view.revision,
        stage: pins?.stage ?? view.stage,
        specHash: exportedPackage?.specHash ?? pins?.specHash ?? null,
      },
      adopted,
      adoptedSameSpec,
      developmentInputHash: rdlMode?.developmentInputHash ?? null,
      developmentInputPresent: Boolean(developmentInput),
      plan: { exists: fs.existsSync(planPath), path: 'workspace/PLAN.md' },
      implementation: built
        ? {
            built: true,
            current: implementationCurrent,
            implementationMode: identity.implementationMode ?? contract.implementationMode ?? 'template_demo',
            buildKey: implementationBuildKey,
            specHash: implementationSpecHash,
            files: contract.files ?? [],
            config: readJson(path.join(workspaceDir, 'rdl', 'generated', 'library-config.json'), null),
            generatedAt: identity.generatedAt ?? null,
          }
        : { built: false, current: false, implementationMode: null, buildKey: null, specHash: null, files: [], config: null },
      checks: {
        present: Boolean(checks),
        ok: checksOk,
        total: (checks?.checks ?? []).length,
        failed: failedChecks,
        recordedAt: checks?.generatedAt ?? null,
      },
      preview: {
        revision: publishedRevision,
        current: publishCurrent,
        url: publishedRevision ? `/p/${encodeURIComponent(record.projectId)}/${publishedRevision}/index.html` : null,
        releaseRevision: release?.revision ?? null,
        releaseStatus: release?.status ?? null,
        verified: release?.verified === true,
        buildHash: release?.buildHash ?? null,
        publishReceipt: publishReceipt ? { at: publishReceipt.publishedAt ?? null, specsHash: publishReceipt.specHash ?? null } : null,
      },
      delivered: {
        verified: release?.verified === true,
        current: deliveredCurrent,
        confirmedAt: release?.confirmedAt ?? null,
        confirmedBy: release?.confirmedBy ?? null,
      },
      deliveryAllowed: pins?.developmentRelease?.allowed === true,
      currentSpecHash,
    };
  }

  function factsOf(record, view, development) {
    const openDebts = (view.verificationDebts?.items ?? []).filter((item) => item.status === 'open');
    const reviewableDebts = openDebts.filter((item) => item.kind === 'expectation_review');
    const validation = view.composition?.validation ?? null;
    const validatedCurrent = validation?.publishable === true && validation?.current !== false;
    const approvalCurrent = view.approval?.current === true;
    const runCurrent = view.run?.current === true && view.run?.report?.passed === true;
    const interpretationLoaded = Boolean(view.specification);
    const currentLimit = deriveLimitFromModel(view.model);
    // “修订过”只由真实事实决定：本会话记录过修订收据，或当前上限已经不是固定起点。
    // 不能用 changeReceiptHistory 长度——载入解析本身就会产生多条 patch 收据。
    const revisionApplied = Boolean(record.revision?.appliedAt)
      || (currentLimit !== null && currentLimit !== INITIAL_LIMIT);
    return {
      interpretationLoaded,
      validated: validatedCurrent,
      approvalCurrent,
      runCurrent,
      revisionApplied,
      openDebts: openDebts.length,
      reviewableDebts: reviewableDebts.map((item) => ({ debtId: item.debtId, kind: item.kind, status: item.status, reason: item.reason, subject: item.subject ?? null, target: item.target ?? null })),
      adopted: development.adopted,
      adoptedSameSpec: development.adoptedSameSpec,
      built: development.implementation.built,
      checksOk: development.checks.ok,
      published: Boolean(development.preview.revision),
      delivered: development.delivered.verified,
      updatedAt: record.updatedAt,
    };
  }

  function stageOf(facts, development, journey) {
    // stage 保留为兼容枚举，含义与新事实对齐：不再要求“修订过才能 handoff”。
    switch (journey?.activeTask) {
      case 'source': return 'source';
      case 'trial': return 'prototype';
      case 'confirm': return facts.revisionApplied ? 'revision' : (facts.approvalCurrent ? 'prototype' : 'interpretation');
      case 'handoff': return 'handoff';
      case 'delivery': return 'delivery';
      default: break;
    }
    if (!facts.interpretationLoaded) return 'source';
    if (!facts.approvalCurrent && !facts.validated) return 'interpretation';
    if (!facts.approvalCurrent) return 'prototype';
    if (!(facts.approvalCurrent && facts.runCurrent && facts.adopted)) return 'handoff';
    return 'delivery';
  }

  function actionsOf(record, view, facts) {
    const currentLimit = deriveLimitFromModel(view.model);
    const proposal = record.proposal ?? null;
    const preview = record.changePreview ?? null;
    const can = (id, enabled, reason) => ({ id, enabled, reason: enabled ? null : reason ?? null });
    // 预览修改是可选分支：不修改也能直接交接，这里只给“可以做”的入口。
    const canPreview = facts.approvalCurrent && facts.runCurrent && !facts.revisionApplied && currentLimit === INITIAL_LIMIT;
    return [
      can('load-interpretation', !facts.interpretationLoaded, '固定解析已经载入'),
      can('validate', facts.interpretationLoaded && !facts.validated && facts.reviewableDebts.length === 0,
        !facts.interpretationLoaded ? '先载入固定解析'
          : facts.validated ? '当前版本已经校验通过'
            : facts.reviewableDebts.length ? `还有 ${facts.reviewableDebts.length} 项待审义务需要先确认` : null),
      can('review-expectation', facts.reviewableDebts.length > 0, '当前没有待审的期望变更'),
      can('propose-limit-change', canPreview,
        !facts.approvalCurrent ? '先审阅并批准当前版本'
          : !facts.runCurrent ? '先运行正式验证'
            : facts.revisionApplied ? '修订已经应用' : currentLimit !== INITIAL_LIMIT ? `当前上限已是 ${currentLimit}，不是固定示例的起点` : null),
      can('apply-limit-change', Boolean(proposal && !proposal.applied),
        !proposal ? '先提出“上限改为 4”的修订' : proposal.applied ? '修订已经应用' : null),
      can('preview-limit-change', canPreview,
        !facts.approvalCurrent ? '先审阅并批准当前版本'
          : !facts.runCurrent ? '先运行正式验证'
            : facts.revisionApplied ? '修订已经应用' : currentLimit !== INITIAL_LIMIT ? `当前上限已是 ${currentLimit}` : null),
      can('discard-change-preview', Boolean(preview) && preview.status !== 'committed', preview ? '预览已经提交，不能取消' : '当前没有修改预览'),
      can('commit-limit-change', Boolean(preview) && preview.status !== 'committed', preview ? '预览已经提交' : '先看一次无副作用的修改预览'),
      can('approve', facts.validated && !facts.approvalCurrent,
        !facts.interpretationLoaded ? '先载入固定解析'
          : !facts.validated ? '先校验当前候选' : facts.approvalCurrent ? '当前版本已经批准' : null),
      can('run-verification', facts.approvalCurrent && !facts.runCurrent,
        !facts.approvalCurrent ? '先批准当前版本' : facts.runCurrent ? '当前版本已经运行通过' : null),
      can('build', facts.adopted && facts.adoptedSameSpec && !facts.built,
        !facts.adopted ? '先导出并采纳当前规格包'
          : !facts.adoptedSameSpec ? '已采纳的规格与当前版本不一致，请重新采纳'
            : facts.built ? '独立程序已经生成' : null),
      can('check-and-publish', facts.built,
        facts.built ? null : '先生成独立程序'),
    ];
  }

  // ---------- 来源定位（U03） ----------
  //
  // 每条规则/每条待审变更的“依据”都必须从**当前正式来源集**解析：sourceId → 精确 span → 原话。
  // 不能用静态 GOAL_CLAUSES 冒充当前依据；也确实找不到时给明确缺口，而不是编造 quote。

  /** 把数字替换成占位符：数值修订（3 本 → 4 本）后仍能定位同一条政策条款。 */
  const skeletonOf = (value) => String(value ?? '').replace(/\d+/g, '#').replace(/\s+/g, '');

  function matchClause(clauses, hintTexts) {
    const hints = hintTexts.map((text) => skeletonOf(text)).filter(Boolean);
    if (!hints.length) return null;
    for (const clause of clauses) {
      const clauseSkeleton = skeletonOf(clause.text);
      if (!clauseSkeleton) continue;
      for (const hint of hints) {
        if (hint.includes(clauseSkeleton) || clauseSkeleton.includes(hint)) return clause;
      }
    }
    return null;
  }

  function makeSourceResolver(view) {
    const source = readSource();
    const spans = clauseSpans(source);
    const spanById = new Map(spans.map((span) => [span.id, span]));
    const sources = view.model?.sources ?? [];
    const byId = new Map(sources.map((entry) => [entry.id, entry]));

    /**
     * @returns {{sourceId:string, kind:string|null, clauseId:string|null, requirement:string|null,
     *   quote:string|null, span:object|null, authority:string|null, basisNote:string|null,
     *   missing:boolean, note:string|null}}
     */
    return function resolve(refId, hintTexts = []) {
      const entry = byId.get(refId) ?? null;
      if (!entry) {
        return {
          sourceId: refId, kind: null, clauseId: null, requirement: null, quote: null, span: null,
          authority: null, basisNote: null, missing: true,
          note: '当前来源集里没有这条来源；需要重新载入或刷新',
        };
      }
      if (refId === SOURCE_ID) {
        const clause = matchClause(source.clauses, hintTexts);
        if (!clause) {
          return {
            sourceId: refId, kind: entry.kind, clauseId: null, requirement: null, quote: null, span: null,
            authority: null, basisNote: null, missing: false,
            note: '原始业务说明里找不到与这句话对应的条款；请对照下方原话人工判断',
          };
        }
        return {
          sourceId: refId, kind: entry.kind, clauseId: clause.id, requirement: clause.requirement,
          quote: clause.text,
          // span 精确指向**条款正文**，不含 [Sxx] 标记：这样 quote === text.slice(start,end)。
          span: (() => {
            const raw = spanById.get(clause.id);
            if (!raw) return null;
            const marker = `[${clause.id}] `.length;
            return { id: raw.id, requirement: raw.requirement, start: raw.start + marker, end: raw.end, text: clause.text };
          })(),
          authority: clause.authority, basisNote: clause.basis, missing: false, note: null,
        };
      }
      return {
        sourceId: refId, kind: entry.kind, clauseId: null, requirement: null,
        quote: entry.text, span: { id: refId, start: 0, end: String(entry.text).length, text: entry.text },
        authority: 'synthetic_demo/design_constructed',
        basisNote: '本轮反馈保存下来的新来源（原话，未改写）',
        missing: false, note: null,
      };
    };
  }

  /** 期望变更的前态：只能从正式 change receipt 的 reviewChanges.before 读；没有就明说没有。 */
  function buildExpectationIndex(view) {
    const receipts = [...(Array.isArray(view.changeReceiptHistory) ? view.changeReceiptHistory : [])];
    if (view.changeReceipt) receipts.push(view.changeReceipt);
    const beforeByTarget = new Map();
    const feedbackByTarget = new Map();
    for (const receipt of receipts) {
      if (!receipt) continue;
      for (const change of receipt.reviewChanges ?? []) {
        if (!change?.scenarioId) continue;
        const key = `${change.scenarioId}\u0000${change.stepId ?? ''}`;
        if (change.before !== undefined) beforeByTarget.set(key, change.before);
        if (receipt.feedbackSourceId) feedbackByTarget.set(key, receipt.feedbackSourceId);
      }
    }
    return { beforeByTarget, feedbackByTarget };
  }

  /**
   * 规则依据：逐条解析当前 goal.sourceRefs；最新来源是主依据，更早的来源保留为历史。
   * @param {(hintTexts?: string[]) => object} resolveSource
   */
  function basisFor(goalLike, resolveSource) {
    const refIds = Array.isArray(goalLike.sourceRefs) ? goalLike.sourceRefs : [];
    const sentence = goalLike.sentence ?? goalLike.text ?? '';
    const hints = [sentence, goalLike.hint].filter(Boolean);
    const refs = refIds.map((refId) => resolveSource(refId, hints));
    const resolved = refs.filter((entry) => entry.quote);
    const primary = resolved.length ? resolved[resolved.length - 1] : null;
    const marked = refs.map((entry) => ({
      ...entry,
      primary: Boolean(primary) && entry.sourceId === primary.sourceId && entry.quote === primary.quote,
      historical: Boolean(primary) && !(entry.sourceId === primary.sourceId && entry.quote === primary.quote),
    }));
    return {
      refs: marked,
      primary,
      quote: primary?.quote ?? null,
      clauseId: primary?.clauseId ?? null,
      authority: primary?.authority ?? null,
      basisNote: primary?.basisNote ?? null,
      span: primary?.span ?? null,
      gap: resolved.length ? null : '当前来源里没有能支撑这条规则的原话；在补齐来源之前不能把它当作已核对。',
    };
  }

  function requirementsProjection(record, view) {
    const source = readSource();
    const seed = readSeed();
    const expectations = readExpectations();
    const spans = clauseSpans(source);
    const resolveSource = makeSourceResolver(view);
    const expectationIndex = buildExpectationIndex(view);
    const modelSources = view.model?.sources ?? [];
    const evaluation = view.sourceObligationEvaluation ?? null;
    const goals = view.model?.goals ?? [];
    const casesById = new Map((expectations.cases ?? []).map((item) => [item.id, item]));
    const composed = view.specification ? safeComposed(record) : null;

    const rules = goals.map((goal) => {
      const basis = basisFor(goal, resolveSource);
      const refRequirements = [...new Set(basis.refs.map((entry) => entry.requirement).filter(Boolean))];
      const caseIds = [...new Set(refRequirements.flatMap((requirement) => expectations.coverage?.[requirement] ?? []))];
      return {
        id: goal.id,
        sentence: goal.text,
        sourceRefs: goal.sourceRefs ?? [],
        basis,
        boundaryCases: caseIds.map((caseId) => {
          const testCase = casesById.get(caseId);
          return testCase
            ? { id: caseId, requirement: testCase.requirement, versions: testCase.versions, note: testCase.expected?.notes ?? '' }
            : { id: caseId };
        }),
      };
    });

    const openDebts = (view.verificationDebts?.items ?? []).filter((item) => item.status === 'open');
    const debts = openDebts.map((item) => {
      const key = `${item.scenarioId ?? ''}\u0000${item.stepId ?? ''}`;
      const before = item.scenarioId ? expectationIndex.beforeByTarget.get(key) : undefined;
      const found = item.scenarioId ? findScenarioStep(composed, item.scenarioId, item.stepId) : null;
      const current = found?.step?.expect ?? null;
      const feedbackSourceId = item.scenarioId ? expectationIndex.feedbackByTarget.get(key) ?? null : null;
      const hintTexts = [
        ...(Array.isArray(current?.notices) ? current.notices : []),
        JSON.stringify(before ?? {}).slice(0, 400),
      ].filter(Boolean);
      const refIds = [...new Set([
        ...(feedbackSourceId ? [feedbackSourceId] : []),
        ...(modelSources.some((entry) => entry.id === SOURCE_ID) ? [SOURCE_ID] : []),
      ])];
      const sourceRefs = refIds.map((refId) => resolveSource(refId, hintTexts)).filter((entry) => !entry.missing && entry.quote);
      const decision = item.decision && typeof item.decision === 'object'
        ? {
            decision: item.decision.decision ?? null,
            reviewText: item.decision.reviewText ?? '',
            basisSourceIds: item.decision.basisSourceIds ?? [],
            scope: item.decision.scope ?? null,
            recordedAt: item.decision.recordedAt ?? item.decision.at ?? null,
          }
        : null;
      return {
        debtId: item.debtId,
        kind: item.kind,
        status: item.status,
        afterHash: item.afterHash ?? null,
        beforeHash: item.beforeHash ?? null,
        scenarioId: item.scenarioId ?? null,
        stepId: item.stepId ?? null,
        objectId: item.objectId ?? null,
        path: item.path ?? null,
        changeKind: item.changeKind ?? null,
        reason: item.reason ?? '',
        reasonZh: debtReasonZh(item),
        decision,
        expectation: {
          before: before ?? null,
          after: current,
          beforeHash: item.beforeHash ?? null,
          afterHash: item.afterHash ?? null,
          beforeAvailable: before !== undefined,
          note: before !== undefined
            ? '前态来自正式变更收据；后态来自当前正式场景。'
            : '旧期望原文没有保留（只有 beforeHash）；不展示伪造内容，也不会替你自动同意。',
        },
        sourceRefs,
        history: (item.history ?? []).map((entry) => ({
          at: entry.at ?? null,
          revision: entry.revision ?? null,
          event: entry.event ?? null,
          detail: entry.detail ?? null,
        })),
        basisCandidates: modelSources.map((entry) => ({ sourceId: entry.id, kind: entry.kind, excerpt: String(entry.text).slice(0, 160) })),
      };
    });

    const currentLimit = deriveLimitFromModel(view.model);
    const sourceSetHash = evaluation?.sourceSetHash ?? (view.model ? sha256(stable(view.model.sources)) : null);
    return {
      initialized: view.initialized,
      stage: view.stage,
      revision: view.revision,
      sourceSetHash,
      // U03 §1.3：审阅上下文摘要全部来自当前正式评估与正式 identity；草稿用它们做基准。
      reviewContext: {
        identity: view.specification?.identity ?? null,
        ledgerHash: evaluation?.ledgerHash ?? null,
        modelHash: evaluation?.modelHash ?? null,
        sourceSetHash,
        reviewCurrent: evaluation?.reviewCurrent === true,
        unreviewedSourceIds: evaluation?.unreviewedSourceIds ?? [],
        ready: evaluation?.ready === true,
      },
      sources: modelSources.map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        text: entry.text,
        spans: entry.id === SOURCE_ID ? spans : [],
        isOriginal: entry.id === SOURCE_ID,
        addedAt: record.proposal && entry.id === record.proposal.sourceId ? record.proposal.proposedAt ?? null : null,
      })),
      rules,
      limit: currentLimit,
      returnGuardCoversOwner: returnGuardCoversOwner(view.model),
      validation: view.composition?.validation
        ? {
            publishable: view.composition.validation.publishable === true,
            policy: view.composition.validation.policy ?? view.composition.validationPolicy ?? 'validation/1',
            failedGates: view.composition.validation.failedGates ?? [],
            gates: Object.fromEntries(Object.entries(view.composition.validation.gates ?? {}).map(([name, gate]) => [name, gate?.ok === true])),
            verification: view.composition.validation.verification ?? null,
            current: view.composition.validation.current !== false,
          }
        : null,
      approval: view.approval
        ? { current: view.approval.current === true, reviewText: view.approval.reviewText ?? '', recordedAt: view.approval.recordedAt ?? null }
        : null,
      run: view.run
        ? {
            current: view.run.current === true,
            passed: view.run.report?.passed === true,
            expectationsMatched: view.run.report?.expectationsMatched !== false,
            failures: (view.run.report?.failures ?? []).slice(0, 8),
            scenarioCount: (view.run.report?.scenarios ?? []).length,
            recordedAt: view.run.recordedAt ?? null,
            reportHash: view.run.reportHash ?? null,
          }
        : null,
      debts,
      debtSummary: view.verificationDebtSummary ?? null,
      proposal: record.proposal
        ? {
            proposalId: record.proposal.proposalId,
            sourceId: record.proposal.sourceId,
            text: record.proposal.text,
            limit: record.proposal.limit,
            applied: record.proposal.applied === true,
            proposedAt: record.proposal.proposedAt,
            // 旧 sidecar proposal 已经写入正式来源：只能沿正式 apply 路径继续，不能伪装成无副作用草稿。
            formalSourceRecorded: true,
          }
        : null,
      change: record.revision
        ? {
            appliedAt: record.revision.appliedAt ?? null,
            summary: record.revision?.summary ?? revisionSummary({ fromLimit: INITIAL_LIMIT, toLimit: REVISION_LIMIT }).sentence,
            fromLimit: record.revision?.fromLimit ?? INITIAL_LIMIT,
            toLimit: record.revision?.toLimit ?? REVISION_LIMIT,
            affectedScenarios: record.revision?.affectedScenarios ?? [],
            affectedRules: record.revision?.affectedRules ?? [],
            unchangedRules: record.revision?.unchangedRules ?? [],
            reviewDebtIds: record.revision?.receipt?.reviewDebtIds ?? [],
            priorApprovalStale: true,
            note: '上限修订后旧的批准、运行与轨迹都成为历史；必须重新审阅、校验、批准和运行。',
          }
        : null,
      // 供规则对照与预览共用的独立预期概要（不是执行结果）。
      boundaryCases: (expectations.cases ?? []).map((testCase) => ({
        id: testCase.id,
        requirement: testCase.requirement,
        versions: testCase.versions,
        basisSourceIds: testCase.basisSourceIds ?? [],
        summary: testCase.expected?.notes ?? '',
      })),
      // U04：无副作用预览（只存在 sidecar，不触碰正式 requirements）。
      changePreview: record.changePreview
        ? {
            previewId: record.changePreview.previewId,
            base: record.changePreview.base,
            text: record.changePreview.text,
            fromLimit: record.changePreview.fromLimit,
            toLimit: record.changePreview.toLimit,
            affectedExamples: record.changePreview.affectedExamples ?? [],
            invalidates: record.changePreview.invalidates ?? [],
            status: record.changePreview.status ?? 'draft',
            createdAt: record.changePreview.createdAt ?? null,
            updatedAt: record.changePreview.updatedAt ?? null,
            committedAt: record.changePreview.committedAt ?? null,
            completedPhases: record.changePreview.completedPhases ?? [],
            formalSideEffects: record.changePreview.formalSideEffects ?? 'none',
            lastError: record.changePreview.lastError ?? null,
            note: record.changePreview.note ?? null,
          }
        : null,
      previewHistory: (record.changePreviewHistory ?? []).slice(-5).map((entry) => ({
        previewId: entry.previewId,
        status: entry.status,
        discardedAt: entry.discardedAt ?? null,
        fromLimit: entry.fromLimit,
        toLimit: entry.toLimit,
      })),
    };
  }

  function safeComposed(record) {
    try {
      return readComposedSpecification(projectDirOf(record)).specification;
    } catch {
      return null;
    }
  }

  function findScenarioStep(composed, scenarioId, stepId) {
    const scenario = (composed?.scenarios ?? []).find((item) => item.id === scenarioId) ?? null;
    if (!scenario) return null;
    if (stepId === null || stepId === undefined || stepId === '') return { scenario, step: null };
    const step = (scenario.steps ?? []).find((item) => item.id === stepId) ?? null;
    return step ? { scenario, step } : { scenario, step: null };
  }

  /** 把正式 reason 转成业务中文，同时保留原文供技术详情。 */
  function debtReasonZh(item) {
    if (item.kind === 'expectation_review') return '一条已经声明的独立期望发生了变化，需要你用当前来源审阅并明确接受或拒绝。';
    if (item.kind === 'capability_coverage') return '这次修改改变的行为没有被任何已声明场景覆盖，需要补充或确认覆盖依据。';
    if (item.kind === 'affected_replay') return '受影响的场景需要按新规格重新回放，并核对结果。';
    return item.reason ?? '需要人工审阅。';
  }

  /** 业务说明原文：即使还没载入正式模型，source 任务也要能读到完整合成说明与条款。 */
  function sourceExampleProjection() {
    const source = readSource();
    const seed = readSeed();
    const expectations = readExpectations();
    const spans = clauseSpans(source);
    const spanById = new Map(spans.map((span) => [span.id, span]));
    return {
      id: source.id,
      title: source.title,
      notice: source.notice,
      authority: source.authority,
      interpretation: source.interpretation,
      text: sourceText(source),
      clauses: source.clauses.map((clause) => ({
        id: clause.id,
        requirement: clause.requirement,
        text: clause.text,
        authority: clause.authority,
        basis: clause.basis,
        span: spanById.get(clause.id) ?? null,
      })),
      clauseFormat: source.clauseFormat,
      revision: source.revision,
      ratifications: source.policyRatifications ?? [],
      seed: {
        title: seed.title,
        notice: seed.notice,
        bookCount: (seed.world?.['library.books'] ?? []).length,
        memberCount: (seed.world?.['library.members'] ?? []).length,
        recordCount: (seed.world?.['library.records'] ?? []).length,
        startDay: seed.world?.['library.simulatedNowDay'] ?? null,
        actors: seed.actors.map((actor) => ({ key: actor.key, name: actor.name, label: actor.label, description: actor.description, roles: actor.roles })),
      },
      expectations: {
        caseCount: (expectations.cases ?? []).length,
        requirements: Object.keys(expectations.coverage ?? {}),
        authority: expectations.authority,
      },
    };
  }

  function prototypeProjection(record, view) {
    const seed = readSeed();
    const actorKey = record.actorKey ?? seed.defaultActorKey;
    const actor = seed.actors.find((item) => item.key === actorKey) ?? seed.actors[0];
    const currentSpecHash = view.specification?.identity?.specHash ?? null;
    // 只有绑定**当前** revision + 当前规格身份的真实观察才算“当前已操作”；
    // 旧版本的观察保留为历史，绝不冒充当前。
    const observations = (record.prototype?.observations ?? []).map((entry) => ({
      at: entry.at ?? null,
      kind: entry.kind ?? null,
      actionId: entry.actionId ?? null,
      queryId: entry.queryId ?? null,
      status: entry.status ?? null,
      revision: entry.revision ?? null,
      specHash: entry.specHash ?? null,
      currentIdentity: entry.revision === view.revision && (currentSpecHash === null || entry.specHash === currentSpecHash),
    }));
    return {
      actorKey,
      actor,
      actors: seed.actors.map((item) => ({ key: item.key, actorId: item.actorId, name: item.name, label: item.label, roles: item.roles, description: item.description })),
      world: record.prototype?.world ?? clone(seed.world),
      rows: record.prototype?.rows ?? { books: [], myLoans: [], allLoans: [] },
      overdue: record.prototype?.overdue ?? {},
      observation: record.prototype?.lastObservation ?? null,
      steps: record.prototype?.steps ?? 0,
      traceId: record.prototype?.traceId ?? null,
      traceRevision: record.prototype?.traceRevision ?? null,
      observations: observations.length ? observations : undefined,
      note: '规格原型的执行走正式 explore / explore-query；世界状态只保存在本演示会话里。',
    };
  }

  function buildSessionView(record, options = {}) {
    const view = readView(record);
    const development = developmentFacts(record, view);
    const facts = factsOf(record, view, development);
    const requirements = requirementsProjection(record, view);
    const prototype = prototypeProjection(record, view);
    const operation = options.operation
      ?? (record.lastOperationId ? record.operations?.[record.lastOperationId] ?? null : null)
      ?? null;
    const journey = deriveDemoJourney({
      facts,
      requirements,
      prototype,
      development,
      operation,
      identity: identityOf(record, view),
    });
    const stage = stageOf(facts, development, journey);
    return {
      schema: SESSION_SCHEMA,
      sessionId: record.sessionId,
      projectId: record.projectId,
      mode: MODE,
      modeLabel: MODE_LABEL,
      provenance: record.provenance,
      checkpoint: record.checkpoint,
      revision: view.revision,
      identity: identityOf(record, view),
      stage,
      actions: actionsOf(record, view, facts),
      operation,
      journey,
      requirements,
      development: { ...development, facts },
      history: record.history ?? [],
      prototype,
      facts,
      sourceExample: sourceExampleProjection(),
    };
  }

  function assertAction(name) {
    if (!DEMO_ACTIONS.includes(name)) throw demoError('DEMO_ACTION_UNKNOWN', `未知演示动作：${String(name)}`, { httpStatus: 400 });
  }
  function assertPayload(payload, allowedKeys) {
    if (payload === undefined || payload === null) return {};
    if (typeof payload !== 'object' || Array.isArray(payload)) throw demoError('DEMO_PAYLOAD_INVALID', 'payload 必须是 JSON 对象', { httpStatus: 400 });
    const unknown = Object.keys(payload).filter((key) => !allowedKeys.includes(key));
    if (unknown.length) throw demoError('DEMO_PAYLOAD_INVALID', `payload 不接受字段 ${unknown.join(', ')}`, { httpStatus: 400 });
    return payload;
  }

  // ---------- 修改提交的阶段与识别（U04） ----------

  /** 已保存的反馈来源 id：只认“原话完全一致”的那一条，不做模糊匹配。 */
  function feedbackSourceIdOf(record, preview) {
    const view = readView(record);
    const sources = view.model?.sources ?? [];
    const matches = sources.filter((entry) => entry.kind === 'feedback' && String(entry.text).trim() === String(preview.text).trim());
    return matches.length ? matches[matches.length - 1].id : null;
  }

  function planFor(record, preview) {
    const view = readView(record);
    const composed = safeComposed(record);
    const cap = (composed?.scenarios ?? []).find((scenario) => scenario.id === 'scenario.demo.cap-boundary');
    if (!cap) throw demoError('DEMO_UNSUPPORTED_SPEC', '当前规格缺少上限边界场景，无法核对修订影响', { httpStatus: 409 });
    return revisionPlan({
      fromLimit: deriveLimitFromModel(view.model) ?? preview.fromLimit,
      toLimit: preview.toLimit,
      feedbackSourceId: feedbackSourceIdOf(record, preview) ?? SOURCE_ID,
      scenarioHashes: { 'scenario.demo.cap-boundary': requirementObjectHash(cap) },
    });
  }

  function patchBatchesFor(record, preview, phase) {
    if (phase === 'feedback' || phase === 'obligations') return [];
    const plan = planFor(record, preview);
    return phase === 'model-patch' ? plan.model : plan.composed;
  }

  async function phaseWork(record, preview, phase) {
    if (phase === 'feedback') {
      if (feedbackSourceIdOf(record, preview)) return; // 恢复路径：原话已经在正式来源里，不重复写
      await perform(record, 'feedback', { text: preview.text });
      return;
    }
    if (phase === 'obligations') {
      const after = readView(record);
      // 义务台账是派生写入：每次按当前模型重算，不保存用户内容。
      await proposeRequirementsObligations(projectDirOf(record), {
        expectedRevision: after.revision,
        obligations: obligationsFor(after),
      });
      return;
    }
    const plan = planFor(record, preview);
    const batches = phase === 'model-patch' ? plan.model : plan.composed;
    for (const batch of batches) {
      if (phase === 'spec-patch') await perform(record, 'patch', { patches: batch, patchEvidence: plan.patchEvidence });
      else await perform(record, 'patch', { patches: batch });
    }
  }

  /**
   * 从正式事实重新识别某个阶段是否已经写完（写成功但收据未保存时使用）。
   * 只有**唯一匹配**才返回；任何额外的来源/修改都会让匹配失败，让恢复停在“需要人工核对”。
   */
  function recognizePhase(record, preview, phase, intent = null) {
    const view = readView(record);
    const head = headOf(record);
    const sources = view.model?.sources ?? [];
    // 额外的正式写入（例如别人又保存了一条反馈）会让来源数量对不上：直接拒绝识别。
    const expectedCount = Number.isSafeInteger(intent?.expectedSourceCount) ? intent.expectedSourceCount : null;
    if (expectedCount !== null && sources.length !== expectedCount) return null;
    if (phase === 'feedback') {
      const matches = sources.filter((entry) => entry.kind === 'feedback' && String(entry.text).trim() === String(preview.text).trim());
      if (matches.length !== 1) return null;
      if (sources[sources.length - 1]?.id !== matches[0].id) return null;
      return { head, evidence: { sourceId: matches[0].id } };
    }
    if (phase === 'model-patch' || phase === 'spec-patch') {
      if (deriveLimitFromModel(view.model) !== preview.toLimit) return null;
      const goal = (view.model?.goals ?? []).find((item) => item.id === 'goal.library.loan-cap');
      if (String(goal?.text ?? '').trim() !== String(preview.text).trim()) return null;
      if (expectedCount === null && sources.length !== (view.model?.sources?.length ?? 0)) return null;
      if (phase === 'spec-patch') {
        const composed = safeComposed(record);
        const cap = (composed?.scenarios ?? []).find((scenario) => scenario.id === 'scenario.demo.cap-boundary');
        if (!cap) return null;
        const denied = (cap.steps ?? []).find((step) => step.expect?.status === 'denied');
        const notices = denied?.expect?.notices ?? [];
        if (!notices.some((notice) => String(notice).includes(String(preview.toLimit)))) return null;
      }
      return { head, evidence: { limit: preview.toLimit } };
    }
    return null;
  }

  // ---------- 动作实现 ----------
  const handlers = {
    async 'load-interpretation'(record) {
      const before = readView(record);
      if (before.specification) return { note: '固定解析已载入' };
      const plan = interpretationPlan({ limit: INITIAL_LIMIT });
      await perform(record, 'initialize', { text: sourceText(), title: DEMO_TITLE });
      await perform(record, 'migrate', { targetSchema: plan.targetSchema });
      await perform(record, 'migrate-specification');
      for (const batch of plan.model) await perform(record, 'patch', { patches: batch });
      for (const batch of plan.composed) await perform(record, 'patch', { patches: batch });
      const loaded = readView(record);
      await proposeRequirementsObligations(projectDirOf(record), { expectedRevision: loaded.revision, obligations: obligationsFor(loaded) });
      return { note: '已通过正式动作载入固定解析：来源、规则、查询与 9 个场景。' };
    },

    async validate(record) {
      const view = readView(record);
      if (!view.specification) throw demoError('DEMO_STAGE_BLOCKED', '先载入固定解析', { httpStatus: 409 });
      await perform(record, 'validate-candidate', { validationPolicy: 'validation/2' });
      return { note: '已用显式 validation/2 重新校验当前候选。' };
    },

    async 'review-expectation'(record, payload) {
      const { debtId, decision, reviewText, basisSourceIds } = assertPayload(payload, ['debtId', 'decision', 'reviewText', 'basisSourceIds']);
      if (typeof debtId !== 'string' || !debtId) throw demoError('DEMO_PAYLOAD_INVALID', 'review-expectation 需要当前 debtId', { httpStatus: 400 });
      if (!['accepted', 'rejected'].includes(decision)) throw demoError('DEMO_PAYLOAD_INVALID', 'decision 必须是 accepted 或 rejected', { httpStatus: 400 });
      if (typeof reviewText !== 'string' || !reviewText.trim()) throw demoError('DEMO_PAYLOAD_INVALID', '需要本次审阅说明', { httpStatus: 400 });
      if (!Array.isArray(basisSourceIds) || !basisSourceIds.length) throw demoError('DEMO_PAYLOAD_INVALID', '审阅必须给出至少一条当前来源作为依据', { httpStatus: 400 });
      const view = readView(record);
      const known = new Set((view.model?.sources ?? []).map((source) => source.id));
      for (const sourceId of basisSourceIds) {
        if (!known.has(sourceId)) throw demoError('DEMO_PAYLOAD_INVALID', `依据来源 ${sourceId} 不在当前来源集中`, { httpStatus: 400 });
      }
      const debt = (view.verificationDebts?.items ?? []).find((item) => item.debtId === debtId);
      if (!debt) throw demoError('DEMO_DEBT_UNKNOWN', '找不到这条待审义务，可能需要刷新', { httpStatus: 409 });
      if (debt.status !== 'open') throw demoError('DEMO_DEBT_NOT_OPEN', '这条义务已经处理过', { httpStatus: 409 });
      const identity = identityOf(record, view);
      await perform(record, 'review-verification-debt', {
        expectedIdentity: identity,
        debtId,
        decision,
        reviewText,
        basisSourceIds,
      });
      return { note: `已记录对期望变更的人工审阅（${decision}）。` };
    },

    async 'propose-limit-change'(record, payload) {
      const { text, limit } = assertPayload(payload, ['text', 'limit']);
      if (text !== REVISION_TEXT || limit !== REVISION_LIMIT) {
        throw demoError('DEMO_PAYLOAD_INVALID', `固定示例只支持“${REVISION_TEXT}”这一条修订`, { httpStatus: 400 });
      }
      const view = readView(record);
      if (view.approval?.current !== true || view.run?.current !== true) {
        throw demoError('DEMO_STAGE_BLOCKED', '先审阅、批准并正式运行当前版本，再提出修订', { httpStatus: 409 });
      }
      const currentLimit = deriveLimitFromModel(view.model);
      if (currentLimit !== INITIAL_LIMIT) throw demoError('DEMO_STAGE_BLOCKED', `当前上限是 ${currentLimit}，不是固定示例的起点 ${INITIAL_LIMIT}`, { httpStatus: 409 });
      if (record.revision?.appliedAt) throw demoError('DEMO_STAGE_BLOCKED', '修订已经应用', { httpStatus: 409 });
      const next = await perform(record, 'feedback', { text });
      const recordEntry = (next.feedbackRecords ?? []).at(-1);
      const sourceEntry = (next.model?.sources ?? []).at(-1);
      if (!recordEntry || !sourceEntry) throw demoError('DEMO_FEEDBACK_FAILED', '正式服务没有记录这次反馈来源', { httpStatus: 500 });
      // 反馈来源一旦加入，旧批准自然失效（来源集变化）。这里记录“提出时的已批准/已运行事实”
      // 与除来源集合外的模型指纹，apply 时用它证明中间没有被塞进别的修改。
      const baseSources = (view.model?.sources ?? []).map((source) => source.id);
      record.proposal = {
        proposalId: recordEntry.id,
        sourceId: sourceEntry.id,
        text,
        limit,
        revision: next.revision,
        proposedAt: now(),
        applied: false,
        base: {
          revision: view.revision,
          specHash: identityOf(record, view)?.specHash ?? null,
          limit: currentLimit,
          approvalCurrent: view.approval?.current === true,
          runCurrent: view.run?.current === true,
          sourceIds: baseSources,
          modelFingerprint: sha256(stable({ ...view.model, sources: baseSources })),
        },
      };
      return { note: `已把“${text}”记录为新的正式来源；下一步应用受限修订。` };
    },

    async 'apply-limit-change'(record, payload) {
      const { proposalId } = assertPayload(payload, ['proposalId']);
      const proposal = record.proposal;
      if (!proposal) throw demoError('DEMO_STAGE_BLOCKED', '先提出修订', { httpStatus: 409 });
      if (proposalId !== proposal.proposalId) throw demoError('DEMO_STALE_PROPOSAL', '这不是当前待应用的修订，请刷新后重试', { httpStatus: 409 });
      if (proposal.applied) throw demoError('DEMO_STAGE_BLOCKED', '修订已经应用', { httpStatus: 409 });
      const view = readView(record);
      const base = proposal.base ?? null;
      if (!base?.approvalCurrent || !base?.runCurrent) {
        throw demoError('DEMO_STAGE_BLOCKED', '提出修订时当前版本必须已经批准并运行通过', { httpStatus: 409 });
      }
      const currentSources = (view.model?.sources ?? []).map((source) => source.id);
      const expectedSources = [...(base.sourceIds ?? []), proposal.sourceId];
      if (JSON.stringify(currentSources) !== JSON.stringify(expectedSources)) {
        throw demoError('DEMO_STALE_PROPOSAL', '提出修订之后来源集合又变了，请重新提出', { httpStatus: 409 });
      }
      const currentFingerprint = sha256(stable({ ...view.model, sources: currentSources.filter((id) => id !== proposal.sourceId) }));
      if (currentFingerprint !== base.modelFingerprint) {
        throw demoError('DEMO_STALE_PROPOSAL', '提出修订之后规格又被修改过，请刷新后重新提出', { httpStatus: 409 });
      }
      if (deriveLimitFromModel(view.model) !== base.limit) {
        throw demoError('DEMO_STAGE_BLOCKED', '当前上限与提出修订时不一致，不能应用这条修订', { httpStatus: 409 });
      }
      const composed = readComposedSpecification(projectDirOf(record)).specification;
      const capScenario = (composed.scenarios ?? []).find((scenario) => scenario.id === 'scenario.demo.cap-boundary');
      if (!capScenario) throw demoError('DEMO_UNSUPPORTED_SPEC', '当前规格缺少上限边界场景，无法核对修订影响', { httpStatus: 409 });
      const plan = revisionPlan({
        fromLimit: deriveLimitFromModel(view.model) ?? INITIAL_LIMIT,
        toLimit: proposal.limit,
        feedbackSourceId: proposal.sourceId,
        scenarioHashes: { 'scenario.demo.cap-boundary': requirementObjectHash(capScenario) },
      });
      for (const batch of plan.model) await perform(record, 'patch', { patches: batch });
      for (const batch of plan.composed) await perform(record, 'patch', { patches: batch, patchEvidence: plan.patchEvidence });
      // 来源集合已经变化：按新模型重新提议来源义务台账（派生，不是自批）。
      // 人工复核仍在 approve 时用当前的 ledger/source/model digest 完成。
      const afterPatch = readView(record);
      await proposeRequirementsObligations(projectDirOf(record), {
        expectedRevision: afterPatch.revision,
        obligations: obligationsFor(afterPatch),
      });
      const after = readView(record);
      record.proposal = { ...proposal, applied: true, appliedAt: now() };
      record.revision = {
        appliedAt: now(),
        fromLimit: INITIAL_LIMIT,
        toLimit: proposal.limit,
        summary: revisionSummary({ fromLimit: INITIAL_LIMIT, toLimit: proposal.limit }).sentence,
        affectedScenarios: [...new Set([
          ...(after.changeReceipt?.affectedScenarioIds ?? []),
          ...(plan.changed?.scenarios ?? []),
        ])],
        affectedRules: [
          ...(plan.changed?.goals ?? []),
          ...(plan.changed?.acceptance ?? []),
          ...(plan.changed?.actions ?? []),
        ],
        unchangedRules: revisionSummary({ fromLimit: INITIAL_LIMIT, toLimit: proposal.limit }).unchangedRules,
        receipt: {
          valid: after.changeReceipt?.valid ?? null,
          affectedScenarioIds: after.changeReceipt?.affectedScenarioIds ?? [],
          reviewDebtIds: after.changeReceipt?.reviewDebtIds ?? [],
          reviewChanges: (after.changeReceipt?.reviewChanges ?? []).map((item) => item.kind ?? null),
        },
      };
      return { note: '已通过正式 patch/CAS 应用上限修订；下一步审阅待审义务并重新校验。' };
    },

    // ---------------- U04：无副作用预览 / 丢弃 / 明确提交 ----------------
    async 'preview-limit-change'(record, payload) {
      const { text, limit } = assertPayload(payload, ['text', 'limit']);
      if (text !== REVISION_TEXT || limit !== REVISION_LIMIT) {
        throw demoError('DEMO_PAYLOAD_INVALID', `固定示例只支持“${REVISION_TEXT}”这一条修订`, { httpStatus: 400 });
      }
      const view = readView(record);
      if (view.approval?.current !== true || view.run?.current !== true) {
        throw demoError('DEMO_STAGE_BLOCKED', '先审阅、批准并正式运行当前版本，再看修改影响', { httpStatus: 409 });
      }
      const currentLimit = deriveLimitFromModel(view.model);
      if (currentLimit !== INITIAL_LIMIT) {
        throw demoError('DEMO_STAGE_BLOCKED', `当前上限是 ${currentLimit}，不是固定示例的起点 ${INITIAL_LIMIT}`, { httpStatus: 409 });
      }
      if (record.revision?.appliedAt) throw demoError('DEMO_STAGE_BLOCKED', '修订已经应用', { httpStatus: 409 });
      const identity = identityOf(record, view);
      const base = {
        revision: view.revision,
        specHash: identity?.specHash ?? null,
        sourceSetHash: identity?.sourceSetHash ?? null,
      };
      const summary = revisionSummary({ fromLimit: currentLimit, toLimit: limit });
      const expectations = readExpectations();
      const affectedCaseIds = [...(expectations.coverage?.B03 ?? []), ...(expectations.coverage?.B08 ?? [])];
      const previewId = `preview_${sha256(stable({ base, text, limit })).slice(0, 20)}`;
      const nowIso = now();
      record.changePreview = {
        schema: PREVIEW_SCHEMA,
        previewId,
        base,
        text,
        fromLimit: currentLimit,
        toLimit: limit,
        affectedExamples: [
          ...summary.affectedScenarios.map((id) => ({ id, kind: 'scenario', label: '上限边界场景' })),
          ...affectedCaseIds.map((id) => ({ id, kind: 'expectation', label: id })),
        ],
        invalidates: ['approval', 'run', 'prototype', 'implementation'],
        status: 'draft',
        createdAt: nowIso,
        updatedAt: nowIso,
        formalSideEffects: 'none',
        note: '预览只写在本演示会话的 sidecar 里：正式来源、规则、批准、运行与交付身份都没有改变。',
      };
      return {
        note: `已生成预览：上限 ${currentLimit} → ${limit}，取消不会改变任何正式事实。`,
        details: { previewId, invalidates: record.changePreview.invalidates },
      };
    },

    async 'discard-change-preview'(record, payload) {
      const { previewId } = assertPayload(payload, ['previewId']);
      const preview = record.changePreview;
      if (!preview) throw demoError('DEMO_STAGE_BLOCKED', '当前没有修改预览', { httpStatus: 409 });
      if (previewId !== preview.previewId) throw demoError('DEMO_STALE_PREVIEW', '这不是当前预览，请刷新后重试', { httpStatus: 409 });
      record.changePreviewHistory = [...(record.changePreviewHistory ?? []).slice(-19), { ...preview, status: 'discarded', discardedAt: now() }];
      record.changePreview = null;
      return { note: '已取消预览：正式来源、规则、批准、运行与交付身份都保持原样。' };
    },

    async 'commit-limit-change'(record, payload, ctx) {
      const { previewId, resumeOf } = assertPayload(payload, ['previewId', 'resumeOf']);
      const preview = record.changePreview;
      if (!preview) throw demoError('DEMO_STAGE_BLOCKED', '当前没有可提交的修改预览', { httpStatus: 409 });
      if (previewId !== preview.previewId) throw demoError('DEMO_STALE_PREVIEW', '这不是当前预览，请刷新后重试', { httpStatus: 409 });
      if (preview.status === 'committed') throw demoError('DEMO_STAGE_BLOCKED', '这条修改已经提交', { httpStatus: 409 });
      const operation = ctx?.operation ?? null;

      // ---- 恢复路径：唯一入口 resumeOf，必须能证明“当前头 = 最近已证实阶段之后” ----
      let completed = [];
      let failedOperation = null;
      if (resumeOf) {
        failedOperation = record.operations?.[resumeOf] ?? null;
        if (!failedOperation) throw demoError('DEMO_OPERATION_UNKNOWN', '找不到要恢复的那个操作', { httpStatus: 404 });
        if (failedOperation.action !== 'commit-limit-change') throw demoError('DEMO_OPERATION_INVALID', '只能恢复上限修改的提交操作', { httpStatus: 400 });
        if (failedOperation.request?.payload?.previewId !== previewId) throw demoError('DEMO_STALE_PREVIEW', '要恢复的操作属于另一条预览', { httpStatus: 409 });
        if (!['failed', 'interrupted', 'partial'].includes(failedOperation.status)) {
          throw demoError('DEMO_STAGE_BLOCKED', '只有失败或中断的操作可以恢复', { httpStatus: 409 });
        }
        if (failedOperation.resumedBy) throw demoError('DEMO_OPERATION_CONFLICT', '这个操作已经被恢复过，不能再恢复一次', { httpStatus: 409 });
        completed = Array.isArray(failedOperation.receipts) ? failedOperation.receipts.slice() : [];
        // 写成功但收据没保存的窗口：只从正式事实里“唯一匹配”地补收据，猜不出来就停。
        for (const phase of COMMIT_PHASES) {
          if (phase === 'obligations') break;
          if (completed.some((receipt) => receipt.phase === phase)) continue;
          const intent = (failedOperation.intent ?? []).find((entry) => entry.phase === phase);
          if (!intent) break;
          const recognized = recognizePhase(record, preview, phase, intent);
          if (!recognized) break;
          completed.push({ phase, before: intent.before, after: recognized.head, at: now(), reconstructed: true, evidence: recognized.evidence });
        }
        const head = headOf(record);
        const lastCompleted = completed.at(-1) ?? null;
        const nextPhase = COMMIT_PHASES.find((phase) => phase !== 'obligations' && !completed.some((receipt) => receipt.phase === phase)) ?? 'obligations';
        const nextIntent = (failedOperation.intent ?? []).find((entry) => entry.phase === nextPhase) ?? null;
        const consistent = lastCompleted
          ? (sameHead(head, lastCompleted.after) || (nextIntent && sameHead(head, nextIntent.before)))
          : sameHead(head, preview.base);
        if (!consistent) {
          throw demoError(
            'DEMO_RESUME_AMBIGUOUS',
            '当前正式事实和已证实的阶段对不上：可能有其他写入。来源与历史都保留，请人工核对后再决定；系统不会自动重放。',
            { httpStatus: 409, details: { completedPhases: completed.map((receipt) => receipt.phase), head } },
          );
        }
        markOperation(record, failedOperation, { resumedBy: operation?.operationId ?? null });
        markOperation(record, operation, { resumeOf, completedPhases: completed.map((receipt) => receipt.phase), receipts: completed });
      } else {
        const head = headOf(record);
        if (!sameHead(head, preview.base)) {
          throw demoError('DEMO_STALE_PREVIEW', '预览之后正式事实又变了（例如有了新的来源或运行），请重新预览', { httpStatus: 409 });
        }
        markOperation(record, operation, { receipts: [], completedPhases: [] });
      }

      const save = ctx?.save ?? (() => {});
      const runPhase = async (phase) => {
        if (completed.some((receipt) => receipt.phase === phase)) return;
        const before = headOf(record);
        const sourceCountBefore = (readView(record).model?.sources ?? []).length;
        const intent = {
          phase,
          before,
          at: now(),
          targetPatchHash: sha256(stable(patchBatchesFor(record, preview, phase))),
          sourceTextFingerprint: phase === 'feedback' ? sha256(preview.text) : null,
          // 期望的正式来源数量：用来识别“写成功但收据没保存”时是否还混入了别的写入。
          expectedSourceCount: phase === 'feedback' ? sourceCountBefore + 1 : sourceCountBefore,
        };
        markOperation(record, operation, {
          phase,
          intent: [...(operation?.intent ?? []), intent],
        });
        save();
        await phaseWork(record, preview, phase);
        const after = headOf(record);
        const receipt = { phase, before, after, at: now(), targetPatchHash: intent.targetPatchHash };
        // 故障注入点：写成功、收据尚未保存 —— 恢复必须从正式事实重新定位。
        if (typeof commitPhaseHook === 'function') await commitPhaseHook({ phase, receipt, operation, record });
        completed = [...completed, receipt];
        markOperation(record, operation, {
          receipts: completed,
          completedPhases: completed.map((entry) => entry.phase),
        });
        save();
      };

      try {
        for (const phase of ['feedback', 'model-patch', 'spec-patch']) await runPhase(phase);
        await runPhase('obligations');
      } catch (error) {
        const done = completed.map((receipt) => receipt.phase);
        const partial = done.length > 0;
        record.changePreview = {
          ...preview,
          status: partial ? 'partial' : 'draft',
          updatedAt: now(),
          lastError: { code: error?.code ?? 'DEMO_COMMIT_FAILED', message: String(error?.message ?? error) },
        };
        const wrapped = demoError(
          partial ? 'DEMO_COMMIT_PARTIAL' : 'DEMO_COMMIT_FAILED',
          partial
            ? `提交只完成了部分阶段（已完成：${done.join('、')}）。已保存的来源和已改的规则都保留；请核对后从失败阶段继续，不要假装全部回滚。`
            : `提交没有生效（${String(error?.message ?? error)}）。正式事实未变，可以重试或先取消预览。`,
          { httpStatus: 409, details: { completedPhases: done }, cause: error },
        );
        wrapped.completedPhases = done;
        wrapped.partial = partial;
        throw wrapped;
      }

      // 全部阶段完成：记录修订收据，并明确“旧批准失效、需要人工重新审阅”。
      const after = readView(record);
      const plan = revisionPlan({
        fromLimit: preview.fromLimit,
        toLimit: preview.toLimit,
        feedbackSourceId: feedbackSourceIdOf(record, preview) ?? 'source.initial',
        scenarioHashes: {},
      });
      record.revision = {
        appliedAt: now(),
        fromLimit: preview.fromLimit,
        toLimit: preview.toLimit,
        summary: revisionSummary({ fromLimit: preview.fromLimit, toLimit: preview.toLimit }).sentence,
        affectedScenarios: [...new Set([
          ...(after.changeReceipt?.affectedScenarioIds ?? []),
          ...(plan.changed?.scenarios ?? []),
        ])],
        affectedRules: [
          ...(plan.changed?.goals ?? []),
          ...(plan.changed?.acceptance ?? []),
          ...(plan.changed?.actions ?? []),
        ],
        unchangedRules: revisionSummary({ fromLimit: preview.fromLimit, toLimit: preview.toLimit }).unchangedRules,
        receipt: {
          valid: after.changeReceipt?.valid ?? null,
          affectedScenarioIds: after.changeReceipt?.affectedScenarioIds ?? [],
          reviewDebtIds: after.changeReceipt?.reviewDebtIds ?? [],
          reviewChanges: (after.changeReceipt?.reviewChanges ?? []).map((item) => item.kind ?? null),
          phases: completed.map((entry) => entry.phase),
          previewId: preview.previewId,
        },
      };
      record.changePreview = {
        ...preview,
        status: 'committed',
        updatedAt: now(),
        committedAt: now(),
        completedPhases: completed.map((entry) => entry.phase),
      };
      return {
        note: '已按阶段提交上限修改：正式来源已保存、规则与边界期望已改。旧批准已失效；下一步必须由你人工审阅期望变更、重新校验、批准并运行。',
        details: { previewId, completedPhases: completed.map((entry) => entry.phase), priorApprovalStale: true },
      };
    },

    async approve(record, payload) {
      const view = readView(record);
      if (!view.composition || view.composition.validation?.publishable !== true) {
        throw demoError('DEMO_STAGE_BLOCKED', '先校验当前候选', { httpStatus: 409 });
      }
      if (view.approval?.current === true) throw demoError('DEMO_STAGE_BLOCKED', '当前版本已经批准', { httpStatus: 409 });
      const { reviewText, confirmCoverage, confirmObligations } = assertPayload(payload, ['reviewText', 'confirmCoverage', 'confirmObligations']);
      if (typeof reviewText !== 'string' || !reviewText.trim()) throw demoError('DEMO_REVIEW_REQUIRED', '需要本次演示审阅说明', { httpStatus: 400 });
      if (confirmCoverage !== true || confirmObligations !== true) {
        throw demoError('DEMO_REVIEW_REQUIRED', '需要演示者在当前可见摘要上确认来源覆盖与义务复核', { httpStatus: 400 });
      }
      const objects = collectRequirementObjects(view.model);
      const coverage = (view.model.sources ?? []).map((source) => {
        const objectIds = objects.filter((object) => object.sourceRefs?.includes(source.id)).map((object) => object.id);
        if (!objectIds.length) throw demoError('DEMO_COVERAGE_INCOMPLETE', `来源 ${source.id} 没有任何对象引用，不能批准`, { httpStatus: 409 });
        return { sourceId: source.id, objectIds, rationale: `${reviewText.trim()}（演示身份审阅；覆盖来源 ${source.id}）` };
      });
      const evaluation = view.sourceObligationEvaluation;
      if (!evaluation) throw demoError('DEMO_COMPOSITION_REQUIRED', '缺少来源义务台账，先重新载入解析', { httpStatus: 409 });
      const obligationReview = {
        ledgerHash: evaluation.ledgerHash,
        sourceSetHash: evaluation.sourceSetHash,
        modelHash: evaluation.modelHash,
        reviewText: `${reviewText.trim()}（演示审阅：逐条复核来源义务）`,
      };
      await perform(record, 'approve', { reviewText: reviewText.trim(), coverage, obligationReview });
      return { note: '已记录演示者的批准决定；批准依据绑定当前规格与来源摘要。' };
    },

    async 'run-verification'(record) {
      const view = readView(record);
      if (view.approval?.current !== true) throw demoError('DEMO_STAGE_BLOCKED', '先批准当前版本', { httpStatus: 409 });
      const next = await perform(record, 'run');
      if (next.run?.report?.passed !== true) {
        return { note: `正式运行完成但没有全部通过：${(next.run?.report?.failures ?? []).length} 条断言失败。` };
      }
      return { note: `正式运行通过：${(next.run?.report?.scenarios ?? []).length} 个场景、${(next.run?.report?.assertions ?? []).length} 条断言。` };
    },

    async build(record) {
      const dir = projectDirOf(record);
      const view = readView(record);
      const development = developmentFacts(record, view);
      if (!development.adopted) throw demoError('DEMO_NOT_ADOPTED', '先导出并采纳当前规格包', { httpStatus: 409 });
      if (!development.adoptedSameSpec) throw demoError('DEMO_STALE_DEVELOPMENT', '已采纳的规格包不是当前版本，请重新采纳', { httpStatus: 409 });
      if (development.implementation.built) throw demoError('DEMO_STAGE_BLOCKED', '独立程序已经生成；重复构建不是新的交付证据', { httpStatus: 409 });
      const developmentInput = readJson(path.join(dir, 'development', 'development-input.json'), null);
      if (!developmentInput) throw demoError('DEMO_DEVELOPMENT_INPUT_MISSING', '缺少开发输入', { httpStatus: 409 });
      const composed = readComposedSpecification(dir).specification;
      const workspaceDir = path.join(dir, 'workspace');
      const materialized = materializeLibraryApp({
        workspaceDir,
        developmentInput,
        specification: composed,
        // 返回地址只允许同源工作台的本次会话路径；不接受任意外部 URL。
        workbenchReturn: `/?demo=1&demoSession=${encodeURIComponent(record.sessionId)}`,
        displayIdentity: { sessionId: record.sessionId, mode: MODE, modeLabel: MODE_LABEL },
      });
      if (materialized.unimplemented.length) {
        throw demoError('DEMO_UNSUPPORTED_SPEC', `有 ${materialized.unimplemented.length} 个声明入口没有模板实现`, {
          httpStatus: 409,
          details: materialized.unimplemented,
        });
      }
      let planNote = null;
      if (createToolRunner) {
        const runner = createRunner(record);
        const result = await runner.execute('write_plan', {});
        planNote = result?.summary ?? null;
      }
      record.build = {
        builtAt: now(),
        buildKey: materialized.buildKey,
        implementationMode: materialized.implementationMode,
        files: materialized.files,
        config: materialized.config,
      };
      return {
        note: `已物化模板业务程序（${materialized.files.length} 个文件）${planNote ? `；${planNote}` : ''}。`,
        details: { buildKey: materialized.buildKey, maxActiveLoans: materialized.config.maxActiveLoans },
      };
    },

    async 'check-and-publish'(record, payload, ctx) {
      const view = readView(record);
      const development = developmentFacts(record, view);
      if (!development.implementation.built) throw demoError('DEMO_STAGE_BLOCKED', '先生成独立程序', { httpStatus: 409 });
      if (!createToolRunner) throw demoError('DEMO_RUNTIME_NOT_WIRED', '演示服务没有接入真实工具运行器', { httpStatus: 503 });
      const runner = createRunner(record);
      ctx?.phase?.('hard-checks');
      const checks = await runner.execute('run_rdl_hard_checks', {});
      if (checks?.ok !== true) {
        throw demoError('DEMO_CHECKS_FAILED', `硬检查没有通过：${checks?.summary ?? '存在失败检查项'}`, {
          httpStatus: 409,
          details: checks?.data ?? null,
        });
      }
      if (!publishPreview) throw demoError('DEMO_RUNTIME_NOT_WIRED', '演示服务没有接入正式发布运行器', { httpStatus: 503 });
      const runId = ensureRun(record).id;
      const publishIdentity = {
        specHash: development.implementation.specHash ?? null,
        buildKey: development.implementation.buildKey ?? null,
      };
      ctx?.phase?.('publish');
      const published = await publishPreview({
        projectId: record.projectId,
        runId,
        onSnapshot: async (snapshot) => {
          // 快照落盘后、浏览器检查前就把发布收据写下来：崩溃窗口里也知道发布到了哪个 revision。
          record.publish = {
            publishedAt: now(),
            revision: snapshot?.revision ?? null,
            buildHash: snapshot?.buildHash ?? null,
            ...publishIdentity,
            snapshotRecorded: true,
          };
          ctx?.save?.();
        },
      });
      if (published?.ok !== true) {
        const failedIds = (published?.failedChecks ?? []).map((item) => (typeof item === 'string' ? item : item?.id ?? '?'));
        throw demoError('DEMO_PUBLISH_FAILED', `发布硬检查没有全部通过：${failedIds.join(', ') || '未知'}`, {
          httpStatus: 409,
          details: published ?? null,
        });
      }
      ctx?.phase?.('post-checks');
      // 发布之后再跑一次生成物检查：把交付证据绑定到刚发布的不可变 revision。
      const postChecks = await runner.execute('run_rdl_hard_checks', {});
      if (postChecks?.ok !== true) {
        throw demoError('DEMO_CHECKS_FAILED', `发布后的生成物检查没有通过：${postChecks?.summary ?? '存在失败检查项'}`, {
          httpStatus: 409,
          details: postChecks?.data ?? null,
        });
      }
      record.publish = {
        publishedAt: now(),
        revision: published.revision ?? null,
        buildHash: published.buildHash ?? null,
        // 发布时固定当次的规格与构建身份：恢复与“旧包不能当当前”的判断都靠它。
        ...publishIdentity,
      };
      return {
        note: `已检查并发布到不可变 revision ${published.revision}。`,
        details: { revision: published.revision, buildHash: published.buildHash },
      };
    },
  };


  function ensureRun(record) {
    const project = store.readProject(record.projectId);
    if (!project) throw demoError('DEMO_PROJECT_MISSING', '演示项目已不存在', { httpStatus: 410 });
    if (record.runId) {
      const existing = store.readRun(record.projectId, record.runId);
      if (existing) return existing;
    }
    const run = store.createRun(record.projectId, { prompt: 'rdl demo session', model: 'offline-demo' });
    events.append(record.projectId, run.id, 'run_started', { prompt: run.prompt, model: run.model, mode: MODE });
    record.runId = run.id;
    return run;
  }
  function createRunner(record) {
    if (!createToolRunner) throw demoError('DEMO_RUNTIME_NOT_WIRED', '演示服务没有接入真实工具运行器', { httpStatus: 503 });
    const run = ensureRun(record);
    const runner = createToolRunner({ projectId: record.projectId, runId: run.id });
    if (!runner || typeof runner.execute !== 'function') throw demoError('DEMO_RUNTIME_NOT_WIRED', '工具运行器不可用', { httpStatus: 503 });
    return runner;
  }

  // ---------- 公开接口 ----------
  async function createSession({ checkpoint = 'source' } = {}) {
    if (closed) throw demoError('DEMO_CLOSED', '演示控制器已关闭', { httpStatus: 503 });
    if (checkpoint !== 'source') {
      throw demoError('DEMO_CHECKPOINT_UNSUPPORTED', '当前只支持从来源阶段开始；预备检查点尚未实现', { httpStatus: 400 });
    }
    const project = store.createProject({ title: '图书馆演示 · 离线示例' });
    const run = store.createRun(project.id, { prompt: 'rdl demo session', model: 'offline-demo' });
    const sessionId = `demo_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const data = readSessions();
    const seed = readSeed();
    const record = {
      sessionId,
      projectId: project.id,
      runId: run.id,
      mode: MODE,
      provenance: {
        sourceAuthority: 'synthetic_demo',
        interpretationMode: 'fixture_replay',
        implementationMode: 'template_demo',
        customerAcceptance: false,
        modelExecuted: false,
        offline: true,
        note: '离线示例：不读取生产 .env、不装载 provider、不发送模型或外部资源请求。',
      },
      checkpoint: { name: 'source', precompletedActions: [] },
      actorKey: seed.defaultActorKey,
      prototype: {
        world: clone(seed.world),
        rows: {
          books: (seed.world['library.books'] ?? []).map((book) => ({ id: book.id, title: book.title, author: book.author, availability: book.availability })),
          myLoans: [],
          allLoans: [],
        },
        overdue: {},
        steps: 0,
        traceId: null,
        traceRevision: null,
        observations: [],
        lastObservation: null,
      },
      operations: {},
      proposal: null,
      revision: null,
      lastOperation: null,
      history: [],
      createdAt: now(),
      updatedAt: now(),
    };
    data.sessions[sessionId] = record;
    writeSessions(data);
    events.append(project.id, run.id, 'demo_session_created', { sessionId, checkpoint, mode: MODE });
    return buildSessionView(record);
  }

  async function readSession(sessionId) {
    const { record } = loadRecord(sessionId);
    return buildSessionView(record);
  }

  /** 历史会话列表：只读本演示目录 sidecar，不扫描真实项目。 */
  async function listSessions() {
    const data = readSessions();
    const sessions = [];
    for (const record of Object.values(data.sessions ?? {})) {
      let journeyTask = null;
      let operationStatus = null;
      let revision = null;
      let limit = null;
      let approvalCurrent = null;
      try {
        const view = buildSessionView(record);
        journeyTask = view.journey?.activeTask ?? null;
        revision = view.revision ?? null;
        limit = view.requirements?.limit ?? null;
        approvalCurrent = view.facts?.approvalCurrent ?? null;
        operationStatus = view.operation?.status ?? null;
      } catch (error) {
        // 会话存在但项目已缺失：仍然列出来，让用户能看到并选择历史，而不是静默消失。
        operationStatus = 'unavailable';
      }
      sessions.push({
        sessionId: record.sessionId,
        title: record.title ?? '图书馆试用',
        createdAt: record.createdAt ?? null,
        updatedAt: record.updatedAt ?? null,
        journeyTask,
        operationStatus,
        revision,
        limit,
        approvalCurrent,
        pendingOperationId: record.lastOperationId ?? null,
      });
    }
    sessions.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
    return { schema: 'aisep-rdl-demo-session-list/1', sessions: sessions.slice(0, 50) };
  }

  /** 按 ID 读取已保存的操作；找不到返回 404，让页面先判断结果再决定是否重发。 */
  async function readOperation(sessionId, operationId) {
    if (typeof operationId !== 'string' || !/^[A-Za-z0-9._:-]{4,120}$/.test(operationId)) {
      throw demoError('DEMO_OPERATION_INVALID', 'operationId 不合法', { httpStatus: 400 });
    }
    const { record } = loadRecord(sessionId);
    const operation = record.operations?.[operationId] ?? null;
    if (!operation) throw demoError('DEMO_OPERATION_UNKNOWN', '找不到这个操作记录', { httpStatus: 404 });
    return {
      schema: 'aisep-rdl-demo-operation-view/1',
      sessionId,
      operation,
      sessionRevision: (() => {
        try { return readView(record).revision; } catch { return null; }
      })(),
    };
  }

  async function act(sessionId, request = {}) {
    if (closed) throw demoError('DEMO_CLOSED', '演示控制器已关闭', { httpStatus: 503 });
    const { operationId, action } = request;
    if (typeof operationId !== 'string' || !/^[A-Za-z0-9._:-]{4,120}$/.test(operationId)) {
      throw demoError('DEMO_OPERATION_INVALID', 'operationId 缺失或不合法', { httpStatus: 400 });
    }
    assertAction(action);
    const payload = assertPayload(request.payload, payloadKeysFor(action));
    const fingerprint = sha256(stable({ action, payload }));
    return withLock(sessionId, async () => {
      const { data, record } = loadRecord(sessionId);
      const existing = record.operations?.[operationId];
      if (existing) {
        if (existing.action !== action || existing.fingerprint !== fingerprint) {
          throw demoError('DEMO_OPERATION_CONFLICT', '同一个 operationId 已经用于不同内容', { httpStatus: 409 });
        }
        if (existing.status === 'running') {
          // same-id running：返回原操作，让页面继续等待/读取阶段，不重复执行。
          return buildSessionView(record, { operation: existing });
        }
        if (existing.status === 'failed' || existing.status === 'partial' || existing.status === 'interrupted') {
          throw demoError(existing.error?.code ?? 'DEMO_OPERATION_FAILED', existing.error?.message ?? '该操作此前没有正常结束', {
            httpStatus: 409,
            details: { completedPhases: existing.completedPhases ?? [] },
          });
        }
        // same-id done：复用结果，不再执行写动作。
        return {
          ...buildSessionView(record, { operation: existing }),
          reused: true,
          result: existing.result ?? { note: '同一操作已经完成，本次复用原结果。', details: null },
        };
      }
      const view = readView(record);
      if (request.expectedRevision !== undefined && request.expectedRevision !== view.revision) {
        throw demoError('DEMO_STALE_REVISION', `页面上的版本 ${request.expectedRevision} 不是当前版本 ${view.revision}，请刷新`, { httpStatus: 409 });
      }
      if (request.expectedIdentity) {
        const identity = identityOf(record, view);
        const expected = request.expectedIdentity;
        if (!identity || (expected.specHash && expected.specHash !== identity.specHash) || (expected.sourceSetHash && expected.sourceSetHash !== identity.sourceSetHash)) {
          throw demoError('DEMO_STALE_IDENTITY', '页面上的规格身份已经过期，请刷新', { httpStatus: 409 });
        }
      }
      const startedAt = now();
      const operation = newOperation({
        operationId,
        sessionId,
        action,
        task: taskForAction(action),
        request: {
          action,
          payload,
          expectedRevision: request.expectedRevision ?? null,
          expectedIdentity: request.expectedIdentity
            ? { specHash: request.expectedIdentity.specHash ?? null, sourceSetHash: request.expectedIdentity.sourceSetHash ?? null }
            : null,
        },
        resumeOf: typeof payload.resumeOf === 'string' ? payload.resumeOf : null,
      });
      operation.fingerprint = fingerprint;
      operation.revision = view.revision;
      operation.at = startedAt;
      // 长操作在 handler 开始前就落盘 running：GET 会话能读到真实阶段。
      markOperation(record, operation, {});
      saveRecord(data, record);
      const ctx = {
        operation,
        save: () => saveRecord(data, record),
        phase: (phase) => {
          markOperation(record, operation, { phase });
          saveRecord(data, record);
        },
      };
      try {
        const outcome = await handlers[action](record, payload, ctx);
        operation.fingerprint = fingerprint;
        operation.revision = view.revision;
        finishOperation(record, operation, {
          status: 'done',
          result: { note: outcome?.note ?? '', details: outcome?.details ?? null },
          revision: readView(record).revision,
        });
        record.history = [...(record.history ?? []).slice(-49), {
          action,
          at: startedAt,
          revisionBefore: view.revision,
          note: outcome?.note ?? '',
          details: outcome?.details ?? null,
        }];
        saveRecord(data, record);
        const next = buildSessionView(record, { operation });
        return { ...next, result: { note: outcome?.note ?? '', details: outcome?.details ?? null } };
      } catch (error) {
        const code = error.code ?? 'DEMO_ACTION_FAILED';
        const completedPhases = Array.isArray(error.completedPhases) ? error.completedPhases : (operation.completedPhases ?? []);
        const partial = error.partial === true || completedPhases.length > 0;
        finishOperation(record, operation, {
          status: partial ? 'partial' : 'failed',
          result: null,
          error: { code, message: String(error.message ?? error), details: error.details ?? null },
        });
        record.history = [...(record.history ?? []).slice(-49), { action, at: startedAt, revisionBefore: view.revision, note: `失败：${String(error.message ?? error)}`, failed: true }];
        saveRecord(data, record);
        throw Object.assign(error, { httpStatus: error.httpStatus ?? 409, completedPhases });
      }
    });
  }

  function taskForAction(action) {
    switch (action) {
      case 'load-interpretation':
      case 'validate':
        return 'confirm';
      case 'review-expectation':
      case 'approve':
      case 'run-verification':
      case 'preview-limit-change':
      case 'discard-change-preview':
      case 'commit-limit-change':
      case 'propose-limit-change':
      case 'apply-limit-change':
        return 'confirm';
      case 'build':
      case 'check-and-publish':
        return 'delivery';
      default:
        return 'confirm';
    }
  }

  function payloadKeysFor(action) {
    switch (action) {
      case 'review-expectation':
        return ['debtId', 'decision', 'reviewText', 'basisSourceIds'];
      case 'propose-limit-change':
        return ['text', 'limit'];
      case 'apply-limit-change':
        return ['proposalId'];
      case 'preview-limit-change':
        return ['text', 'limit'];
      case 'discard-change-preview':
        return ['previewId'];
      case 'commit-limit-change':
        return ['previewId', 'resumeOf'];
      case 'approve':
        return ['reviewText', 'confirmCoverage', 'confirmObligations'];
      default:
        return [];
    }
  }

  async function observe(sessionId, request = {}) {
    if (closed) throw demoError('DEMO_CLOSED', '演示控制器已关闭', { httpStatus: 503 });
    const { operationId, kind } = request;
    if (typeof operationId !== 'string' || !/^[A-Za-z0-9._:-]{4,120}$/.test(operationId)) {
      throw demoError('DEMO_OPERATION_INVALID', 'operationId 缺失或不合法', { httpStatus: 400 });
    }
    if (!OBSERVE_KINDS.includes(kind)) throw demoError('DEMO_ACTION_UNKNOWN', `未知演示输入类型：${String(kind)}`, { httpStatus: 400 });
    const payload = assertPayload(request.payload, ['actorKey', 'actionId', 'queryId', 'bookId', 'recordId', 'value', 'keyword', 'borrowerId', 'world', 'actorRoles', 'roles']);
    if (payload.world !== undefined || payload.actorRoles !== undefined || payload.roles !== undefined) {
      throw demoError('DEMO_INPUT_FORBIDDEN', '演示输入不接受客户端提交的 world、roles 或 actorRoles', { httpStatus: 400 });
    }
    const fingerprint = sha256(stable({ kind, payload }));
    return withLock(sessionId, async () => {
      const { data, record } = loadRecord(sessionId);
      const existing = record.operations?.[operationId];
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw demoError('DEMO_OPERATION_CONFLICT', '同一个 operationId 已经用于不同内容', { httpStatus: 409 });
        return buildSessionView(record, { operation: { operationId, action: kind, status: 'done', error: null } });
      }
      const view = readView(record);
      if (request.expectedRevision !== undefined && request.expectedRevision !== view.revision) {
        throw demoError('DEMO_STALE_REVISION', '页面上的版本已经过期，请刷新', { httpStatus: 409 });
      }
      const seed = readSeed();
      const who = seed.actors.find((item) => item.key === (record.actorKey ?? seed.defaultActorKey)) ?? seed.actors[0];
      if (kind === 'select-actor') {
        const actorKey = payload.actorKey;
        const target = seed.actors.find((item) => item.key === actorKey);
        if (!target) throw demoError('DEMO_ACTOR_MISMATCH', '只能选择演示数据里的身份', { httpStatus: 400 });
        record.actorKey = target.key;
        recordSimpleOperation(record, operationId, { kind, fingerprint, revision: view.revision });
        record.history = [...(record.history ?? []).slice(-49), { action: `select-actor:${target.key}`, at: now(), revisionBefore: view.revision, note: `切换为${target.label}` }];
        saveRecord(data, record);
        return { ...buildSessionView(record, { operation: { operationId, action: kind, status: 'done', error: null } }), result: { note: `已切换为${target.label}` } };
      }
      if (kind === 'command') {
        const actionId = payload.actionId;
        if (typeof actionId !== 'string' || !actionId) throw demoError('DEMO_PAYLOAD_INVALID', 'command 需要 actionId', { httpStatus: 400 });
        const action = (view.model?.actions ?? []).find((item) => item.id === actionId);
        if (!action) throw demoError('DEMO_ACTION_UNKNOWN', `规格里没有命令 ${actionId}`, { httpStatus: 400 });
        if (payload.borrowerId !== undefined && payload.borrowerId !== who.actorId) {
          throw demoError('DEMO_ACTOR_MISMATCH', '借阅人由演示身份绑定，不能替其他读者操作', { httpStatus: 409 });
        }
        const input = {};
        if (actionId === 'library.borrow' || actionId === 'library.return') {
          if (typeof payload.bookId !== 'string' || !payload.bookId) throw demoError('DEMO_PAYLOAD_INVALID', '需要 bookId', { httpStatus: 400 });
          if (!(view.model?.entities ?? []).some((entity) => (entity.fields ?? []).some((field) => field.id === 'library.books'))) {
            throw demoError('DEMO_UNSUPPORTED_SPEC', '当前规格没有书目集合', { httpStatus: 409 });
          }
          input[`input.library.${actionId === 'library.borrow' ? 'borrow' : 'return'}.bookId`] = payload.bookId;
          input[`input.library.${actionId === 'library.borrow' ? 'borrow' : 'return'}.borrowerId`] = who.actorId;
        } else if (actionId === 'library.set-simulated-current-day') {
          if (!Number.isSafeInteger(payload.value)) throw demoError('DEMO_PAYLOAD_INVALID', '模拟当前天必须是整数', { httpStatus: 400 });
          input['input.library.clock.value'] = payload.value;
        } else {
          throw demoError('DEMO_ACTION_UNKNOWN', `演示输入适配器不支持命令 ${actionId}`, { httpStatus: 400 });
        }
        const revision = view.revision;
        const identity = view.specification?.identity ?? null;
        const world = record.prototype?.world ?? clone(seed.world);
        const observationView = await perform(record, 'explore', {
          entityId: action.entityId ?? 'entity.loan',
          state: world,
          actionId,
          actorRoles: who.roles,
          input,
        });
        const observation = observationView.result?.observation;
        if (!observation) throw demoError('DEMO_OBSERVATION_MISSING', '正式服务没有返回执行观察', { httpStatus: 500 });
        if (observation.status !== 'blocked' && observation.state) record.prototype.world = observation.state;
        record.prototype.steps = (record.prototype.steps ?? 0) + 1;
        record.prototype.lastObservation = {
          kind: 'command',
          actionId,
          status: observation.status,
          reasonCodes: observation.reasonCodes ?? [],
          notices: observation.notices ?? [],
          at: now(),
          actorKey: who.key,
        };
        await saveTrace(record, (trace) => appendCommandStep(trace, { actionId, actorId: who.actorId, actorRoles: who.roles, input, observation }), { kind: 'command', actorId: who.actorId, actorRoles: who.roles, identity, revision });
        refreshPrototypeRows(record, readComposedSpecification(projectDirOf(record)).specification, view.specification?.identity ?? null);
        recordObservation(record, {
          kind: 'command', actionId, status: observation.status ?? null,
          actorKey: who.key, revision, specHash: identity?.specHash ?? null,
        });
        recordSimpleOperation(record, operationId, { kind, fingerprint, revision });
        record.history = [...(record.history ?? []).slice(-49), {
          action: `command:${actionId}`,
          at: now(),
          revisionBefore: revision,
          note: `${observation.status === 'allowed' ? '允许' : observation.status === 'denied' ? '拒绝' : '被阻止'}${(observation.notices ?? []).length ? `：${(observation.notices ?? []).join(' ')}` : ''}`,
        }];
        saveRecord(data, record);
        return {
          ...buildSessionView(record, { operation: { operationId, action: kind, status: 'done', error: null } }),
          result: { observation: { status: observation.status, reasonCodes: observation.reasonCodes ?? [], notices: observation.notices ?? [] } },
        };
      }
      // query
      const queryId = payload.queryId;
      const query = (view.queryModule?.queries ?? []).find((item) => item.id === queryId) ?? null;
      const queryIds = new Set((view.queries ?? []).map((item) => item.id ?? item));
      if (!query && !queryIds.has(queryId)) throw demoError('DEMO_ACTION_UNKNOWN', `规格里没有查询 ${String(queryId)}`, { httpStatus: 400 });
      const input = {};
      if (queryId === 'query.library.search') {
        input['input.library.search.keyword'] = typeof payload.keyword === 'string' ? payload.keyword : '';
      } else if (queryId === 'query.library.overdue') {
        if (typeof payload.recordId !== 'string' || !payload.recordId) throw demoError('DEMO_PAYLOAD_INVALID', '逾期查询需要 recordId', { httpStatus: 400 });
        input['input.library.overdue.recordId'] = payload.recordId;
      }
      const revision = view.revision;
      const identity = view.specification?.identity ?? null;
      const world = record.prototype?.world ?? clone(seed.world);
      const observationView = await perform(record, 'explore-query', {
        queryId,
        world,
        actorRoles: who.roles,
        actorId: who.actorId,
        input,
      });
      const observation = observationView.result?.observation;
      if (!observation) throw demoError('DEMO_OBSERVATION_MISSING', '正式服务没有返回查询观察', { httpStatus: 500 });
      await saveTrace(record, (trace) => appendQueryStep(trace, { queryId, actorId: who.actorId, actorRoles: who.roles, input, observation }), { kind: 'query', actorId: who.actorId, actorRoles: who.roles, identity, revision });
      record.prototype.lastObservation = {
        kind: 'query',
        queryId,
        status: observation.status,
        rows: observation.rows ?? [],
        reasonCodes: observation.reasonCodes ?? [],
        at: now(),
        actorKey: who.key,
      };
      refreshPrototypeRows(record, readComposedSpecification(projectDirOf(record)).specification, view.specification?.identity ?? null);
      recordObservation(record, {
        kind: 'query', queryId, status: observation.status ?? null,
        actorKey: who.key, revision, specHash: identity?.specHash ?? null,
      });
      recordSimpleOperation(record, operationId, { kind, fingerprint, revision });
      record.history = [...(record.history ?? []).slice(-49), {
        action: `query:${queryId}`,
        at: now(),
        revisionBefore: revision,
        note: `${observation.status === 'allowed' ? '允许' : '拒绝'} ${(observation.rows ?? []).length} 行`,
      }];
      saveRecord(data, record);
      return {
        ...buildSessionView(record, { operation: { operationId, action: kind, status: 'done', error: null } }),
        result: { observation: { status: observation.status, rows: observation.rows ?? [], reasonCodes: observation.reasonCodes ?? [] } },
      };
    });
  }

  /**
   * 记录一次真实操作观察（只记事实：动作、状态、当时的 revision 与规格身份）。
   * 用途：区分“当前版本已操作”与“旧版本的观察”；不据此推断用户已理解或已确认。
   */
  function recordObservation(record, entry) {
    record.prototype = record.prototype ?? {};
    const list = Array.isArray(record.prototype.observations) ? record.prototype.observations : [];
    list.push({ at: now(), ...entry });
    record.prototype.observations = list.slice(-100);
  }

  function recordSimpleOperation(record, operationId, { kind, fingerprint, revision }) {
    const at = now();
    const operation = {
      schema: OPERATION_SCHEMA,
      operationId,
      sessionId: record.sessionId,
      action: kind,
      task: 'trial',
      status: 'done',
      phase: 'finished',
      completedPhases: [],
      receipts: [],
      intent: [],
      startedAt: at,
      updatedAt: at,
      finishedAt: at,
      resultRevision: revision,
      error: null,
      fingerprint,
      revision,
      at,
      request: null,
      result: null,
      resumeOf: null,
      resumedBy: null,
    };
    record.operations = { ...(record.operations ?? {}), [operationId]: operation };
    record.lastOperationId = operationId;
    return operation;
  }

  /** 每次观察都保存一份真实 actual trace；旧会话/旧规格的 trace 不冒用。 */
  async function saveTrace(record, append, { kind, actorId, actorRoles, identity, revision }) {    const dir = projectDirOf(record);
    if (!identity) throw demoError('DEMO_COMPOSITION_REQUIRED', '还没有组合规格，不能记录轨迹', { httpStatus: 409 });
    const created = createInteractionTrace({
      revision,
      specIdentity: identity,
      mode: 'synthetic',
      initialWorld: record.prototype.world,
      actorId,
      actorRoles,
      createdAt: now(),
    });
    if (!created.valid) throw demoError('DEMO_TRACE_INVALID', `无法建立轨迹：${(created.diagnostics ?? []).map((item) => item.message).join('; ')}`, { httpStatus: 500 });
    const trace = append({ ...created.trace, id: `trace.${record.sessionId}.${Date.now().toString(36)}.${crypto.randomBytes(2).toString('hex')}` });
    try {
      await perform(record, 'save-trace', { trace });
    } catch (error) {
      throw demoError('DEMO_TRACE_SAVE_FAILED', `保存实际轨迹失败：${error.message}`, { httpStatus: 500, cause: error });
    }
    record.prototype.traceId = trace.id;
    record.prototype.traceRevision = revision;
  }

  function refreshPrototypeRows(record, specification = null, specIdentity = null) {
    const seed = readSeed();
    const who = seed.actors.find((item) => item.key === (record.actorKey ?? seed.defaultActorKey)) ?? seed.actors[0];
    const world = record.prototype?.world ?? clone(seed.world);
    const records = world['library.records'] ?? [];
    record.prototype.rows = {
      books: (world['library.books'] ?? []).map((book) => ({ id: book.id, title: book.title, author: book.author, availability: book.availability })),
      myLoans: records.filter((row) => row.borrowerId === who.actorId).map((row) => ({ ...row, title: row.bookTitle })),
      allLoans: records.map((row) => ({ ...row, title: row.bookTitle })),
    };
    // 逾期徽标只用于显示，但判定仍走正式查询（不在这里复制“满 31 天”的规则）。
    record.prototype.overdue = {};
    if (!specification) return;
    for (const row of records) {
      if (row.returned) continue;
      if (row.borrowerId !== who.actorId) continue;
      try {
        const result = executeQuery('query.library.overdue', {
          specification,
          specIdentity,
          world,
          input: { 'input.library.overdue.recordId': row.id },
          actorRoles: [],
          actorId: null,
        });
        const first = (result.rows ?? [])[0];
        if (first) record.prototype.overdue[row.id] = { elapsedDays: first.elapsedDays, overdueReminderVisible: first.overdueReminderVisible === true };
      } catch {
        /* 显示失败不影响业务状态 */
      }
    }
  }

  async function close() {
    if (closed) return { closed: true };
    closed = true;
    try {
      await Promise.all([...locks.values()]);
    } catch {
      /* 等待中的失败不阻断关闭 */
    }
    locks.clear();
    return { closed: true };
  }

  // 只读投影：controller 也暴露“当前会话导出包原字节”的能力，供 UI 下载复用正式 API。
  async function exportPackageBytes(sessionId) {
    const { record } = loadRecord(sessionId);
    const dir = projectDirOf(record);
    const view = readView(record);
    if (view.approval?.current !== true || view.run?.current !== true) {
      throw demoError('DEMO_STAGE_BLOCKED', '先批准并运行当前版本，再导出包', { httpStatus: 409 });
    }
    return exportRequirementsPackageV4(dir);
  }

  return { createSession, readSession, listSessions, readOperation, act, observe, close, exportPackageBytes };
}
