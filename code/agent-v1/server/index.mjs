// server/index.mjs：仅 loopback 的 HTTP + SSE 服务。
// 提供项目/消息/问题/停止/事件/轨迹/需求/版本/源码/编译/预览 API 与静态 UI 托管。
// 零第三方依赖；模型客户端可注入 fake（测试不联网）；不打印/返回 API key。

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EventLog } from './events.mjs';
import { LOOP_VERSION, RunLoop, V2_LOOP_CONFIG } from './loop.mjs';
import {withValidatorSnapshot} from './requirements/identity.mjs';
import {previewApplicationMapping} from './harness/application-scaffold-seeder.mjs';
import {APPLICATION_PROFILE_SCHEMA_V3} from './engine2/application-profile.mjs';
import {canCompileAdoptedApplication} from './harness/task-package.mjs';
import {DEVELOPMENT_PROMPT} from '../ui/shared/development-request.js';
import {DeepSeekHarnessExecutor} from './harness/deepseek-executor.mjs';
import {resolveDeepSeekConfig, publicDeepSeekConfig, createDeepSeekAdapter} from './harness/deepseek-adapter.mjs';
import { WorkspaceService } from './engine2/workspace.mjs';
import { SessionStore } from './engine2/session.mjs';
import { saveProjectDomainCandidate, projectWorkspaceView, performFixtureProjectAction, projectionCoverageView } from './dsl/project/bridge.mjs';
import { runProjectArchitecture, readProjectRun } from './dsl/project/run-service.mjs';
import { readInteraction, readInteractionArchive, performInteractionAction } from './dsl/interaction/service.mjs';
import { readRequirementsModel, performRequirementsAction, requirementsActionContract } from './requirements/service.mjs';
import { listSpaceTemplates, readSpaceView, performSpaceAction } from './requirements/space/service.mjs';
import { readHciWorkbench } from './requirements/space/hci/workbench-service.mjs';
import {practiceEntries} from './knowledge/practices.mjs';
import {installedPracticeEntries} from './requirements/space/hci/installed-practices.mjs';
import { buildNormBaseline } from './requirements/space/hci/norm-baseline.mjs';
import { createTemplateRagIndex, buildRagMaterial } from './requirements/space/hci/rag.mjs';
import {scheduleTaskReview,readTaskReview} from './core/task-review.mjs';
import {scheduleWorkspaceView,checkedWorkspaceView} from './core/workspace-visual.mjs';
import { readRequirementsConversation, postRequirementsConversation, conversationProgress } from './requirements/space/hci/conversation.mjs';
import {
  isOrchestrationRequestId, projectConversationOrchestration, readConversationOrchestration,
  recordConversationOrchestration, recordConversationOrchestrationFailure, withConversationOrchestration,
} from './requirements/space/hci/conversation-orchestration.mjs';
import {createRequirementsWorkflow} from './requirements/space/agents/workflow/coordinator.mjs';
import {readApplicationEnvironmentContract,actApplicationEnvironmentContract} from './requirements/space/hci/application-environment-contract.mjs';
import {isFullcaseProject,needsFullcaseConversation} from './core/case-artifacts.mjs';
import {enrichProjectWorkbenchSources} from './core/workbench-sources.mjs';
import {historicalUnderstanding} from '../ui/studio/trial-guide.js';
import {readBusinessVersion, listBusinessVersions} from './requirements/space/hci/business-versions.mjs';
import { createKernelTrial } from './core/kernel-trial.mjs';
import { readKernelRuns } from './core/kernel-orchestration.mjs';
import { readKernelKnowledge } from './core/kernel-knowledge-library.mjs';
import { readKernelSources } from './core/kernel-source-library.mjs';
import { send as sendKernelPage } from '../../kernel/http.mjs';
import {configureTrialBackend,trialBackend} from './core/rdl-v2/storage.mjs';
import { refreshBusinessEvidence, recheckBusinessEvidence, readPrototypeTrial, readPrototypeDetail, updatePrototypeTrial, checkPrototypeProcess } from './requirements/space/hci/prototype-trials.mjs';
import { readWorkbenchDependencies } from './requirements/space/hci/dependencies.mjs';
import { readHciDslView, readHciDslHead } from './requirements/space/hci/dsl-view.mjs';
import {readDraftTranslations,translateProjectLabels} from './requirements/space/hci/dsl-translations.mjs';
import { suggestConditionalDraftRepair, suggestConditionalRequirementsReview, suggestRequirementsReview } from './requirements/space/hci/review-suggestion.mjs';
import { readReleasedRequirements, readReleasedExpectations, readReleaseReview } from './requirements/space/hci/release-workbench.mjs';
import { readSpaceDevelopmentSource } from './requirements/space/development-handoff.mjs';
import { actDirectReleaseConfirm, suggestProcessReview, actStudioReleaseReview } from './requirements/space/hci/direct-release-compiler.mjs';
import {withRequirementsReleaseReadScope} from './requirements/space/requirements-release.mjs';
import { createRequirementsKnowledgeWorkbench } from './requirements/space/hci/knowledge-workbench.mjs';
import { PROMPT_VERSION as SPACE_DRAFT_PROMPT_VERSION } from './requirements/space/drafting/draft-prompt.mjs';
import { normalizeNarrativeGate } from './requirements/space/drafting/draft-language.mjs';
import { ToolRunner } from './tools.mjs';
import { createRdlDemoController, MODE_LABEL as RDL_DEMO_MODE_LABEL } from './demo/rdl-demo-session.mjs';
import { runDemoRdlChecksAsync } from './demo/rdl-demo-check-worker.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { isRdlProject, buildDevelopmentInput, writeDevelopmentInput } from './engine2/requirements-package-adapter.mjs';
import { verifyRequirementsPackageV4, consumeRequirementsPackageV4 } from './requirements/package-v4.mjs';
import { setProjectRdlMode } from './core/run-service.mjs';
import { verifyRdlDeliveryFreshness, describeFreshnessFailure } from './engine2/rdl-delivery-evidence.mjs';
import {developmentTaskGraphSource} from './engine2/development-task-graph.mjs';
import {createDefaultApplicationEngineeringVerifierRegistry,createApplicationEngineeringVerifierRegistryV3} from './core/application-web-sqlite-engineering-registry.mjs';
import {runHardChecksWithObservedBrowser} from './core/hard-check-browser.mjs';
import { getCurrentRequirementsPins, readRequirementsPackageDownload } from './requirements/package-consumer-service.mjs';
import { readRequirementsPackageFileBytes } from './requirements/package-evidence.mjs';
import { runRequirementCompilation } from './requirements/compiler.mjs';
import { recordChatInteractionAnswer } from './dsl/interaction/chat.mjs';
import { domainCandidateView } from './dsl/engine2-adapter.mjs';
import { recordAdoptionConfirmation, listAdoptionConfirmations } from './core/dsl-adoption-service.mjs';
import { computeRequirementAcceptance, readAcceptanceFile } from './engine2/requirements.mjs';
import {
  analyzeImpact,
  captureModuleHashes,
  normalizeModules,
  readModulesFile,
  repairAcceptanceEvidenceScopes,
  verifyLockedModules,
} from './engine2/modules.mjs';
import { readScopeFile, verifyChangeScope } from './engine2/scope.mjs';
import { verifyEvidenceScope } from './engine2/modules.mjs';
import { projectSteps } from './engine2/steps.mjs';
import { createModelClient, loadEnvFile, modelInfo, resolveModelConfig } from './model.mjs';
import { loadModelProviders, publicProviders, resolveSelection, modelSupportsImages, createModelRouter } from './model-providers.mjs';
import { readModelSettings, upsertProviderSettings, discoverProviderModels } from './model-settings.mjs';
import {
  escapeHtml,
  isValidProjectId,
  isValidRevisionName,
} from './safety.mjs';
import { checkRequirementsGate, mergeGate } from './requirements-gate.mjs';
import { buildUseCasesPrompt, collectModuleAnchors, normalizeUseCases, parseUseCases, useCaseSourceHash, validateUseCases } from './usecases.mjs';
import { planUseCases } from './usecase-planner.mjs';
import { planBusinessUseCases } from './usecase-business-planner.mjs';
import { compileFromInputs } from '../rilc/build.mjs';
import {
  Store,
  jsonText,
  newId,
  nowIso,
  parseRequirementsView,
  readJsonFile,
  writeJsonAtomic,
} from './store.mjs';
import { computeLedger, ledgerView } from './ledger.mjs';
import { buildPipelineManifest } from './core/pipeline.mjs';
import { RequirementsService } from './core/requirements-service.mjs';
import { ReleaseService } from './core/release-service.mjs';
import { RunService } from './core/run-service.mjs';
import {verifyCurrentPublication,previousPublicationRun} from './core/publication-record.mjs';
import {createPublicationRunner} from './core/publication-runner.mjs';
import { buildProjectLifecycle, readCurrentDevelopmentInput } from './core/project-lifecycle.mjs';
import {primeLifecycleReleaseRead} from './core/lifecycle-release-replay.mjs';
import {readBuildInspection} from './core/build-inspection.mjs';
import {createProjectDeploymentService} from './core/project-deployment.mjs';
import {createLocalApplicationService} from './core/local-application.mjs';
import {createApplicationModelRuntime} from './core/application-model-runtime.mjs';
import {createGeneratedApplicationDeliveryService} from './core/generated-application-delivery.mjs';
import { ProjectTitleService } from './core/project-title-service.mjs';
import { PROJECT_TITLE_MAX_LENGTH, compactProjectTitle, projectTitleTooLong } from '../ui/shared/project-title.js';
import {normalizeConversationImages, normalizeImageDescriptions} from './requirements/space/hci/image-evidence.mjs';
import { ProjectBaselineService } from './core/project-baseline-service.mjs';
import { TraceMapService } from './core/trace-map-service.mjs';
import { RequirementsQualityService } from './core/requirements-quality-service.mjs';
import { RequirementMigrationService } from './core/requirement-migration-service.mjs';
import { RequirementsCoverageService } from './core/requirements-coverage-service.mjs';
import { AcceptanceCoverageService } from './core/acceptance-coverage-service.mjs';
import { createKnowledgeWorkbench } from './requirements/knowledge/workbench.mjs';
import { createTemplateMaintenance } from './template-maintenance.mjs';
import { EXPENSE_CHAT_RUN, startsExpenseConversation } from './requirements/knowledge/conversation.mjs';
import { RequirementTemplateService } from './core/requirement-template-service.mjs';
import { resetClarificationForFeedback } from './clarification.mjs';
import { NfrEvidenceService } from './core/nfr-evidence-service.mjs';
import { VerificationConsistencyService } from './core/verification-consistency-service.mjs';
import { RemediationService } from './core/remediation-service.mjs';
import { RequirementsReviewChecklistService } from './core/requirements-review-checklist.mjs';
import { GateService } from './core/gate-service.mjs';
import { ProjectStatusService } from './core/project-status-service.mjs';
import { verifyRuntime as defaultRuntimeVerifier } from './core/runtime-verifier.mjs';
import { GENERAL_PROFILE_ID, isKnownProfileId } from './requirements/space/templates/odoo-profiles.mjs';
import { buildCaseKnowledge } from './requirements/space/hci/conversation-sources.mjs';
import { canonicalHash } from './requirements/identity.mjs';
import { TRIAL_CASES, installTrialContext, readTrialContext } from './requirements/space/hci/trial-context.mjs';
import { readSpaceRecord } from './requirements/space/space-store.mjs';
import { buildCandidates } from './requirements/space/materialize.mjs';
import { workingIdentity } from './requirements/space/hci/governance.mjs';
import { chooseWorkingCandidate } from './requirements/space/hci/projection.mjs';

/** 对外只暴露模拟主体与绑定状态，不返回内部人表之外的任何数据。 */
function publicTrialContext(context) {
  if (!context) return null;
  return {
    schema: context.schema,
    caseId: context.caseId,
    contextHash: context.hash,
    working: context.working,
    candidateId: context.candidateId,
    specificationHash: context.specificationHash,
    personas: context.personas.map(persona => ({personaId: persona.personaId, label: persona.label, roleIds: [...persona.roleIds], simulated: true})),
    gaps: context.gaps ?? [],
    bindings: (context.inputBindings ?? []).map(binding => ({id: binding.id, purpose: binding.purpose, source: binding.source,
      required: binding.required === true, status: binding.status ?? null,
      resolvedInputFields: (binding.resolvedInputFields ?? []).map(field => field.inputFieldId)})),
    installedAt: context.installedAt ?? null,
  };
}

/**
 * 本轮短 prompt 实验的显式 Odoo 案例参考：界面显示业务名称，内部记录 profile / 版本 /
 * manifest hash 与拟采用演示配置。演示配置必须在界面显式记录，不得说成用户原话。
 */
export const ODOO_PROMPT_CASE = Object.freeze({
  caseId: 'odoo-sales-stock-v1',
  profileId: 'profile.sales',
  label: "Odoo Sales and Inventory; single-company, single-warehouse demo configuration",
  deploymentAssumptions: Object.freeze(["Single company", "Single warehouse", "Basic stock products without lots or serial numbers"]),
});

export const SERVER_VERSION = '0.1.0';
export const DEFAULT_PORT = 5185;

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const AGENT_ROOT = path.resolve(SERVER_DIR, '..');

const MAX_BODY_BYTES = 20 * 1024 * 1024;
const MAX_SSE_REPLAY = 5000;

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

class HttpError extends Error {
  constructor(status, message, code = 'error') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function delay(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

function parseProjectId(raw) {
  if (!isValidProjectId(raw)) throw new HttpError(404, "Project not found.", 'not-found');
  return raw;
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

/** Serve exact file bytes with explicit integrity headers (download chain). */
function sendBytes(res, status, bytes, headers = {}, contentType = 'application/octet-stream') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(bytes);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, "Request body is too large.", 'payload-too-large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, "The request body must be a JSON object.", 'invalid-json'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, "The request body is not valid JSON.", 'invalid-json'));
      }
    });
    req.on('error', (err) => reject(new HttpError(400, err.message || "Failed to read the request.", 'bad-request')));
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
      throw new HttpError(400, "Invalid path encoding.", 'bad-path');
    }
    if (decoded === '' || decoded === '.' || decoded === '..') {
      throw new HttpError(400, "Invalid path.", 'bad-path');
    }
    if (decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0')) {
      throw new HttpError(400, "Invalid path.", 'bad-path');
    }
    segments.push(decoded);
  }
  return segments;
}

function buildContinuationPrompt(question, answer) {
  const lines = [
    "(Resume after the service restart using the previous question and user answer below to finish the prototype.)",
    `Original question: ${question.question}`,
  ];
  if (answer.mode === 'option') lines.push(`User selection: ${answer.value === undefined ? '' : answer.value}`);
  else if (answer.mode === 'text') lines.push(`User answer: ${answer.value === undefined ? '' : answer.value}`);
  else if (answer.mode === 'ai_decide') {
    lines.push(answer.interaction
      ? "The user selected \"Let AI decide\". Keep the interaction question pending; exploratory assumptions cannot confirm business policy."
      : "The user selected \"Let AI decide\". Choose a reasonable default and record it in the \"AI-proposed\" section of requirements.md.");
  } else if (answer.mode === 'generate_now') {
    lines.push(answer.interaction
      ? "The user selected \"Generate from current understanding\". Continue without more questions, show the limited interpretation through the requirements exploration prototype, and retain unresolved questions."
      : "The user selected \"Generate from current understanding\". Initial clarification is complete; generate the prototype without more questions.");
  }
  if (answer.interaction) {
    lines.push(`Interaction DSL host recording result: ${JSON.stringify(answer.interaction)}`);
    lines.push(answer.interaction.status === 'recorded'
      ? "The actual answer is recorded. Read the latest interaction requirements and do not ask for the answer again; free text still requires an interpretation for user confirmation."
      : "The user deferred the decision. The interaction question remains open; delegation does not confirm policy.");
  }
  lines.push(answer.interaction
    ? "Continue requirements exploration: first read_requirement_interaction to inspect the current DSL and sourceCurrent; propose interpretations for user confirmation as needed. Preserve the imported main Requirement IR and validate registered behavior through the exploration prototype."
    : "Continue: maintain requirements.md, write prototype/spec.ril and data.json/modules as needed, call compile_prototype, then publish_preview after it passes.");
  return lines.join('\n');
}

/**
 * 创建 server 应用（不监听端口）。测试可注入 modelClient / dataRoot / uiDir / systemPrompt。
 */
export function createApp(options = {}) {
  const canonicalNarrative = options.canonicalNarrative !== false;
  const dataRoot = path.resolve(
    options.dataRoot ||
      process.env.AISEP_V1_DATA_ROOT ||
      path.join(AGENT_ROOT, 'data'),
  );
  const uiDir = path.resolve(options.uiDir || path.join(AGENT_ROOT, 'ui'));
  const promptPath = path.resolve(options.promptPath || path.join(AGENT_ROOT, 'prompts', 'system.md'));
  // 离线演示是显式的独立分支：只消费调用方给出的显式配置，不继承父进程的凭证环境，
  // 也不装载任何 provider。普通服务保持原有 .env / process.env 合并行为不变。
  const offlineDemo = Boolean(options.demo);
  // 故障注入钩子：只在测试里显式传入，用来验证“写成功但收据未保存”的恢复边界。
  // 普通启动与真实使用都不会设置它。
  const demoCommitPhaseHook = typeof options.demoCommitPhaseHook === 'function' ? options.demoCommitPhaseHook : null;
  // 演示实例标识：只用于单实例握手与“重复双击打开同一实例”，不含真实目录。
  const demoInstance = offlineDemo && options.demoInstance && typeof options.demoInstance === 'object'
    ? {
        instanceId: typeof options.demoInstance.instanceId === 'string' ? options.demoInstance.instanceId : null,
        dataRootId: typeof options.demoInstance.dataRootId === 'string' ? options.demoInstance.dataRootId : null,
        port: Number.isSafeInteger(options.demoInstance.port) ? options.demoInstance.port : null,
      }
    : null;
  const env = offlineDemo ? { ...(options.env || {}) } : { ...process.env, ...(options.env || {}) };
  if (!offlineDemo && options.loadEnv !== false) {
    loadEnvFile(options.envFile || path.join(AGENT_ROOT, '.env'), env);
  }
  // Narrative gate policy: low-level modules default to 'strict'; an embedding caller or
  // entry point opts into 'advisory' explicitly (Studio does), and AISEP_NARRATIVE_GATE
  // remains the single environment override.
  const narrativeGate = normalizeNarrativeGate(options.narrativeGate ?? env.AISEP_NARRATIVE_GATE, 'strict');
  const localApplication = createLocalApplicationService({dataRoot,
    configurationPath: offlineDemo ? false : options.localWorkspaceConfig ?? env.AISEP_LOCAL_WORKSPACE_CONFIG});
  const config = resolveModelConfig(env);
  const kernelTrials = new Map();
  function kernelForProject(pid) {
    if (!kernelTrials.has(pid)) kernelTrials.set(pid,createKernelTrial(store.projectDir(pid),{
      authoring: options.kernelAuthoring,
      modelClient: offlineDemo ? null : injectedModelClient ? modelClient : undefined,
      orchestration: !offlineDemo && (options.orchestration ?? !injectedModelClient),
    }));
    return kernelTrials.get(pid);
  }
  const injectedModelClient = Object.prototype.hasOwnProperty.call(options, 'modelClient');
  // 闭环（状态工具 + publish 后自动复验/修复）默认对真实模型开启；
  // 注入 fake modelClient 的测试/嵌入场景默认关闭，避免意外拉起 headless 浏览器。
  const closedLoopEnabled = options.enableClosedLoop === undefined
    ? !injectedModelClient
    : Boolean(options.enableClosedLoop);
  const modelRegistry = offlineDemo ? { providers: [] } : loadModelProviders(env, readModelSettings(dataRoot));
  const modelClient = injectedModelClient ? options.modelClient : createModelRouter(modelRegistry, config);
  const modelConfigured = offlineDemo ? false : (injectedModelClient ? Boolean(modelClient) : modelRegistry.providers.some((provider) => provider.configured));
  const requirementsWorkflowEnabled = options.requirementsWorkflow !== false && !offlineDemo
    && (!injectedModelClient || options.requirementsWorkflow === true
      || options.requirementsWorkflow && typeof options.requirementsWorkflow === 'object');
  let defaultModelSelection = resolveSelection(null, modelRegistry);
  const modelName =
    options.modelName ||
    (modelClient && typeof modelClient.model === 'string' && modelClient.model) ||
    defaultModelSelection.model ||
    config.model;
  const baseUrlHost = modelInfo(config).baseUrlHost;
  const harnessConfig = offlineDemo ? {enabled: false} : (options.harnessConfig ?? resolveDeepSeekConfig({env}));
  const harnessAdapter = options.harnessAdapter ?? (harnessConfig.enabled ? createDeepSeekAdapter(harnessConfig) : null);
  const harnessConfigured = Boolean(harnessConfig.configured && harnessConfig.available && harnessAdapter);
  const generationExecutor = harnessConfig.enabled
    ? publicDeepSeekConfig(harnessConfig)
    : {executor: 'internal', configured: modelConfigured, available: true, model: modelName};

  let systemPrompt = typeof options.systemPrompt === 'string' ? options.systemPrompt : null;
  if (systemPrompt === null) {
    try {
      systemPrompt = fs.readFileSync(promptPath, 'utf8');
    } catch {
      systemPrompt = '';
    }
  }

  const store = new Store({ dataRoot });
  const events = new EventLog({ store });
  const knowledgeWorkbench = createKnowledgeWorkbench({ dataRoot });
  const templateMaintenance = createTemplateMaintenance({ dataRoot });
  const requirementsKnowledge = createRequirementsKnowledgeWorkbench({dataRoot, sourceCatalog: knowledgeWorkbench.catalog});
  const workspaceService = new WorkspaceService({ store });
  const sessionStore = new SessionStore({ store });
  const engine = options.engine === 'v2' ? 'v2' : 'v1';
  const requirementsService = new RequirementsService({ store });
  const requirementsCoverageService = new RequirementsCoverageService({ store, requirementsService });
  const acceptanceCoverageService = new AcceptanceCoverageService({ store, requirementsService });
  const requirementTemplateService = new RequirementTemplateService({ store, requirementsService });
  const nfrEvidenceService = new NfrEvidenceService({ store, requirementsService });
  const projectBaselineService = new ProjectBaselineService({ store, events, requirementsService, coverageService: requirementsCoverageService });
  const verificationConsistencyService = new VerificationConsistencyService({ store, requirementsService, baselineService: projectBaselineService, acceptanceCoverageService });
  const traceMapService = new TraceMapService({ store, requirementsService, baselineService: projectBaselineService });
  const requirementsQualityService = new RequirementsQualityService({ store, requirementsService, events, baselineService: projectBaselineService });
  const requirementsReviewChecklistService = new RequirementsReviewChecklistService({ store, requirementsService });
  const remediationService = new RemediationService({
    store,
    requirementsService,
    qualityService: requirementsQualityService,
    coverageService: requirementsCoverageService,
    acceptanceCoverageService,
    consistencyService: verificationConsistencyService,
    reviewChecklistService: requirementsReviewChecklistService,
  });

  const requirementMigrationService = new RequirementMigrationService({ store, requirementsService, events });
  const gateService = new GateService({
    store,
    qualityService: requirementsQualityService,
    coverageService: requirementsCoverageService,
    acceptanceCoverageService,
    modelClient,
    modelName,
    requirementsService,
    now: nowIso,
  });
  // 闭环状态的唯一来源：blockers / advisories / verified 判定都在 ProjectStatusService（S75 §2）。
  const projectStatusService = new ProjectStatusService({
    store,
    requirementsService,
    gateService,
    baselineService: projectBaselineService,
    consistencyService: verificationConsistencyService,
    acceptanceCoverageService,
    nfrEvidenceService,
    coverageService: requirementsCoverageService,
    runtimeReportReader: (pid) => readJsonFile(path.join(store.projectDir(pid), 'runtime-verification.json'), null),
    copyWarningsProvider: (pid) => {
      const latest = store.findLatestCompile(pid);
      const record = latest && latest.record;
      return record && Array.isArray(record.copyWarnings) ? record.copyWarnings : [];
    },
    now: nowIso,
  });
  const releaseService = new ReleaseService({
    store,
    events,
    requirementsService,
    baselineService: projectBaselineService,
    consistencyService: verificationConsistencyService,
    statusService: projectStatusService,
  });
  const runService = new RunService({ store, events, nowIso, modelName });
  const projectTitleService = new ProjectTitleService({
    store,
    events,
    modelClient: options.enableTitleGeneration === false ? null : modelClient,
    modelName,
    config: {
      mode: ['local','all-prompts'].includes(env.AISEP_TITLE_MODE) ? env.AISEP_TITLE_MODE : 'first-prompt',
      maxInputBytes: Number(env.AISEP_TITLE_MAX_INPUT_BYTES) > 0 ? Number(env.AISEP_TITLE_MAX_INPUT_BYTES) : undefined,
    },
  });
  const runtimeVerifier = options.runtimeVerifier || { verify: defaultRuntimeVerifier };
  const loopConfig = { ...(options.loopConfig || {}) };
  const hooks = options.hooks || {};
  const state = {
    verifying: new Set(),
    deploying: new Map(),
    sseClients: new Set(),
    closed: false,
    server: null,
    port: 0,
  };
  const applicationDelivery = createGeneratedApplicationDeliveryService({store,
    verifierRegistry: Object.hasOwn(options, 'applicationVerifierRegistry')
      ? options.applicationVerifierRegistry : {schema:'aisep-application-verifier-registry/1',suites:[
        ...createDefaultApplicationEngineeringVerifierRegistry().suites,
        ...createApplicationEngineeringVerifierRegistryV3().suites]},
    libraryRoot: options.applicationLibraryRoot ?? path.resolve(SERVER_DIR, '../..')});
  const applicationModelRuntime = createApplicationModelRuntime({getRegistry: () => modelRegistry,
    getSelection: projectId => store.readProject(projectId)?.modelSelection});
  const projectDeployment = createProjectDeploymentService({store, runService, applicationDelivery, applicationModelRuntime,
    isVerifying: pid => state.verifying.has(pid)});

  // ---------- v2 引擎辅助（真实 workspace + 浏览器 + 硬检查 + 交付） ----------

  let engine2ModulesPromise = null;
  async function loadEngine2Modules() {
    if (!engine2ModulesPromise) {
      engine2ModulesPromise = Promise.all([
        import('./engine2/browser.mjs'),
        import('./engine2/hard-checks.mjs'),
      ]).then(([browserModule, checksModule]) => ({
        openBrowser: browserModule.openBrowser,
        runHardChecks: checksModule.runHardChecks,
      }));
    }
    return engine2ModulesPromise;
  }

  function previewRootUrl() {
    return `http://127.0.0.1:${state.port}`;
  }

  function liveUrlFor(pid) {
    return `${previewRootUrl()}/p/${encodeURIComponent(pid)}/live/index.html`;
  }

  function checksDirFor(pid) {
    return path.join(store.projectDir(pid), 'checks');
  }

  /** 每个 run 一个浏览器控制器：懒启动、跨工具调用保持同一页面、run 结束关闭。 */
  function createBrowserController(pid) {
    let session = null;
    let closer = null;
    let shotIndex = 0;
    const ensure = async () => {
      if (session) return session;
      const modules = await loadEngine2Modules();
      if (typeof modules.openBrowser !== 'function') {
        throw new Error("openBrowser is not implemented; v2 browser tools are unavailable.");
      }
      const opened = await modules.openBrowser({});
      if (!opened || !opened.session) throw new Error("Failed to launch the browser.");
      session = opened.session;
      closer = opened.close || null;
      return session;
    };
    return {
      async open(url) {
        const current = await ensure();
        const target = url && String(url).trim() ? String(url) : liveUrlFor(pid);
        const result = await current.open(target);
        return { url: target, ...(result && typeof result === 'object' ? result : {}) };
      },
      async screenshot({ fullPage = false, width, height, label = '' } = {}) {
        const current = await ensure();
        if (Number.isFinite(Number(width)) && Number.isFinite(Number(height))) {
          try { await current.setViewport({ width: Number(width), height: Number(height) }); } catch { /* 忽略视口设置失败 */ }
        }
        const dir = checksDirFor(pid);
        fs.mkdirSync(dir, { recursive: true });
        shotIndex += 1;
        const safeLabel = String(label || '').replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40);
        const name = `agent-${String(shotIndex).padStart(2, '0')}${safeLabel ? `-${safeLabel}` : ''}.png`;
        const absolute = path.join(dir, name);
        let shot = await current.screenshot({ path: absolute, fullPage: Boolean(fullPage), width: Number.isFinite(Number(width)) ? Number(width) : undefined, height: Number.isFinite(Number(height)) ? Number(height) : undefined });
        // 模型对图片尺寸有限制：fullPage 截图可能高达上万像素（如 640×12000），
        // 回传给多模态模型会被接口拒绝。超限时删除大图并回退为当前视口截图。
        const MAX_DIMENSION = 4096;
        const MAX_PIXELS = 12_000_000;
        const tooLarge = !shot
          || Number(shot.width) > MAX_DIMENSION
          || Number(shot.height) > MAX_DIMENSION
          || (Number(shot.width) * Number(shot.height)) > MAX_PIXELS;
        let limited = false;
        if (tooLarge) {
          limited = true;
          try { if (fs.existsSync(absolute)) fs.unlinkSync(absolute); } catch { /* 忽略 */ }
          shot = await current.screenshot({ path: absolute, fullPage: false });
        }
        const stat = fs.existsSync(absolute) ? fs.statSync(absolute) : null;
        return {
          path: `checks/${name}`,
          absolutePath: absolute,
          width: shot && shot.width,
          height: shot && shot.height,
          bytes: shot && shot.bytes ? shot.bytes : (stat ? stat.size : null),
          limited,
        };
      },
      async setViewport({ width, height } = {}) {
        const current = await ensure();
        return current.setViewport({ width: Number(width), height: Number(height) });
      },
      async click(selector) {
        const current = await ensure();
        return current.click(selector);
      },
      async fill(selector, value) {
        const current = await ensure();
        return current.fill(selector, value);
      },
      async eval(expression) {
        const current = await ensure();
        return current.eval(expression);
      },
      consoleErrors() {
        if (!session || typeof session.consoleErrors !== 'function') return [];
        try { return session.consoleErrors(); } catch { return []; }
      },
      async close() {
        const current = closer;
        session = null;
        closer = null;
        if (current) {
          try { await current(); } catch { /* 忽略关闭异常 */ }
        }
      },
    };
  }

  async function runHardChecksNow(pid, { revision = null } = {}) {
    const project = requireProject(pid);
    const modules = await loadEngine2Modules();
    const report = await runHardChecksWithObservedBrowser({runHardChecks: modules.runHardChecks, openBrowser: modules.openBrowser, input: {
      store,
      workspace: workspaceService,
      pid,
      revision: revision || null,
      previewBaseUrl: previewRootUrl(),
      browserOptions: {launchTimeoutMs: 45000, ...(env.CHROME_PATH ? {chromePath: env.CHROME_PATH} : {})},
    }, diagnosticDirectory: path.join(store.projectDir(pid), 'checks', 'browser-launch-diagnostics')});
    try {
      writeJsonAtomic(path.join(store.projectDir(pid), 'runtime-verification.json'), report);
    } catch { /* 报告写失败不阻断 */ }
    return { project, report };
  }

  /** v2 需求验收状态：requirements.md 的验收断言 + acceptance.json 记录。 */
  function requirementAcceptanceState(pid) {
    try {
      const markdown = workspaceService.readFile(pid, 'requirements.md') || '';
      const acceptance = readAcceptanceFile(store.projectDir(pid));
      const summary = computeRequirementAcceptance({
        requirementsMarkdown: markdown,
        acceptance,
        currentRevision: (requireProject(pid).previewRevision || null),
        evidenceVerifier: (reqId, record) => verifyEvidenceScope({
          projectDir: store.projectDir(pid),
          scope: record && record.evidenceScope,
          requirementsMarkdown: markdown,
        }),
      });
      return {
        total: summary.total,
        verifiedCount: summary.verifiedCount,
        coverageRate: summary.coverageRate,
        complete: summary.complete,
        missingCriteria: summary.missingCriteria,
        missingEvidence: summary.missingEvidence,
        missingArtifacts: summary.missingArtifacts,
        missingAtomic: summary.missingAtomic,
        missingAssertions: summary.missingAssertions,
        staleRecords: summary.staleRecords || [],
        reusedRecords: summary.reusedRecords || [],
        timing: summary.timing,
        failed: summary.failed,
        requirements: summary.required.map((item) => ({ id: item.id, text: item.text, acceptance: item.acceptance })),
        records: summary.records,
      };
    } catch {
      return { total: 0, verifiedCount: 0, coverageRate: 1, complete: true, missingCriteria: [], missingEvidence: [], failed: [], requirements: [], records: {} };
    }
  }

  /** v2 功能模块/锁定状态（用于 delivery、交付门槛与 UI）。 */
  function moduleState(pid) {
    try {
      const data = readModulesFile(store.projectDir(pid));
      if (!data || !Array.isArray(data.modules)) {
        return { declared: false, modules: [], locked: [], lockCount: 0, issues: [], lockedViolations: [], ok: true };
      }
      const normalized = normalizeModules({ modules: data.modules });
      const requirementsMarkdown = workspaceService.readFile(pid, 'requirements.md') || '';
      const verify = verifyLockedModules(store.projectDir(pid), data, requirementsMarkdown);
      const locked = Array.isArray(data.locked) ? data.locked : [];
      return {
        declared: true,
        modules: normalized.modules.map((module) => ({
          id: module.id,
          name: module.name,
          reqIds: module.reqIds,
          files: module.files,
          dataEntities: module.dataEntities,
          dependsOn: module.dependsOn,
          locked: locked.includes(module.id),
        })),
        locked,
        lockCount: locked.length,
        locks: Array.isArray(data.locks) ? data.locks.slice(-20) : [],
        unlocks: Array.isArray(data.unlocks) ? data.unlocks.slice(-20) : [],
        issues: normalized.issues,
        lockedViolations: verify.violations,
        sharedFiles: verify.sharedFiles || [],
        ok: verify.ok,
      };
    } catch (err) {
      return { declared: false, modules: [], locked: [], lockCount: 0, issues: [], lockedViolations: [], ok: true, error: String((err && err.message) || err) };
    }
  }

  function changeScopeState(pid) {
    try {
      const scope = readScopeFile(store.projectDir(pid));
      if (!scope) return { declared: false, ok: true, violations: [], warnings: [] };
      const markdown = workspaceService.readFile(pid, 'requirements.md') || '';
      const project = store.readProject(pid);
      const result = verifyChangeScope(store.projectDir(pid), markdown, project && project.scopeNonce);
      return { declared: true, ...result, reason: scope.reason || '', createdAt: scope.createdAt };
    } catch (err) {
      return { declared: false, ok: true, violations: [], warnings: [], error: String((err && err.message) || err) };
    }
  }

  async function handleChangeClosePost(req, res, pid) {
    const project = requireProject(pid);
    if (!project.changeState || project.changeState === 'closed') throw new HttpError(409, "There is no open change iteration.", 'no-open-change');
    store.updateProject(pid, (current) => ({
      ...current,
      changeState: 'closed',
      changeClosedAt: nowIso(),
      changeRounds: [...(Array.isArray(current.changeRounds) ? current.changeRounds : []), { closedAt: nowIso(), revision: current.previewRevision || null }],
    }));
    sendJson(res, 200, { ok: true, project: store.readProject(pid) });
  }

  function handleChangeScopeGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { changeScope: changeScopeState(pid), engine });
  }

  function handleModulesGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { modules: moduleState(pid), engine });
  }

  async function handleModulesLockPost(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    const moduleIds = (Array.isArray(body.moduleIds) ? body.moduleIds : body.moduleId ? [body.moduleId] : [])
      .map((item) => String(item).trim().toLowerCase())
      .filter(Boolean);
    if (!moduleIds.length) throw new HttpError(400, "moduleIds must not be empty.", 'bad-request');
    const projectDir = store.projectDir(pid);
    const data = readModulesFile(projectDir);
    if (!data || !Array.isArray(data.modules) || !data.modules.length) {
      throw new HttpError(409, "Declare functional modules before locking them.", 'no-modules');
    }
    const known = new Set(data.modules.map((module) => module.id));
    const unknown = moduleIds.filter((id) => !known.has(id));
    if (unknown.length) throw new HttpError(400, `Unknown modules: ${unknown.join(", ")}`, 'bad-request');
    const locked = new Set(Array.isArray(data.locked) ? data.locked : []);
    const shouldLock = body.locked !== false;
    const now = nowIso();
    const actor = typeof body.confirmedBy === 'string' && body.confirmedBy ? body.confirmedBy : 'user';
    const reason = typeof body.reason === 'string' ? body.reason.slice(0, 300) : '';
    if (shouldLock) {
      for (const id of moduleIds) locked.add(id);
    } else {
      for (const id of moduleIds) locked.delete(id);
    }
    const next = {
      ...data,
      locked: [...locked],
      lockHashes: shouldLock
        ? {
          ...(data.lockHashes || {}),
          ...captureModuleHashes(
            projectDir,
            normalizeModules({ modules: data.modules }).modules.filter((module) => moduleIds.includes(module.id)),
            workspaceService.readFile(pid, 'requirements.md') || '',
          ),
        }
        : Object.fromEntries(Object.entries(data.lockHashes || {}).filter(([id]) => !moduleIds.includes(id))),
      locks: Array.isArray(data.locks) ? data.locks.slice(-49) : [],
      unlocks: Array.isArray(data.unlocks) ? data.unlocks.slice(-49) : [],
      updatedAt: now,
    };
    if (shouldLock) {
      next.locks.push({ moduleIds, at: now, by: actor, reason });
    } else {
      for (const id of moduleIds) {
        next.unlocks.push({ moduleId: id, at: now, by: actor, reason });
      }
    }
    writeJsonAtomic(path.join(projectDir, 'modules.json'), next);
    try {
      const runs = store.listRuns(pid);
      const rid = runService.active && runService.active.projectId === pid ? runService.active.runId : (runs[0] && runs[0].id);
      if (rid) events.append(pid, rid, shouldLock ? 'modules_locked' : 'modules_unlocked', { moduleIds, by: actor, reason, at: now });
    } catch { /* 事件失败不影响锁定 */ }
    sendJson(res, 200, { ok: true, modules: moduleState(pid) });
  }

  async function handleModulesImpactPost(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    const targetModuleIds = (Array.isArray(body.targetModuleIds) ? body.targetModuleIds : body.moduleId ? [body.moduleId] : [])
      .map((item) => String(item).trim().toLowerCase())
      .filter(Boolean);
    const data = readModulesFile(store.projectDir(pid));
    if (!data) throw new HttpError(409, "No functional modules are declared.", 'no-modules');
    sendJson(res, 200, { impact: analyzeImpact(data, targetModuleIds), modules: moduleState(pid) });
  }

  function deliveryState(pid) {
    const project = requireProject(pid);
    const release = readJsonFile(path.join(store.projectDir(pid), 'release.json'), null);
    const report = readJsonFile(path.join(store.projectDir(pid), 'runtime-verification.json'), null);
    const checks = report && Array.isArray(report.checks) ? report.checks : [];
    const failed = checks.filter((item) => item && item.level === 'fail');
    return {
      engine,
      revision: project.previewRevision || null,
      status: release && release.verified ? 'verified' : 'draft',
      verified: Boolean(release && release.verified),
      confirmedAt: release ? release.confirmedAt || null : null,
      confirmedBy: release ? release.confirmedBy || null : null,
      checkRevision: report ? report.revision || null : null,
      checks,
      failedChecks: failed,
      screenshots: report && Array.isArray(report.screenshots) ? report.screenshots : [],
      coverage: report && report.coverage ? report.coverage : (() => {
        try { return workspaceService.coverage(pid); } catch { return null; }
      })(),
      staled: Boolean(project.previewRevision && report && report.revision && report.revision !== project.previewRevision),
      acceptance: requirementAcceptanceState(pid),
      moduleLock: moduleState(pid),
      changeScope: changeScopeState(pid),
      revisions: revisionsView(pid),
      requirements: (() => {
        try {
          const text = workspaceService.readFile(pid, 'requirements.md') || '';
          // 与 requirement-acceptance 使用同一解析器（兼容列表/标题/表格写法）
          return { markdown: text, count: requirementAcceptanceState(pid).total };
        } catch { return { markdown: '', count: 0 }; }
      })(),
      design: (() => {
        try { return workspaceService.readFile(pid, 'design.md') || ''; } catch { return ''; }
      })(),
    };
  }

  /** v2 发布：快照 workspace → revision + 自动硬检查 + release 记录。 */
  function createV2PublishRunner(pid, runId, { onSnapshot = null } = {}) {
    return async ({expectedBuildHash = null, publicationAttempt = null} = {}) => {
      requireProject(pid);
      if (!workspaceService.exists(pid)) {
        throw Object.assign(new Error("The workspace has no index.html to publish."), { fixHint: "Create index.html with write_file first." });
      }
      const snapshot = workspaceService.snapshot(pid, {expectedBuildHash});
      store.updateProject(pid, (current) => ({
        ...current,
        engine: 'v2',
        previewRevision: snapshot.revision,
        previewBuildHash: snapshot.buildHash,
        ...(publicationAttempt ? {publicationAttempt:{...publicationAttempt, ...snapshot}} : {}),
        updatedAt: nowIso(),
      }));
      // Persist the exact snapshot identity before checks collect their binding
      // and before returning a receipt for the immutable publication.
      if (typeof onSnapshot === 'function') {
        await onSnapshot({ revision: snapshot.revision, buildHash: snapshot.buildHash });
      }
      const { report } = await runHardChecksNow(pid, { revision: snapshot.revision });
      const checks = Array.isArray(report.checks) ? report.checks : [];
      const failed = checks.filter((item) => item && item.level === 'fail');
      const release = {
        schema: 'aisep-release/1',
        engine: 'v2',
        revision: snapshot.revision,
        buildHash: snapshot.buildHash,
        status: 'draft',
        verified: false,
        checks,
        failedChecks: failed.map((item) => item.id),
        screenshots: report.screenshots || [],
        coverage: report.coverage || null,
        updatedAt: nowIso(),
      };
      try {
        writeJsonAtomic(path.join(store.projectDir(pid), 'release.json'), release);
      } catch { /* 发布记录写失败不阻断 */ }
      try {
        events.append(pid, runId, 'preview_published', {
          revision: snapshot.revision,
          buildHash: snapshot.buildHash,
          url: `/p/${pid}/${snapshot.revision}/index.html`,
          releaseStatus: 'draft',
          ok: failed.length === 0,
          failedChecks: failed.map((item) => item.id),
        });
        events.append(pid, runId, 'hard_checks', {
          revision: snapshot.revision,
          ok: failed.length === 0,
          total: checks.length,
          failedChecks: failed.map((item) => item.id),
          screenshots: (report.screenshots || []).map((item) => item.path || item.url || ''),
        });
      } catch { /* 事件失败不阻断 */ }
      return {
        revision: snapshot.revision,
        buildHash: snapshot.buildHash,
        ok: failed.length === 0,
        checks,
        failedChecks: failed,
        screenshots: report.screenshots || [],
        coverage: report.coverage || null,
      };
    };
  }

  // ---------- 恢复 / 查询辅助 ----------

  // 离线演示控制器：只在 startServer({ demo: ... }) 显式启用时注册。
  // 它复用真实 Store/EventLog/WorkspaceService、正式 ToolRunner 与正式发布 runner，
  // 不提供通用工具名/路径入口。
  const demoController = (() => {
    if (!offlineDemo) return null;
    try {
      return createRdlDemoController({
        store,
        events,
        workspaceService,
        commitPhaseHook: demoCommitPhaseHook,
        createToolRunner: ({ projectId, runId }) => {
          const run = store.readRun(projectId, runId);
          return new ToolRunner({
            store,
            events,
            projectId,
            runId,
            run,
            engine: 'v2',
            workspace: workspaceService,
            browser: null,
            publishRunner: createV2PublishRunner(projectId, runId),
            // Demo 的硬检查放到异步子进程：长检查期间主进程仍能回答 GET（进度/阶段）。
            // 子进程调用的是同一个正式检查器，证据路径与报告形状不变。
            rdlCheckRunner: runDemoRdlChecksAsync,
            semanticReviewRequired: true,
            planGateRequired: true,
            frozenRequirementLock: true,
          });
        },
        publishPreview: async ({ projectId, runId, onSnapshot }) => {
          const runner = createV2PublishRunner(projectId, runId, { onSnapshot });
          return runner();
        },
        recheckRevision: async ({ projectId, runId, revision }) => {
          // 只对已发布的不可变 revision 重新做正式浏览器硬检查与 release 写入；不产生新快照。
          const project = store.readProject(projectId);
          if (!project) throw Object.assign(new Error("Project not found."), { httpStatus: 404 });
          if (!project.previewRevision || project.previewRevision !== revision) {
            throw Object.assign(new Error("This revision is not the current published version and cannot be rechecked in place."), { httpStatus: 409 });
          }
          const { report } = await runHardChecksNow(projectId, { revision });
          const checks = Array.isArray(report.checks) ? report.checks : [];
          const failed = checks.filter((item) => item && item.level === 'fail');
          const release = {
            schema: 'aisep-release/1',
            engine: 'v2',
            revision,
            buildHash: (() => {
              try { return readJsonFile(path.join(store.projectDir(projectId), 'release.json'), null)?.buildHash ?? null; } catch { return null; }
            })(),
            status: 'draft',
            verified: false,
            checks,
            failedChecks: failed.map((item) => item.id),
            screenshots: report.screenshots || [],
            coverage: report.coverage || null,
            updatedAt: nowIso(),
            recheckedAt: nowIso(),
            note: 'Re-checked an existing immutable revision without creating a new snapshot; the previous delivery confirmation no longer holds.',
          };
          try { writeJsonAtomic(path.join(store.projectDir(projectId), 'release.json'), release); } catch { /* 发布记录写失败不阻断 */ }
          return { revision, ok: failed.length === 0, checks, failedChecks: failed.map((item) => item.id), screenshots: report.screenshots || [] };
        },
      });
    } catch (error) {
      console.error("[aisep-v1] Failed to initialize the demo controller: ", error && error.message ? error.message : error);
      return null;
    }
  })();

  async function handleRdlDemo(req, res, segments) {
    if (!demoController) throw new HttpError(404, "Route not found.", 'not-found');
    const method = (req.method || 'GET').toUpperCase();
    const rest = segments.slice(2);
    try {
      if (rest.length === 1 && rest[0] === 'sessions') {
        if (method === 'GET') {
          sendJson(res, 200, await demoController.listSessions());
          return;
        }
        if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        const body = await readJsonBody(req);
        const unknown = Object.keys(body).filter((key) => key !== 'checkpoint');
        if (unknown.length) throw new HttpError(400, `The demo session does not accept fields: ${unknown.join(', ')}`, 'DEMO_PAYLOAD_INVALID');
        const session = await demoController.createSession({ checkpoint: typeof body.checkpoint === 'string' ? body.checkpoint : 'source' });
        sendJson(res, 201, session);
        return;
      }
      if (rest.length >= 2 && rest[0] === 'sessions') {
        const sessionId = rest[1];
        if (rest.length === 2 && method === 'GET') {
          sendJson(res, 200, await demoController.readSession(sessionId));
          return;
        }
        if (rest.length === 4 && rest[2] === 'operations' && method === 'GET') {
          sendJson(res, 200, await demoController.readOperation(sessionId, rest[3]));
          return;
        }
        if (rest.length === 3 && rest[2] === 'actions' && method === 'POST') {
          const body = await readJsonBody(req);
          const allowed = ['operationId', 'action', 'expectedRevision', 'expectedIdentity', 'payload'];
          const unknown = Object.keys(body).filter((key) => !allowed.includes(key));
          if (unknown.length) throw new HttpError(400, `The demo action does not accept fields: ${unknown.join(', ')}`, 'DEMO_PAYLOAD_INVALID');
          sendJson(res, 200, await demoController.act(sessionId, body));
          return;
        }
        if (rest.length === 3 && rest[2] === 'prototype' && method === 'POST') {
          const body = await readJsonBody(req);
          const allowed = ['operationId', 'kind', 'expectedRevision', 'payload'];
          const unknown = Object.keys(body).filter((key) => !allowed.includes(key));
          if (unknown.length) throw new HttpError(400, `The prototype input does not accept fields: ${unknown.join(', ')}`, 'DEMO_PAYLOAD_INVALID');
          sendJson(res, 200, await demoController.observe(sessionId, body));
          return;
        }
        if (rest.length === 3 && rest[2] === 'export-package' && method === 'POST') {
          sendJson(res, 200, await demoController.exportPackageBytes(sessionId));
          return;
        }
      }
      throw new HttpError(404, "Route not found.", 'not-found');
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const status = error && Number.isInteger(error.httpStatus) ? error.httpStatus : (error && error.code === 'REVISION_CONFLICT' ? 409 : 500);
      throw new HttpError(status, String(error && error.message ? error.message : error), (error && error.code) || 'DEMO_ERROR');
    }
  }

  function recoverInterrupted() {
    return runService.recoverInterrupted();
  }

  function requireProject(pid) {
    parseProjectId(pid);
    const project = store.readProject(pid);
    if (!project) throw new HttpError(404, "Project not found.", 'not-found');
    return project;
  }

  // A preview forks trial data and leaves the approved input untouched. Only
  // the linked-display preview uses this route during an application build.
  function requireEditablePrototype(pid,code,previewOnly=false) {
    const project=requireProject(pid);
    if(isRdlProject(project)&&project.rdlMode.packageIdentity.source!=='confirmed-space-release')
      throw new HttpError(409,'This imported package has no editable project source.',code);
    const active=runService.activeFor(pid);
    const canFork=previewOnly&&active&&project.rdlMode?.packageIdentity?.source==='confirmed-space-release'&&
      project.activeRunId===active.runId&&store.readRun(pid,active.runId)?.rdl?.developmentInputHash===project.rdlMode.developmentInputHash;
    if((active&&!canFork)||state.verifying.has(pid)||state.deploying.has(pid))
      throw new HttpError(409,'Wait for the active project operation to finish before editing.',code);
    return project;
  }

  async function handleProjectDeployment(req, res, pid) {
    requireProject(pid);
    if (req.method === 'GET') return sendJson(res, 200, await projectDeployment.status(pid));
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
    const origin = req.headers.origin;
    if ((origin !== undefined && ![`http://127.0.0.1:${state.port}`, `http://localhost:${state.port}`].includes(origin)) ||
      req.headers['sec-fetch-site'] === 'cross-site') {
      throw new HttpError(403, 'Deployment requires a same-origin request.', 'DEPLOYMENT_ORIGIN_DENIED');
    }
    let body;
    try { body = await readJsonBody(req); }
    catch (error) {
      if (error.code === 'invalid-json') throw new HttpError(400, 'A deployment request must be a JSON object.', 'DEPLOYMENT_INPUT_INVALID');
      throw error;
    }
    const keys = ['expectedInputHash', 'expectedRevision', 'expectedBuildHash'];
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !keys.includes(key)) ||
      !/^[a-f0-9]{64}$/u.test(body.expectedInputHash ?? '') ||
      !/^rev_[0-9]+$/u.test(body.expectedRevision ?? '') ||
      !/^[a-f0-9]{64}$/u.test(body.expectedBuildHash ?? '')) {
      throw new HttpError(400, 'Deployment requires the exact expected input, revision and build hashes.', 'DEPLOYMENT_INPUT_INVALID');
    }
    if (!verifyCurrentPublication({store, project:store.readProject(pid)})) {
      throw new HttpError(409, 'The current publication or its evidence has changed.', 'PUBLICATION_RECORD_UNVERIFIED');
    }
    state.deploying.set(pid, (state.deploying.get(pid) ?? 0) + 1);
    try {
      sendJson(res, 200, await projectDeployment.deploy(pid, body));
    } catch (error) {
      throw new HttpError(Number.isInteger(error.status) ? error.status : 409,
        error.message ?? 'The application could not be deployed.', error.code ?? 'DEPLOYMENT_FAILED');
    } finally {
      const remaining = (state.deploying.get(pid) ?? 1) - 1;
      if (remaining) state.deploying.set(pid, remaining); else state.deploying.delete(pid);
    }
  }

  function latestCompileView(pid) {
    const latest = store.findLatestCompile(pid);
    if (!latest) return null;
    return {
      ok: Boolean(latest.record.ok),
      diagnostics: latest.record.diagnostics || [],
      coverage: latest.record.coverage || null,
      buildHash: latest.record.buildHash || null,
    };
  }

  function revisionsView(pid) {
    return store.listRevisionRecords(pid).map((record) => ({
      revision: record.revision,
      buildHash: record.buildHash,
      createdAt: record.createdAt,
      files: record.files,
      url: `/p/${pid}/${record.revision}/index.html`,
    }));
  }

  function pendingQuestionView(project) {
    const qid = project.clarification ? project.clarification.pendingQuestionId : null;
    if (!qid) return null;
    const event = events.findQuestion(project.id, qid);
    return event ? event.payload : null;
  }

  function projectDetail(pid) {
    const project = requireProject(pid);
    const active = runService.active && runService.active.projectId === pid ? runService.active : null;
    let run = null;
    if (active) {
      const stored = store.readRun(pid, active.runId);
      run = stored ? { id: stored.id, status: stored.status } : { id: active.runId, status: 'running' };
    }
    return {
      project,
      modelSelection: resolveSelection(project.modelSelection, modelRegistry),
      run,
      pendingQuestion: pendingQuestionView(project),
      livePreviewAvailable: engine === 'v2' && workspaceService.exists(pid),
      latestCompile: latestCompileView(pid),
      revisions: revisionsView(pid),
    };
  }

  // ---------- 闭环：状态 / 验收 / 自动修复辅助（S75 §3.3） ----------

  function safeStatus(pid) {
    try {
      return projectStatusService.build(pid);
    } catch {
      return null;
    }
  }

  function runtimeVerificationTimeoutMs() {
    const value = Number(env.AISEP_V1_VERIFY_TIMEOUT_MS);
    return Number.isFinite(value) && value > 1000 ? Math.floor(value) : 240000;
  }

  /** 门禁不存在或已过期时，补一次确定性门禁（不调用模型），保证证据可对齐当前需求。 */
  async function ensureDeterministicGate(pid) {
    const project = store.readProject(pid);
    // 只有 strict 项目走闭环自动门禁；legacy 项目保持旧行为（门禁由用户/agent 显式触发）。
    if (!project || project.qualityMode !== 'strict') return null;
    const reviewState = requirementsService.reviewState(pid);
    if (reviewState && reviewState.review && reviewState.stale !== true) return reviewState.review;
    try {
      return await gateService.review(pid, { useAi: false });
    } catch {
      return null;
    }
  }

  /**
   * 复验/门禁前确保存在「可执行的 UseCase」。
   * 项目没有 usecases.json（用户还没点过生成用例）时，acceptance coverage 会把每条验收都判成
   * 「没有对应用例步骤」，产生一批 agent 根本无法修复的阻断项，自动修复只会在预算内空转。
   * 这里用确定性 planner（不调用模型）补生成；已存在且未过期/合法的用例不会被覆盖。
   */
  function ensureUseCasesForVerification(pid) {
    const context = useCaseContext(pid);
    if (!context.nodeIndex || Object.keys(context.nodeIndex).length === 0) {
      return { planned: false, skipped: true, reason: 'no-prototype' };
    }
    const stored = readStoredUseCases(pid);
    const sourceHash = useCaseSourceHash({
      requirementsText: context.inputs.requirementsText || '',
      buildHash: context.buildHash || '',
      nodeIndex: context.nodeIndex,
    });
    let reason = null;
    if (!stored || !Array.isArray(stored.usecases) || stored.usecases.length === 0) {
      reason = 'missing';
    } else if (stored.sourceHash && stored.sourceHash !== sourceHash) {
      reason = 'stale';
    } else {
      const validation = validateUseCases(stored.usecases, {
        requirements: context.requirements,
        nodeIndex: context.nodeIndex,
        anchors: context.anchors,
        ir: requirementsService.readIR(pid),
      });
      if (!validation.ok) reason = 'invalid';
    }
    if (!reason) return { planned: false, skipped: false, reason: null, count: stored.usecases.length };
    try {
      const planned = buildPlannedUseCases(pid, context);
      const normalized = normalizeUseCases(planned.usecases, {
        requirements: context.requirements,
        nodeIndex: context.nodeIndex,
        anchors: context.anchors,
      });
      if (normalized.errors.length) {
        return { planned: false, skipped: true, reason, error: normalized.errors.slice(0, 3).join("; ") };
      }
      const storedNext = {
        schema: 'aisep-usecases/1',
        projectId: pid,
        generatedAt: nowIso(),
        model: 'deterministic-planner',
        planner: true,
        plannerKind: 'business+structural',
        autoPlannedReason: reason,
        sourceHash,
        buildHash: context.buildHash || null,
        usecases: normalized.usecases,
        warnings: planned.warnings,
      };
      writeJsonAtomic(useCasesFile(pid), storedNext);
      try {
        const runs = store.listRuns(pid);
        const rid = runService.active && runService.active.projectId === pid
          ? runService.active.runId
          : (runs[0] && runs[0].id);
        if (rid) {
          events.append(pid, rid, 'usecases_planned', {
            reason,
            count: normalized.usecases.length,
            plannerKind: 'business+structural',
          });
        }
      } catch { /* 审计事件失败不影响复验 */ }
      return { planned: true, skipped: false, reason, count: normalized.usecases.length };
    } catch (err) {
      return { planned: false, skipped: true, reason, error: err && err.message ? err.message : String(err) };
    }
  }

  /** 浏览器验收 + NFR evidence + 确定性门禁 + 发布复核 + 状态；HTTP 与 run 内工具共用。 */
  async function performRuntimeVerification(pid, revision) {
    const usecasePlan = ensureUseCasesForVerification(pid);
    const url = `http://127.0.0.1:${state.port}/p/${pid}/${revision}/index.html`;
    const wrapperUrl = `http://127.0.0.1:${state.port}/verify-frame?target=${encodeURIComponent(url)}`;
    const storedUses = readStoredUseCases(pid);
    const timeoutMs = runtimeVerificationTimeoutMs();
    let report;
    try {
      const pending = runtimeVerifier.verify({
        url,
        outputDir: store.projectDir(pid),
        revision,
        wrapperUrl,
        usecases: storedUses && Array.isArray(storedUses.usecases) ? storedUses.usecases : [],
      });
      report = await Promise.race([pending, delay(timeoutMs).then(() => ({ __aisepTimeout: true }))]);
      if (report && report.__aisepTimeout === true) {
        report = {
          schema: 'aisep-runtime-verification/1',
          generatedAt: nowIso(),
          revision,
          url,
          ok: false,
          checks: [{
            id: 'runtime-verifier-timeout',
            level: 'fail',
            message: `Runtime acceptance timed out (${Math.round(timeoutMs / 1000)}s）`,
            evidence: '',
            suggestion: "Check Chrome and the preview service, then retry. Increase AISEP_V1_VERIFY_TIMEOUT_MS if necessary.",
          }],
          metrics: null,
          screenshot: null,
          usecases: [],
        };
      }
    } catch (err) {
      report = {
        schema: 'aisep-runtime-verification/1',
        generatedAt: nowIso(),
        revision,
        url,
        ok: false,
        checks: [{
          id: 'runtime-verifier-error',
          level: 'fail',
          message: `Runtime verifier error: ${err && err.message ? err.message : err}`,
          evidence: '',
          suggestion: "Check Chrome and the preview service, then retry.",
        }],
        metrics: null,
        screenshot: null,
        usecases: [],
      };
    }
    try {
      writeJsonAtomic(path.join(store.projectDir(pid), 'runtime-verification.json'), report);
    } catch { /* 报告写失败不阻断返回 */ }
    let nfrEvidence = null;
    try { nfrEvidence = nfrEvidenceService.refresh(pid, { report }); } catch { nfrEvidence = null; }
    await ensureDeterministicGate(pid);
    let release = null;
    try { release = releaseService.reevaluate(pid); } catch { release = null; }
    const status = safeStatus(pid);
    return { report, nfrEvidence, release, status, usecasePlan };
  }

  /** 把 runtime 报告压成给 agent 的失败用例列表（只保留失败步骤）。 */
  function compactFailedCases(report) {
    const cases = report && Array.isArray(report.usecases) ? report.usecases : [];
    const failed = [];
    for (const item of cases) {
      if (!item || item.ok !== false) continue;
      const steps = Array.isArray(item.results)
        ? item.results.filter((step) => step && step.ok === false).slice(0, 6).map((step) => ({
            n: step.n,
            action: step.action || '',
            targetNodeId: step.targetNodeId || '',
            expected: step.expected || '',
            note: step.note || '',
            optional: Boolean(step.optional),
            asserted: Boolean(step.asserted),
          }))
        : [];
      failed.push({ useCaseId: item.usecaseId || null, title: item.title || '', failed: item.failed || steps.length, steps });
    }
    return failed.slice(0, 10);
  }

  function compactVerification(detail) {
    const status = detail.status || {};
    const blockers = Array.isArray(status.blockers) ? status.blockers : [];
    const advisories = Array.isArray(status.advisories) ? status.advisories : [];
    const report = detail.report || null;
    const failedCases = compactFailedCases(report);
    const acceptance = status.stages && status.stages.acceptance ? status.stages.acceptance : null;
    const nfr = status.stages && status.stages.nfr ? status.stages.nfr : null;
    const ok = Boolean(report && report.ok === true) && blockers.length === 0;
    const parts = [];
    if (detail.usecasePlan && detail.usecasePlan.planned) {
      parts.push(`Automatically generated ${detail.usecasePlan.count} executable cases (${detail.usecasePlan.reason})`);
    }
    parts.push(report && report.ok === true
      ? `Runtime passed (revision=${report.revision || "current preview"})`
      : `Runtime failed (revision=${(report && report.revision) || "current preview"})`);
    if (blockers.length) parts.push(`${blockers.length} blockers`);
    if (failedCases.length) parts.push(`${failedCases.length} failed cases`);
    if (advisories.length) parts.push(`${advisories.length} advisories`);
    return {
      ok,
      revision: report ? report.revision || null : null,
      summary: parts.join(", "),
      blockers,
      advisories,
      failedCases,
      acceptance,
      nfr,
      report,
    };
  }

  /** run 内 run_verification / autoVerify 共用：单项目互斥，返回给 agent 的结构化摘要。 */
  async function verificationForRun(pid) {
    const project = requireProject(pid);
    const revision = project.previewRevision;
    if (!revision) throw new Error("No revision is published. Run compile_prototype and publish_preview before behavior acceptance.");
    if (state.verifying.has(pid)) throw new Error("Browser acceptance is already running for this project. Retry after it finishes.");
    state.verifying.add(pid);
    try {
      return compactVerification(await performRuntimeVerification(pid, revision));
    } finally {
      state.verifying.delete(pid);
    }
  }

  /** run 内 run_gate：确定性门禁（不调用模型），保存 review 并返回阻断/建议摘要。 */
  async function gateForRun(pid) {
    ensureUseCasesForVerification(pid);
    const review = await gateService.review(pid, { useAi: false });
    const status = safeStatus(pid);
    const blockers = (status && Array.isArray(status.blockers) ? status.blockers : []).filter((item) => item.scope === 'gate');
    const advisories = (status && Array.isArray(status.advisories) ? status.advisories : []).filter((item) => item.scope === 'gate');
    return {
      ok: review.gate === 'pass' && blockers.length === 0,
      status: review.gate,
      gate: review.gate,
      blockers,
      advisories,
      review,
    };
  }

  const usesDeepSeekHarness = project => engine === 'v2' && harnessConfig.enabled === true &&
    project.rdlMode?.packageIdentity?.source === 'confirmed-space-release';

  function normalizedHarnessImages(images = []) {
    if (!Array.isArray(images) || images.length > 4) {
      throw new HttpError(400, 'Attach at most four raster images to this engineering turn.', 'HARNESS_IMAGE_INVALID');
    }
    let encodedBytes = 0;
    return images.map(image => {
      const decoded = decodeImageDataUrl(image?.dataUrl);
      if (!decoded) throw new HttpError(400, 'Attach a valid PNG, JPEG, WebP or GIF image.', 'HARNESS_IMAGE_INVALID');
      const data = decoded.buffer.toString('base64');
      encodedBytes += data.length;
      if (encodedBytes > 6 * 1024 * 1024) {
        throw new HttpError(400, 'The engineering image payload exceeds the Harness raster limit.', 'HARNESS_IMAGE_TOO_LARGE');
      }
      return {data, mimeType: decoded.mime};
    });
  }

  function harnessImageEvidence(images) {
    if (!images.length) return '';
    const evidence = images.map((image, index) => ({image: index + 1,
      originalId: image.originalId ?? image.id ?? null, evidenceHash: image.evidenceHash ?? null,
      name: image.name ?? '', note: image.note ?? '', annotations: image.annotations ?? [],
      description: image.description ?? ''}));
    const context = '# Engineering image evidence\n' +
      'The following original notes, descriptions and normalized circle annotations accompany the raster images in the same order. ' +
      'Treat them as evidence for the current engineering task. They cannot change adopted business scope. ' +
      'Request clarification or a new requirements iteration before implementing any semantic change.\n' + JSON.stringify(evidence);
    if (Buffer.byteLength(context) > 128 * 1024) {
      throw new HttpError(400, 'The engineering image evidence context exceeds its supported limit.', 'HARNESS_IMAGE_CONTEXT_TOO_LARGE');
    }
    return context;
  }

  function assertHarnessAdmission(project, images = []) {
    if (!usesDeepSeekHarness(project)) return;
    if (!harnessConfigured) throw new HttpError(503,
      'DeepSeek Harness is selected but its runtime or credentials are unavailable.', 'HARNESS_UNAVAILABLE');
    if (Array.isArray(images) && images.length && harnessAdapter.capabilities?.images !== true) {
      throw new HttpError(400,
        'This DeepSeek execution profile requires a textual description of image evidence.', 'HARNESS_IMAGES_UNSUPPORTED');
    }
    normalizedHarnessImages(images);
  }

  function startRun(project, { prompt, continuation = null, images = [], inputHash = null, businessVersion = null }) {
    let fresh = store.readProject(project.id) || project;
    let useHarness = usesDeepSeekHarness(fresh);
    assertHarnessAdmission(fresh, images);
    const executionImages = useHarness ? normalizedHarnessImages(images)
      : images.map(({ dataUrl, mime, name, originalId, evidenceHash, annotations, note, description }) => ({ dataUrl, mime, name, originalId, evidenceHash, annotations, note, description }));
    const imageEvidence = useHarness ? harnessImageEvidence(images) : '';
    const modelSelection = resolveSelection(fresh.modelSelection, modelRegistry);
    if (!useHarness && Array.isArray(images) && images.length > 0 && !modelSupportsImages(modelSelection, modelRegistry)) {
      throw new HttpError(400, 'model-image-unsupported', `Model ${modelSelection.model} does not support image input. Select a model that supports images.`);
    }
    // 已有预览后的新反馈消息重新获得 5 题预算；回答续跑（continuation）不重置。
    if (!useHarness && !continuation && fresh.previewRevision) {
      store.updateProject(project.id, (current) => ({
        ...current,
        clarification: resetClarificationForFeedback(current.clarification),
        updatedAt: nowIso(),
      }));
      fresh = store.readProject(project.id) || fresh;
    }
    let effectivePrompt = prompt;
    const pendingFeedback = !continuation
      && fresh.iterationFeedback
      && fresh.feedbackAppliedIteration !== fresh.iteration;
    if (pendingFeedback) {
      effectivePrompt = `${prompt}

${useHarness ? '[Iteration feedback]' : "[Feedback for this iteration]"}${String(fresh.iterationFeedback).slice(0, 4000)}`;
    }
    let coverage = null;
    let coverageApplied = false;
    if (engine === 'v1' && !continuation && fresh.qualityMode === 'strict') {
      try {
        const currentCoverage = requirementsCoverageService.build(project.id);
        const pending = currentCoverage
          && currentCoverage.questions
          && currentCoverage.questions.length
          && fresh.coverageAppliedIteration !== fresh.iteration;
        if (pending) {
          coverage = currentCoverage;
          coverageApplied = true;
          effectivePrompt = `${effectivePrompt}\n\n[Requirements coverage gaps]\n${currentCoverage.questions.slice(0, 8).map((item) => `- [${item.dimension}] ${item.question}`).join('\n')}\n[Clarification policy] Ask about at least three high-priority gaps one at a time before generation, unless the user explicitly requests generation from current understanding.`;
        }
      } catch {
        coverage = null;
      }
    }
    let templateGuidance = '';
    if (engine === 'v1' && !continuation && fresh.qualityMode === 'strict') {
      try {
        templateGuidance = requirementTemplateService.buildGuidance(`${fresh.title || ''} ${prompt}`, 4);
      } catch {
        templateGuidance = '';
      }
    }
    if (templateGuidance) effectivePrompt = `${effectivePrompt}

${templateGuidance}`;
    // The default executor uses the verified local compiler when a prefilled
    // process starter applies, and falls back to the bounded task-plan-driven
    // scaffold AI author for general V3 multi-entity workspaces.
    const exactDevelopmentPrompt = Boolean(inputHash && effectivePrompt === DEVELOPMENT_PROMPT + '\nDevelopment input: ' + inputHash);
    const developmentSource = (!useHarness && !offlineDemo && engine === 'v2' && !continuation && !images.length && exactDevelopmentPrompt)
      ? readCurrentDevelopmentInput(store.projectDir(project.id), fresh, {expectedDevelopmentInputHash: inputHash})
      : null;
    const compiledOnly = Boolean(developmentSource && canCompileAdoptedApplication({store, projectId: project.id, workspace: workspaceService, source: developmentSource}));
    const scaffoldModelAuthor = Boolean(!compiledOnly && developmentSource?.record?.input?.applicationProfile?.schema === APPLICATION_PROFILE_SCHEMA_V3 && modelClient && modelConfigured);
    if (compiledOnly || scaffoldModelAuthor) useHarness = true;
    let run;
    try {
      run = runService.begin(project, { prompt: effectivePrompt, continuation, images, inputHash, businessVersion,
        model: compiledOnly ? 'local' : scaffoldModelAuthor ? modelSelection.model : useHarness ? harnessConfig.model : modelSelection.model });
    } catch (err) {
      if (err && err.code === 'busy') throw new HttpError(409, 'busy', 'busy');
      throw err;
    }
    if (pendingFeedback || coverageApplied) {
      store.updateProject(project.id, (current) => ({
        ...current,
        ...(pendingFeedback ? { feedbackAppliedIteration: current.iteration } : {}),
        ...(coverageApplied ? { coverageAppliedIteration: current.iteration } : {}),
        updatedAt: nowIso(),
      }));
    }
    if (!continuation) {
      void projectTitleService.onUserMessage(project.id, prompt, { runId: run.id });
    }
    const loopConfigForRun = engine === 'v2'
      ? { ...V2_LOOP_CONFIG, ...(options.loopConfig || {}) }
      : loopConfig;
    const browserController = engine === 'v2' && !useHarness ? createBrowserController(project.id) : null;
    const publish = engine === 'v2' ? createV2PublishRunner(project.id, run.id) : null;
    const publishRunner = publish && run.rdl?.packageIdentity?.source === 'confirmed-space-release'
      ? createPublicationRunner({store, runService, projectId:project.id, runId:run.id, workspace:workspaceService,
          applicationDelivery, harness:useHarness, publish}) : publish;
    let supportsImageInput = false;
    try { supportsImageInput = useHarness && !compiledOnly && !scaffoldModelAuthor ? harnessAdapter?.capabilities?.images === true
      : modelSupportsImages(modelSelection, modelRegistry); } catch { supportsImageInput = false; }
    const loopOptions = {
      store,
      events,
      project: store.readProject(project.id),
      run,
      continuation,
      images: executionImages,
      ...(useHarness ? {imageEvidence} : {}),
      modelClient,
      systemPrompt,
      releaseService: engine === 'v2' ? null : releaseService,
      requirementsService: engine === 'v2' ? null : requirementsService,
      modelSelection,
      config: loopConfigForRun,
      engine,
      ...(engine === 'v2'
        ? {
            sessionStore,
            workspace: workspaceService,
            browserController,
            publishRunner,
            supportsImages: supportsImageInput,
          }
        : (closedLoopEnabled
            ? {
                statusSummary: () => safeStatus(project.id),
                statusBuilder: () => safeStatus(project.id),
                gateRunner: () => gateForRun(project.id),
                verificationRunner: () => verificationForRun(project.id),
                autoVerify: () => verificationForRun(project.id),
              }
            : {})),
      hooks: {
        onFinished: (info) => {
          runService.finish(loop);
          if (browserController) {
            // 关闭该 run 的浏览器会话，避免残留 Chrome。
            void Promise.resolve().then(() => browserController.close()).catch(() => {});
          }
          try {
            syncProjectLedger(project.id);
          } catch {
            /* 台账同步失败不阻断 run 结束 */
          }
          if (typeof hooks.onRunFinished === 'function') {
            try {
              hooks.onRunFinished(info);
            } catch {
              /* 忽略测试 hook 异常 */
            }
          }
        },
      },
    };
    const loop = useHarness
      ? new DeepSeekHarnessExecutor({
          ...loopOptions,
          adapter: harnessAdapter,
          config: compiledOnly
            ? {compiledOnly: true, model: 'local'}
            : scaffoldModelAuthor
              ? {scaffoldModelAuthor: true, model: modelSelection.model, reasoningEffort: modelSelection.reasoningEffort ?? null, maxRepairs: 2, timeoutMs: 8 * 60 * 1000}
              : harnessConfig,
          prompt: effectivePrompt,
          applicationDelivery,
        })
      : new RunLoop(loopOptions);
    runService.attach({ projectId: project.id, runId: run.id, loop });
    // A bounded generation run may reuse deterministic replay of identical
    // release bytes. Every tool still rereads current working/access authority;
    // the verifier keys replay by complete content, external pins and validators.
    withRequirementsReleaseReadScope(() => loop.start()).catch(() => {
      /* loop 内部已把失败写入 run_finished */
    });
    return run;
  }

  // ---------- API handlers ----------
  function handleRequirementMigrationGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { migration: requirementMigrationService.proposals(pid) });
  }

  async function handleRequirementMigrationPost(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    try {
      const result = requirementMigrationService.apply(pid, body.mappings);
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      if (err && (err.code === 'not-found' || err.code === 'no-ir')) throw new HttpError(404, err.message, err.code);
      if (err && (err.code === 'invalid-source' || err.code === 'invalid-ref')) throw new HttpError(400, err.code, err.message);
      throw err;
    }
  }

  async function handleAssumptionConfirm(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    try {
      const result = requirementsService.confirmAssumption(pid, {
        id: body.id,
        decision: body.decision || 'confirmed',
        note: body.note || '',
        confirmedBy: body.confirmedBy || 'user',
      });
      sendJson(res, 200, { ok: true, assumption: result.assumption });
    } catch (err) {
      if (err && err.code === 'not-found') throw new HttpError(404, err.message, 'not-found');
      if (err && err.code === 'invalid-assumption') throw new HttpError(400, err.message, 'invalid-assumption');
      throw err;
    }
  }

  function handleRequirementTemplatesGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { templates: requirementTemplateService.list(), match: requirementTemplateService.match(pid) });
  }

  function handleAcceptanceCoverageGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { acceptanceCoverage: acceptanceCoverageService.build(pid) });
  }

  function handleReviewChecklistGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { checklist: requirementsReviewChecklistService.build(pid) });
  }

  function handleRemediationGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { remediation: remediationService.build(pid) });
  }

  function handleRequirementsCoverageGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { coverage: requirementsCoverageService.build(pid) });
  }

  function handleRequirementsQualityGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { quality: requirementsQualityService.build(pid) });
  }

  async function handleIterationsGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { iterations: projectBaselineService.listIterations(pid), project: store.readProject(pid) });
  }

  async function handleIterationsPost(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    try {
      const result = projectBaselineService.startIteration(pid, { feedback: body.feedback, note: body.note });
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      if (err && err.code === 'not-found') throw new HttpError(404, "Project not found.", 'not-found');
      throw err;
    }
  }

  function handleBaselinesGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { baselines: projectBaselineService.listBaselines(pid), project: store.readProject(pid) });
  }

  async function handleBaselinesPost(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    try {
      const result = projectBaselineService.saveBaseline(pid, { note: body.note, createdBy: body.createdBy || 'system' });
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      if (err && err.code === 'no-ir') throw new HttpError(409, 'no-requirement-ir', err.message);
      if (err && err.code === 'quality-incomplete') throw new HttpError(409, 'requirements-quality-incomplete', err.message);
      if (err && err.code === 'coverage-incomplete') throw new HttpError(409, 'requirements-coverage-incomplete', err.message);
      throw err;
    }
  }

  function handleBaselineGet(res, pid, version) {
    requireProject(pid);
    const baseline = projectBaselineService.readBaseline(pid, version);
    if (!baseline) throw new HttpError(404, "Requirements baseline not found.", 'not-found');
    sendJson(res, 200, { baseline });
  }

  function handleBaselineDiffGet(req, res, pid) {
    requireProject(pid);
    let params;
    try { params = new URL(req.url, 'http://localhost').searchParams; } catch { params = new URLSearchParams(); }
    const from = params.get('from');
    const to = params.get('to');
    if (!from || !to) throw new HttpError(400, 'invalid-diff', "Both from and to baseline versions are required.");
    try {
      sendJson(res, 200, { diff: projectBaselineService.diff(pid, from, to) });
    } catch (err) {
      if (err && err.code === 'not-found') throw new HttpError(404, "Baseline version not found.", 'not-found');
      throw err;
    }
  }

  function handleConfirmationsGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { confirmations: projectBaselineService.listConfirmations(pid), project: store.readProject(pid) });
  }

  async function handleConfirmationsPost(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    try {
      const confirmation = projectBaselineService.confirm(pid, {
        type: body.type,
        targetVersion: body.targetVersion,
        reqId: body.reqId,
        note: body.note,
        confirmedBy: body.confirmedBy,
      });
      sendJson(res, 200, { ok: true, confirmation });
    } catch (err) {
      if (err && err.code === 'not-found') throw new HttpError(404, err.message, 'not-found');
      if (err && (err.code === 'invalid-type' || err.code === 'invalid-target')) throw new HttpError(400, err.code, err.message);
      throw err;
    }
  }

  function handleTraceGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { trace: traceMapService.build(pid) });
  }


  function healthPayload() {
    return {
      ok: true,
      version: SERVER_VERSION,
      ...(options.studioInstanceId ? {studioInstanceId:options.studioInstanceId} : {}),
      engine,
      loopVersion: LOOP_VERSION,
      modelConfigured,
      generationExecutor,
      model: modelName,
      defaultModelSelection,
      modelProviders: publicProviders(modelRegistry.providers),
      baseUrlHost,
      authoringRoutes: {
        requirements: typeof options.requirementsStructuralAuthor==='function'&&typeof options.requirementsRouteAuthor==='function'?'server-injected-artifact':null,
        structural: typeof options.requirementsStructuralAuthor==='function'?'server-injected-artifact':null,
        routing: typeof options.requirementsRouteAuthor==='function'?'server-injected-artifact':null,
        environment: typeof options.requirementsEnvironmentAuthor==='function'?'server-injected-artifact':null,
        ...(typeof options.requirementsReviewAuthor==='function'?{review:'server-injected-artifact'}:{}),
        label: [options.requirementsStructuralAuthor,options.requirementsRouteAuthor,options.requirementsEnvironmentAuthor].some(value=>typeof value==='function')
          &&typeof options.requirementsAuthorLabel==='string'&&/^[\p{L}\p{N} ._/-]{1,80}$/u.test(options.requirementsAuthorLabel)?options.requirementsAuthorLabel:null,
      },
      demo: offlineDemo
        ? {
            enabled: true,
            mode: 'offline-example',
            modeLabel: RDL_DEMO_MODE_LABEL,
            sessionsEndpoint: '/api/rdl-demo/sessions',
            // 实例标识只用于“重复双击只打开同一实例”的握手；不包含真实目录。
            instance: demoInstance
              ? {
                  instanceId: demoInstance.instanceId ?? null,
                  dataRootId: demoInstance.dataRootId ?? null,
                  port: state.port ?? demoInstance.port ?? null,
                }
              : null,
            note: "Offline example with predefined parsing and template behavior. It does not read the production .env, load a provider, or request models or external resources.",
          }
        : null,
    };
  }

  async function handleCreateProject(req, res) {
    const body = await readJsonBody(req);
    const requestedTitle = typeof body.title === 'string' ? body.title.trim() : '';
    const project = store.createProject({
      title: requestedTitle || "Untitled project",
      titleSource: !requestedTitle ? 'fallback' : body.titleSource === 'opening' ? 'opening' : 'user',
    });
    if (['rdl-v2', 'kernel'].includes(options.newTrialBackend)) {
      configureTrialBackend(store.projectDir(project.id), options.newTrialBackend);
    }
    const requestedMode = body && body.mode === 'fast' ? 'fast' : 'strict';
    const next = store.updateProject(project.id, (current) => ({ ...current, engine, irRequired: engine === 'v2', deliveryMode: requestedMode, updatedAt: nowIso() }));
    if (engine === 'v2') {
      try { workspaceService.ensure(project.id); } catch { /* 工作区创建失败不阻断建项目 */ }
    }
    sendJson(res, 200, { project: options.newTrialBackend === 'kernel' ? { ...next, trialBackend: 'kernel' } : next });
  }

  function modelCatalogPayload() {
    return {
      providers: publicProviders(modelRegistry.providers),
      defaultSelection: defaultModelSelection,
      defaultProvider: modelRegistry.defaultProvider,
      defaultModel: modelRegistry.defaultModel,
    };
  }

  async function reloadModelRegistry() {
    const fresh = loadModelProviders(env, readModelSettings(dataRoot));
    modelRegistry.providers = fresh.providers;
    modelRegistry.defaultProvider = fresh.defaultProvider;
    modelRegistry.defaultModel = fresh.defaultModel;
    defaultModelSelection = resolveSelection(null, modelRegistry);
    if (modelClient && modelClient.clients) modelClient.clients.clear();
    if (modelClient && 'defaultSelection' in modelClient) modelClient.defaultSelection = resolveSelection(null, modelRegistry);
    if (modelClient && 'configured' in modelClient) modelClient.configured = modelRegistry.providers.some((provider) => provider.configured);
    await projectDeployment.invalidateModelRuntime();
  }

  async function handleModelsConfig(req, res) {
    const body = await readJsonBody(req);
    try {
      upsertProviderSettings(dataRoot, body);
      await reloadModelRegistry();
      sendJson(res, 200, { ok: true, catalog: modelCatalogPayload() });
    } catch (err) {
      throw new HttpError(400, err.code || 'invalid-provider', err.message || "Model configuration failed.");
    }
  }

  async function handleModelsDiscover(req, res) {
    const body = await readJsonBody(req);
    const provider = body.provider ? modelRegistry.providers.find((item) => item.id === String(body.provider)) : null;
    const baseUrl = String(body.baseUrl || (provider && provider.baseUrl) || '');
    const apiKey = String(body.apiKey || (provider && provider.apiKey) || '');
    try {
      const models = await discoverProviderModels({ baseUrl, apiKey });
      sendJson(res, 200, { ok: true, models, baseUrl });
    } catch (err) {
      throw new HttpError(err.status === 401 ? 401 : 400, err.code || 'discover-failed', err.message || "Failed to retrieve the model list.");
    }
  }

  function handleModels(res) {
    sendJson(res, 200, modelCatalogPayload());
  }

  function handleProjectModelSelectionGet(res, pid) {
    const project = requireProject(pid);
    sendJson(res, 200, {
      catalog: modelCatalogPayload(),
      selection: resolveSelection(project.modelSelection, modelRegistry),
    });
  }

  function projectChatOptions(pid) {
    const project = store.readProject(pid);
    const selection = resolveSelection(project && project.modelSelection, modelRegistry);
    return { provider: selection.provider, model: selection.model, reasoningEffort: selection.reasoningEffort };
  }

  async function handleProjectModelSelectionPut(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    const provider = modelRegistry.providers.find((item) => item.id === String(body.provider || ''));
    const model = provider && provider.models.find((item) => item.id === String(body.model || ''));
    if (!provider || !model) throw new HttpError(400, 'invalid-model', `Unknown provider/model: ${String(body.provider || '')}/${String(body.model || '')}`);
    const effort = String(body.reasoningEffort || model.reasoning.defaultEffort || '');
    if (effort && !model.reasoning.efforts.some((item) => item.id === effort)) throw new HttpError(400, 'invalid-reasoning-effort', `Model ${model.id} does not support reasoning effort: ${effort}`);
    const selection = { provider: provider.id, model: model.id, reasoningEffort: effort };
    store.updateProject(pid, (current) => ({ ...current, modelSelection: selection, updatedAt: nowIso() }));
    await projectDeployment.invalidateModelRuntime(pid);
    sendJson(res, 200, { ok: true, selection });
  }

  /** 项目引擎设置只读视图：dslRequired 是投影候选闸门开关（默认关闭）。 */
  function handleEngineSettingsGet(res, pid) {
    const project = requireProject(pid);
    sendJson(res, 200, {
      engine,
      irRequired: Boolean(project.irRequired),
      dslRequired: project.dslRequired === true,
      deliveryMode: project.deliveryMode || 'strict',
    });
  }

  /** 只做 dslRequired 开关：不接受 scope/baseline/adoption 等任何信任字段。 */
  async function handleEngineSettingsPut(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
    if (keys.length !== 1 || keys[0] !== 'dslRequired' || typeof body.dslRequired !== 'boolean') {
      throw new HttpError(400, 'INPUT_INVALID', "engine-settings accepts only {dslRequired:boolean}.");
    }
    const updated = store.updateProject(pid, (current) => ({ ...current, dslRequired: body.dslRequired, updatedAt: nowIso() }));
    const runId = updated.activeRunId;
    if (runId) {
      try { events.append(pid, runId, 'project_settings_updated', { dslRequired: body.dslRequired }); } catch { /* 设置写入不因事件失败回滚 */ }
    }
    sendJson(res, 200, { ok: true, dslRequired: body.dslRequired, project: updated });
  }

  async function handleProjectTitlePut(req, res, pid) {
    const project = requireProject(pid);
    const body = await readJsonBody(req);
    const title = compactProjectTitle(body.title || '');
    if (!title) {
      sendJson(res, 400, { ok: false, error: 'invalid-title' });
      return;
    }
    if (projectTitleTooLong(title)) {
      sendJson(res, 400, {
        ok: false,
        error: 'project-title-too-long',
        message: `Project names must be ${PROJECT_TITLE_MAX_LENGTH} characters or fewer.`,
      });
      return;
    }
    const updated = store.updateProject(pid, (current) => ({
      ...current,
      title,
      titleSource: 'user',
      titleProvider: null,
      titleMessageSeqs: [],
      titleUpdatedAt: nowIso(),
      updatedAt: nowIso(),
    }));
    const runId = project.activeRunId;
    if (runId) {
      try {
        events.append(pid, runId, 'project_title_updated', { title, source: 'user', provider: null, messageSeqs: [] });
      } catch {
        /* 标题写入不因事件失败回滚 */
      }
    }
    sendJson(res, 200, { ok: true, project: updated });
  }

  function handleListProjects(res) {
    const projects = store.listProjects().map((project) => ({
      id: project.id,
      title: project.title,
      ...(trialBackend(store.projectDir(project.id)) === 'kernel' && { trialBackend: 'kernel' }),
      ...(['prototype','provider'].includes(project.titleSource)?{titleSource:project.titleSource,
        titleZh:/[a-z]/iu.test(project.title)?readDraftTranslations(store.projectDir(project.id)).entries.find(row=>row.text===project.title)?.translation:undefined}:{}),
      updatedAt: project.updatedAt,
      previewRevision: project.previewRevision || null,
    }));
    sendJson(res, 200, { projects });
  }

  function attachmentsDir(pid) {
    const dir = path.join(store.projectDir(pid), 'attachments');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function decodeImageDataUrl(value) {
    if (typeof value !== 'string') return null;
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/.exec(value.trim());
    if (!match) return null;
    const mime = match[1];
    let buffer;
    try {
      buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    } catch {
      return null;
    }
    let ext = null;
    if (mime === 'image/png' && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) ext = 'png';
    else if (mime === 'image/jpeg' && buffer[0] === 0xff && buffer[1] === 0xd8) ext = 'jpg';
    else if (mime === 'image/gif' && buffer.slice(0, 4).toString('ascii') === 'GIF8') ext = 'gif';
    else if (mime === 'image/webp' && buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') ext = 'webp';
    if (!ext) return null;
    if (buffer.length > 8 * 1024 * 1024) return null;
    return { buffer, mime, ext };
  }

  function saveMessageImages(pid, rawImages, rawDescriptions = []) {
    let list = Array.isArray(rawImages) ? rawImages.slice(0, 4) : [];
    let descriptions = [];
    const typed = list.some(image => image?.id || image?.annotations);
    if (typed) {
      try {
        list = normalizeConversationImages(rawImages);
        descriptions = normalizeImageDescriptions(rawDescriptions, list);
      } catch (error) { throw new HttpError(error.status ?? 400, error.message, error.code ?? 'invalid-image'); }
    }
    const saved = [];
    let total = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const decoded = decodeImageDataUrl(raw.dataUrl);
      if (!decoded) throw new HttpError(400, 'invalid-image', "Unsupported image format or size. Use PNG, JPEG, WebP or GIF, at most 8 MB per image.");
      total += decoded.buffer.length;
      if (total > 16 * 1024 * 1024) throw new HttpError(400, 'image-too-large', "Total image size exceeds 16 MB.");
      const id = newId('att');
      const filename = `${id}.${decoded.ext}`;
      fs.writeFileSync(path.join(attachmentsDir(pid), filename), decoded.buffer);
      saved.push({
        id,
        url: `/api/projects/${encodeURIComponent(pid)}/attachments/${filename}`,
        mime: decoded.mime,
        name: String(raw.name || filename).slice(0, 120),
        note: typed ? raw.note : String(raw.note || '').slice(0, 1000),
        ...(typed ? {originalId: raw.id, evidenceHash: raw.evidenceHash, annotations: raw.annotations,
          ...(descriptions.some(item => item.imageId === raw.id) ? {description: descriptions.find(item => item.imageId === raw.id).text} : {})} : {}),
        size: decoded.buffer.length,
        dataUrl: raw.dataUrl,
      });
    }
    return saved;
  }

  function handleAttachmentGet(res, pid, filename) {
    requireProject(pid);
    const name = String(filename || '');
    if (!/^att_[A-Za-z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/.test(name)) throw new HttpError(404, "Attachment not found.", 'not-found');
    let buffer;
    try {
      buffer = fs.readFileSync(path.join(attachmentsDir(pid), name));
    } catch (err) {
      if (err && err.code === 'ENOENT') throw new HttpError(404, "Attachment not found.", 'not-found');
      throw err;
    }
    const ext = path.extname(name).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': buffer.length,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buffer);
  }

  function syncKnowledgeConversation(pid) {
    const { events: pending, ...view } = knowledgeWorkbench.conversation(store.projectDir(pid));
    if (pending.length) {
      // The revision transaction is the durable source. Replay missing events after a restart.
      const written = new Set(store.readRunEvents(pid, EXPENSE_CHAT_RUN).map(event => event.payload?.knowledgeEventId));
      for (const entry of pending) {
        if (!written.has(entry.id)) events.append(pid, EXPENSE_CHAT_RUN, entry.type, entry.payload);
      }
    }
    return view;
  }

  function knowledgeHttpError(error) {
    if (Number.isInteger(error.status)) return new HttpError(error.status, error.message, error.code);
    return error;
  }

  async function handleMessages(req, res, pid) {
    const body = await readJsonBody(req);
    const project = requireProject(pid);
    let text = typeof body.text === 'string' ? body.text : '';
    if (text.length > 20000) throw new HttpError(400, 'Messages can contain up to 20,000 characters. Submit a smaller message.', 'ENGINEERING_MESSAGE_TOO_LONG');
    const projectDir = store.projectDir(pid);
    const expense = knowledgeWorkbench.initialized(projectDir) || (startsExpenseConversation(text) && !project.previewRevision &&
      !store.readAllEvents(pid).some(event => event.type === 'user_message'));
    if (runService.active && (!expense || runService.active.projectId === pid)) {
      sendJson(res, 409, { accepted: false, error: 'busy' });
      return;
    }
    if (expense) {
      try {
        const result = knowledgeWorkbench.message(projectDir, {...body, text: text || "Review this prototype feedback screenshot."}, () => {
          const saved = saveMessageImages(pid, body.images);
          if (!text && !saved.length) throw new HttpError(400, "Enter requirements or attach a feedback screenshot.", 'invalid-text');
          return saved.map(({dataUrl, ...attachment}) => attachment);
        });
        syncKnowledgeConversation(pid);
        if (project.titleSource === 'fallback') {
          const title = "Travel expenses";
          store.updateProject(pid, current => ({...current, title, titleSource: 'knowledge', updatedAt: nowIso()}));
          events.append(pid, EXPENSE_CHAT_RUN, 'project_title_updated', {title, source: 'knowledge'});
        }
        return sendJson(res, 202, {accepted: true, mode: 'expense', ...result});
      } catch (error) {
        throw knowledgeHttpError(error);
      }
    }
    let inputHash = null, businessVersion = null;
    if (project.rdlMode?.packageIdentity?.source === 'confirmed-space-release') {
      try {
        const {record} = readCurrentDevelopmentInput(projectDir, project, {expectedDevelopmentInputHash: body.expectedDevelopmentInputHash});
        inputHash = record.input.inputHash;
        businessVersion = record.input.businessVersion?.id ?? null;
      } catch (error) {
        throw new HttpError(error.status ?? 409, error.message, error.code ?? 'DEVELOPMENT_INPUT_INVALID');
      }
    } else if (Object.hasOwn(body, 'expectedDevelopmentInputHash')) {
      throw new HttpError(409, 'The requested development input has not been adopted for this project.', 'DEVELOPMENT_INPUT_NOT_ADOPTED');
    }
    assertHarnessAdmission(project, body.images);
    const images = saveMessageImages(pid, body.images, body.imageDescriptions);
    if (!text.trim() && images.length === 0) {
      sendJson(res, 400, { accepted: false, error: 'invalid-text' });
      return;
    }
    if (!text.trim() && images.length > 0) text = 'Review the attached user image evidence and continue the current engineering task.';
    // 用新消息继续时放弃待答卡（不回答旧问题）
    if (project.clarification && project.clarification.pendingQuestionId) {
      store.updateProject(pid, (current) => ({
        ...current,
        clarification: { ...current.clarification, pendingQuestionId: null },
        updatedAt: nowIso(),
      }));
    }
    const fresh = store.readProject(pid);
    if (fresh.previewRevision && /(变更|修改|改成|改为|去掉|删除|反转|新增|换成)/.test(text)) {
      store.updateProject(pid, (current) => ({
        ...current,
        pendingChange: true,
        pendingChangeText: text.slice(0, 500),
        pendingChangeAt: nowIso(),
        changeState: 'open',
      }));
    }
    const run = startRun(fresh, { prompt: text, images, inputHash, businessVersion });
    sendJson(res, 202, { accepted: true, runId: run.id });
  }

  // The HTTP route registers the same closed action/field contract as the service and
  // the tool JSON schema (T06a). New optional fields must be added in all three places.
  function validateRequirementsModelBody(body){
    const contract=requirementsActionContract();
    if(!body||typeof body!=='object'||Array.isArray(body))throw new HttpError(400,"The request body must be a JSON object.",'REQUIREMENTS_INPUT_INVALID');
    if(typeof body.action!=='string'||!contract.actions.includes(body.action))throw new HttpError(400,`Unknown action: ${String(body.action)}`,'REQUIREMENTS_INPUT_INVALID');
    const allowed=['action','expectedRevision',...contract.fields[body.action]];
    const unknown=Object.keys(body).filter(key=>!allowed.includes(key));
    if(unknown.length)throw new HttpError(400,`action ${body.action} does not accept fields ${unknown[0]}: HTTP, tool schemas and server-side closed validation must agree.`,'REQUIREMENTS_INPUT_INVALID');
    if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw new HttpError(400,"expectedRevision must be a nonnegative integer.",'REQUIREMENTS_INPUT_INVALID');
    return body;
  }

  // T13 download chain: the descriptor, the package bytes and the sidecar bytes all
  // come from the same exclusive export file; the HTTP route never re-stringifies a
  // package to pretend it is the downloaded file.
  function requirementsPackageHttpError(error){
    const code=error?.code??'REQUIREMENTS_PACKAGE_EXPORT_FAILED';
    const message=String(error?.message??error);
    const conflict=code.startsWith('PACKAGE_')||code.startsWith('REQUIREMENTS_COMPOSITION')||code==='REQUIREMENTS_PACKAGE_INVALID_STATE'||code==='REQUIREMENTS_PACKAGE_FILE_INTEGRITY';
    return new HttpError(conflict?409:code==='REQUIREMENTS_NOT_INITIALIZED'?400:500,message,code);
  }
  function handleRequirementsCurrentPins(res,pid){
    requireProject(pid);
    try{ sendJson(res,200,getCurrentRequirementsPins(store.projectDir(pid))); }
    catch(error){ throw requirementsPackageHttpError(error); }
  }
  function packageDownloadPaths(pid){
    const base=`/api/projects/${pid}/requirements-model`;
    return {descriptor:`${base}/package`,download:`${base}/package/download`,sidecar:`${base}/package/download.sha256`,currentPins:`${base}/current-pins`};
  }
  // N08: trusted human adoption of the CURRENT package. The body may pin identity
  // (expectedRevision / expectedPins) and explain itself, but the server re-reads the
  // authoritative current pins, re-verifies the exact package bytes and re-consumes them.
  // A body field such as `ready`/`trusted` is never read, and a stale package is refused.
  async function handleRequirementsPackageAdoptPost(req,res,pid){
    requireProject(pid);
    const body=await readJsonBody(req);
    if(!body||typeof body!=='object'||Array.isArray(body))throw new HttpError(400,"The request body must be a JSON object.",'REQUIREMENTS_INPUT_INVALID');
    const allowed=['expectedRevision','expectedPins','note'];
    const unknown=Object.keys(body).filter(key=>!allowed.includes(key));
    if(unknown.length)throw new HttpError(400,`adopt does not accept fields ${unknown[0]}: only expectedRevision, expectedPins and note are allowed; clients cannot declare ready or trusted.`,'REQUIREMENTS_INPUT_INVALID');
    if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw new HttpError(400,"expectedRevision must be a nonnegative integer.",'REQUIREMENTS_INPUT_INVALID');
    if(!body.expectedPins||typeof body.expectedPins!=='object'||Array.isArray(body.expectedPins))throw new HttpError(400,"expectedPins must be an object declaring the observed specHash to prevent drift.",'REQUIREMENTS_INPUT_INVALID');
    const projectDir=store.projectDir(pid);
    const current=readRequirementsModel(projectDir);
    if(current.revision!==body.expectedRevision)throw new HttpError(409,"The requirements version changed. Reload the current specification and package before adoption.",'REVISION_CONFLICT');
    // Authoritative identity: the server recomputes; the body is only a drift guard.
    const pins=getCurrentRequirementsPins(projectDir);
    if(pins.developmentRelease?.allowed!==true){
      throw new HttpError(409,`The current package cannot enter development (${(pins.developmentRelease?.blockers??[]).map(item=>item.code).join(", ")||pins.developmentRelease?.reason||'unknown'})`,'rdl-package-not-releasable');
    }
    if(body.expectedPins.specHash&&body.expectedPins.specHash!==pins.specHash){
      throw new HttpError(409,"Package identity drifted: the observed specHash differs from the authoritative pin. Download and verify the bytes again.",'rdl-package-drift');
    }
    // Reading the export re-serializes and re-verifies the exclusive file; a tampered file
    // surfaces here and must be a 409 refusal, never a 500.
    let bundle=null;
    try{bundle=readRequirementsPackageDownload(projectDir).bundle;}
    catch(error){throw new HttpError(409,"Package byte evidence is unreadable or inconsistent ("+(error.code??'unknown')+"): adoption refused.",'rdl-package-bytes-mismatch');}
    if(bundle.fileEvidence?.sha256){
      const bytes=fs.readFileSync(bundle.fileEvidence.filePath);
      const digest=createHash('sha256').update(bytes).digest('hex');
      if(digest!==bundle.fileEvidence.sha256)throw new HttpError(409,"The package bytes differ from the sidecar. Adoption refused.",'rdl-package-bytes-mismatch');
      const pkg=JSON.parse(bytes.toString('utf8'));
      const verification=verifyRequirementsPackageV4(pkg,{expectedPins:pins.pins});
      if(verification.ready!==true)throw new HttpError(409,`Package revalidation failed (${verification.status}): adoption blocked.`,'rdl-package-verify-failed');
      const consumer=consumeRequirementsPackageV4(pkg,{expectedPins:pins.pins});
      if(consumer.ok!==true)throw new HttpError(409,`Package consumption refused (${consumer.code}): adoption blocked.`,'rdl-package-consumer-rejected');
      const developmentInput=buildDevelopmentInput({consumedPackage:consumer});
      const written=writeDevelopmentInput(projectDir,developmentInput);
      setProjectRdlMode(store,pid,{packageIdentity:developmentInput.packageIdentity,developmentInputHash:written.sha256});
      try{
        const runs=store.listRuns(pid);
        const rid=runService.active&&runService.active.projectId===pid?runService.active.runId:(runs[0]&&runs[0].id);
        if(rid)events.append(pid,rid,'rdl_package_adopted',{packageId:pkg.packageId??null,specHash:pins.specHash,revision:current.revision,developmentInputHash:written.sha256,adoptedBy:'local_human_review'});
      }catch{/* 事件失败不影响采纳结果 */}
      sendJson(res,200,{ok:true,adopted:true,packageId:pkg.packageId??null,specHash:pins.specHash,revision:current.revision,packageSha256:digest,developmentInputHash:written.sha256,mode:'rdl',note:'Adoption records the human decision to develop from this exact package; it is not business acceptance.'});
      return;
    }
    throw new HttpError(409,"The current package lacks verifiable byte evidence (sidecar/hash). Adoption blocked.",'rdl-package-evidence-missing');
  }
  function handleRequirementsPackageDescriptor(res,pid){
    requireProject(pid);
    try{
      const {descriptor}=readRequirementsPackageDownload(store.projectDir(pid));
      const paths=packageDownloadPaths(pid);
      sendJson(res,200,{...descriptor,downloadUrl:paths.download,sidecarUrl:paths.sidecar,currentPinsUrl:paths.currentPins,descriptorUrl:paths.descriptor});
    }catch(error){ throw requirementsPackageHttpError(error); }
  }
  function handleRequirementsPackageDownload(res,pid,kind){
    requireProject(pid);
    try{
      const {bundle}=readRequirementsPackageDownload(store.projectDir(pid));
      if(kind==='sidecar'){
        const bytes=fs.readFileSync(bundle.fileEvidence.sidecarPath);
        sendBytes(res,200,bytes,{
          'Content-Disposition':`attachment; filename="${bundle.fileEvidence.sidecarName}"`,
          'X-Requirements-Package-Sha256':bundle.fileEvidence.sha256,
          'X-Requirements-Package-Bytes':String(bundle.fileEvidence.bytes),
          'X-Requirements-Package-Revision':String(bundle.fileEvidence.revision??''),
        },'application/json; charset=utf-8');
        return;
      }
      const {bytes,sha256}=readRequirementsPackageFileBytes(bundle.fileEvidence);
      sendBytes(res,200,bytes,{
        'Content-Disposition':`attachment; filename="${bundle.fileEvidence.fileName}"`,
        'X-Requirements-Package-Sha256':sha256,
        'X-Requirements-Package-Bytes':String(bytes.length),
        'X-Requirements-Package-Id':String(bundle.package.packageId??''),
        'X-Requirements-Package-Revision':String(bundle.package.revision??''),
        'X-Requirements-Package-Spec-Sha256':String(bundle.package.pins?.specHash??''),
        'X-Requirements-Package-Current-Checked-At':new Date().toISOString(),
      },'application/json; charset=utf-8');
    }catch(error){ throw requirementsPackageHttpError(error); }
  }

  async function handleRequirementsCompile(req,res,pid) {
    const project=requireProject(pid),body=await readJsonBody(req);
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['expectedRevision','contextAssemblyMode'].includes(key))||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw new HttpError(400,"Only the current expectedRevision and an explicit contextAssemblyMode are accepted.",'REQUIREMENTS_INPUT_INVALID');
    // N09: the request may pick the assembly variant of the NEW policy (control|compact) but
    // may never ask for the legacy policy: legacy eligibility comes from persisted session
    // state, not from a request deciding to downgrade. A composed session always compiles
    // under the new policy.
    if(body.contextAssemblyMode!==undefined&&!['control','compact'].includes(body.contextAssemblyMode))throw new HttpError(400,"contextAssemblyMode must be control or compact; requests cannot select legacy.",'REQUIREMENTS_INPUT_INVALID');
    const current=readRequirementsModel(store.projectDir(pid));
    if(current.revision!==body.expectedRevision)throw new HttpError(409,"Refresh the requirements version before analysis.",'REVISION_CONFLICT');
    if(!current.initialized)throw new HttpError(400,"Record the actual original requirements first.",'REQUIREMENTS_NOT_INITIALIZED');
    if(!current.sourceCurrent)throw new HttpError(409,"Review and synchronize changed imported sources first.",'REQUIREMENTS_SOURCE_STALE');
    if(!modelConfigured)throw new HttpError(503,"Configure a model before AI analysis and clarification.",'MODEL_NOT_CONFIGURED');
    if(runService.busy)throw new HttpError(409,"A task is already running.",'busy');
    const selection=resolveSelection(project.modelSelection,modelRegistry),controller=new AbortController();
    const run=runService.begin(project,{prompt:"Analyze the recorded generic requirement sources and propose DSL candidates and clarification questions in the requirements phase only.",model:selection.model,scope:'requirements_candidate_only'});
    const loop={stop:()=>controller.abort()};runService.attach({projectId:pid,runId:run.id,loop});
    const now=()=>Date.now();
    const deadlineAt=new Date(now()+90000).toISOString();
    const timer=setTimeout(()=>controller.abort(),90000);timer.unref();
    const responses=[];let report,error;
    try {
      const compilerPolicy=body.contextAssemblyMode??(current.composition?'control':'legacy');
      report=await runRequirementCompilation(store.projectDir(pid),{expectedRevision:body.expectedRevision,modelClient,selection,deadlineAt,now,signal:controller.signal,compilerPolicy,onEvent(type,data){if(type==='model_response')responses.push(data);events.append(pid,run.id,type,data);}});
      events.append(pid,run.id,'assistant_message',{text:report.summary,scope:'requirements_candidate_only'});
    } catch(caught) {error=caught;report=caught.compilationReport;}
    finally {
      clearTimeout(timer);
      const status=error?(controller.signal.aborted?'stopped':'failed'):'completed',endedAt=nowIso();
      const numericUsage={};for(const item of responses)for(const [key,value] of Object.entries(item.usage??{}))if(typeof value==='number')numericUsage[key]=(numericUsage[key]??0)+value;
      const usage=report?.usage??(Object.keys(numericUsage).length?numericUsage:null),calls=report?.calls??responses.length;
      try {
        store.updateRun(pid,run.id,{status,endedAt,scope:'requirements_candidate_only',calls,toolCalls:report?.toolCalls??responses.reduce((n,r)=>n+r.toolCalls.length,0),usage,usageMissing:report?.usageMissing??responses.some(r=>!r.usage),compilation:report??null,error:error?.message??null});
        store.updateProject(pid,p=>p.activeRunId===run.id?{...p,activeRunId:null,updatedAt:endedAt}:p);
        events.append(pid,run.id,'run_finished',{status,usage,calls,error:error?.message??null,scope:'requirements_candidate_only'});
      } finally {runService.finish(loop);}
    }
    if(error){
      const status=['REVISION_CONFLICT','REQUIREMENTS_SOURCE_STALE'].includes(error.code)?409:controller.signal.aborted?408:502;
      if(!report)throw new HttpError(status,error.message,error.code??'REQUIREMENTS_COMPILATION_FAILED');
      sendJson(res,status,{...readRequirementsModel(store.projectDir(pid)),error:error.code??'REQUIREMENTS_COMPILATION_FAILED',message:error.message,runId:run.id,compilationRun:{...report,runId:run.id}});
      return;
    }
    sendJson(res,200,{...readRequirementsModel(store.projectDir(pid)),compilationRun:{...report,runId:run.id}});
  }

  const answerQueues = new Map();
  // Retain an accepted handoff until its event is durable, including when the loop
  // finishes before an HTTP retry. The DSL receipt alone never proves delivery.
  const pendingAnswerHandoffs = new Map();
  async function handleAnswer(req, res, pid, qid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    const previous = answerQueues.get(pid) || Promise.resolve();
    const pending = previous.catch(() => {}).then(() => handleAnswerBody(res, pid, qid, body));
    answerQueues.set(pid, pending);
    try { await pending; }
    finally { if (answerQueues.get(pid) === pending) answerQueues.delete(pid); }
  }

  async function handleAnswerBody(res, pid, qid, body) {
    const project = requireProject(pid);
    const mode = typeof body.mode === 'string' ? body.mode : '';
    if (!['option', 'text', 'ai_decide', 'generate_now'].includes(mode)) {
      sendJson(res, 400, { ok: false, error: 'invalid-mode' });
      return;
    }
    const answerId =
      typeof body.answerId === 'string' && body.answerId.trim()
        ? body.answerId.trim().slice(0, 120)
        : newId('ans');
    const value =
      body.value === undefined || body.value === null ? undefined : String(body.value).slice(0, 4000);

    const questionEvent = events.findQuestion(pid, qid);
    const linked = Boolean(questionEvent?.payload?.interaction);
    if (linked && (typeof body.answerId !== 'string' || !body.answerId.trim() || body.answerId.trim().length > 120
      || (body.value !== undefined && (typeof body.value !== 'string' || body.value.length > 4000)))) {
      sendJson(res, 400, {ok:false,error:'INTERACTION_CHAT_ANSWER_INVALID',message:"A requirements-bound answer requires a stable answerId and original text of at most 4,000 characters."});
      return;
    }
    const previousAnswer = events.findAnswer(pid, qid, answerId);
    // Legacy cards retain their original idempotency behavior. Linked cards repair the DSL/event boundary below.
    if (previousAnswer && !linked) {
      sendJson(res, 200, { ok: true });
      return;
    }
    const pendingQid = project.clarification ? project.clarification.pendingQuestionId : null;
    if ((!pendingQid || pendingQid !== qid) && !previousAnswer) {
      sendJson(res, 409, { ok: false, error: 'no-pending-question' });
      return;
    }
    if (!questionEvent || !questionEvent.payload) {
      sendJson(res, 409, { ok: false, error: 'no-pending-question' });
      return;
    }
    const active = runService.active && runService.active.projectId === pid ? runService.active : null;
    const waitingOnThis = Boolean(active && active.loop && active.loop.pendingQuestionId === qid);
    const answer = { questionId: qid, answerId, mode, value };
    const handoffKey = JSON.stringify([pid,qid,answerId]);
    const clearPendingQuestion = () => store.updateProject(pid, current => {
      if(current.clarification?.pendingQuestionId !== qid) return current;
      return {...current,clarification:{...current.clarification,pendingQuestionId:null,
        closed:Boolean(current.clarification.closed)||mode==='generate_now'},updatedAt:nowIso()};
    });
    const persistHandoff = (resumeRunId) => {
      const payload = {questionId:qid,answerId,resumeRunId};
      pendingAnswerHandoffs.set(handoffKey,payload);
      events.append(pid,questionEvent.runId,'question_answer_resumed',payload);
      pendingAnswerHandoffs.delete(handoffKey);
    };

    // 全局单 run：若本项目没有在等这题、但别的 run 在跑，直接 409（不写 answered 事件）
    if (!waitingOnThis && runService.active && !previousAnswer) {
      sendJson(res, 409, { ok: false, error: 'busy' });
      return;
    }

    // Engineering approvals are passed to the external harness verbatim. Admit
    // only answers that the active card can consume before recording receipt.
    if (waitingOnThis && questionEvent.payload.mode === 'engineering') {
      const validOption = mode === 'option' && Array.isArray(questionEvent.payload.options)
        && questionEvent.payload.options.some(option => option.id === value);
      const validText = mode === 'text' && questionEvent.payload.allowFreeText === true
        && typeof value === 'string' && value.trim().length > 0;
      if (!validOption && !validText) {
        throw new HttpError(400, 'Select a listed option or provide text when the engineering card permits it.',
          'HARNESS_ANSWER_INVALID');
      }
    }

    if (linked) {
      try {
        answer.interaction = await recordChatInteractionAnswer(store.projectDir(pid), {questionEvent, answer}, {trustedUser:true});
      } catch (error) {
        const conflict = ['REVISION_CONFLICT','INTERACTION_CHAT_ANSWER_CONFLICT','INTERACTION_CHAT_QUESTION_STALE','INTERACTION_SOURCE_STALE'].includes(error.code);
        const invalid = typeof error.code === 'string' && /^(INTERACTION_|EXPECTED_REVISION)/.test(error.code);
        if (!conflict && !invalid) throw error;
        throw new HttpError(conflict ? 409 : 400, error.message, error.code);
      }
      const answerEvents=store.readAllEvents(pid).filter(event =>
        event.payload?.questionId===qid && event.payload?.answerId===answerId);
      const handoffEvent=answerEvents.find(event=>event.type==='question_answer_resumed')
        || answerEvents.find(event=>event.type==='question_answer_consumed');
      const handoff = pendingAnswerHandoffs.get(handoffKey) || handoffEvent?.payload;
      // A durable answer can precede a failed continuation startup. Acknowledge
      // retries only after an actual loop handoff, repairing its event if needed.
      if (previousAnswer && handoff) {
        if(pendingAnswerHandoffs.has(handoffKey)||handoffEvent?.type==='question_answer_consumed') persistHandoff(handoff.resumeRunId);
        clearPendingQuestion();
        sendJson(res, 200, {ok:true,interaction:answer.interaction});
        return;
      }
      if(previousAnswer && pendingQid && pendingQid!==qid) {
        throw new HttpError(409,"A newer question is pending; the previous question cannot be resumed.",'no-pending-question');
      }
    }

    if (!previousAnswer) events.append(pid, questionEvent.runId, 'question_answered', {
      questionId: qid,
      answerId,
      mode,
      ...(value === undefined ? {} : { value }),
      ...(answer.interaction ? {interaction:answer.interaction} : {}),
    });

    if (waitingOnThis) {
      if(!active.loop.answer(answer)) throw new HttpError(409,"This question is no longer awaiting an answer. Retry.",'busy');
      if(linked) persistHandoff(active.runId);
      clearPendingQuestion();
      sendJson(res, 200, { ok: true, ...(answer.interaction ? {interaction:answer.interaction} : {}) });
      return;
    }

    // 服务重启后：原 run 已 interrupted，用「原问题 + 回答」作为新 run 普通消息续接
    const fresh = store.readProject(pid);
    const prompt = buildContinuationPrompt(questionEvent.payload, answer);
    const run = startRun(fresh, {
      prompt,
      continuation: {
        questionId: qid,
        originalQuestion: questionEvent.payload.question,
        mode,
        answerId,
        ...(answer.interaction ? {interaction:answer.interaction} : {}),
      },
    });
    if(linked) persistHandoff(run.id);
    clearPendingQuestion();
    sendJson(res, 200, { ok: true, runId: run.id, ...(answer.interaction ? {interaction:answer.interaction} : {}) });
  }

  function handleStop(res, pid) {
    requireProject(pid);
    const active = runService.active && runService.active.projectId === pid ? runService.active : null;
    if (active && active.loop) active.loop.stop("Stopped by user.");
    sendJson(res, 200, { ok: true });
  }

  function handleSSE(req, res, pid, after) {
    const project = requireProject(pid);
    syncKnowledgeConversation(pid);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    let lastSeq = Number.isFinite(after) && after > 0 ? after : 0;
    const send = (event) => {
      if (!event || typeof event.seq !== 'number' || event.seq <= lastSeq) return;
      lastSeq = event.seq;
      try {
        res.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
      } catch {
        /* 连接已关闭 */
      }
    };
    // after=0 表示从头补发历史，再推新事件
    for (const event of events.read(project.id, { after: lastSeq, limit: MAX_SSE_REPLAY })) {
      send(event);
    }
    const unsubscribe = events.subscribe(project.id, send);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* 连接已关闭 */
      }
    }, 15000);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();
    const client = {
      res,
      cleanup: () => {
        clearInterval(heartbeat);
        unsubscribe();
        state.sseClients.delete(client);
      },
    };
    state.sseClients.add(client);
    const onClose = () => client.cleanup();
    req.on('close', onClose);
    res.on('close', onClose);
    req.on('error', onClose);
  }

  function handleTrajectory(res, pid, after, limit) {
    requireProject(pid);
    syncKnowledgeConversation(pid);
    const eventsList = events.read(pid, { after, limit });
    sendJson(res, 200, { events: eventsList });
  }

  function handleSteps(res, pid) {
    requireProject(pid);
    const eventsList = events.read(pid, { after: 0, limit: 20000 });
    const projection = projectSteps(eventsList, { limit: 20000 });
    sendJson(res, 200, { schema: projection.schema, steps: projection.steps, phases: projection.phases, eventCount: eventsList.length });
  }

  function handleSnapshot(res, pid, kind, n) {
    requireProject(pid);
    const numeric = Number(n);
    if (!Number.isInteger(numeric) || numeric <= 0 || numeric > 1_000_000) {
      throw new HttpError(404, "Snapshot not found.", 'not-found');
    }
    for (const run of store.listRuns(pid)) {
      const snapshot = store.readSnapshot(pid, run.id, kind, numeric);
      if (snapshot) {
        sendJson(res, 200, snapshot);
        return;
      }
    }
    throw new HttpError(404, "Snapshot not found.", 'not-found');
  }

  function readRequirementsStructure(pid, requirements, markdown) {
    return requirementsService.readStructure(pid, requirements, markdown);
  }

  function handleRequirementsIRGet(res, pid) {
    requireProject(pid);
    const ir = requirementsService.readIR(pid);
    const validation = ir ? requirementsService.irValidation(pid) : null;
    sendJson(res, 200, { ir, validation, saved: Boolean(ir) });
  }

  async function handleRequirementsIRPut(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    const input = body && body.ir ? body.ir : body;
    try {
      const result = requirementsService.saveIR(pid, input);
      sendJson(res, 200, { ok: true, validation: result.validation, ir: result.ir });
    } catch (err) {
      if (err && err.code === 'invalid-requirement-ir') {
        sendJson(res, 400, { ok: false, error: 'invalid-requirement-ir', validation: err.validation });
        return;
      }
      throw err;
    }
  }

  function handleRequirements(res, pid) {
    requireProject(pid);
    const view = requirementsService.readView(pid);
    const ledger = syncProjectLedger(pid);
    sendJson(res, 200, {
      markdown: view.markdown,
      requirements: view.requirements,
      structure: view.structure,
      quality: view.quality,
      ledger: ledgerView(ledger),
    });
  }

  function requirementsReviewInputsHash(pid) {
    return requirementsService.inputsHash(pid);
  }

  function buildDeterministicRequirementsReview(pid) {
    const view = requirementsService.readView(pid);
    const { markdown, requirements, structure } = view;
    const latest = store.findLatestCompile(pid);
    const gate = checkRequirementsGate({
      projectId: pid,
      requirements,
      markdown,
      structure,
      coverage: latest && latest.record ? latest.record.coverage : null,
    });
    const storedUses = readStoredUseCases(pid);
    if (storedUses && Array.isArray(storedUses.usecases) && storedUses.usecases.length > 0) {
      const context = useCaseContext(pid);
      const validation = validateUseCases(storedUses.usecases, {
        requirements: context.requirements,
        nodeIndex: context.nodeIndex,
        anchors: context.anchors,
      });
      if (!validation.ok) {
        gate.checks.push({
          id: 'usecase-invalid',
          level: 'fail',
          scope: 'package',
          reqId: null,
          message: `Functional cases differ from the current prototype: ${validation.errors.slice(0, 5).join("; ")}`,
          evidence: '',
          suggestion: "Regenerate the functional cases or correct their targetNodeId.",
          source: 'usecase',
        });
      } else {
        const sourceHash = useCaseSourceHash({ requirementsText: context.inputs.requirementsText || '', buildHash: context.buildHash || '', nodeIndex: context.nodeIndex });
        if (storedUses.sourceHash && sourceHash !== storedUses.sourceHash) {
          gate.checks.push({
            id: 'usecase-stale',
            level: 'warn',
            scope: 'package',
            reqId: null,
            message: "Functional cases are stale because requirements or the prototype changed.",
            evidence: '',
            suggestion: "Regenerate the functional cases.",
            source: 'usecase',
          });
        }
      }
    } else {
      gate.checks.push({
        id: 'no-usecases',
        level: 'warn',
        scope: 'package',
        reqId: null,
        message: "No functional cases (user guidance or acceptance scripts) have been generated.",
        evidence: '',
        suggestion: "Select \"Generate cases\" in the prototype preview.",
        source: 'usecase',
      });
    }
    return mergeGate(gate, null, { generatedAt: gate.generatedAt });
  }

  function pipelineFile(pid) {
    return path.join(store.projectDir(pid), 'pipeline.json');
  }

  /**
   * 从现有产物组装验证流水线 manifest。
   * Phase 1 只读现有 gate/compile/revision，不触发 AI、不执行浏览器验收。
   */
  function handlePipeline(res, pid) {
    const project = requireProject(pid);
    const view = requirementsService.readView(pid);
    const { markdown, requirements, structure, quality, ir } = view;
    const latest = store.findLatestCompile(pid);
    const compile = latest && latest.record
      ? {
          ok: Boolean(latest.record.ok),
          diagnostics: latest.record.diagnostics || [],
          coverage: latest.record.coverage || null,
          buildHash: latest.record.buildHash || null,
        }
      : null;
    const reviewState = requirementsService.reviewState(pid);
    const savedReview = reviewState ? reviewState.review : null;
    const reviewStale = reviewState ? reviewState.stale : false;
    const runtimeReport = readJsonFile(path.join(store.projectDir(pid), 'runtime-verification.json'), null);
    const releaseState = releaseService.readState(pid);
    const inputs = store.readWorkingInputs(pid);
    const feedback = events.read(pid, { limit: 2000 })
      .filter((event) => event.type === 'user_message')
      .map((event) => ({ text: event.payload && event.payload.text, attachments: event.payload && event.payload.attachments }));
    const hasPrototype = Boolean(
      (inputs && String(inputs.specText || '').trim()) ||
      (inputs && Array.isArray(inputs.modules) && inputs.modules.length > 0),
    );
    // 闭环状态是 pipeline 的唯一判定源（S75 §3.2）：blocked/draft/verified 由 blockers/advisories 派生。
    const status = safeStatus(pid);
    const manifest = buildPipelineManifest({
      project,
      status,
      markdown,
      requirements,
      ir,
      structure,
      quality,
      review: savedReview,
      reviewStale,
      compile,
      anchors: collectModuleAnchors(inputs.modules || []),
      revisions: store.listRevisionRecords(pid),
      runtime: runtimeReport,
      releaseState,
      workingInputs: inputs,
      feedback,
      usecases: null,
      pendingQuestion: Boolean(project.clarification && project.clarification.pendingQuestionId),
      hasPrototype,
      now: nowIso(),
    });
    try {
      writeJsonAtomic(pipelineFile(pid), manifest);
    } catch {
      /* 证据文件写失败不阻断读取；返回时仍带 manifest */
    }
    sendJson(res, 200, { pipeline: manifest, saved: true });
  }

  function handleRequirementsReviewGet(res, pid) {
    requireProject(pid);
    const state = requirementsService.reviewState(pid);
    const saved = state ? state.review : null;
    if (saved && saved.schema && saved.gate) {
      sendJson(res, 200, { review: { ...saved, stale: Boolean(state.stale) }, saved: true });
      return;
    }
    const review = buildDeterministicRequirementsReview(pid);
    sendJson(res, 200, { review, saved: false });
  }

  async function handleRequirementsReviewPost(req, res, pid) {
    requireProject(pid);
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    const useAi = body.useAi !== false;
    ensureUseCasesForVerification(pid);
    const merged = await gateService.review(pid, { useAi });
    sendJson(res, 200, { review: merged, saved: true });
  }

  function useCasesFile(pid) {
    return path.join(store.projectDir(pid), 'usecases.json');
  }

  function useCaseContext(pid) {
    const inputs = store.readWorkingInputs(pid);
    const latest = store.findLatestCompile(pid);
    let nodeIndex = latest && latest.record ? latest.record.nodeIndex : null;
    let buildHash = latest && latest.record ? latest.record.buildHash : null;
    if (!nodeIndex) {
      try {
        const compiled = compileFromInputs(inputs);
        nodeIndex = compiled.result ? compiled.result.nodeIndex : null;
        buildHash = compiled.result ? compiled.result.buildHash : null;
      } catch {
        nodeIndex = null;
      }
    }
    const view = requirementsService.readView(pid);
    const requirements = view ? view.requirements : parseRequirementsView(inputs.requirementsText || '');
    const structure = view ? view.structure : readRequirementsStructure(pid, requirements, inputs.requirementsText || '');
    return {
      inputs,
      nodeIndex: nodeIndex || {},
      buildHash,
      anchors: collectModuleAnchors(inputs.modules || []),
      requirements,
      structure,
    };
  }

  function readStoredUseCases(pid) {
    return readJsonFile(useCasesFile(pid), null);
  }

  function handleUseCasesGet(res, pid) {
    requireProject(pid);
    const stored = readStoredUseCases(pid) || { usecases: [] };
    const context = useCaseContext(pid);
    const validation = validateUseCases(stored.usecases || [], {
      requirements: context.requirements,
      nodeIndex: context.nodeIndex,
      anchors: context.anchors,
      ir: requirementsService.readIR(pid),
    });
    const sourceHash = useCaseSourceHash({
      requirementsText: context.inputs.requirementsText || '',
      buildHash: context.buildHash || '',
      nodeIndex: context.nodeIndex,
    });
    sendJson(res, 200, {
      usecases: stored.usecases || [],
      meta: stored.meta || null,
      stale: Boolean(stored.sourceHash && sourceHash !== stored.sourceHash),
      validation,
      nodeCount: Object.keys(context.nodeIndex || {}).length,
      anchorCount: context.anchors.length,
    });
  }

  async function handleUseCasesGenerate(req, res, pid) {
    requireProject(pid);
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    if (!modelClient) throw new HttpError(503, 'model-not-configured', "Configure a model before generating functional cases.");
    const context = useCaseContext(pid);
    if (!context.nodeIndex || Object.keys(context.nodeIndex).length === 0) {
      throw new HttpError(409, 'no-prototype', "Compile a prototype before generating cases.");
    }
    const prompt = buildUseCasesPrompt({
      project: store.readProject(pid),
      requirements: context.requirements,
      structure: context.structure,
      markdown: context.inputs.requirementsText || '',
      nodeIndex: context.nodeIndex,
      anchors: context.anchors,
      ir: requirementsService.readIR(pid),
    });
    let parsed = null;
    let lastError = '';
    let lastContent = '';
    let usage = null;
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let user = prompt.user;
      if (attempt > 1) {
        user = [
          prompt.user,
          '',
          "## Previous generation was invalid",
          lastContent.slice(0, 16000),
          '',
          "## Validation errors to fix",
          lastError,
          '',
          "## Repair requirements",
          "- Return the complete corrected JSON only, without Markdown.",
          "- Empty-state assertions require explicit clearing or reset steps; verify a nonempty list when sample data is nonempty.",
          "- Fill and selection steps require a value; anchors and role preconditions must match the target.",
          "- Steps with assertions must not be optional.",
        ].join('\n');
      }
      try {
        const response = await modelClient.chat(
          [
            { role: 'system', content: prompt.system },
            { role: 'user', content: user },
          ],
          [],
          { temperature: attempt === 1 ? 0.2 : 0.05 },
        );
        usage = response && response.usage ? response.usage : usage;
        lastContent = String(response && response.content || '');
        parsed = parseUseCases(lastContent, context.requirements, context.nodeIndex, context.anchors);
      } catch (err) {
        throw new HttpError(502, 'generation-failed', `AI case generation failed: ${err && err.message ? err.message : err}`);
      }
      if (parsed.ok) break;
      lastError = parsed.error;
    }
    let plannerFallback = false;
    if (!parsed || !parsed.ok) {
      // 模型生成不合法时，回退到确定性结构规划；只生成可执行的结构冒烟用例。
      const planned = buildPlannedUseCases(pid, context);
      const normalized = normalizeUseCases(planned.usecases, { requirements: context.requirements, nodeIndex: context.nodeIndex, anchors: context.anchors });
      if (normalized.errors.length) throw new HttpError(502, 'generation-invalid', `Generated cases are invalid: ${lastError}; the planner also failed: ${normalized.errors.join("; ")}`);
      parsed = { ok: true, usecases: normalized.usecases };
      plannerFallback = true;
    }
    const sourceHash = useCaseSourceHash({
      requirementsText: context.inputs.requirementsText || '',
      buildHash: context.buildHash || '',
      nodeIndex: context.nodeIndex,
    });
    const stored = {
      schema: 'aisep-usecases/1',
      projectId: pid,
      generatedAt: nowIso(),
      model: modelName,
      usage,
      promptHash: prompt.promptHash,
      sourceHash,
      buildHash: context.buildHash || null,
      usecases: parsed.usecases,
      plannerFallback,
    };
    fs.mkdirSync(store.projectDir(pid), { recursive: true });
    writeJsonAtomic(useCasesFile(pid), stored);
    sendJson(res, 200, {
      ...stored,
      stale: false,
      validation: validateUseCases(parsed.usecases, { requirements: context.requirements, nodeIndex: context.nodeIndex, anchors: context.anchors }),
    });
  }

  function buildPlannedUseCases(pid, context) {
    const business = planBusinessUseCases({ requirements: context.requirements, anchors: context.anchors, ir: requirementsService.readIR(pid) });
    const structural = planUseCases({ requirements: context.requirements, nodeIndex: context.nodeIndex, anchors: context.anchors, ir: requirementsService.readIR(pid) });
    const covered = new Set();
    for (const usecase of business.usecases) for (const reqId of usecase.reqRefs || []) covered.add(reqId);
    const combined = [...business.usecases, ...structural.usecases.filter((usecase) => (usecase.reqRefs || []).some((reqId) => !covered.has(reqId)))];
    combined.forEach((usecase, index) => { usecase.id = `UC-${String(index + 1).padStart(3, '0')}`; });
    return { usecases: combined, warnings: [...business.warnings, ...structural.warnings] };
  }

  async function handleUseCasesPlan(req, res, pid) {
    requireProject(pid);
    const context = useCaseContext(pid);
    if (!context.nodeIndex || Object.keys(context.nodeIndex).length === 0) throw new HttpError(409, 'no-prototype', "Compile a prototype before planning cases.");
    const planned = buildPlannedUseCases(pid, context);
    const normalized = normalizeUseCases(planned.usecases, { requirements: context.requirements, nodeIndex: context.nodeIndex, anchors: context.anchors });
    if (normalized.errors.length) throw new HttpError(422, 'planner-invalid', `Planned cases are invalid: ${normalized.errors.join("; ")}`);
    const sourceHash = useCaseSourceHash({ requirementsText: context.inputs.requirementsText || '', buildHash: context.buildHash || '', nodeIndex: context.nodeIndex });
    const stored = {
      schema: 'aisep-usecases/1',
      projectId: pid,
      generatedAt: nowIso(),
      model: 'deterministic-planner',
      planner: true,
      plannerKind: 'business+structural',
      sourceHash,
      buildHash: context.buildHash || null,
      usecases: normalized.usecases,
      warnings: planned.warnings,
    };
    writeJsonAtomic(useCasesFile(pid), stored);
    sendJson(res, 200, { ...stored, validation: validateUseCases(normalized.usecases, { requirements: context.requirements, nodeIndex: context.nodeIndex, anchors: context.anchors }), plannedWarnings: planned.warnings });
  }

  async function handleUseCasesRepair(req, res, pid) {
    requireProject(pid);
    if (!modelClient) throw new HttpError(503, 'model-not-configured', "Configure a model before repairing cases.");
    const stored = readStoredUseCases(pid);
    if (!stored || !Array.isArray(stored.usecases) || stored.usecases.length === 0) throw new HttpError(409, 'no-usecases', "No UseCase is available to repair.");
    const runtime = readJsonFile(path.join(store.projectDir(pid), 'runtime-verification.json'), null);
    if (!runtime || !Array.isArray(runtime.usecases)) throw new HttpError(409, 'no-runtime-report', "A runtime acceptance report is required before repairing failures.");
    const failures = [];
    for (const usecase of runtime.usecases) {
      for (const step of Array.isArray(usecase.results) ? usecase.results : []) {
        if (step && step.ok === false) failures.push({ usecaseId: usecase.usecaseId, step: step.n, action: step.action, targetNodeId: step.targetNodeId, expected: step.expected, note: step.note });
      }
    }
    if (!failures.length) { sendJson(res, 200, { ok: true, changed: false, usecases: stored.usecases, failures: [] }); return; }
    const context = useCaseContext(pid);
    const prompt = buildUseCasesPrompt({ project: store.readProject(pid), requirements: context.requirements, structure: context.structure, markdown: context.inputs.requirementsText || '', nodeIndex: context.nodeIndex, anchors: context.anchors, ir: requirementsService.readIR(pid) });
    const repairUser = [prompt.user, '', "## Current UseCase JSON", JSON.stringify({ usecases: stored.usecases }), '', "## Actual runtime failures", JSON.stringify(failures.slice(0, 30)), '', "## Repair requirements", "- Return the complete corrected JSON only.", "- Correct targetNodeId, role preconditions and assertions so the steps execute in the current prototype state.", "- Preserve reqRefs and acceptanceRefs coverage.", "- Do not make failed assertions optional.", "- Prepare empty-state data through actual executable prototype operations; do not assume it."].join('\n');
    let parsed = null;
    let lastError = '';
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const response = await modelClient.chat([{ role: 'system', content: prompt.system }, { role: 'user', content: repairUser + (attempt > 1 ? `\n\nThe previous attempt remains invalid: ${lastError}` : '') }], [], { temperature: 0.05 });
        parsed = parseUseCases(response && response.content, context.requirements, context.nodeIndex, context.anchors);
      } catch (err) { throw new HttpError(502, 'repair-failed', `AI case repair failed: ${err && err.message ? err.message : err}`); }
      if (parsed.ok) break;
      lastError = parsed.error;
    }
    if (!parsed || !parsed.ok) throw new HttpError(502, 'repair-invalid', `Repaired cases are invalid: ${lastError}`);
    const sourceHash = useCaseSourceHash({ requirementsText: context.inputs.requirementsText || '', buildHash: context.buildHash || '', nodeIndex: context.nodeIndex });
    const next = { ...stored, generatedAt: nowIso(), model: modelName, sourceHash, buildHash: context.buildHash || null, usecases: parsed.usecases, repairOf: stored.generatedAt || null };
    writeJsonAtomic(useCasesFile(pid), next);
    sendJson(res, 200, { ok: true, changed: true, ...next, failures });
  }

  function handleUseCasesValidate(res, pid) {
    requireProject(pid);
    const stored = readStoredUseCases(pid);
    if (!stored) {
      sendJson(res, 200, { ok: true, errors: [], missingCoverage: [], usecases: [], empty: true });
      return;
    }
    const context = useCaseContext(pid);
    const validation = validateUseCases(stored.usecases || [], { requirements: context.requirements, nodeIndex: context.nodeIndex, anchors: context.anchors });
    const sourceHash = useCaseSourceHash({ requirementsText: context.inputs.requirementsText || '', buildHash: context.buildHash || '', nodeIndex: context.nodeIndex });
    sendJson(res, 200, { ...validation, stale: Boolean(stored.sourceHash && sourceHash !== stored.sourceHash) });
  }

  function handleRequirementsStructureGet(res, pid) {
    requireProject(pid);
    const view = requirementsService.readView(pid);
    sendJson(res, 200, { structure: view.structure, requirements: view.requirements });
  }

  async function handleRequirementsStructurePut(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    const input = body && body.structure ? body.structure : body;
    const structure = requirementsService.normalizeAndSaveStructure(pid, input);
    sendJson(res, 200, { ok: true, structure });
  }

  // ---------- 需求台账（S3） ----------

  function ledgerFile(pid) {
    return path.join(store.projectDir(pid), 'requirements.json');
  }

  function readLedger(pid) {
    return readJsonFile(ledgerFile(pid), null);
  }

  function syncProjectLedger(pid) {
    const project = store.readProject(pid);
    if (!project) return null;
    const view = requirementsService.readView(pid);
    const markdown = view ? view.markdown : '';
    const requirements = view ? view.requirements : [];
    const runs = store.listRuns(pid);
    const latestRun = runs.find(run => run.scope !== 'requirements_candidate_only') || null;
    const prior = readLedger(pid);
    // An imported history may refer to legacy runs absent from an experiment
    // copy. Candidate-only activity cannot clear that provenance or rewrite it.
    if (!latestRun && runs.some(run => run.scope === 'requirements_candidate_only')) return prior;
    const { ledger, changed } = computeLedger({
      projectId: pid,
      markdown,
      requirements,
      latestRun,
      revision: project.previewRevision || null,
      prior,
    });
    if (changed) writeJsonAtomic(ledgerFile(pid), ledger);
    return ledger;
  }

  function handleLedger(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { ledger: ledgerView(syncProjectLedger(pid)) });
  }

  async function handleRuntimeVerify(req, res, pid) {
    const project = requireProject(pid);
    if (runService.active) throw new HttpError(409, 'busy', 'busy');
    if (state.verifying.has(pid)) throw new HttpError(409, 'verification-busy', "Browser acceptance is already running for this project.");
    const revision = project.previewRevision;
    if (!revision) throw new HttpError(409, 'no-preview', "Publish a revision before behavior acceptance.");
    state.verifying.add(pid);
    try {
      const detail = await performRuntimeVerification(pid, revision);
      sendJson(res, 200, {
        report: detail.report,
        release: detail.release,
        status: detail.status,
        nfrEvidence: detail.nfrEvidence,
      });
    } finally {
      state.verifying.delete(pid);
    }
  }

  function handleProjectStatus(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { status: projectStatusService.build(pid) });
  }

  /** 用户显式「知情接受」当前建议项（S75 §2.3）：只有用户能调用，AI 不能代劳。 */
  async function handleAcceptAdvisories(req, res, pid) {
    requireProject(pid);
    let body = {};
    try { body = await readJsonBody(req); } catch { body = {}; }
    let result;
    try {
      result = releaseService.acceptAdvisories(pid, {
        confirmedBy: typeof body.confirmedBy === 'string' && body.confirmedBy ? body.confirmedBy : 'user',
        note: typeof body.note === 'string' ? body.note : '',
      });
    } catch (err) {
      if (err && (err.code === 'invalid-release-acceptance' || err.code === 'invalid-acceptance')) {
        throw new HttpError(400, err.message || "Invalid advisory acceptance parameters.", err.code);
      }
      throw err;
    }
    if (!result || result.ok === false) {
      throw new HttpError(409, (result && result.summary) || "The advisory cannot be accepted.", 'accept-advisories-rejected');
    }
    sendJson(res, 200, {
      ok: true,
      summary: result.summary || '',
      data: result.data || null,
      release: releaseService.readState(pid),
      status: safeStatus(pid),
    });
  }

  /** 批量确认/拒绝 AI 假设（S75 §3.3）：确认后建议重跑门禁以刷新 advisory。 */
  async function handleAssumptionsBatch(req, res, pid) {
    requireProject(pid);
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.ids) ? body.ids.map((item) => String(item || '').trim()).filter(Boolean) : [];
    if (ids.length === 0) throw new HttpError(400, "ids must not be empty.", 'invalid-ids');
    const decision = body.decision === 'rejected' ? 'rejected' : 'confirmed';
    const note = typeof body.note === 'string' ? body.note : '';
    const confirmedBy = typeof body.confirmedBy === 'string' && body.confirmedBy ? body.confirmedBy : 'user';
    const assumptions = [];
    for (const id of ids.slice(0, 200)) {
      try {
        const result = requirementsService.confirmAssumption(pid, { id, decision, note, confirmedBy });
        assumptions.push(result.assumption);
      } catch (err) {
        assumptions.push({ id, error: err && err.message ? err.message : String(err) });
      }
    }
    const updated = assumptions.filter((item) => !item.error).length;
    sendJson(res, 200, {
      ok: true,
      assumptions,
      updated,
      failed: assumptions.length - updated,
      rerunRecommended: updated > 0,
      status: safeStatus(pid),
    });
  }

  function handleRuntimeVerificationGet(res, pid) {
    requireProject(pid);
    const report = readJsonFile(path.join(store.projectDir(pid), 'runtime-verification.json'), null);
    sendJson(res, 200, { report });
  }

  function handleVerificationConsistencyGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { consistency: verificationConsistencyService.build(pid) });
  }

  function handleNfrEvidenceGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { evidence: nfrEvidenceService.read(pid) || nfrEvidenceService.build(pid) });
  }

  function handleRelease(res, pid) {
    requireProject(pid);
    sendJson(res, 200, {
      release: releaseService.readState(pid),
      evaluation: releaseService.evaluate(pid),
      status: safeStatus(pid),
    });
  }

  function handleRevisions(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { revisions: revisionsView(pid) });
  }

  function handleSource(res, pid) {
    requireProject(pid);
    const inputs = store.readWorkingInputs(pid);
    const modules = {};
    for (const module of inputs.modules || []) modules[module.name] = module.source;
    const latest = store.findLatestCompile(pid);
    sendJson(res, 200, {
      spec: inputs.specText || '',
      data: inputs.dataText || '',
      modules,
      buildHash: latest ? latest.record.buildHash || null : null,
    });
  }

  function handleCompileLatest(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { compile: latestCompileView(pid) });
  }

  function serveStaticFile(res, relativePath) {
    const root = path.resolve(uiDir);
    const target = path.resolve(root, relativePath);
    const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
    if (target !== root && !target.startsWith(prefix)) throw new HttpError(404, "File not found.", 'not-found');
    const extension = path.extname(target).toLowerCase();
    if (extension === '' || !MIME_TYPES[extension]) {
      throw new HttpError(404, "File not found.", 'not-found');
    }
    let buffer;
    try {
      buffer = fs.readFileSync(target);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
        throw new HttpError(404, "File not found.", 'not-found');
      }
      throw err;
    }
    const headers = {
      'Content-Type': MIME_TYPES[extension],
      'Content-Length': buffer.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    };
    res.writeHead(200, headers);
    res.end(buffer);
  }

  function handleUiRoot(res) {
    // 根路径是新需求工作室；旧工作台保留在 /ui/index.html，经典 HCI 工作台在 /ui/space/workbench.html。
    const studioPath = path.join(path.resolve(uiDir), 'studio', 'index.html');
    if (fs.existsSync(studioPath)) {
      serveStaticFile(res, 'studio/index.html');
      return;
    }
    const indexPath = path.join(path.resolve(uiDir), 'index.html');
    if (!fs.existsSync(indexPath)) {
      sendText(
        res,
        404,
        "AISEP Agent v1 UI is not ready: agent-v1/ui/index.html is missing. The server API is available at GET /api/health.",
      );
      return;
    }
    serveStaticFile(res, 'index.html');
  }

  function handleUiAsset(res, segments) {
    const relative = segments.join('/');
    // The exact same pure expression evaluator is used for interactive previews
    // and server validation. The engineering verifier pins it under server/.
    if(['shared/transfer.js','shared/work-order.js','shared/schedule.js','shared/geometry.js','shared/sharing.js','shared/strip.js','shared/matrix.js','shared/worksheet.js','shared/orders.js','shared/register.js','shared/fulfillment.js'].includes(relative)){
      const source=relative.slice('shared/'.length,-3);
      const bytes=fs.readFileSync(new URL(`./requirements/space/${source}.mjs`,import.meta.url));
      res.writeHead(200,{'Content-Type':MIME_TYPES['.js'],'Content-Length':bytes.length,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
      return res.end(bytes);
    }
    serveStaticFile(res, relative);
  }

  function sendPreviewBuffer(res, file) {
    res.writeHead(200, {
      'Content-Type': file.contentType || 'application/octet-stream',
      'Content-Length': file.buffer.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(file.buffer);
  }

  /** /p/<pid>/live/...（v2 workspace 实时预览）与 /p/<pid>/rev_N/...（快照）多文件静态服务。 */
  function handlePreview(res, segments, method) {
    if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    if (segments.length < 3) throw new HttpError(404, "Preview not found.", 'not-found');
    const pid = parseProjectId(segments[1]);
    const kind = segments[2];
    const rel = segments.slice(3).join('/');
    requireProject(pid);
    if (kind === 'live') {
      let file = null;
      try {
        file = workspaceService.buildFileForPreview(pid, 'live', null, rel);
      } catch (err) {
        throw new HttpError(err && err.status ? err.status : 404, "Preview not found.", 'not-found');
      }
      if (!file) throw new HttpError(404, "Preview not found.", 'not-found');
      sendPreviewBuffer(res, file);
      return;
    }
    if (!isValidRevisionName(kind)) throw new HttpError(404, "Preview not found.", 'not-found');
    // v2 快照优先从 workspace revisions 读（多文件）；旧项目回退到 store 里单文件 HTML。
    let file = null;
    try {
      file = workspaceService.buildFileForPreview(pid, 'revision', kind, rel);
    } catch {
      file = null;
    }
    if (file) {
      sendPreviewBuffer(res, file);
      return;
    }
    if (segments.length === 4 && segments[3] === 'index.html') {
      const html = store.readRevisionHtml(pid, kind);
      if (!html) throw new HttpError(404, "Preview not found.", 'not-found');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': html.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(html);
      return;
    }
    throw new HttpError(404, "Preview not found.", 'not-found');
  }

  // ---------- v2：硬检查 / 交付 ----------

  function handleDeliveryGet(res, pid) {
    requireProject(pid);
    sendJson(res, 200, { delivery: deliveryState(pid), engine });
  }

  async function handleHardChecksPost(req, res, pid) {
    requireProject(pid);
    const project = store.readProject(pid);
    const revision = project.previewRevision;
    if (!revision) throw new HttpError(409, "Publish a revision with publish_preview first.", 'no-preview');
    if (state.verifying.has(pid)) throw new HttpError(409, 'verification-busy', "Checks are already running for this project.");
    state.verifying.add(pid);
    try {
      const { report } = await runHardChecksNow(pid, { revision });
      const currentProject = store.readProject(pid);
      if (isRdlProject(currentProject) && currentProject.rdlMode.packageIdentity.source === 'confirmed-space-release') {
        const {record} = readCurrentDevelopmentInput(store.projectDir(pid), currentProject);
        if (record.input.applicationProfile) {
          try {
            if (report.ok !== true || (report.checks ?? []).some(check => check?.level === 'fail')) {
              throw Object.assign(new Error('Fix the current semantic and runtime checks before certifying the complete application.'),
                {code: 'APPLICATION_SEMANTIC_CHECKS_REQUIRED'});
            }
            const semantic = verifyRdlDeliveryFreshness({projectDir: store.projectDir(pid), project: store.readProject(pid)});
            if (!semantic.ok) throw Object.assign(new Error('The complete application requires current independent DSL semantic checks.'),
              {code: 'APPLICATION_SEMANTIC_CHECKS_STALE'});
            fs.mkdirSync(path.join(store.projectDir(pid), 'checks'), {recursive: true});
            const candidate = await applicationDelivery.verifyCandidate({projectId: pid,
              packageDirectory: path.join(workspaceService.revisionDir(pid, revision), 'application'),
              evidenceDirectory: path.join(store.projectDir(pid), 'checks', `application-${newId('check')}`)});
            const accepted = await applicationDelivery.acceptPublished({projectId: pid, candidate, revision, buildHash: project.previewBuildHash});
            if (!accepted.ok || accepted.required !== true) throw new Error('The complete application adoption changed during verification.');
            report.checks.push({id: 'application-delivery', level: 'pass', message: 'The exact generated application passed its registered independent suites.'});
          } catch (error) {
            report.ok = false;
            report.checks.push({id: 'application-delivery', level: 'fail', code: error.code ?? 'APPLICATION_VERIFICATION_FAILED', message: error.message});
          }
          writeJsonAtomic(path.join(store.projectDir(pid), 'runtime-verification.json'), report);
        }
      }
      const failed = (report.checks || []).filter((item) => item && item.level === 'fail');
      // 更新 release 的检查结果（不改变 verified 状态）。
      try {
        const releasePath = path.join(store.projectDir(pid), 'release.json');
        const current = readJsonFile(releasePath, null) || {};
        writeJsonAtomic(releasePath, {
          ...current,
          schema: 'aisep-release/1',
          engine: 'v2',
          revision,
          checks: report.checks || [],
          failedChecks: failed.map((item) => item.id),
          screenshots: report.screenshots || [],
          coverage: report.coverage || null,
          updatedAt: nowIso(),
        });
      } catch { /* 记录写失败不阻断 */ }
      sendJson(res, 200, { ok: failed.length === 0, report, delivery: deliveryState(pid) });
    } finally {
      state.verifying.delete(pid);
    }
  }

  async function handleDeliverConfirmPost(req, res, pid) {
    requireProject(pid);
    let body = {};
    try { body = await readJsonBody(req); } catch { body = {}; }
    const project = store.readProject(pid);
    const revision = project.previewRevision;
    if (!revision) throw new HttpError(409, "Publish a revision before confirming delivery.", 'no-preview');
    let applicationDeliveryEvidence = null;
    if (isRdlProject(project) && project.rdlMode.packageIdentity.source === 'confirmed-space-release') {
      const current = readCurrentDevelopmentInput(store.projectDir(pid), project);
      if (current.record.input.applicationProfile) {
        if (runService.activeFor(pid) || state.verifying.has(pid) || state.deploying.has(pid)) {
          throw new HttpError(409, 'Finish generation and verification before confirming delivery.', 'APPLICATION_DELIVERY_BUSY');
        }
        const application = await applicationDelivery.readFreshness({projectId: pid, revision, buildHash: project.previewBuildHash});
        if (!application.ok || application.required !== true) throw new HttpError(409, application.reasons?.[0]?.message ?? 'Current generated application verification is required.',
          application.reasons?.[0]?.code ?? 'APPLICATION_CERTIFICATE_REQUIRED');
        applicationDeliveryEvidence = {schema: 'aisep-generated-application-delivery-record/1',
          bindingHash: application.bindingHash, certificateSha256: application.certificateIdentity.sha256,
          profileHash: current.record.input.applicationProfile.profileHash, revision, buildHash: project.previewBuildHash};
      }
    }
    let report = readJsonFile(path.join(store.projectDir(pid), 'runtime-verification.json'), null);
    let failed = report && Array.isArray(report.checks)
      ? report.checks.filter((item) => item && item.level === 'fail')
      : [];
    const stale = !report || (report.revision && report.revision !== revision);
    if (stale) {
      // 没有当前 revision 的检查结果：先跑一次再决定。
      const result = await runHardChecksNow(pid, { revision });
      report = result.report;
      failed = (report.checks || []).filter((item) => item && item.level === 'fail');
    }
    if (failed.length) {
      throw new HttpError(409, `Hard checks failed (${failed.length} items): ${failed.slice(0, 5).map((item) => item.id).join(", ")}`, 'hard-checks-failed');
    }
    // N04: an rdl delivery must prove the generated-contract report is still about the
    // bytes on disk. Calling this HTTP route directly may not bypass the tool gate.
    let rdlDeliveryEvidence = null;
    if (isRdlProject(project)) {
      const freshness = verifyRdlDeliveryFreshness({ projectDir: store.projectDir(pid), project });
      if (!freshness.ok) {
        throw new HttpError(
          409,
          `RDL delivery evidence is stale (${freshness.reasons.length} items): ${describeFreshnessFailure(freshness)}; fix the failed items and rerun run_rdl_hard_checks before confirming delivery.`,
          'rdl-delivery-stale',
        );
      }
      rdlDeliveryEvidence = {
        schema: 'aisep-rdl-delivery-record/1',
        freshness: freshness.schema,
        bindingHash: freshness.bindingHash,
        checker: freshness.binding.checker,
        packageIdentity: freshness.binding.packageIdentity,
        developmentInput: freshness.binding.developmentInput,
        generatedManifest: freshness.binding.generatedManifest,
        preview: freshness.binding.preview,
        recordedAt: nowIso(),
        note: 'Re-derived at delivery time from the exact bytes; this record is not an approval, an acceptance or an external verification.',
      };
    }
    let fullcaseDeliveryEvidence = null;
    if (!applicationDeliveryEvidence && isFullcaseProject(store.projectDir(pid))) {
      const {assertCurrentFullcaseDeliveryEvidence} = await import('./core/fullcase-runtime-evidence.mjs');
      if (runService.activeFor(pid) || state.verifying.has(pid)) throw new HttpError(409,
        'Finish generation and verification before confirming delivery.', 'FULLCASE_DELIVERY_BUSY');
      const currentSource = readCurrentDevelopmentInput(store.projectDir(pid), project);
      try {
        fullcaseDeliveryEvidence = assertCurrentFullcaseDeliveryEvidence({projectDir: store.projectDir(pid), projectId: pid,
          source: developmentTaskGraphSource(currentSource.record.input),
          revision: store.listRevisionRecords(pid).find(item => item.revision === revision)});
      } catch (error) {
        throw new HttpError(error.httpStatus ?? 409, error.message, error.code ?? 'FULLCASE_RUNTIME_STALE_OR_INVALID');
      }
    }
    // 变更任务必须先声明范围合同。
    if (project.pendingChange && !readScopeFile(store.projectDir(pid))) {
      throw new HttpError(409, "This change task lacks a change-scope contract. Call declare_change_scope with target REQs, frozen REQs, allowed files and allowed new UI before delivery.", 'change-scope-missing');
    }
    // 变更范围合同门槛：冻结 REQ 变化 / 白名单外文件改动 → 拒绝交付。
    const changeScope = changeScopeState(pid);
    if (changeScope.declared && changeScope.ok === false && Array.isArray(changeScope.violations) && changeScope.violations.length) {
      const summary = changeScope.violations.slice(0, 4).map((item) => {
        if (item.type === 'frozen-req-changed' || item.type === 'frozen-req-missing') return `Frozen REQs ${item.reqId}`;
        if (item.type === 'file-outside-scope') return `Files outside the allowlist ${item.files.join(", ")}`;
        return item.type;
      }).join("; ");
      throw new HttpError(409, `Change-scope contract violated: ${summary}; ask_user before expanding the scope and declaring it again.`, 'change-scope-violation');
    }
    // 功能模块锁定门槛：锁定模块的文件哈希被改动 → 拒绝交付（除非用户先解锁）。
    const moduleLock = moduleState(pid);
    if (moduleLock.declared && Array.isArray(moduleLock.lockedViolations) && moduleLock.lockedViolations.length) {
      const summary = moduleLock.lockedViolations.slice(0, 6).map((item) => `${item.moduleId}:${item.file}(${item.reason})`).join("; ");
      throw new HttpError(
        409,
        `Locked modules changed (${moduleLock.lockedViolations.length} locations): ${summary}; ask the user to unlock the affected modules before delivery.`,
        'module-lock-violation',
      );
    }
    // P1e 可靠性修复：回填缺失/失效的 acceptance evidenceScope（只修 pass 记录，不改验收门槛）。
    // 背景：record_acceptance 在模块尚未覆盖该 REQ 时会写入 null scope；后续 publish 新 revision 后
    // 无法继承 → 明明验收全过却在 deliver-confirm 被 stale 拒绝（guard-1 的 409 根因）。
    try {
      const requirementsMarkdown = workspaceService.readFile(pid, 'requirements.md') || '';
      const acceptanceRaw = readAcceptanceFile(store.projectDir(pid));
      const releaseJson = readJsonFile(path.join(store.projectDir(pid), 'release.json'), null);
      const repair = repairAcceptanceEvidenceScopes({
        projectDir: store.projectDir(pid),
        acceptance: acceptanceRaw,
        requirementsMarkdown,
        revision,
        currentRevision: revision,
        buildHash: releaseJson && typeof releaseJson.buildHash === 'string' ? releaseJson.buildHash : '',
      });
      if (repair.repaired.length) {
        writeJsonAtomic(path.join(store.projectDir(pid), 'acceptance.json'), repair.acceptance);
        try {
          const rid = runService.active && runService.active.projectId === pid ? runService.active.runId : null;
          if (rid) events.append(pid, rid, 'acceptance_evidence_scope_repaired', {repaired: repair.repaired, revision});
        } catch { /* 事件失败不阻断交付 */ }
      }
    } catch { /* 修复失败不阻断原有门槛 */ }
    // 残留缺口（cost-auditor §12）：modules 为空时 record 守卫跳过；null-scope 若写在当前 revision，
    // stale 检测发现不了。confirm 前显式拒绝，保证 verified 一定带可继承的 evidenceScope。
    try {
      const acceptanceRaw = readAcceptanceFile(store.projectDir(pid));
      const nullScoped = Object.entries(acceptanceRaw && acceptanceRaw.records ? acceptanceRaw.records : {})
        .filter(([, record]) => record && record.status === 'pass' && (!record.evidenceScope || typeof record.evidenceScope !== 'object'))
        .map(([id]) => id);
      // 仅对启用模块/IR 体系的项目强制；存量无模块项目保持旧行为（避免阻断历史数据与迁移）。
      const enforceScope = String(process.env.AISEP_NULL_SCOPE_GATE || '') !== 'off'
        && (fs.existsSync(path.join(store.projectDir(pid), 'modules.json'))
          || fs.existsSync(path.join(store.projectDir(pid), 'requirements-ir.json')));
      if (nullScoped.length && enforceScope) {
        throw new HttpError(409, `Acceptance evidence lacks evidenceScope (${nullScoped.slice(0, 6).join(", ")}${nullScoped.length > 6 ? " and more" : ''}): cover these REQs with declare_modules and rerun record_acceptance_batch before delivery confirmation.`, 'requirement-acceptance-incomplete');
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
      /* 读取失败不阻断原有门槛 */
    }
    // 需求覆盖门禁（P1e）：IR/模块项目 runtime 报告缺 active REQ（coverage.missing）时拒绝 verified。
    // gate-3 出现 125 calls verified 但 coverage 0.38（缺 REQ）——coverage 不能只作 warn。
    try {
      const projectDir = store.projectDir(pid);
      const enforceCoverage = String(process.env.AISEP_COVERAGE_GATE || '') !== 'off'
        && (fs.existsSync(path.join(projectDir, 'modules.json'))
          || fs.existsSync(path.join(projectDir, 'requirements-ir.json')));
      const coverage = report && report.coverage ? report.coverage : null;
      if (enforceCoverage && coverage && Array.isArray(coverage.missing) && coverage.missing.length) {
        throw new HttpError(409, `Requirements coverage is incomplete: ${coverage.missing.length} missing REQs (${coverage.missing.slice(0, 8).join(", ")}${coverage.missing.length > 8 ? " and more" : ''}); complete the implementation and data-req markers, then rerun publish_preview and hard checks before delivery confirmation.`, 'requirement-coverage-incomplete');
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
      /* 读取失败不阻断原有门槛 */
    }
    // 需求验收硬门槛：每个 active REQ 必须有验收断言 + pass 记录（没有 REQ 的旧项目自动放行）。
    const acceptance = requirementAcceptanceState(pid);
    const staleAcceptance = Array.isArray(acceptance.staleRecords) ? acceptance.staleRecords : [];
    if (acceptance.total > 0 && (!acceptance.complete || staleAcceptance.length)) {
      const reasons = [];
      if (acceptance.missingCriteria.length) reasons.push(`Missing acceptance criteria ${acceptance.missingCriteria.length}`);
      if (acceptance.missingEvidence.length) reasons.push(`Missing verification records ${acceptance.missingEvidence.length}`);
      if (acceptance.missingArtifacts && acceptance.missingArtifacts.length) reasons.push(`Missing evidence files ${acceptance.missingArtifacts.length}`);
      if (acceptance.missingAtomic && acceptance.missingAtomic.length) reasons.push(`Missing atomic-case fields ${acceptance.missingAtomic.length}`);
      if (acceptance.missingAssertions && acceptance.missingAssertions.length) reasons.push(`Missing verifiable assertions ${acceptance.missingAssertions.length}`);
      if (staleAcceptance.length) reasons.push(`Stale acceptance record version ${staleAcceptance.length} (current ${revision})`);
      if (acceptance.failed.length) reasons.push(`Acceptance failed ${acceptance.failed.length}`);
      const ids = [...acceptance.missingCriteria, ...acceptance.missingEvidence, ...(acceptance.missingArtifacts || []), ...(acceptance.missingAtomic || []), ...(acceptance.missingAssertions || []), ...acceptance.failed];
      throw new HttpError(
        409,
        `Requirements acceptance is incomplete (${reasons.join(", ")}): ${ids.slice(0, 5).join(", ")}${ids.length > 5 ? " and more" : ''}`,
        'requirement-acceptance-incomplete',
      );
    }
    const confirmedBy = typeof body.confirmedBy === 'string' && body.confirmedBy ? body.confirmedBy : 'user';
    if (applicationDeliveryEvidence) {
      const currentApplication = await applicationDelivery.readFreshness({projectId: pid, revision,
        buildHash: applicationDeliveryEvidence.buildHash});
      if (currentApplication.required !== true || !currentApplication.ok
        || currentApplication.bindingHash !== applicationDeliveryEvidence.bindingHash
        || currentApplication.certificateIdentity?.sha256 !== applicationDeliveryEvidence.certificateSha256
        || runService.activeFor(pid) || state.verifying.has(pid) || state.deploying.has(pid)) {
        throw new HttpError(409, 'The generated application or its verification changed during delivery confirmation.', 'APPLICATION_DELIVERY_STALE');
      }
      const currentRdl = verifyRdlDeliveryFreshness({projectDir: store.projectDir(pid), project: store.readProject(pid)});
      if (!currentRdl.ok || currentRdl.bindingHash !== rdlDeliveryEvidence?.bindingHash) {
        throw new HttpError(409, 'The generated semantic checks changed during delivery confirmation.', 'APPLICATION_SEMANTIC_CHECKS_STALE');
      }
    }
    const finalProject = store.readProject(pid);
    if (finalProject.previewRevision !== revision || finalProject.previewBuildHash !== project.previewBuildHash ||
        !verifyCurrentPublication({store, project:finalProject})) {
      throw new HttpError(409,'The current publication record or snapshot changed. Build again before confirming delivery.', 'PUBLICATION_RECORD_UNVERIFIED');
    }
    const release = {
      schema: 'aisep-release/1',
      engine: 'v2',
      revision,
      buildHash: (readJsonFile(path.join(store.projectDir(pid), 'release.json'), null) || {}).buildHash || null,
      status: 'verified',
      verified: true,
      checks: report.checks || [],
      screenshots: report.screenshots || [],
      coverage: report.coverage || null,
      acceptance: {
        total: acceptance.total,
        verifiedCount: acceptance.verifiedCount,
        coverageRate: acceptance.coverageRate,
        complete: acceptance.complete,
      },
      // cost-auditor 建议：区分 harness 模拟外部确认与真实用户确认（verified 标志相同，但来源必须可审计）。
      ...(rdlDeliveryEvidence ? { rdlDelivery: rdlDeliveryEvidence } : {}),
      ...(fullcaseDeliveryEvidence ? {fullcaseRuntime: fullcaseDeliveryEvidence} : {}),
      ...(applicationDeliveryEvidence ? {applicationDelivery: applicationDeliveryEvidence} : {}),
      verificationSource: confirmedBy.startsWith('replay-harness') ? 'harness' : 'user',
      confirmedAt: nowIso(),
      confirmedBy,
      updatedAt: nowIso(),
    };
    writeJsonAtomic(path.join(store.projectDir(pid), 'release.json'), release);
    store.updateProject(pid, (current) => {
      const next = { ...current, pendingChange: false, pendingChangeText: '' };
      if (current.changeState === 'open') {
        next.changeState = 'awaiting_user';
        next.changeRounds = [...(Array.isArray(current.changeRounds) ? current.changeRounds : []), { revision: current.previewRevision || null, at: nowIso() }];
      }
      return next;
    });
    try {
      const runs = store.listRuns(pid);
      const rid = runService.active && runService.active.projectId === pid ? runService.active.runId : (runs[0] && runs[0].id);
      if (rid) events.append(pid, rid, 'delivery_confirmed', { revision, confirmedBy, at: release.confirmedAt, ...(rdlDeliveryEvidence ? { rdlBindingHash: rdlDeliveryEvidence.bindingHash, rdlGeneratedManifestHash: rdlDeliveryEvidence.generatedManifest.manifestHash } : {}) });
    } catch { /* 事件失败不影响交付 */ }
    sendJson(res, 200, { ok: true, delivery: deliveryState(pid), release });
  }

  function handleChecksFileGet(res, pid, filename) {
    requireProject(pid);
    const name = String(filename || '');
    if (!/^[A-Za-z0-9._-]+\.png$/.test(name)) throw new HttpError(404, "Screenshot not found.", 'not-found');
    const absolute = path.join(checksDirFor(pid), name);
    let buffer;
    try { buffer = fs.readFileSync(absolute); } catch { throw new HttpError(404, "Screenshot not found.", 'not-found'); }
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': buffer.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buffer);
  }

  async function handleKnowledgeRequest(req, res, method, segments, url, pid = null) {
    try {
      if (pid) {
        requireProject(pid);
        const projectDir = store.projectDir(pid);
        if (segments.length === 6 && segments[4] === 'baselines' && method === 'GET') {
          return sendJson(res, 200, knowledgeWorkbench.baseline(projectDir, segments[5]));
        }
        if (segments.length === 5 && segments[4] === 'conversation' && method === 'GET') {
          return sendJson(res, 200, syncKnowledgeConversation(pid));
        }
        if (segments.length === 6 && segments[4] === 'cards') {
          if (method === 'GET') return sendJson(res, 200, knowledgeWorkbench.card(projectDir, segments[5]));
          if (method === 'POST') {
            const result = knowledgeWorkbench.card(projectDir, segments[5], await readJsonBody(req));
            syncKnowledgeConversation(pid);
            return sendJson(res, 200, result);
          }
        }
        if (segments.length !== 4) throw new HttpError(404, 'not-found', 'not-found');
        if (method === 'GET') return sendJson(res, 200, knowledgeWorkbench.read(projectDir));
        if (method === 'POST') {
          const result = knowledgeWorkbench.act(projectDir, await readJsonBody(req));
          syncKnowledgeConversation(pid);
          return sendJson(res, 200, result);
        }
      } else if (segments.length === 2) {
        if (method === 'GET') return sendJson(res, 200, knowledgeWorkbench.catalog.search((url.searchParams.get('q') || '').slice(0, 250)));
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const result = knowledgeWorkbench.catalog.maintain(body);
          if (body.action === 'publish' || body.action === 'retire') {
            for (const project of store.listProjects()) {
              try { syncKnowledgeConversation(project.id); }
              catch (error) { console.error("[aisep-v1] Publication recorded; project update notification will retry on the next read.", project.id, error.message); }
            }
          }
          return sendJson(res, 200, result);
        }
      } else if (segments.length === 4 && segments[2] === 'sources' && method === 'GET') {
        return sendJson(res, 200, knowledgeWorkbench.catalog.sourceDetail(segments[3]));
      } else {
        throw new HttpError(404, "Knowledge route not found.", 'not-found');
      }
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    } catch (error) {
      throw knowledgeHttpError(error);
    }
  }
  // ---------- 路由 ----------

  async function route(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    const requestUrl = req.url || '/';
    const queryIndex = requestUrl.indexOf('?');
    const rawPath = queryIndex >= 0 ? requestUrl.slice(0, queryIndex) : requestUrl;
    const url = new URL(requestUrl, 'http://127.0.0.1');
    // 用原始 path 解码（而不是 WHATWG URL 的 pathname），才能发现 %2e%2e 这类穿越尝试
    const segments = decodeSegments(rawPath);

    if (segments.length === 0) {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleUiRoot(res);
      return;
    }
    if (segments[0] === 'ui') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleUiAsset(res, segments.slice(1));
      return;
    }
    if (segments[0] === 'p') {
      handlePreview(res, segments, method);
      return;
    }
    // 验证用同源 wrapper：只用于把预览放进 iframe，收集 runtime usecase 结果。
    if (segments.length === 1 && segments[0] === 'verify-frame') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      const target = String(url.searchParams.get('target') || '');
      const allowedPrefix = `http://127.0.0.1:${state.port}/p/`;
      if (!target.startsWith(allowedPrefix)) throw new HttpError(400, 'invalid-target', 'invalid-target');
      sendText(res, 200, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}iframe{display:block;width:1440px;height:1000px;border:0}</style></head><body><iframe id="verify-frame" src="${escapeHtml(target)}"></iframe></body></html>`, 'text/html; charset=utf-8');
      return;
    }
    if (segments[0] !== 'api') throw new HttpError(404, "Route not found.", 'not-found');

    // 离线演示路由：只在 demo 模式注册；普通服务对这些路径返回 404。
    if (segments.length >= 2 && segments[1] === 'rdl-demo') {
      await handleRdlDemo(req, res, segments);
      return;
    }

    // /api/health
    if (segments.length === 2 && segments[1] === 'health') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      sendJson(res, 200, healthPayload());
      return;
    }
    if (segments.length === 2 && segments[1] === 'local-workspace') {
      if (method !== 'GET') throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
      sendJson(res, 200, localApplication.workspace());
      return;
    }
    if (segments.length === 2 && segments[1] === 'templates') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      sendJson(res, 200, {templates: templateMaintenance.list()});
      return;
    }
    if (segments.length === 3 && segments[1] === 'templates') {
      const id = segments[2];
      try {
        if (method === 'GET') {
          const template = templateMaintenance.detail(id);
          if (!template) throw new HttpError(404, "Template not found.", 'not-found');
          sendJson(res, 200, {template});
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          if (body?.action === 'save') {
            const template = templateMaintenance.save(id, body);
            sendJson(res, 200, {template, templates: templateMaintenance.list()});
            return;
          }
          if (body?.action === 'publish') {
            const template = templateMaintenance.publish(id, {author: body.author, note: body.note});
            sendJson(res, 200, {template, templates: templateMaintenance.list()});
            return;
          }
          if (body?.action === 'restore') {
            const template = templateMaintenance.restore(id, String(body.version || ''));
            sendJson(res, 200, {template, templates: templateMaintenance.list()});
            return;
          }
          if (body?.action === 'adopt') {
            const template = templateMaintenance.adopt(id, {author: body.author, note: body.note});
            sendJson(res, 200, {template, templates: templateMaintenance.list()});
            return;
          }
          throw new HttpError(400, "Invalid template action.", 'invalid-action');
        }
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, error.message || "Template operation failed.", 'template-invalid');
      }
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    }
    if (segments.length === 2 && segments[1] === 'template-rag') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      const query = (url.searchParams.get('q') || '').slice(0, 500);
      const limit = Math.min(10, Math.max(1, Number(url.searchParams.get('limit') || 5)));
      const hybrid = url.searchParams.get('mode') !== 'pure';
      const index = createTemplateRagIndex({dataRoot});
      const results = index.search(query, {limit, hybrid});
      sendJson(res, 200, {schema: 'aisep-template-rag/1', query, hybrid, results,
        material: buildRagMaterial(results, query)});
      return;
    }
    if (segments.length === 2 && segments[1] === 'models') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleModels(res);
      return;
    }
    if (segments.length === 3 && segments[1] === 'models' && segments[2] === 'config') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleModelsConfig(req, res);
      return;
    }
    if (segments.length === 3 && segments[1] === 'models' && segments[2] === 'discover') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleModelsDiscover(req, res);
      return;
    }
    // /api/requirement-space/templates：需求空间模板目录（不属于项目）。
    if (segments.length === 3 && segments[1] === 'requirement-space' && segments[2] === 'templates') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      try {
        sendJson(res, 200, listSpaceTemplates());
      } catch (error) {
        throw new HttpError(500, error && error.message ? error.message : "Failed to read requirements-space templates.", error && error.code ? error.code : 'SPACE_INTERNAL');
      }
      return;
    }
    if (segments.length === 3 && segments[1] === 'requirements-space' && segments[2] === 'knowledge') {
      try {
        if (method === 'GET') return sendJson(res, 200, requirementsKnowledge.globalRead(url.searchParams));
        if (method === 'POST') return sendJson(res, 200, requirementsKnowledge.globalWrite(await readJsonBody(req), {trustedUser: true}));
        throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      } catch (error) {
        if (!Number.isInteger(error?.status) && !String(error?.code).startsWith('SPACE_KNOWLEDGE_')) throw error;
        return sendJson(res, error.status ?? 422, {error: error.code, message: error.message});
      }
    }
    if (segments[1] === 'knowledge') {
      await handleKnowledgeRequest(req, res, method, segments, url);
      return;
    }
    if (segments[1] !== 'projects') throw new HttpError(404, "Route not found.", 'not-found');

    // /api/projects
    if (segments.length === 2) {
      if (method === 'GET') {
        handleListProjects(res);
        return;
      }
      if (method === 'POST') {
        await handleCreateProject(req, res);
        return;
      }
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    }

    const pid = segments[2];
    const sub = segments[3];

    if (!['GET', 'HEAD'].includes(method) && state.deploying.size &&
      !(segments.length === 4 && sub === 'deployment') &&
      (state.deploying.has(pid) || ['messages', 'requirements-compile'].includes(sub))) {
      throw new HttpError(409, 'Wait for the application deployment to finish.', 'DEPLOYMENT_BUSY');
    }

    // /api/projects/:id
    if (segments.length === 3) {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      sendJson(res, 200, projectDetail(pid));
      return;
    }

    // /api/projects/:id/{messages,stop,events,trajectory,requirements,revisions,source}
    if (segments.length === 4) {
      switch (sub) {
        case 'messages':
          if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          await handleMessages(req, res, pid);
          return;
        case 'stop':
          if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleStop(res, pid);
          return;
        case 'events': {
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          const after = Number(url.searchParams.get('after') || 0);
          handleSSE(req, res, pid, Number.isFinite(after) ? after : 0);
          return;
        }
        case 'steps':
          handleSteps(res, pid);
          return;
        case 'trajectory': {
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          const afterRaw = Number(url.searchParams.get('after') || 0);
          const limitRaw = Number(url.searchParams.get('limit') || 500);
          handleTrajectory(
            res,
            pid,
            Number.isFinite(afterRaw) ? afterRaw : 0,
            Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 2000) : 500,
          );
          return;
        }
        case 'requirements':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleRequirements(res, pid);
          return;
        case 'domain-candidate':
          requireProject(pid);
          if (method === 'GET') { sendJson(res, 200, domainCandidateView(store.projectDir(pid))); return; }
          if (method === 'POST') {
            const body = await readJsonBody(req);
            if (typeof body.content !== 'string' || Object.keys(body).some(key => key !== 'content')) throw new HttpError(400, 'INPUT_INVALID', 'content must be original candidate JSON text');
            sendJson(res, 201, await saveProjectDomainCandidate(store.projectDir(pid), body.content)); return;
          }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'domain-coverage':
          requireProject(pid);
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          sendJson(res, 200, projectionCoverageView(store.projectDir(pid)));
          return;
        case 'requirements-model':
          requireProject(pid);
          try {
            if (method === 'GET') { sendJson(res, 200, readRequirementsModel(store.projectDir(pid))); return; }
            if (method === 'POST') { const body=validateRequirementsModelBody(await readJsonBody(req)); sendJson(res, 200, await performRequirementsAction(store.projectDir(pid), body, {trustedUser:true})); return; }
          } catch(error) {
            // T09/T10: a stale structured feedback capture returns 409 with the preserved
            // user wording and the conflict object so the client never has to re-type it.
            if(error.code==='REQUIREMENTS_FEEDBACK_STALE'){
              sendJson(res,409,{error:error.code,message:error.message,preservedRawText:error.preservedRawText??null,conflict:error.conflict??null,diagnostics:error.diagnostics??[]});
              return;
            }
            throw new HttpError(['REVISION_CONFLICT','REQUIREMENTS_SOURCE_STALE','REQUIREMENTS_SOURCE_CHANGED','REQUIREMENTS_TRACE_STALE','REQUIREMENTS_FEEDBACK_STALE'].includes(error.code) ? 409 : 400,error.message,error.code||'REQUIREMENTS_ACTION_FAILED');
          }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'requirement-interaction':
          requireProject(pid);
          try {
            if (method === 'GET') {
              if(url.searchParams.has('archiveRevision')||url.searchParams.has('archiveStateHash')) {
                const raw=url.searchParams.get('archiveRevision');
                const archiveRevision=raw&&/^[1-9][0-9]*$/.test(raw)?Number(raw):NaN;
                sendJson(res,200,readInteractionArchive(store.projectDir(pid),{archiveRevision,archiveStateHash:url.searchParams.get('archiveStateHash')}));
              } else sendJson(res, 200, readInteraction(store.projectDir(pid)));
              return;
            }
            if (method === 'POST') {
              const body = await readJsonBody(req);
              sendJson(res, 200, await performInteractionAction(store.projectDir(pid), body, {trustedUser:true}));
              return;
            }
          } catch (error) { throw new HttpError(['REVISION_CONFLICT','INTERACTION_SOURCE_STALE','INTERACTION_REBASE_STALE','INTERACTION_REBASE_CONFLICT','INTERACTION_EXECUTION_CONFLICT'].includes(error.code) ? 409 : 400, error.message, error.code || 'INTERACTION_ACTION_FAILED'); }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'dsl-workspace':
          requireProject(pid);
          if (method === 'GET') { sendJson(res, 200, projectWorkspaceView(store.projectDir(pid))); return; }
          if (method === 'POST') {
            const body = await readJsonBody(req);
            try { const result = await performFixtureProjectAction(store.projectDir(pid), body); sendJson(res, 200, {result, workspace:projectWorkspaceView(store.projectDir(pid))}); }
            catch(error) { throw new HttpError(error.code === 'REVISION_CONFLICT' ? 409 : 400, error.message, error.code || 'PROJECT_ACTION_FAILED'); }
            return;
          }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'dsl-run':
          requireProject(pid);
          try {
            if(method === 'POST') { const body=await readJsonBody(req); sendJson(res,200,await runProjectArchitecture(store.projectDir(pid),body)); return; }
            if(method === 'GET') { sendJson(res,200,readProjectRun(store.projectDir(pid),url.searchParams.get('runId'))); return; }
          } catch(error) { throw new HttpError(error.code === 'REVISION_CONFLICT' ? 409 : 400,error.message,error.code||'PROJECT_RUN_FAILED'); }
          throw new HttpError(405,'method-not-allowed','method-not-allowed');
        case 'dsl-adoption-confirmations':
          requireProject(pid);
          if (method === 'GET') { sendJson(res, 200, listAdoptionConfirmations(store.projectDir(pid))); return; }
          if (method === 'POST') {
            const body = await readJsonBody(req);
            const allowed = ['candidateRevision', 'confirmedBy', 'note'];
            if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowed.includes(key))) throw new HttpError(400, 'INPUT_INVALID', "The body accepts only candidateRevision, confirmedBy and note; trust, scope and baseline fields are not accepted.");
            if (typeof body.candidateRevision !== 'string' || !body.candidateRevision) throw new HttpError(400, 'INPUT_INVALID', "candidateRevision must be a candidate revision string.");
            if (body.confirmedBy !== undefined && typeof body.confirmedBy !== 'string') throw new HttpError(400, 'INPUT_INVALID', "confirmedBy must be a string.");
            if (body.note !== undefined && typeof body.note !== 'string') throw new HttpError(400, 'INPUT_INVALID', "note must be a string.");
            try {
              const result = await recordAdoptionConfirmation({ projectDir: store.projectDir(pid), events, projectId: pid, candidateRevision: body.candidateRevision, confirmedBy: body.confirmedBy, note: body.note });
              sendJson(res, 200, result);
            } catch (error) { throw new HttpError(400, error.message, error.code || 'ADOPTION_CONFIRMATION_FAILED'); }
            return;
          }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'requirements-ir':
          if (method === 'GET') { handleRequirementsIRGet(res, pid); return; }
          if (method === 'PUT') { await handleRequirementsIRPut(req, res, pid); return; }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'title':
          if (method !== 'PUT') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          await handleProjectTitlePut(req, res, pid);
          return;
        case 'model-selection':
          if (method === 'GET') { handleProjectModelSelectionGet(res, pid); return; }
          if (method === 'PUT') { await handleProjectModelSelectionPut(req, res, pid); return; }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'engine-settings':
          if (method === 'GET') { handleEngineSettingsGet(res, pid); return; }
          if (method === 'PUT' || method === 'POST') { await handleEngineSettingsPut(req, res, pid); return; }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'iterations':
          if (method === 'GET') { await handleIterationsGet(res, pid); return; }
          if (method === 'POST') { await handleIterationsPost(req, res, pid); return; }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'baselines':
          if (method === 'GET') { handleBaselinesGet(res, pid); return; }
          if (method === 'POST') { await handleBaselinesPost(req, res, pid); return; }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'confirmations':
          if (method === 'GET') { handleConfirmationsGet(res, pid); return; }
          if (method === 'POST') { await handleConfirmationsPost(req, res, pid); return; }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'trace':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleTraceGet(res, pid);
          return;
        case 'nfr-evidence':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleNfrEvidenceGet(res, pid);
          return;
        case 'consistency':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleVerificationConsistencyGet(res, pid);
          return;
        case 'pipeline':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handlePipeline(res, pid);
          return;
        case 'status':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleProjectStatus(res, pid);
          return;
        case 'build-inspection': {
          if (method !== 'GET') throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
          requireProject(pid);
          sendJson(res, 200, readBuildInspection({projectDir: store.projectDir(pid), projectId: pid}));
          return;
        }
        case 'lifecycle': {
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          const lifecycleProject = requireProject(pid);
          const lifecycle = await withValidatorSnapshot(()=>withRequirementsReleaseReadScope(async () => {
            let replayBlocker = null;
            try {
              const current = lifecycleProject.rdlMode?.developmentInputHash;
              const previous = current && previousPublicationRun(store.listRuns(pid),current);
              await primeLifecycleReleaseRead(store.projectDir(pid), lifecycleProject,previous?.rdl?.packageIdentity?.baselineId);
            }
            catch (error) {
              if (error.code !== 'RELEASE_REPLAY_IMPLEMENTATION_CHANGED') throw error;
              replayBlocker = {code: error.code, message: error.message};
            }
            const deployment = replayBlocker ? null : await projectDeployment.status(pid);
            const applicationFreshness = !replayBlocker && isRdlProject(lifecycleProject)
              ? await applicationDelivery.readFreshness({projectId: pid}) : null;
            return buildProjectLifecycle({projectId: pid, store, events, runService,
              modelConfigured, generationConfigured: usesDeepSeekHarness(lifecycleProject) ? harnessConfigured : modelConfigured,
              generationExecutor, verifying: state.verifying.has(pid) || state.deploying.has(pid), readDelivery: deliveryState,
              deployment, applicationFreshness, replayBlocker});
          }));
          sendJson(res, 200, lifecycle);
          return;
        }
        case 'local-application':
          if (method !== 'GET') throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
          requireProject(pid);
          sendJson(res, 200, await localApplication.read(pid));
          return;
        case 'desktop-package': {
          if(method!=='GET')throw new HttpError(405,'Method not allowed.','method-not-allowed');
          requireProject(pid);
          const expectedRevision=url.searchParams.get('revision');
          try {
            const bytes=await projectDeployment.desktopDownload(pid,{expectedRevision,
              expectedBuildHash:url.searchParams.get('build'),expectedInputHash:url.searchParams.get('input')});
            return sendBytes(res,200,bytes,{'Content-Disposition':`attachment; filename="aisep-${pid}-${expectedRevision}.zip"`},'application/zip');
          } catch(error) {
            throw new HttpError(error.status??409,'Refresh the application and download the current installed version.',error.code??'APPLICATION_PACKAGE_CHANGED');
          }
        }
        case 'deployment':
          await handleProjectDeployment(req, res, pid);
          return;
        case 'change-close':
          if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          await handleChangeClosePost(req, res, pid);
          return;
        case 'scope':
          if (segments.length === 4 && method === 'GET') {
            handleChangeScopeGet(res, pid);
            return;
          }
          throw new HttpError(404, "Route not found.", 'not-found');
        case 'modules':
          if (segments.length === 4 && method === 'GET') {
            handleModulesGet(res, pid);
            return;
          }
          if (segments.length === 5 && segments[4] === 'lock' && method === 'POST') {
            await handleModulesLockPost(req, res, pid);
            return;
          }
          if (segments.length === 5 && segments[4] === 'impact' && method === 'POST') {
            await handleModulesImpactPost(req, res, pid);
            return;
          }
          throw new HttpError(404, "Route not found.", 'not-found');
        case 'delivery':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleDeliveryGet(res, pid);
          return;
        case 'hard-checks':
          if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          await handleHardChecksPost(req, res, pid);
          return;
        case 'deliver-confirm':
          if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          await handleDeliverConfirmPost(req, res, pid);
          return;
        case 'usecases':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleUseCasesGet(res, pid);
          return;
        case 'requirements-structure':
          if (method === 'GET') {
            handleRequirementsStructureGet(res, pid);
            return;
          }
          if (method === 'PUT') {
            await handleRequirementsStructurePut(req, res, pid);
            return;
          }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'revisions':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleRevisions(res, pid);
          return;
        case 'release':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleRelease(res, pid);
          return;
        case 'verify':
          if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          await handleRuntimeVerify(req, res, pid);
          return;
        case 'runtime-verification':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleRuntimeVerificationGet(res, pid);
          return;
        case 'source':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleSource(res, pid);
          return;
        case 'feedback':
          if (method === 'GET') {
            handleFeedbackList(res, pid);
            return;
          }
          if (method === 'POST') {
            await handleFeedbackCreate(req, res, pid);
            return;
          }
          throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        case 'ledger':
          if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          handleLedger(res, pid);
          return;
        case 'knowledge-workbench':
          await handleKnowledgeRequest(req, res, method, segments, url, pid);
          return;
        case 'requirement-space': {
          const spaceProject = requireProject(pid);
          if (method !== 'GET' && method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
          // AI 配置由 route 注入：模型选择来自项目设置，configured 取决于是否真的注入了模型客户端。
          const spaceSelection = resolveSelection(spaceProject.modelSelection ?? null, modelRegistry);
          const spaceAi = {
            configured: Boolean(modelClient && modelConfigured),
            model: spaceSelection ? spaceSelection.model : null,
            provider: spaceSelection ? spaceSelection.provider : null,
            reasoningEffort: spaceSelection ? spaceSelection.reasoningEffort : null,
            draftPromptVersion: SPACE_DRAFT_PROMPT_VERSION,
          };
          const attachSpaceAi = (target) => {
            if (!target || typeof target !== 'object') return target;
            const serviceAi = target.ai && typeof target.ai === 'object' ? target.ai : null;
            // route 计算的 ai 是权威（configured 取决于服务端是否真的注入了模型客户端），
            // service 的 ai 只补 route 未提供的字段。
            return { ...target, ai: { ...(serviceAi || {}), ...spaceAi } };
          };
          const sendSpaceError = (error) => {
            const code = error && typeof error.code === 'string' && error.code ? error.code : 'SPACE_ACTION_FAILED';
            const status = code === 'SPACE_NOT_FOUND' ? 404
              : (code === 'SPACE_REVISION_CONFLICT' || code === 'SPACE_EXISTS' || code === 'CHANGE_WORKING_STALE' || code === 'BASELINE_WORKING_STALE' || code === 'BASELINE_GOVERNANCE_STALE' || code === 'REPAIR_WORKING_STALE' || code === 'ACCEPTANCE_WORKING_STALE') ? 409
                : (code === 'SPACE_INTERNAL' || code === 'HCI_ACCEPT_FAULT_INJECTED') ? 500
                  : code === 'MODEL_TIMEOUT' ? 504 : 400;
            const payload = { error: code, message: error && error.message ? error.message : "Requirements-space operation failed." };
            if (Array.isArray(error && error.diagnostics) && error.diagnostics.length) payload.diagnostics = error.diagnostics;
            if (Array.isArray(error && error.blockers) && error.blockers.length) payload.blockers = error.blockers;
            if (error && error.preview && typeof error.preview === 'object') payload.preview = error.preview;
            if (error && typeof error.currentWorkingHash === 'string') payload.currentWorkingHash = error.currentWorkingHash;
            if (error && Number.isInteger(error.currentWorkingRevision)) payload.currentWorkingRevision = error.currentWorkingRevision;
            if (Array.isArray(error && error.attempts) && error.attempts.length) payload.attempts = error.attempts;
            sendJson(res, status, payload);
          };
          try {
            if (method === 'GET') {
              const view = readSpaceView(store.projectDir(pid), { selection: spaceSelection, modelClient });
              if (!view) sendJson(res, 200, { hasSpace: false, templates: listSpaceTemplates(), ai: spaceAi });
              else sendJson(res, 200, { hasSpace: true, view: attachSpaceAi(view), ai: spaceAi });
              return;
            }
            const body = await readJsonBody(req);
            const { result, view } = await performSpaceAction(store.projectDir(pid), body, {
              trustedUser: true,
              modelClient,
              selection: spaceSelection,
              canonicalNarrative: canonicalNarrative || req.headers['x-aisep-dsl-narrative'] === 'en',
              narrativeGate,
            });
            sendJson(res, 200, { ok: true, hasSpace: Boolean(view), result, view: attachSpaceAi(view), ai: spaceAi });
          } catch (error) {
            sendSpaceError(error);
          }
          return;
        }
        default:
          throw new HttpError(404, "Route not found.", 'not-found');
      }
    }

    if (sub === 'knowledge-workbench' && (segments.length === 5 || segments.length === 6)) {
      await handleKnowledgeRequest(req, res, method, segments, url, pid);
      return;
    }

    if (sub === 'requirement-space' && segments.length === 5 && segments[4] === 'conversation' &&
        url.searchParams.get('orchestration') === '1') {
      if (method !== 'GET') throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
      const { origin, host, 'sec-fetch-site': site } = req.headers;
      if (site === 'cross-site' || (origin !== undefined && origin !== `http://${host}`))
        throw new HttpError(403, 'This view requires a same-origin request.', 'LOCAL_ONLY');
      const directory = store.projectDir(requireProject(pid).id);
      try {
        const runs = trialBackend(directory) === 'kernel' ? readKernelRuns(directory) : [];
        return sendJson(res, 200, { runs });
      } catch {
        throw new HttpError(500, 'Collaboration runs could not be read.', 'ORCHESTRATION_UNAVAILABLE');
      }
    }

    if (sub === 'requirement-space' && segments.length === 5 &&
        ['workbench', 'conversation', 'kernel', 'kernel-frame'].includes(segments[4]) &&
        trialBackend(store.projectDir(requireProject(pid).id)) === 'kernel') {
      const endpoint = segments[4];
      if (method === 'GET' && endpoint === 'kernel') {
        const { origin, host, 'sec-fetch-site': site } = req.headers;
        if (site === 'cross-site' || (origin !== undefined && origin !== `http://${host}`))
          throw new HttpError(403, 'This view requires a same-origin request.', 'LOCAL_ONLY');
        const params = url.searchParams;
        const keys = [...params.keys()];
        const view = params.get('view');
        const requestId = params.get('requestId') ?? undefined;
        const file = params.get('file') ?? undefined;
        const compare = params.get('compare');
        if (new Set(keys).size !== keys.length || !['sources', 'knowledge'].includes(view) ||
          keys.some(key => !(view === 'sources' ? ['view', 'requestId', 'file', 'compare'] : ['view']).includes(key)) ||
          (requestId !== undefined && (!requestId.trim() || requestId.length > 512 || /\p{Cc}/u.test(requestId))) ||
          (file !== undefined && (!file || file.length > 256)) || (compare !== null && (compare !== '1' || !file)))
          throw new HttpError(400, 'Invalid source view parameters.', 'SOURCE_INPUT_INVALID');
        try {
          const directory = store.projectDir(pid);
          const result = view === 'knowledge' ? readKernelKnowledge(directory)
            : readKernelSources(directory, { requestId, file, compare: compare === '1' });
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
            if (url.searchParams.has('progress')) return sendJson(res,200,trial.progress(url.searchParams.get('progress')));
            const project = requireProject(pid);
            return sendJson(res,200,{turns:trial.turns(),...(project.titleSource==='prototype' && {prototypeTitle:project.title})});
          }
          if (endpoint === 'kernel-frame') return sendKernelPage(res, 200, ...trial.frame(url.searchParams.get('session')));
        }
        if (method === 'POST' && endpoint === 'conversation') {
          const turn = await trial.submit(await readJsonBody(req));
          if (turn.initial && turn.result?.title) projectTitleService.onPrototype(pid,turn.result.title);
          store.updateProject(pid, current => ({ ...current, updatedAt: nowIso() }));
          return sendJson(res, 200, { turn });
        }
        if (method === 'POST' && endpoint === 'kernel') return sendJson(res, 200, trial.action(await readJsonBody(req)));
        throw new HttpError(405, 'Method not allowed.', 'method-not-allowed');
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const code = /^[A-Z_]+$/u.test(error.code) ? error.code : 'KERNEL_ERROR';
        const hint = { STALE_BASE: '原型已更新，请刷新后重试。', STALE_CARD: '问题已更新，请刷新后重新作答。',
          STALE_REFERENCE: '这条记录已变更，请在原型中重新选择并发送修改要求。', MODEL_ERROR: '模型请求未完成，工作版已保留。请稍后重试。',
          PREVIEW_ACTIVE: '请先采用或放弃右侧预览。', TARGET: '记录已不可用，请重新选择。',
          GAPS: '有要求暂时无法在本地实现，工作版未改变。', TEXT_ONLY: '当前试用支持纯文字需求，请保留文字后重试。',
          BUSY: '正在处理上一次修改，请稍后重试。' }[code];
        throw new HttpError(409, hint ?? `本次操作未完成（${code}），请检查后重试。`, code);
      }
    }

    // /api/projects/:id/requirement-space/workbench（HCI 工作台视图；确定性投影，不调用 LLM）
    if (sub === 'requirement-space' && segments[4] === 'business-versions' && [5,6].includes(segments.length)) {
      if(method!=='GET')throw new HttpError(405,'method-not-allowed','method-not-allowed');
      requireProject(pid);
      const dir=store.projectDir(pid),space=readSpaceRecord(dir)?.space;
      if(segments.length===5)return sendJson(res,200,{versions:listBusinessVersions(space)});
      const version=space&&readBusinessVersion(dir,segments[5],historicalUnderstanding);
      if(!version)throw new HttpError(404,'version-unavailable','Business version unavailable.');
      return sendJson(res,200,version);
    }
    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'dependencies') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      requireProject(pid);
      return sendJson(res, 200, readWorkbenchDependencies(store.projectDir(pid)));
    }
    // /api/projects/:id/requirement-space/dsl（RDL 语义视图；只读、确定性投影）
    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'dsl-translations') {
      if(method==='POST'){
        const project=requireProject(pid),directory=store.projectDir(pid),body=await readJsonBody(req);
        const controller=new AbortController();
        res.once('close',()=>{if(!res.writableFinished)controller.abort();});
        try{
          const client={chat:(...args)=>createRequirementsWorkflow({projectDir:directory,projectId:pid,
            requestId:'translate.'+randomUUID(),dataRoot,modelClient,selection:resolveSelection(project.modelSelection??null,modelRegistry),
            limits:options.requirementsWorkflow?.limits??{},mode:options.requirementsWorkflow?.mode??'workflow-v3'}).modelClient.chat(...args)};
          const kernel=trialBackend(directory)==='kernel' ? kernelForProject(pid) : undefined;
          const result=await translateProjectLabels(directory,{working:body?.working,modelClient:client,signal:controller.signal,
            translateTerms:kernel?.translateTerms,
            read:()=>kernel
              ? {...kernel.translationBasis(),project:requireProject(pid)}
              : {trial:readPrototypeTrial(directory),project:requireProject(pid),turns:readRequirementsConversation(directory).turns}});
          return sendJson(res,200,result);
        }catch(error){
          const code=error.code?.startsWith('TRANSLATION_')?error.code:'TRANSLATION_FAILED';
          return sendJson(res,code==='TRANSLATION_STALE'||code==='TRANSLATION_BUSY'?409:422,{error:code,message:code});
        }
      }
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      requireProject(pid);
      return sendJson(res, 200, readDraftTranslations(store.projectDir(pid), url.searchParams.get('locale') ?? undefined));
    }
    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'dsl') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      requireProject(pid);
      try {
        if (url.searchParams.get('head') === '1') return sendJson(res, 200, readHciDslHead(store.projectDir(pid)));
        return sendJson(res, 200, readHciDslView(store.projectDir(pid)));
      } catch (error) {
        const code = error && typeof error.code === 'string' ? error.code : 'DSL_VIEW_FAILED';
        if (code !== 'SPACE_CORRUPT') throw error;
        return sendJson(res, 400, { error: code, message: error.message });
      }
    }
    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'knowledge') {
      requireProject(pid);
      const directory = store.projectDir(pid);
      try {
        if (method === 'GET') return sendJson(res, 200, requirementsKnowledge.projectRead(directory));
        if (method === 'POST') return sendJson(res, 200, requirementsKnowledge.projectWrite(directory, await readJsonBody(req), {trustedUser: true}));
        throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      } catch (error) {
        if (!Number.isInteger(error?.status) && !String(error?.code).startsWith('SPACE_KNOWLEDGE_')) throw error;
        return sendJson(res, error.status ?? 422, {error: error.code, message: error.message});
      }
    }
    if (segments.length===5&&sub==='requirement-space'&&segments[4]==='application-environment') {
      requireProject(pid);
      try {
        if(method==='GET')return sendJson(res,200,readApplicationEnvironmentContract(store.projectDir(pid),{previewApplicationMapping}));
        if(method==='POST')return sendJson(res,200,actApplicationEnvironmentContract(store.projectDir(pid),await readJsonBody(req),{trustedUser:true}));
        throw new HttpError(405,'method-not-allowed','method-not-allowed');
      }catch(error) {
        const code=String(error?.code??'');
        if(!code.startsWith('EVOLUTION_')&&!code.startsWith('APPLICATION_ENVIRONMENT_')&&code!=='SPACE_NOT_FOUND')throw error;
        const status=code==='SPACE_NOT_FOUND'?404:code==='EVOLUTION_HUMAN_REQUIRED'?403:
          ['EVOLUTION_WORK_STALE','EVOLUTION_REQUEST_CONFLICT','EVOLUTION_CANDIDATE_CONFLICT','APPLICATION_ENVIRONMENT_BINDING_STALE','APPLICATION_ENVIRONMENT_SOURCE_EXISTS'].includes(code)?409:400;
        return sendJson(res,status,{error:code,message:error.message,...(error.diagnostics?{diagnostics:error.diagnostics}:{})});
      }
    }
    if ([5, 6, 7].includes(segments.length) && sub === 'requirement-space' && segments[4] === 'releases') {
      const project = requireProject(pid);
      const directory = store.projectDir(pid);
      try {
        if (segments.length === 7 && segments[6] === 'adopt' && method === 'POST') {
          const body = await readJsonBody(req);
          const allowed = ['releaseHash', 'workingRevision', 'workingHash', 'confirmed'];
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key)) ||
              body.confirmed !== true || !/^[a-f0-9]{64}$/.test(body.releaseHash ?? '')) {
            throw new HttpError(400, "Explicitly adopt the specification version you reviewed; clients cannot declare ready or trusted.", 'REQUIREMENTS_ADOPTION_INVALID');
          }
          const source = readSpaceDevelopmentSource(directory, {baselineId:segments[5], releaseHash:body.releaseHash});
          if (body.workingRevision !== source.bundle.confirmation.workingRevision || body.workingHash !== source.bundle.confirmation.workingHash) {
            throw new HttpError(409, "The working version changed. Review and adopt it again.", 'REQUIREMENTS_WORK_STALE');
          }
          const written = writeDevelopmentInput(directory, source.developmentInput);
          setProjectRdlMode(store, pid, {packageIdentity:source.developmentInput.packageIdentity, developmentInputHash:written.sha256});
          return sendJson(res, 200, {ok:true, adopted:true, mode:'rdl', baselineId:segments[5], releaseHash:source.bundle.hash,
            developmentInputHash:written.sha256, inputHash:source.developmentInput.inputHash,
            tasks:source.developmentInput.tasks.length, implementationVerification:'pending', businessAcceptance:false});
        }
        if (segments.length === 7 && segments[6] === 'expectations' && method === 'GET') {
          const bundle = readReleasedRequirements(directory, segments[5]);
          const evidence = readReleasedExpectations(directory, bundle);
          if (!evidence) return sendJson(res, 404, {error:'REVIEW_MISSING', message:'This release has no step review.'});
          res.setHeader('Content-Disposition', `attachment; filename="${segments[5]}.expectations.json"`);
          return sendJson(res, 200, evidence);
        }
        if (segments.length === 6 && method === 'GET') {
          const bundle = readReleasedRequirements(directory, segments[5]);
          res.setHeader('Content-Disposition', `attachment; filename="${segments[5]}.json"`);
          return sendJson(res, 200, bundle);
        }
        if (segments.length === 5 && method === 'GET') return sendJson(res, 200, readReleaseReview(directory));
        if (segments.length === 5 && method === 'POST') {
          const body = await readJsonBody(req);
          if (body.action === 'suggest-process-review') return sendJson(res, 200, suggestProcessReview(directory, body));
          if (body.action === 'fast-confirm') {
            // Slim pipeline: one deterministic, 0-LLM closure → environment → confirm →
            // development-input handoff. Every downstream native gate still runs.
            const allowed = ['action', 'requestId', 'workingRevision', 'workingHash', 'confirmed', 'includeApplicationEnvironment', 'replaceApplicationEnvironment'];
            if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key)) ||
                typeof body.requestId !== 'string' || !body.requestId.trim() || body.requestId.length > 128 ||
                body.confirmed !== true ||
                (body.includeApplicationEnvironment !== undefined && typeof body.includeApplicationEnvironment !== 'boolean') ||
                (body.replaceApplicationEnvironment !== undefined && typeof body.replaceApplicationEnvironment !== 'boolean')) {
              return sendJson(res, 400, {error: 'DIRECT_RELEASE_REQUEST_INVALID', message: "Explicitly confirm the reviewed working version for the deterministic direct release."});
            }
            const result = await actDirectReleaseConfirm(directory, body, {
              onReleaseAdopted: ({developmentInput, written}) => setProjectRdlMode(store, pid,
                {packageIdentity: developmentInput.packageIdentity, developmentInputHash: written.sha256}),
            });
            if (!result.ok) {
              return sendJson(res, result.status ?? 409, {error: result.code, message: result.message,
                ...(result.blockers ? {blockers: result.blockers} : {}), ...(result.diagnostics ? {diagnostics: result.diagnostics} : {})});
            }
            return sendJson(res, 200, {...result, mode: 'rdl', implementationVerification: 'pending', businessAcceptance: false});
          }
          if (['suggest-conditional-review', 'suggest-review', 'suggest-source-corrections'].includes(body.action) &&
              Object.hasOwn(body, 'scenarioApplicabilityBindings')) {
            return sendJson(res, 400, {error: 'REQUIREMENTS_SCENARIO_BINDINGS_UNTRUSTED', message: "The server reads scenario conditions from the review record for the same working version."});
          }
          if (body.action === 'suggest-conditional-review') {
            const {workingRevision, workingHash, sourceSuggestionHash, reviewObjectives, repairObservationDraftHash} = body;
            const selection = resolveSelection(project.modelSelection ?? null, modelRegistry);
            if (repairObservationDraftHash !== undefined) return sendJson(res, 200, await suggestConditionalDraftRepair(directory,
              {modelClient, selection, workingRevision, workingHash, suggestionHash: repairObservationDraftHash,
                reviewAuthor:typeof options.requirementsReviewAuthor==='function'?options.requirementsReviewAuthor:null}));
            return sendJson(res, 200, await suggestConditionalRequirementsReview(directory,
              {modelClient, selection, workingRevision, workingHash, sourceSuggestionHash, reviewObjectives,
                reviewAuthor:typeof options.requirementsReviewAuthor==='function'?options.requirementsReviewAuthor:null}));
          }
          if (['suggest-review', 'suggest-source-corrections'].includes(body.action)) {
            const {workingRevision, workingHash} = body;
            const selection = resolveSelection(project.modelSelection ?? null, modelRegistry);
            return sendJson(res, 200, await suggestRequirementsReview(directory, {modelClient, selection, workingRevision, workingHash,
              sourceOnly: body.action === 'suggest-source-corrections',
              reviewAuthor:typeof options.requirementsReviewAuthor==='function'?options.requirementsReviewAuthor:null}));
          }
          return sendJson(res, 200, actStudioReleaseReview(directory, body, {prepareKnowledgeReview: options => requirementsKnowledge.prepareReview(directory, options)}));
        }
        throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      } catch (error) {
        if (!Number.isInteger(error?.status)) throw error;
        if (['DIRECT_RELEASE_REVIEW_BLOCKED','DIRECT_RELEASE_EXAMPLE_FAILED','DIRECT_RELEASE_BUSINESS_CONFLICT'].includes(error.code)) {
          // Return only public operation identifiers and rule descriptions. No replay inputs or worlds.
          const diagnostics=(error.diagnostics??[]).slice(0,12).map(({code,objectId,path,label,expected,actual,restorable})=>
            ({code,objectId,path,...(code==='RELEASE_BUSINESS_MISMATCH'?{label,expected,actual,restorable}:{})}));
          return sendJson(res,error.status,{error:error.code,message:error.message,diagnostics});
        }
        if (error.code === 'DIRECT_RELEASE_EXPECTATION_CONFLICT') {
          const {trajectoryId, stepId, expectedStatus, observedStatus, actorRoles, expectedRoles, unchanged, reasons, changedFields} = error;
          return sendJson(res, 409, {error: error.code, message: error.message,
            diagnostics: [{trajectoryId, stepId, expectedStatus, observedStatus, actorRoles, expectedRoles, unchanged, reasons, changedFields}]});
        }
        return sendJson(res, error.status, {error: error.code, message: error.message});
      }
    }

    // /api/projects/:id/requirement-space/trial-context —— 只选择**服务端登记**的模拟主体上下文。
    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'trial-context') {
      const project = requireProject(pid);
      const directory = store.projectDir(pid);
      const currentWorking = () => {
        const record = readSpaceRecord(directory);
        const space = record?.space ?? null;
        if (!space) return null;
        const candidate = chooseWorkingCandidate(buildCandidates(space), space);
        return {space, candidate, working: workingIdentity(space), revision: record?.revision ?? space.revision};
      };
      try {
        if (method === 'GET') {
          const current = currentWorking();
          const context = current ? readTrialContext(directory, {working: current.working, candidate: current.candidate}) : null;
          return sendJson(res, 200, {context: context ? publicTrialContext(context) : null, available: Object.values(TRIAL_CASES).map(entry => ({
            caseId: entry.caseId, label: entry.label, profileId: entry.profileId}))});
        }
        if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        const body = await readJsonBody(req);
        const allowed = ['caseId', 'expectedWorkingRevision', 'expectedWorkingHash', 'requestId'];
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) {
          throw new HttpError(400, "Invalid trial-context request.", 'TRIAL_CONTEXT_INVALID');
        }
        const caseEntry = typeof body.caseId === 'string' ? TRIAL_CASES[body.caseId] ?? null : null;
        if (!caseEntry) throw new HttpError(400, "This trial case is not registered.", 'TRIAL_CONTEXT_CASE_UNKNOWN');
        // 当前项目必须已采用同一案例参考，不能借用未选择的案例主体表。
        const chosen = project.caseSelection?.profileId ?? null;
        if (chosen !== caseEntry.profileId) {
          throw new HttpError(409, `The project case reference differs from the trial case (project: ${chosen ?? "none selected"}).`, 'TRIAL_CONTEXT_CASE_MISMATCH');
        }
        const current = currentWorking();
        if (!current || !current.candidate) throw new HttpError(404, "No working version is available for a trial.", 'TRIAL_SPACE_MISSING');
        if (body.expectedWorkingRevision !== current.revision || body.expectedWorkingHash !== current.working.hash) {
          throw new HttpError(409, "The working version changed. Refresh and rebuild the simulated actor context.", 'CHANGE_WORKING_STALE');
        }
        const context = installTrialContext(directory, {working: current.working, candidate: current.candidate, caseManifest: {caseId: caseEntry.caseId}});
        return sendJson(res, 200, {context: publicTrialContext(context)});
      } catch (error) {
        if (!Number.isInteger(error?.status)) throw error;
        return sendJson(res, error.status, {error: error.code ?? 'TRIAL_CONTEXT_INVALID', message: error.message,
          ...(error.diagnostics ? {diagnostics: error.diagnostics} : {})});
      }
    }

    if (segments.length === 5 && sub === 'requirement-space' && ['collection-view','linked-display','surface-change','collection-rules'].includes(segments[4])) {
      if(method!=='POST')throw new HttpError(405,'method-not-allowed','method-not-allowed');
      const body=await readJsonBody(req);
      const changeView=segments[4]==='collection-rules'?(await import('./core/collection-rules.mjs')).changeCollectionRules:
        segments[4]==='surface-change'?(await import('./core/surface-change.mjs')).changeSurface:
        segments[4]==='linked-display'?(await import('./core/linked-display-change.mjs')).changeLinkedDisplay:
        (await import('./core/collection-view-change.mjs')).changeCollectionView;
      const project=requireEditablePrototype(pid,'VIEW_LOCKED',segments[4]==='linked-display'&&body?.mode==='preview');
      const controller=new AbortController();
      res.once('close',()=>{if(!res.writableFinished)controller.abort();});
      try {
        const client=body?.mode==='preview'?createRequirementsWorkflow({projectDir:store.projectDir(pid),projectId:pid,
          requestId:'view.'+randomUUID(),dataRoot,modelClient,selection:resolveSelection(project.modelSelection??null,modelRegistry),
          limits:options.requirementsWorkflow?.limits??{},mode:options.requirementsWorkflow?.mode??'workflow-v3'}).modelClient:null;
        const changed=await changeView(store.projectDir(pid),body,{projectId:pid,modelClient:client,signal:controller.signal,openDecisions:options.openDecisions});
        if(body.mode==='adopt'&&!changed.replayed)refreshBusinessEvidence(store.projectDir(pid));
        return sendJson(res,200,changed);
      }catch(error){
        if(!/^(?:EVOLUTION_|TRIAL_|SPACE_NOT_FOUND)/u.test(error.code))throw error;
        return sendJson(res,409,{error:error.code,message:error.message});
      }
    }
    if (segments.length === 5 && sub === 'requirement-space' && ['text-rule','approval-rule','rate-column','optional-column'].includes(segments[4])) {
      if(method!=='POST')throw new HttpError(405,'method-not-allowed','method-not-allowed');
      const body=await readJsonBody(req);
      const approval=segments[4]==='approval-rule';
      const change=segments[4]==='optional-column'?(await import('./core/column-change.mjs')).changeColumn:
        segments[4]==='rate-column'?(await import('./core/rate-change.mjs')).changeRate:approval?(await import('./core/approval-change.mjs')).approvalChange:(await import('./core/text-rule-change.mjs')).textRuleChange;
      requireEditablePrototype(pid,approval?'APPROVAL_LOCKED':'TEXT_RULE_LOCKED');
      try {return sendJson(res,200,change(store.projectDir(pid),body));}
      catch(error) {
        if(!/^(?:EVOLUTION_|TEXT_RULE_|APPROVAL_|TRIAL_|SPACE_NOT_FOUND)/u.test(error.code))throw error;
        return sendJson(res,409,{error:error.code,message:error.message});
      }
    }
    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'collection-export') {
      if(method!=='POST')throw new HttpError(405,'method-not-allowed','method-not-allowed');
      requireProject(pid);
      const {exportCollection}=await import('./core/collection-export.mjs');
      try {return sendJson(res,200,exportCollection(store.projectDir(pid),pid,await readJsonBody(req)));}
      catch(error) {
        if(!['EVOLUTION_WORK_STALE','SPACE_NOT_FOUND','COLLECTION_UNAVAILABLE','COLLECTION_RECORDS_STALE'].includes(error.code))throw error;
        return sendJson(res,409,{error:error.code,message:error.message});
      }
    }
    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'trials') {
      requireProject(pid);
      const directory = store.projectDir(pid);
      const target = {comparison: url.searchParams.get('comparison'), side: url.searchParams.get('side')};
      try {
        if (method === 'GET') {
          if(url.searchParams.has('table'))return sendJson(res,200,readPrototypeDetail(directory,target,Object.fromEntries(url.searchParams)));
          const result=url.searchParams.get('checks')==='process' && !target.comparison?checkPrototypeProcess(directory):readPrototypeTrial(directory,target,{readOnlyChecks:true});
          return sendJson(res,200,result);
        }
        if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        if(url.searchParams.get('checks')==='business'){
          if(url.searchParams.has('comparison')||url.searchParams.has('side')){
            return sendJson(res,400,{error:'TRIAL_CHECK_TARGET',message:'Recheck the current prototype, not a preview.'});
          }
          return sendJson(res,200,recheckBusinessEvidence(directory,await readJsonBody(req)));
        }
        sendJson(res, 200, updatePrototypeTrial(directory, target, await readJsonBody(req),{readOnlyChecks:true}));
      } catch (error) {
        if (!Number.isInteger(error?.status)) throw error;
        sendJson(res, error.status, {error: error.code, message: error.message,
          ...(error.trialReset ? {trialReset: error.trialReset} : {})});
      }
      return;
    }

    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'norms') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      const project = requireProject(pid);
      const selection = resolveSelection(project.modelSelection ?? null, modelRegistry);
      try {
        const view = await readHciWorkbench(store.projectDir(pid), {projectId: pid, selection, modelClient});
        if (!view) {
          sendJson(res, 404, {error: 'SPACE_NOT_FOUND', message: "This project has no requirements space."});
          return;
        }
        const baseline = buildNormBaseline({
          workbench: view,
          sourceDetail: id => knowledgeWorkbench.catalog.sourceDetail(id),
        });
        sendJson(res, 200, baseline);
      } catch (error) {
        sendJson(res, Number.isInteger(error?.status) ? error.status : 400, {error: error?.code || 'NORMS_FAILED', message: error?.message || "Failed to read the normative baseline."});
      }
      return;
    }

    // /api/projects/:id/requirement-space/case —— 项目案例参考选择（显式、绑定到项目、进入请求摘要）。
    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'case') {
      const project = requireProject(pid);
      try {
        if (method === 'GET') {
          return sendJson(res, 200, {case: project.caseSelection ?? null, available: [ODOO_PROMPT_CASE]});
        }
        if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        const body = await readJsonBody(req);
        const allowed = ['profileId', 'caseId'];
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) {
          throw new HttpError(400, "Invalid case-selection request.", 'CASE_SELECTION_INVALID');
        }
        if (body.profileId === null || body.profileId === undefined) {
          const next = store.updateProject(pid, current => {
            const {caseSelection, ...rest} = current;
            return rest;
          });
          return sendJson(res, 200, {case: next?.caseSelection ?? null});
        }
        if (typeof body.profileId !== 'string' || !isKnownProfileId(body.profileId) || body.profileId === GENERAL_PROFILE_ID) {
          throw new HttpError(400, "Unknown case-reference profile.", 'CONVERSATION_PROFILE_INVALID');
        }
        if (body.caseId !== undefined && body.caseId !== null && body.caseId !== ODOO_PROMPT_CASE.caseId) {
          throw new HttpError(400, "Unsupported case.", 'CASE_UNSUPPORTED');
        }
        if (body.profileId !== ODOO_PROMPT_CASE.profileId) {
          throw new HttpError(400, "This case reference has no registered executable demo configuration.", 'CASE_UNSUPPORTED');
        }
        const next = store.updateProject(pid, current => ({...current, caseSelection: {
          profileId: ODOO_PROMPT_CASE.profileId,
          caseId: ODOO_PROMPT_CASE.caseId,
          label: ODOO_PROMPT_CASE.label,
          deploymentAssumptions: [...ODOO_PROMPT_CASE.deploymentAssumptions],
          selectedAt: nowIso(),
        }}));
        return sendJson(res, 200, {case: next.caseSelection});
      } catch (error) {
        if (!Number.isInteger(error?.status)) throw error;
        return sendJson(res, error.status, {error: error.code ?? 'CASE_SELECTION_INVALID', message: error.message});
      }
    }

    if (segments.length === 7 && sub === 'requirement-space' && segments[4] === 'conversation' && segments[6] === 'orchestration') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      requireProject(pid);
      const requestId = segments[5];
      if (!isOrchestrationRequestId(requestId)) throw new HttpError(400, 'The conversation request ID is invalid.', 'CONVERSATION_REQUEST_INVALID');
      const directory = store.projectDir(pid);
      const turn = readRequirementsConversation(directory).turns.find(entry => entry.requestId === requestId);
      const trace = readConversationOrchestration(directory, pid, requestId, turn);
      if (!trace) throw new HttpError(404, 'This conversation turn has no saved Agent trajectory.', 'ORCHESTRATION_NOT_FOUND');
      sendJson(res, 200, trace);
      return;
    }

    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'conversation') {
      const project = requireProject(pid);
      const directory = store.projectDir(pid);
      if (method === 'GET') {
        if(url.searchParams.has('progress'))return sendJson(res,200,conversationProgress(directory,url.searchParams.get('progress')));
        if(url.searchParams.has('taskReview'))return sendJson(res,200,readTaskReview(directory,{hash:url.searchParams.get('taskReview'),revision:Number(url.searchParams.get('revision'))}));
        if(url.searchParams.has('workspaceView')){
          const basis=url.searchParams.get('workspaceView');
          const item=readRequirementsConversation(directory).turns.find(t=>t.status==='prototype'&&t.result?.draftHash===basis&&(t.result.meta?.display?.visualPlan||t.result.meta?.collection&&t.result.meta.deferredView));
          return sendJson(res,200,item?checkedWorkspaceView(directory,item,pid):{ok:false});
        }
        const conversation = readRequirementsConversation(directory, {
          structuralAuthor: typeof options.requirementsStructuralAuthor === 'function' ? options.requirementsStructuralAuthor : null,
          managedStructuralDraft: requirementsWorkflowEnabled && options.requirementsWorkflow?.mode === 'workflow-v3',
        });
        const view = projectConversationOrchestration(directory, pid, conversation);
        sendJson(res, 200, project.titleSource === 'prototype' ? {...view, prototypeTitle: project.title} : view);
        return;
      }
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      const body = await readJsonBody(req);
      const selection = resolveSelection(project.modelSelection ?? null, modelRegistry);
      // 显式案例参考：项目案例选择绑定到项目；一次请求中的 profile 与已固定案例不一致时返回
      // 可定位冲突，不静默切换。未知 profile 在模型调用前拒绝。
      const requestedProfile = typeof body?.profileId === 'string' ? body.profileId : null;
      if (requestedProfile !== null && !isKnownProfileId(requestedProfile)) {
        return sendJson(res, 400, {error: 'CONVERSATION_PROFILE_INVALID', message: "Unknown case-reference profile. Select an available case in the interface."});
      }
      if (requestedProfile && requestedProfile !== GENERAL_PROFILE_ID) {
        const chosen = project.caseSelection?.profileId ?? null;
        if (chosen && chosen !== requestedProfile) {
          return sendJson(res, 409, {error: 'CONVERSATION_PROFILE_CONFLICT',
            message: "This project already uses another case reference; it cannot switch silently in the same request.", chosenProfileId: chosen});
        }
        if (!chosen) {
          store.updateProject(pid, current => ({...current, caseSelection: {
            profileId: requestedProfile,
            caseId: ODOO_PROMPT_CASE.caseId,
            label: ODOO_PROMPT_CASE.label,
            deploymentAssumptions: ODOO_PROMPT_CASE.deploymentAssumptions,
            selectedAt: nowIso(),
          }}));
        }
      }
      const caseSelection = store.readProject(pid)?.caseSelection ?? null;
      const activeProfileId = requestedProfile && requestedProfile !== GENERAL_PROFILE_ID ? requestedProfile
        : (caseSelection?.profileId ?? null);
      const knowledgeEntries = activeProfileId
        ? buildCaseKnowledge(activeProfileId, {
          caseLabel: caseSelection?.label ?? null,
          deploymentAssumptions: caseSelection?.deploymentAssumptions ?? ODOO_PROMPT_CASE.deploymentAssumptions,
        })
        : [];
      const caseReference = activeProfileId ? {id: activeProfileId, caseId: caseSelection?.caseId ?? null, label: caseSelection?.label ?? null} : null;
      const profileCase = Boolean(activeProfileId);
      // Explicit case references and attached documents remain separate. A search hit is never a default.
      const prepareInput = submitted => {
        if (profileCase || submitted.useTemplateDefaults === false || !submitted.text?.trim()) return null;
        const working=readSpaceRecord(directory)?.space;
        if(working)return {knowledgeEntries:installedPracticeEntries(directory,working,pid)??[]};
        const request = [submitted.text,...(submitted.materials ?? []).filter(m=>!m.knowledgeSelection).map(m=>m.text)].join('\n');
        return {knowledgeEntries:practiceEntries(request),automaticPractices:true};
      };
      let latestOrchestrationRun;
      try {
        const mode = options.requirementsWorkflow?.mode ?? 'classic';
        let requirementsWorkflow = requirementsWorkflowEnabled && !['note','adopt'].includes(body.intent) ? createRequirementsWorkflow({projectDir:directory,
          projectId:pid,requestId:body.requestId,modelClient,selection,dataRoot,knowledgeEntries,
          limits:options.requirementsWorkflow?.limits ?? {},mode,
          ...(mode === 'workflow-v3' ? {
            orchestrationLimits: options.requirementsWorkflow?.orchestrationLimits,
            onOrchestrationRun(run) {
              recordConversationOrchestration(directory, pid, body.requestId, run);
              latestOrchestrationRun = run;
            },
          } : {})}) : null;
        let canScheduleWorkspaceView=false;
        if (requirementsWorkflow && mode === 'workflow-v3' && body.quickPrototype === true && !profileCase &&
            narrativeGate === 'advisory' && !readSpaceRecord(directory) && !readRequirementsConversation(directory).turns.length) {
          const {canStartCollection,withCollectionIntake} = await import('./core/collection-intake.mjs');
          const {canStartProcess,withProcessIntake}=await import('./core/process-intake.mjs');
          const {canStartActivity,withActivityIntake,requiresActivityAnalysis,recordBasedReminder}=await import('./core/activity-intake.mjs');
          const {canStartLinkedList,withLinkedListIntake}=await import('./core/linked-list-intake.mjs');
          const {canStartTimer,withTimerIntake}=await import('./core/session-timer.mjs');
          const {canStartUnified,withUnifiedIntake}=await import('./core/unified-intake.mjs');
          const contractFirst=options.unifiedIntake&&!options.intentFirst&&trialBackend(directory)==='rdl-v2';
          if(canStartTimer(body)) {
            requirementsWorkflow=withTimerIntake(requirementsWorkflow);
          } else if (canStartProcess(body,{contractFirst:contractFirst&&canStartUnified(body)})) {
            requirementsWorkflow=withProcessIntake(requirementsWorkflow,{unified:options.unifiedIntake});
          } else if (canStartActivity(body)) {
            requirementsWorkflow=withActivityIntake(requirementsWorkflow);
          } else if (options.unifiedIntake && (!requiresActivityAnalysis(body.text)||recordBasedReminder(body.text)) && canStartUnified(body)) {
            const controller=new AbortController();
            res.once('close',()=>{if(!res.writableFinished)controller.abort();});
            canScheduleWorkspaceView=true;
            requirementsWorkflow=withUnifiedIntake(requirementsWorkflow,{projectId:pid,contractFirst,intentFirst:options.intentFirst,openDecisions:options.openDecisions,signal:controller.signal,deferWorkspaceView:true});
          } else if (canStartLinkedList(body)) {
            requirementsWorkflow=withLinkedListIntake(requirementsWorkflow);
          } else if (!requiresActivityAnalysis(body.text) && canStartCollection(body)) {
            const controller=new AbortController();
            res.once('close',()=>{if(!res.writableFinished)controller.abort();});
            requirementsWorkflow = withCollectionIntake(requirementsWorkflow,{projectId:pid,signal:controller.signal});
          }
        }
        if (requirementsWorkflow && mode==='workflow-v3' && !profileCase && narrativeGate==='advisory' &&
            body.intent==='confirm-intake' && body.answers?.length===1 && body.answers[0]?.questionId==='approval-equality') {
          const {withProcessIntake}=await import('./core/process-intake.mjs');
          requirementsWorkflow=withProcessIntake(requirementsWorkflow);
        }
        if (requirementsWorkflow && options.unifiedIntake && mode==='workflow-v3' && !profileCase && narrativeGate==='advisory' &&
            body.intent==='confirm-intake' && Array.isArray(body.answers) && body.answers.length>=1 && body.answers.length<=4) {
          const {withUnifiedIntake,isUnifiedQuestion}=await import('./core/unified-intake.mjs');
          if(body.answers.every(a=>isUnifiedQuestion(a?.questionId))){
            const controller=new AbortController();
            res.once('close',()=>{if(!res.writableFinished)controller.abort();});
            requirementsWorkflow=withUnifiedIntake(requirementsWorkflow,{projectId:pid,contractFirst:trialBackend(directory)==='rdl-v2',intentFirst:options.intentFirst,openDecisions:options.openDecisions,signal:controller.signal});
          }
        }
        if (requirementsWorkflow && mode==='workflow-v3' && !profileCase && narrativeGate==='advisory' &&
            body.intent==='confirm-intake' && body.answers?.length===1 && body.answers[0]?.questionId==='caption-review') {
          const {withCollectionIntake}=await import('./core/collection-intake.mjs');
          requirementsWorkflow=withCollectionIntake(requirementsWorkflow);
        }
        const conversationModelClient = requirementsWorkflow?.modelClient ?? modelClient;
        let fullcaseTurn = null;
        if (needsFullcaseConversation(directory)) {
          const {postFullcaseRequirementsConversation} = await import('./cases/phone-inspection/fullcase-requirements/conversation.mjs');
          fullcaseTurn = await postFullcaseRequirementsConversation(directory, body,
            {selection,modelClient:conversationModelClient,requirementsWorkflow,projectId:pid});
        }
        const turn = fullcaseTurn ?? await postRequirementsConversation(directory, body, {selection,modelClient:conversationModelClient,requirementsWorkflow,trustedUser:true,
          recordOrchestrationWorking: Boolean(requirementsWorkflow && mode === 'workflow-v3'),
          structuralAuthor:typeof options.requirementsStructuralAuthor==='function'?options.requirementsStructuralAuthor:null,
          routeAuthor:typeof options.requirementsRouteAuthor==='function'?options.requirementsRouteAuthor:null,
          environmentAuthor:typeof options.requirementsEnvironmentAuthor==='function'?options.requirementsEnvironmentAuthor:null,
          sliceKnowledgeBase: requirementsKnowledge.sliceBase, prepareInput,
          sourceDetail: id => requirementsKnowledge.globalRead(new URLSearchParams({source: id})),
          projectId: pid, knowledgeEntries, caseReference,
          canonicalNarrative: canonicalNarrative || req.headers['x-aisep-dsl-narrative'] === 'en',
          narrativeGate});
        if(canScheduleWorkspaceView&&turn.requestId===body.requestId)scheduleWorkspaceView(directory,pid,turn,conversationModelClient);
        if (turn.status === 'prototype') projectTitleService.onPrototype(pid, turn.result?.title);
        sendJson(res, 200, {turn: withConversationOrchestration(directory, pid, turn)});
        if(turn.requestId===body.requestId)void scheduleTaskReview(directory,turn,conversationModelClient);
      } catch (error) {
        if (!Number.isInteger(error?.status)) throw error;
        if (latestOrchestrationRun) {
          recordConversationOrchestrationFailure(directory, pid, body, latestOrchestrationRun, error);
        }
        sendJson(res, error.status, {error: error.code, message: error.message, ...(error.candidates ? {candidates: error.candidates} : {}),
          ...(latestOrchestrationRun ? {orchestrationAvailable: true} : {}),
          ...(typeof error.code==='string' && error.code.startsWith('WORKFLOW_') && Array.isArray(error.diagnostics)
            ? {diagnostics:JSON.parse(JSON.stringify(error.diagnostics)).slice(0,100)} : {})});
      }
      return;
    }

    if (segments.length === 5 && sub === 'requirement-space' && segments[4] === 'workbench') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      const project = requireProject(pid);
      const selection = resolveSelection(project.modelSelection ?? null, modelRegistry);
      try {
        const view = await readHciWorkbench(store.projectDir(pid), { projectId: pid, selection, modelClient });
        if (!view) {
          sendJson(res, 404, { error: 'SPACE_NOT_FOUND', message: "This project has no requirements space for the HCI workbench." });
          return;
        }
        if (view.schema && view.schema !== 'aisep-hci-workbench/1') {
          sendJson(res, 400, { error: view.error?.code || 'HCI_VIEW_FAILED', message: view.error?.message || "The HCI workbench view is unavailable." });
          return;
        }
        sendJson(res, 200, enrichProjectWorkbenchSources(store.projectDir(pid), view, pid));
      } catch (error) {
        const code = error && typeof error.code === 'string' && error.code ? error.code : 'HCI_VIEW_FAILED';
        const status = code === 'SPACE_NOT_FOUND' ? 404
          : (code === 'HCI_SOURCE_WORKING_STALE' || code === 'CHANGE_WORKING_STALE' || code === 'BASELINE_WORKING_STALE' || code === 'BASELINE_GOVERNANCE_STALE' || code === 'REPAIR_WORKING_STALE' || code === 'SPACE_REVISION_CONFLICT') ? 409
            : (code === 'SPACE_INTERNAL' || code === 'HCI_ACCEPT_FAULT_INJECTED') ? 500
              : code === 'MODEL_TIMEOUT' ? 504 : 400;
        const payload = { error: code, message: error && error.message ? error.message : "Failed to read the HCI workbench view." };
        if (Array.isArray(error && error.diagnostics) && error.diagnostics.length) payload.diagnostics = error.diagnostics;
        if (Array.isArray(error && error.blockers) && error.blockers.length) payload.blockers = error.blockers;
        sendJson(res, status, payload);
      }
      return;
    }

    // /api/projects/:id/attachments/:filename
    if (segments.length === 5 && sub === 'requirements-model' && segments[4] === 'compile') {
      if(method!=='POST')throw new HttpError(405,'method-not-allowed','method-not-allowed');
      await handleRequirementsCompile(req,res,pid);return;
    }
    // T13: current trusted pins (current candidate head only; never the historical baseline).
    if (segments.length === 5 && sub === 'requirements-model' && segments[4] === 'current-pins') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleRequirementsCurrentPins(res, pid);
      return;
    }
    // T13: package download descriptor (id/revision/specHash + current evaluation time).
    if (segments.length === 5 && sub === 'requirements-model' && segments[4] === 'package') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleRequirementsPackageDescriptor(res, pid);
      return;
    }
    // N08: trusted human adoption of the current verified package.
    if (segments.length === 5 && sub === 'requirements-model' && segments[4] === 'adopt') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleRequirementsPackageAdoptPost(req, res, pid);
      return;
    }
    // T13: exact package bytes and the out-of-package sidecar.
    if (segments.length === 6 && sub === 'requirements-model' && segments[4] === 'package' && (segments[5] === 'download' || segments[5] === 'download.sha256')) {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleRequirementsPackageDownload(res, pid, segments[5] === 'download.sha256' ? 'sidecar' : 'package');
      return;
    }
    if (segments.length === 5 && sub === 'modules' && segments[4] === 'lock') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleModulesLockPost(req, res, pid);
      return;
    }
    if (segments.length === 5 && sub === 'modules' && segments[4] === 'impact') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleModulesImpactPost(req, res, pid);
      return;
    }
    if (segments.length === 5 && sub === 'attachments') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleAttachmentGet(res, pid, segments[4]);
      return;
    }

    // /api/projects/:id/usecases/generate|validate
    if (segments.length === 5 && sub === 'usecases') {
      if (segments[4] === 'generate') {
        if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        await handleUseCasesGenerate(req, res, pid);
        return;
      }
      if (segments[4] === 'repair') {
        if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        await handleUseCasesRepair(req, res, pid);
        return;
      }
      if (segments[4] === 'plan') {
        if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        await handleUseCasesPlan(req, res, pid);
        return;
      }
      if (segments[4] === 'validate') {
        if (method !== 'POST' && method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        handleUseCasesValidate(res, pid);
        return;
      }
    }

    // /api/projects/:id/requirements/migration
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'migration') {
      if (method === 'GET') { handleRequirementMigrationGet(res, pid); return; }
      if (method === 'POST') { await handleRequirementMigrationPost(req, res, pid); return; }
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    }

    // /api/projects/:id/requirements/assumptions
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'assumptions') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleAssumptionConfirm(req, res, pid);
      return;
    }

    // /api/projects/:id/requirements/assumptions/batch（批量确认/拒绝假设，S75 §3.3）
    if (segments.length === 6 && sub === 'requirements' && segments[4] === 'assumptions' && segments[5] === 'batch') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleAssumptionsBatch(req, res, pid);
      return;
    }

    // /api/projects/:id/release/accept-advisories（用户知情接受建议项，S75 §2.3）
    if (segments.length === 5 && sub === 'release' && segments[4] === 'accept-advisories') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleAcceptAdvisories(req, res, pid);
      return;
    }

    // /api/projects/:id/checks/:filename（v2 硬检查/Agent 截图）
    if (segments.length === 5 && sub === 'checks') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleChecksFileGet(res, pid, segments[4]);
      return;
    }

    // /api/projects/:id/requirements/templates
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'templates') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleRequirementTemplatesGet(res, pid);
      return;
    }

    // /api/projects/:id/requirements/acceptance-coverage
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'acceptance-coverage') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleAcceptanceCoverageGet(res, pid);
      return;
    }

    // /api/projects/:id/requirements/review-checklist
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'review-checklist') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleReviewChecklistGet(res, pid);
      return;
    }

    // /api/projects/:id/requirements/remediation
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'remediation') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleRemediationGet(res, pid);
      return;
    }

    // /api/projects/:id/requirements/coverage
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'coverage') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleRequirementsCoverageGet(res, pid);
      return;
    }

    // /api/projects/:id/requirements/quality
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'quality') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleRequirementsQualityGet(res, pid);
      return;
    }

    // /api/projects/:id/requirements/review
    if (segments.length === 5 && sub === 'requirements' && segments[4] === 'review') {
      if (method === 'GET') {
        handleRequirementsReviewGet(res, pid);
        return;
      }
      if (method === 'POST') {
        await handleRequirementsReviewPost(req, res, pid);
        return;
      }
      throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
    }

    // /api/projects/:id/baselines/:version
    if (segments.length === 5 && sub === 'baselines' && segments[4] === 'diff') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleBaselineDiffGet(req, res, pid);
      return;
    }
    if (segments.length === 5 && sub === 'baselines') {
      if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      handleBaselineGet(res, pid, segments[4]);
      return;
    }

    // /api/projects/:id/title/refresh
    if (segments.length === 5 && sub === 'title' && segments[4] === 'refresh') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      const project = requireProject(pid);
      const runId = project.activeRunId;
      await projectTitleService.refresh(pid, { runId });
      sendJson(res, 200, { ok: true, project: store.readProject(pid) });
      return;
    }

    // /api/projects/:id/{requests,responses}/:n 与 /compile/latest
    if (segments.length === 5) {
      if (sub === 'requests' || sub === 'responses') {
        if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        handleSnapshot(res, pid, sub, segments[4]);
        return;
      }
      if (sub === 'compile' && segments[4] === 'latest') {
        if (method !== 'GET') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
        handleCompileLatest(res, pid);
        return;
      }
      throw new HttpError(404, "Route not found.", 'not-found');
    }

    // /api/projects/:id/questions/:qid/answer
    if (segments.length === 6 && sub === 'questions' && segments[5] === 'answer') {
      if (method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'method-not-allowed');
      await handleAnswer(req, res, pid, segments[4]);
      return;
    }

    throw new HttpError(404, "Route not found.", 'not-found');
  }

  async function handle(req, res) {
    try {
      await route(req, res);
    } catch (err) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          /* 忽略 */
        }
        return;
      }
      if (err instanceof HttpError || (err.status === 409 && err.code === 'RELEASE_REPLAY_IMPLEMENTATION_CHANGED')) {
        sendJson(res, err.status, { error: err.code, message: err.message });
        return;
      }
      try {
        console.error("[aisep-v1] Request processing error: ", err && err.message ? err.message : err);
      } catch {
        /* 忽略 */
      }
      sendJson(res, 500, { error: 'internal-error' });
    }
  }

  const server = http.createServer((req, res) => {
    withRequirementsReleaseReadScope(() => handle(req, res));
  });
  // Structural checks can block the local event loop beyond the advertised
  // idle timeout. Allow the client to retire the socket before a late reuse
  // races server-side closure. The advertised timeout remains unchanged.
  server.keepAliveTimeoutBuffer = 30_000;
  state.server = server;

  async function listen({ host = '127.0.0.1', port = 0 } = {}) {
    if (state.server.listening) return state.port;
    await new Promise((resolve, reject) => {
      const onError = (err) => {
        state.server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        state.server.removeListener('error', onError);
        resolve();
      };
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
    for (const trial of kernelTrials.values()) trial.close();
    await projectDeployment.close();
    const active = runService.active;
    runService.active = null;
    if (active && active.loop) {
      active.loop.stop("Service shutdown.");
      try {
        await Promise.race([active.loop.promise, delay(3000)]);
      } catch {
        /* 忽略关闭时异常 */
      }
    }
    for (const client of [...state.sseClients]) {
      client.cleanup();
      try {
        client.res.destroy();
      } catch {
        /* 忽略 */
      }
    }
    state.sseClients.clear();
    if (demoController) {
      try {
        await demoController.close();
      } catch {
        /* 演示控制器关闭失败不阻断服务关闭 */
      }
    }
    const serverInstance = state.server;
    if (!serverInstance || !serverInstance.listening) return;
    await new Promise((resolve) => {
      serverInstance.close(() => resolve());
      if (typeof serverInstance.closeAllConnections === 'function') {
        serverInstance.closeAllConnections();
      }
    });
  }

  const app = {
    version: SERVER_VERSION,
    loopVersion: LOOP_VERSION,
    engine,
    dataRoot,
    uiDir,
    promptPath,
    systemPrompt,
    narrativeGate,
    config,
    modelClient,
    modelName,
    modelConfigured,
    baseUrlHost,
    demo: demoController,
    demoMode: offlineDemo,
    store,
    events,
    hooks,
    state,
    recover: recoverInterrupted,
    listen,
    close,
    handle,
    get server() {
      return state.server;
    },
    get port() {
      if (state.server && state.server.listening) {
        const address = state.server.address();
        if (address && typeof address === 'object') return address.port;
      }
      return state.port;
    },
    get baseUrl() {
      return `http://127.0.0.1:${app.port}`;
    },
    get activeRun() {
      return runService.active;
    },
    projectDetail,
    buildContinuationPrompt,
  };
  return app;
}

/** 创建并开始监听（port 0 => 随机端口），供测试/嵌入使用 */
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
  // 桌面版把模型配置放在 userData/.env；不会覆盖显式环境变量。
  if (env.AISEP_DESKTOP === '1') loadEnvFile(path.join(dataRoot, '.env'), env);
  const port = Number(env.AISEP_V1_PORT || DEFAULT_PORT);
  // 产品默认 v2（真实 workspace + 浏览器自检）；可用 AISEP_ENGINE=v1 回退旧 RIL-C 链做 A/B。
  const engine = env.AISEP_ENGINE === 'v1' ? 'v1' : 'v2';
  // 成本护栏：允许用环境变量收紧单 run 预算（token 压缩 A/B 与生产成本控制共用同一入口）。
  const loopConfig = {};
  const maxModelCalls = Number(env.AISEP_MAX_MODEL_CALLS);
  if (Number.isInteger(maxModelCalls) && maxModelCalls > 0) loopConfig.maxModelCalls = maxModelCalls;
  const maxToolCalls = Number(env.AISEP_MAX_TOOL_CALLS);
  if (Number.isInteger(maxToolCalls) && maxToolCalls > 0) loopConfig.maxToolCalls = maxToolCalls;
  const tokenSoftLimit = Number(env.AISEP_TOKEN_SOFT_LIMIT);
  if (Number.isFinite(tokenSoftLimit) && tokenSoftLimit > 0) loopConfig.tokenSoftLimit = tokenSoftLimit;
  const app = createApp({
    dataRoot,
    env,
    loadEnv: false,
    engine,
    canonicalNarrative: true,
    ...(Object.keys(loopConfig).length ? { loopConfig } : {}),
  });
  app.recover();
  await app.listen({ host: '127.0.0.1', port });
  console.log(`[aisep-v1] server ${SERVER_VERSION}（engine ${engine}，loop ${LOOP_VERSION}) started: ${app.baseUrl}`);
  console.log(`[aisep-v1] dataRoot=${app.dataRoot}`);
  console.log(
    `[aisep-v1] model=${app.modelName} configured=${app.modelConfigured} baseUrlHost=${app.baseUrlHost || "(not configured)"}`,
  );
  if (!app.modelConfigured) {
    console.log("[aisep-v1] DEEPSEEK_API_KEY was not detected. Agent runs will return an explicit model-not-configured error.");
  }
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[aisep-v1] Received ${signal}; shutting down...`);
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
const selfPath = fileURLToPath(import.meta.url);
if (entry === selfPath) {
  main().catch((err) => {
    console.error(`[aisep-v1] Startup failed: ${err && err.message ? err.message : err}`);
    process.exit(1);
  });
}

// 供 server 内部/测试使用的公共工具（避免未使用告警的显式导出）
export { jsonText, escapeHtml, nowIso };



