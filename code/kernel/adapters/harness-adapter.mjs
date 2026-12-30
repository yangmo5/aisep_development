// Zero-dependency, domain-agnostic pluggable Coding Harness adapter interface and registry.
// Supports Track A (kernel-native deterministic delivery) and Track B (DeepSeek Harness real SDK
// execution with AISEP black-box acceptance gate), plus reserved slots for Codex / Claude Code / Antigravity.

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { HANDOFF_STRATEGIES, runReleaseAcceptance } from '../export/handoff.mjs';
import { inspectRelease, recordReleaseCheck, resealReleaseManifest } from '../export/release-record.mjs';
import { isDispatchable } from '../orchestration/workflow-compiler.mjs';
import { boundaryAllowsArtifact, boundaryConflict, normalizeExecutionBoundary } from '../orchestration/execution-boundary.mjs';
import { resolveDeepSeekHarnessRuntime, runDeepSeekHarnessTask } from './deepseek-harness-runner.mjs';
import { inspectTaskEvidence, recheckEvidence, snapshotEvidenceFiles } from './task-evidence.mjs';

export const HARNESS_STATUS = Object.freeze({
  ACTIVE: 'active',
  READY: 'ready',
  PLANNED: 'planned',
});

const VALID_STATUSES = new Set(Object.values(HARNESS_STATUS));

function normalizeCapabilities(raw = {}) {
  return Object.freeze({
    canEditFiles: Boolean(raw.canEditFiles),
    canRunChecks: Boolean(raw.canRunChecks),
    canStreamThinking: Boolean(raw.canStreamThinking),
    supportsSandbox: Boolean(raw.supportsSandbox),
    supportsInterrupt: Boolean(raw.supportsInterrupt),
  });
}

function publicMetaOf(adapter) {
  return {
    id: adapter.id,
    label: adapter.label,
    labelEn: adapter.labelEn,
    track: adapter.track || 'B',
    status: adapter.status,
    description: adapter.description,
    descriptionEn: adapter.descriptionEn,
    capabilities: { ...adapter.capabilities },
  };
}

function notImplementedError(id) {
  const err = new Error(`Harness adapter "${id}" is not implemented yet.`);
  err.code = 'HARNESS_NOT_IMPLEMENTED';
  err.harnessId = id;
  err.status = HARNESS_STATUS.PLANNED;
  return err;
}

function writeReceipt(releaseDir, receipt) {
  try {
    const file = join(resolve(releaseDir), 'handoff', 'harness-receipt.json');
    writeFileSync(file, JSON.stringify(receipt, null, 2) + '\n');
  } catch { /* non-fatal if handoff dir absent */ }
}

function mergeUsage(target, sample) {
  if (!sample || typeof sample !== 'object' || Array.isArray(sample)) return target;
  for (const [k, v] of Object.entries(sample)) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      target[k] = (target[k] ?? 0) + v;
    }
  }
  return target;
}

function finalizeUsage(raw) {
  if (!raw || !Object.keys(raw).length) return null;
  const out = { ...raw };
  if (out.totalTokens === undefined && (out.inputTokens !== undefined || out.outputTokens !== undefined || out.cacheReadTokens !== undefined || out.cacheWriteTokens !== undefined)) {
    out.totalTokens = (out.inputTokens ?? 0) + (out.outputTokens ?? 0) + (out.cacheReadTokens ?? 0) + (out.cacheWriteTokens ?? 0);
  }
  if (out.total_tokens === undefined && out.totalTokens === undefined && (out.input_tokens !== undefined || out.output_tokens !== undefined || out.cache_read_input_tokens !== undefined || out.cache_creation_input_tokens !== undefined)) {
    out.total_tokens = (out.input_tokens ?? 0) + (out.output_tokens ?? 0) + (out.cache_read_input_tokens ?? 0) + (out.cache_creation_input_tokens ?? 0);
  }
  if (out.total_tokens === undefined && out.totalTokens === undefined && (out.prompt_tokens !== undefined || out.completion_tokens !== undefined)) {
    out.total_tokens = (out.prompt_tokens ?? 0) + (out.completion_tokens ?? 0);
  }
  return out;
}

function resealVerifiedRelease(releaseDir, acceptance) {
  if (!acceptance?.passed) return null;
  try {
    const status = inspectRelease(releaseDir);
    if (status.integrity !== 'changed') return null;
    const sealed = resealReleaseManifest(releaseDir);
    const report = acceptance.report;
    if (sealed?.manifest && report && typeof report === 'object') {
      const qr = report.qualityContracts;
      const checkRecord = {
        ...report,
        writeWithoutReadback: Array.isArray(report.writeWithoutReadback)
          ? report.writeWithoutReadback.length
          : (report.writeWithoutReadback ?? 0),
        ...(qr ? { qualityTotal: qr.total, qualityMeasured: qr.measured, qualityFailed: qr.failedCount } : {}),
        passed: true,
      };
      recordReleaseCheck(releaseDir, sealed.manifest, 'acceptance', checkRecord);
    }
    return {
      manifestResealed: Boolean(sealed?.resealed),
      releaseHash: sealed?.releaseHash ?? null,
      previousReleaseHash: sealed?.previousReleaseHash ?? null,
    };
  } catch {
    return null;
  }
}

// External workers may edit a release. Do not execute an acceptance program
// they have replaced; compare its bytes with the built-in checker first.
function releaseCheckerHash(releaseDir) {
  try { return createHash('sha256').update(readFileSync(join(releaseDir, 'tests', 'acceptance.mjs'))).digest('hex'); }
  catch { return null; }
}

function trustedReleaseChecker(releaseDir) {
  try {
    const actual = releaseCheckerHash(releaseDir);
    const trusted = createHash('sha256').update(readFileSync(new URL('../export/acceptance.mjs', import.meta.url))).digest('hex');
    return actual !== null && actual === trusted;
  } catch { return false; }
}

async function runTrustedReleaseAcceptance(releaseDir, options) {
  if (!trustedReleaseChecker(releaseDir)) return { passed: false, code: 'ACCEPTANCE_CHECKER_UNTRUSTED', report: null };
  return runReleaseAcceptance(releaseDir, options);
}

/**
 * Build a standardized placeholder adapter for planned external coding harnesses.
 */
export function createPlannedHarnessAdapter(meta = {}) {
  const id = typeof meta.id === 'string' ? meta.id.trim() : '';
  if (!id) throw new TypeError('Harness adapter requires a non-empty string id.');
  const label = typeof meta.label === 'string' && meta.label.trim() ? meta.label.trim() : id;
  const labelEn = typeof meta.labelEn === 'string' && meta.labelEn.trim() ? meta.labelEn.trim() : label;
  const description = typeof meta.description === 'string' ? meta.description.trim() : '接口已预留，待接入具体运行时。';
  const descriptionEn = typeof meta.descriptionEn === 'string' ? meta.descriptionEn.trim() : 'Interface reserved; runtime adapter pending implementation.';
  const status = VALID_STATUSES.has(meta.status) ? meta.status : HARNESS_STATUS.PLANNED;
  const capabilities = normalizeCapabilities(meta.capabilities);

  return Object.freeze({
    id,
    label,
    labelEn,
    track: 'B',
    status,
    description,
    descriptionEn,
    capabilities,
    async execute() {
      throw notImplementedError(id);
    },
    async checkHealth() {
      return {
        ok: false,
        id,
        status,
        reason: 'HARNESS_NOT_IMPLEMENTED',
      };
    },
  });
}

function createKernelNativeAdapter() {
  const id = 'kernel-native';
  return Object.freeze({
    id,
    label: 'AISEP 内核同构极速交付',
    labelEn: 'AISEP Kernel Isomorphic Delivery',
    track: 'A',
    status: HARNESS_STATUS.ACTIVE,
    description: '默认轨道 A：0 Token 毫秒级同构编译为独立 Node 24 + SQLite 桌面 Web 应用并自动执行黑盒验收。',
    descriptionEn: 'Track A (default): zero-token deterministic export to standalone Node 24 + SQLite desktop web app with automatic black-box acceptance.',
    capabilities: normalizeCapabilities({
      canEditFiles: false,
      canRunChecks: true,
      canStreamThinking: false,
      supportsSandbox: true,
      supportsInterrupt: false,
    }),
    async execute(task = {}, options = {}) {
      const releaseDir = task?.releaseDir ? resolve(task.releaseDir) : null;
      if (!releaseDir) {
        return { ok: true, harnessId: id, track: 'A', mode: 'ready' };
      }
      options.onEvent?.({ seq: 1, at: new Date().toISOString(), type: 'acceptance/start', summary: 'Running AISEP black-box acceptance gate (node tests/acceptance.mjs)...' });
      const acceptance = await runTrustedReleaseAcceptance(releaseDir, { timeoutMs: options.timeoutMs ?? 90_000 });
      const receipt = {
        harnessId: id,
        track: 'A',
        strategy: HANDOFF_STRATEGIES.KERNEL_BACKED,
        completedAt: new Date().toISOString(),
        passed: acceptance.passed,
        acceptance,
      };
      writeReceipt(releaseDir, receipt);
      options.onEvent?.({
        seq: 2,
        at: new Date().toISOString(),
        type: 'acceptance/end',
        summary: acceptance.passed
          ? `Acceptance passed (${acceptance.report?.steps ?? 0} authored + ${acceptance.report?.independentSteps ?? 0} independent steps).`
          : `Acceptance failed: ${acceptance.error || JSON.stringify(acceptance.failure || {})}`,
      });
      return { ok: acceptance.passed, ...receipt };
    },
    async checkHealth() {
      return { ok: true, id, track: 'A', status: HARNESS_STATUS.ACTIVE, detected: true };
    },
  });
}

function readCompiledWorkflow(releaseDir) {
  try {
    const file = join(releaseDir, 'handoff', 'compiled-workflow.json');
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function workflowIssues(workflow) {
  if (!workflow || !Array.isArray(workflow.bindings)) return [{ code: 'WORKFLOW_INVALID' }];
  const declared = Array.isArray(workflow.blockingIssues) ? workflow.blockingIssues : [];
  const issues = workflow.dispatchable ? [] : (declared.length ? [...declared] : [{ code: 'WORKFLOW_INVALID' }]);
  if (!workflow.bindings.length) return issues.length ? issues : [{ code: 'WORKFLOW_INVALID' }];
  const byId = new Map();
  for (const binding of workflow.bindings) {
    const task = binding?.task, id = task?.id;
    if (typeof id !== 'string' || !id || byId.has(id) || typeof task?.stage !== 'string' ||
        ['dependsOn', 'inputs', 'outputs', 'acceptanceCriteria'].some(key =>
          !Array.isArray(task?.[key]) || task[key].some(item => typeof item !== 'string')) ||
        (task?.producesGates !== undefined && (!Array.isArray(task.producesGates) ||
          task.producesGates.some(gate => typeof gate !== 'string' || !gate))) ||
        !binding?.constraints || !Array.isArray(binding.constraints.requiredGates)) {
      issues.push({ code: 'WORKFLOW_INVALID_TASK', taskId: typeof id === 'string' ? id : null });
      continue;
    }
    byId.set(id, binding);
    if (task.producesGates?.some(gate => gate !== 'verification_design_accepted') ||
        (task.producesGates?.length && (id !== 'TASK-REQ-V-ACCEPTANCE' || task.stage !== 'requirement' ||
          !task.outputs.includes('verification_design.json')))) {
      issues.push({ code: 'WORKFLOW_INVALID_GATE_PRODUCER', taskId: id });
    }
    if (binding.routed?.status !== 'resolved' || !binding.routed.owner || binding.constraints.valid !== true)
      issues.push({ code: 'TASK_CAPABILITY_UNAVAILABLE', taskId: id });
  }
  for (const [id, binding] of byId) for (const dependency of binding.task.dependsOn) {
    if (!byId.has(dependency)) issues.push({ code: 'UNKNOWN_DEPENDENCY', taskId: id, dependency });
  }
  const producers = new Map();
  for (const [id, binding] of byId) for (const output of binding.task.outputs) {
    if (producers.has(output) && producers.get(output) !== id)
      issues.push({ code: 'COMPETING_PRODUCER', taskId: id, output });
    else producers.set(output, id);
  }
  for (const [id, binding] of byId) for (const input of binding.task.inputs) {
    if (input === 'contract.json' || input === 'presentation.json') continue;
    const producer = producers.get(input);
    if (!producer) issues.push({ code: 'MISSING_PRODUCER', taskId: id, input });
    else if (producer !== id && !binding.task.dependsOn.includes(producer))
      issues.push({ code: 'MISSING_ARTIFACT_EDGE', taskId: id, input, producer });
  }
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visiting.has(id)) { issues.push({ code: 'CYCLE_DETECTED', taskId: id }); return; }
    if (visited.has(id) || !byId.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id).task.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of byId.keys()) visit(id);
  return issues;
}

function buildTaskNodePrompt(binding, { releaseDir, strategy, customPrompt }) {
  const { task, routed, constraints } = binding;
  const skillFile = routed?.skillPath ? `handoff/skills/${basename(routed.skillPath)}` : null;
  const hasSkill = skillFile && existsSync(join(releaseDir, skillFile));
  return [
    `You are executing AISEP Task Node ${task.id} (${task.component} · stage=${task.stage}).`,
    `Title: ${task.title}`,
    `Strategy: ${strategy}`,
    hasSkill ? `Assigned Skill Guide: read \`${skillFile}\` in this workspace and follow its methodology.` : '',
    `Inputs: ${(task.inputs || []).join(', ') || 'none'}`,
    `Expected Outputs: ${(task.outputs || []).join(', ') || 'none'}`,
    `Requirement Coverage Refs: ${(task.requirementRefs || []).slice(0, 20).join(', ')}`,
    ...(Array.isArray(task.methodologyEvidence?.scenarioIds)
      ? [`Verification design scenario IDs: ${task.methodologyEvidence.scenarioIds.join(', ')}`] : []),
    'Acceptance Criteria:',
    ...(task.acceptanceCriteria || []).map((c, i) => `  ${i + 1}. ${c}`),
    `Execution Constraints (lambda_t): sandbox=${constraints.sandboxMode}, prohibitions=[${(constraints.prohibitions || []).join(', ')}]`,
    customPrompt?.trim() ? `Additional Request: ${customPrompt.trim()}` : '',
    'Keep edits tightly scoped to this task and verify acceptance checks before completing.',
  ].filter(Boolean).join('\n');
}

function buildHarnessPrompt({ releaseDir, strategy, customPrompt }) {
  const handoffFile = join(releaseDir, 'handoff', 'HANDOFF.md');
  const handoffText = existsSync(handoffFile) ? readFileSync(handoffFile, 'utf8') : '';
  const strategyDirective = strategy === HANDOFF_STRATEGIES.FULL_STACK_SPEC
    ? 'Strategy is `full-stack-spec`: you are free to design and write clean, commercial-grade frontend (and backend if needed) according to `handoff/contract.json`, `handoff/presentation.json`, and `handoff/compiled-workflow.json`, keeping the interface restrained and uncluttered (no filler security badges, fake English subtitles, sidebar disclaimer boxes, or unrequested decorative bars) while strictly satisfying `node tests/acceptance.mjs`.'
    : 'Strategy is `kernel-backed`: keep `runtime/`, `contract.json`, `app/server.mjs`, `app/accounts.mjs`, and `app/worker.mjs` untouched so business rules cannot regress; apply clean, restrained commercial UI enhancements inside `ui/` or `app/login.html` with zero engineering clutter and zero external CDN dependencies.';

  return [
    'You are executing an AISEP Stage 4 Spec-Driven Handoff inside an exported standalone application directory.',
    strategyDirective,
    'Read `handoff/HANDOFF.md`, inspect the compiled Module B/C task graph in `handoff/compiled-workflow.json`, and consult the matching injected skill guides under `handoff/skills/*.md` before making changes.',
    'Before finishing, you MUST run `node tests/acceptance.mjs` in this workspace and confirm exit code 0.',
    customPrompt?.trim() ? `\nUser Engineering Request:\n${customPrompt.trim()}` : '',
    handoffText ? `\n--- handoff/HANDOFF.md ---\n${handoffText}` : '',
  ].filter(Boolean).join('\n');
}

function createDeepSeekHarnessAdapter({ detected = false, env = process.env } = {}) {
  const id = 'deepseek-harness';
  const runtimeInfo = resolveDeepSeekHarnessRuntime({ env });
  const isAvailable = Boolean(detected || runtimeInfo.available);
  const isReady = isAvailable && runtimeInfo.configured;
  const status = isReady ? HARNESS_STATUS.ACTIVE : HARNESS_STATUS.READY;
  const capabilities = normalizeCapabilities({
    canEditFiles: true,
    canRunChecks: true,
    canStreamThinking: true,
    supportsSandbox: true,
    supportsInterrupt: true,
  });

  return Object.freeze({
    id,
    label: 'DeepSeek Harness',
    labelEn: 'DeepSeek Harness',
    track: 'B',
    status,
    description: isReady
      ? '轨道 B 主力编码代理（已检测到本机 DeepSeek Harness SDK 运行时，按 aisep-handoff/1 规格交接并由 AISEP 独立验收裁判）。'
      : '轨道 B 主力编码代理（基于 DeepSeek Harness SDK 协议适配；需本机安装 DeepSeek Harness 与有效密钥）。',
    descriptionEn: isReady
      ? 'Track B primary coding harness (local DeepSeek Harness SDK detected; executes aisep-handoff/1 bundle under AISEP acceptance gate).'
      : 'Track B primary coding harness (adapts DeepSeek Harness SDK protocol; requires local runtime & API key).',
    capabilities,
    async execute(task = {}, options = {}) {
      if (options?.signal?.aborted) {
        const err = new Error('Execution interrupted by caller signal.');
        err.code = 'HARNESS_ABORTED';
        err.harnessId = id;
        throw err;
      }
      if (typeof options?.runner === 'function') {
        const output = await options.runner(task, { signal: options.signal || null, harnessId: id });
        return { ok: true, harnessId: id, track: 'B', mode: 'executed', output };
      }
      if (!task?.releaseDir) {
        return {
          ok: true,
          harnessId: id,
          track: 'B',
          mode: isReady ? 'runtime-ready' : 'adapter-ready',
          task: task && typeof task === 'object' ? { ...task } : { value: task },
        };
      }

      const releaseDir = resolve(task.releaseDir);
      const strategy = task.strategy === HANDOFF_STRATEGIES.FULL_STACK_SPEC
        ? HANDOFF_STRATEGIES.FULL_STACK_SPEC
        : HANDOFF_STRATEGIES.KERNEL_BACKED;
      const maxRepairs = Number.isInteger(task.maxRepairs) ? Math.max(0, Math.min(2, task.maxRepairs)) : 1;
      const runEnv = options.env || env;
      const homeDir = task.homeDir ? resolve(task.homeDir) : join(releaseDir, '.dsh-home');
      const compiledWorkflow = readCompiledWorkflow(releaseDir);

      // Paper §3.8 Eq. (24) Task-DAG Wave Execution Mode (when explicitly requested or with custom taskRunner)
      if (task.executionMode === 'workflow-dag' || typeof options.taskRunner === 'function') {
        const startedAt = Date.now();
        const initialCheckerHash = releaseCheckerHash(releaseDir);
        const checkerWasTrusted = trustedReleaseChecker(releaseDir);
        const accepted = new Set();
        const satisfiedGates = new Set();
        const taskExecutions = [];
        const allTraces = [];
        const aggregatedUsage = {};
        const finished = new Map();
        const active = new Map();
        const queuedAt = new Date().toISOString();
        const waits = new Map();
        const boundaries = new Map();
        const requestedConcurrency = Number.isInteger(options.maxConcurrency) ? options.maxConcurrency : 2;
        const maxConcurrency = Math.max(1, Math.min(4, requestedConcurrency));
        const waveByTask = new Map();
        const workflowWaves = Array.isArray(compiledWorkflow?.graph?.waves) ? compiledWorkflow.graph.waves : [];
        for (const [idx, waveIds] of workflowWaves.entries()) {
          if (!Array.isArray(waveIds)) continue;
          for (const tid of waveIds) waveByTask.set(tid, idx + 1);
        }
        let lastModel = null;
        let acceptance = null;
        const acceptanceHistory = [];
        let failedTask = null;
        const emit = event => {
          const item = { seq: allTraces.length + 1, at: new Date().toISOString(), ...event };
          allTraces.push(item);
          options.onEvent?.(item);
        };
        const remember = record => {
          taskExecutions.push(record);
          finished.set(record.taskId, record);
          if (record.status !== 'completed' && !failedTask) failedTask = record;
        };
        const block = (binding, reason) => {
          const record = { taskId: binding.task.id, component: binding.task.component, stage: binding.task.stage,
            wave: waveByTask.get(binding.task.id) ?? null, ok: false, status: 'blocked',
            executionStatus: 'not_started', acceptanceStatus: 'not_checked', startedAt: null,
            queuedAt, endedAt: new Date().toISOString(), waitReasons: waits.get(binding.task.id) ?? [], reason };
          remember(record);
          emit({ type: 'task/blocked', taskId: record.taskId, reason });
        };
        const staleEvidence = () => taskExecutions.filter(record => record.ok && !recheckEvidence(releaseDir,
          [...(record.artifacts ?? []), ...(record.checks ?? []).map(check => check.evidence)]))
          .map(record => record.taskId);
        const runGate = async () => {
          emit({ type: 'acceptance/start', summary: 'Running release acceptance.' });
          const stale = staleEvidence();
          acceptance = stale.length
            ? { passed: false, code: 'TASK_EVIDENCE_CHANGED', changedTasks: stale, report: null }
            : !initialCheckerHash || releaseCheckerHash(releaseDir) !== initialCheckerHash
              ? { passed: false, code: 'ACCEPTANCE_CHECKER_UNTRUSTED', report: null }
              : await (typeof options.taskRunner === 'function' && !checkerWasTrusted
                ? runReleaseAcceptance : runTrustedReleaseAcceptance)(releaseDir, { timeoutMs: options.timeoutMs ?? 90_000 });
          if (acceptance.passed && acceptance.report?.passed !== true) {
            acceptance = { ...acceptance, passed: false, code: 'ACCEPTANCE_REPORT_INVALID', error: 'Acceptance report did not state that it passed.' };
          }
          acceptanceHistory.push(structuredClone(acceptance));
          if (acceptance.passed) satisfiedGates.add('acceptance_verified');
          else if (!failedTask) failedTask = { taskId: 'ACCEPTANCE_GATE', status: 'failed',
            reason: { code: acceptance.code || 'ACCEPTANCE_FAILED' } };
          emit({ type: 'acceptance/end', passed: acceptance.passed, code: acceptance.code ?? null });
        };

        const issues = workflowIssues(compiledWorkflow);
        if (issues.length) {
          failedTask = { taskId: null, status: 'blocked', reason: { code: 'WORKFLOW_NOT_DISPATCHABLE',
            issues } };
        }
        const bindings = issues.length ? [] : compiledWorkflow.bindings;
        const requestFor = binding => ({
          taskId: binding.task.id,
          component: binding.task.component,
          stage: binding.task.stage,
          wave: waveByTask.get(binding.task.id) ?? null,
          title: binding.task.title,
          owner: binding.routed?.owner ?? null,
          skillPath: binding.routed?.skillPath ? `handoff/skills/${basename(binding.routed.skillPath)}` : null,
          inputs: binding.task.inputs,
          requirementRefs: binding.task.requirementRefs ?? [],
          ...(binding.task.methodologyEvidence ? { methodologyEvidence: binding.task.methodologyEvidence } : {}),
          expectedOutputs: binding.task.outputs,
          acceptanceCriteria: binding.task.acceptanceCriteria,
          constraints: binding.constraints,
          prompt: buildTaskNodePrompt(binding, { releaseDir, strategy, customPrompt: task.customPrompt || '' }),
        });
        for (const binding of bindings) {
          let boundary = null;
          if (typeof options.taskRunner === 'function' && typeof options.taskBoundary === 'function') {
            try { boundary = normalizeExecutionBoundary(options.taskBoundary(requestFor(binding), { releaseDir })); }
            catch { /* No usable boundary means serial execution. */ }
          }
          boundaries.set(binding.task.id, boundary);
        }
        const noteWait = (binding, reason) => {
          const prior = waits.get(binding.task.id) ?? [];
          if (!prior.some(item => JSON.stringify(item) === JSON.stringify(reason))) {
            prior.push(reason);
            waits.set(binding.task.id, prior);
            emit({ type: 'task/wait', taskId: binding.task.id, reason });
          }
        };
        const executeNode = async binding => {
            const nodeStart = Date.now();
            const started = new Date(nodeStart).toISOString();
            const waveNum = waveByTask.get(binding.task.id) ?? null;
            const requestPayload = requestFor(binding);
            const boundary = boundaries.get(binding.task.id);
            emit({
              type: 'task/dispatch',
              taskId: binding.task.id,
              skillId: requestPayload.owner,
              summary: `Dispatched ${binding.task.id} (${binding.task.component}) -> ${requestPayload.owner}`,
            });

            let execOut, beforeExecution;
            let executionError;
            try {
              if (requestPayload.expectedOutputs.length) beforeExecution = snapshotEvidenceFiles(releaseDir, requestPayload.expectedOutputs);
              if (typeof options.taskRunner === 'function') {
                execOut = await options.taskRunner(requestPayload, { releaseDir, workflow: compiledWorkflow });
              } else if (!isReady) {
                executionError = { code: 'TASK_EXECUTOR_UNAVAILABLE' };
              } else if ((requestPayload.acceptanceCriteria ?? []).length && typeof options.taskVerifier !== 'function') {
                executionError = { code: 'TASK_VERIFIER_UNAVAILABLE' };
              } else {
                const run = await runDeepSeekHarnessTask({
                  workspaceDir: releaseDir,
                  homeDir,
                  sessionId: `${task.sessionId || `aisep-${randomUUID().slice(0, 8)}`}-${binding.task.id.toLowerCase()}`,
                  prompt: requestPayload.prompt,
                  env: runEnv,
                  reasoningEffort: task.reasoningEffort || 'low',
                  timeoutMs: options.timeoutMs ?? 15 * 60_000,
                  signal: options.signal,
                  onEvent: (ev) => emit({ ...ev, taskId: binding.task.id, skillId: requestPayload.owner }),
                });
                execOut = { status: 'completed', summary: (run?.finalResponse || '').slice(0, 400),
                  usage: run?.usage ?? null, model: run?.model ?? null };
              }
            } catch (error) {
              executionError = { code: typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.code)
                ? error.code : 'TASK_EXECUTION_FAILED' };
            }

            const processCompleted = !executionError && execOut?.ok !== false &&
              (execOut?.status === 'completed' || (execOut?.status === undefined && execOut?.ok === true));
            let checked = processCompleted ? await inspectTaskEvidence({ releaseDir, request: requestPayload,
              execution: execOut, verifier: options.taskVerifier, beforeExecution }) : { accepted: false, artifacts: [],
              acceptanceStatus: 'not_checked', reason: executionError ?? { code: 'TASK_EXECUTION_FAILED' } };
            if (checked.accepted && boundary && checked.artifacts.some(item => !boundaryAllowsArtifact(boundary, item.path))) {
              checked = { ...checked, accepted: false, acceptanceStatus: 'failed', reason: { code: 'TASK_ARTIFACT_OUTSIDE_BOUNDARY' } };
            }
            const okNode = checked.accepted;
            const nodeUsage = finalizeUsage(mergeUsage({}, execOut?.usage));
            if (nodeUsage) mergeUsage(aggregatedUsage, execOut.usage);
            if (execOut?.model) lastModel = execOut.model;
            const record = {
              taskId: binding.task.id,
              component: binding.task.component,
              stage: binding.task.stage,
              wave: waveNum,
              ok: okNode,
              skill: requestPayload.owner,
              skillId: requestPayload.owner,
              skillPath: requestPayload.skillPath,
              status: okNode ? 'completed' : 'failed',
              executionStatus: processCompleted ? 'completed' : ['TASK_EXECUTOR_UNAVAILABLE', 'TASK_VERIFIER_UNAVAILABLE'].includes(executionError?.code) ? 'not_started' : 'failed',
              acceptanceStatus: checked.acceptanceStatus,
              executorSource: typeof options.taskRunner === 'function' ? 'injected' : 'deepseek-harness',
              boundary,
              queuedAt,
              waitReasons: waits.get(binding.task.id) ?? [],
              startedAt: ['TASK_EXECUTOR_UNAVAILABLE', 'TASK_VERIFIER_UNAVAILABLE'].includes(executionError?.code) ? null : started,
              endedAt: new Date().toISOString(),
              durationMs: Date.now() - nodeStart,
              summary: execOut?.summary || '',
              ...(nodeUsage ? { usage: nodeUsage } : {}),
              artifacts: checked.artifacts,
              ...(checked.checks ? { checks: checked.checks } : {}),
              ...(checked.verifier ? { verifier: checked.verifier } : {}),
              ...(checked.independence ? { verificationIndependence: checked.independence } : {}),
              ...(checked.reason ? { reason: checked.reason } : {}),
            };
            return record;
        };

        while (finished.size < bindings.length) {
          if (options.signal?.aborted) {
            for (const binding of bindings) if (!finished.has(binding.task.id) && !active.has(binding.task.id))
              block(binding, { code: 'HARNESS_ABORTED' });
          }
          for (const binding of bindings) {
            if (finished.has(binding.task.id) || active.has(binding.task.id)) continue;
            const failedDeps = (binding.task.dependsOn ?? []).filter(dep => finished.has(dep) && !accepted.has(dep));
            if (failedDeps.length) block(binding, { code: 'TASK_DEPENDENCY_FAILED', dependencies: failedDeps });
          }
          const gateNeeded = bindings.some(binding => !finished.has(binding.task.id) && !active.has(binding.task.id) &&
            (binding.constraints.requiredGates ?? []).includes('acceptance_verified'));
          const beforeGate = bindings.filter(binding => !(binding.constraints.requiredGates ?? []).includes('acceptance_verified'));
          if (gateNeeded && !acceptance && !active.size && beforeGate.every(binding => accepted.has(binding.task.id))) await runGate();

          for (const binding of bindings) {
            const id = binding.task.id;
            if (finished.has(id) || active.has(id)) continue;
            if (options.signal?.aborted) { block(binding, { code: 'HARNESS_ABORTED' }); continue; }
            const busyExclusiveResources = new Set([...active.values()].map(item => item.resource).filter(Boolean));
            const eligibility = isDispatchable(compiledWorkflow, id, { acceptedTasks: accepted, satisfiedGates,
              runningTasks: active.keys(), busyExclusiveResources });
            if (!eligibility.dispatchable) {
              noteWait(binding, { code: 'TASK_CONSTRAINT_WAIT', reasons: eligibility.reasons });
              continue;
            }
            if (active.size >= maxConcurrency) {
              noteWait(binding, { code: 'TASK_CONCURRENCY_LIMIT', limit: maxConcurrency });
              continue;
            }
            const boundary = boundaries.get(id);
            const conflict = [...active.entries()].map(([otherId, item]) => ({ otherId, code: boundaryConflict(boundary, item.boundary) }))
              .find(item => item.code);
            if (conflict) {
              noteWait(binding, { code: conflict.code, taskId: conflict.otherId });
              continue;
            }
            const dependencies = (binding.task.dependsOn ?? []).map(dep => finished.get(dep)).filter(Boolean);
            const evidence = dependencies.flatMap(record => [...(record.artifacts ?? []),
              ...(record.checks ?? []).map(check => check.evidence)]);
            if (!recheckEvidence(releaseDir, evidence)) {
              block(binding, { code: 'TASK_DEPENDENCY_EVIDENCE_CHANGED', dependencies: dependencies.map(item => item.taskId) });
              continue;
            }
            const promise = executeNode(binding).catch(error => ({
              taskId: id, component: binding.task.component, stage: binding.task.stage,
              wave: waveByTask.get(id) ?? null, ok: false, status: 'failed', executionStatus: 'failed',
              acceptanceStatus: 'not_checked', queuedAt, startedAt: null, endedAt: new Date().toISOString(),
              waitReasons: waits.get(id) ?? [], reason: { code: typeof error?.code === 'string' &&
                /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.code) ? error.code : 'TASK_EXECUTION_FAILED' },
            })).then(record => {
              active.delete(id);
              remember(record);
              if (record.ok) {
                accepted.add(id);
                for (const gate of binding.task.producesGates ?? []) {
                  satisfiedGates.add(gate);
                  emit({ type: 'task/gate_satisfied', taskId: id, gate });
                }
              }
              emit({ type: 'task/end', taskId: id, status: record.status, reason: record.reason ?? null });
            });
            active.set(id, { promise, boundary, resource: binding.constraints.resourceLimits?.exclusiveResource });
          }
          if (active.size) {
            await Promise.race([...active.values()].map(item => item.promise));
            continue;
          }
          for (const binding of bindings) if (!finished.has(binding.task.id)) {
            block(binding, { code: acceptance && !acceptance.passed ? 'TASK_GATE_FAILED' : 'TASK_NOT_DISPATCHABLE',
              dependencies: (binding.task.dependsOn ?? []).filter(dep => !accepted.has(dep)),
              gates: (binding.constraints.requiredGates ?? []).filter(gate => !satisfiedGates.has(gate)) });
          }
        }

        if (options.signal?.aborted && !failedTask) failedTask = { taskId: null, status: 'blocked', reason: { code: 'HARNESS_ABORTED' } };
        if (!failedTask) await runGate();
        if (acceptance?.passed) {
          const stale = staleEvidence();
          if (stale.length) {
            acceptance = { ...acceptance, passed: false, previousReportPassed: true,
              code: 'TASK_EVIDENCE_CHANGED', changedTasks: stale };
            failedTask ??= { taskId: 'ACCEPTANCE_GATE', status: 'failed', reason: { code: 'TASK_EVIDENCE_CHANGED', changedTasks: stale } };
            emit({ type: 'acceptance/invalidated', code: 'TASK_EVIDENCE_CHANGED', changedTasks: stale });
          }
        }
        const bindingOrder = new Map(bindings.map((binding, index) => [binding.task.id, index]));
        taskExecutions.sort((left, right) => bindingOrder.get(left.taskId) - bindingOrder.get(right.taskId));
        const passed = !failedTask && Boolean(acceptance?.passed) && accepted.size === bindings.length;
        const sealInfo = passed ? resealVerifiedRelease(releaseDir, acceptance) : null;
        const receipt = {
          harnessId: id,
          track: 'B',
          executionMode: 'workflow-dag',
          strategy,
          model: lastModel || (typeof options.taskRunner === 'function' ? null : runtimeInfo.model),
          workflowSummary: compiledWorkflow?.summary ?? null,
          taskExecutions,
          ...(failedTask ? { failure: failedTask.reason ?? { code: 'WORKFLOW_FAILED' } } : {}),
          usage: finalizeUsage(aggregatedUsage),
          durationMs: Date.now() - startedAt,
          completedAt: new Date().toISOString(),
          passed,
          ...(sealInfo ? sealInfo : {}),
          traceCount: allTraces.length,
          trace: allTraces,
          acceptance,
          acceptanceHistory,
        };
        writeReceipt(releaseDir, receipt);
        return { ok: passed, ...receipt };
      }

      const basePrompt = buildHarnessPrompt({ releaseDir, strategy, customPrompt: task.customPrompt || '' });

      let attempt = 0;
      let lastRun = null;
      let acceptance = null;
      const allTraces = [];
      const singleUsage = {};
      const startedAt = Date.now();

      while (attempt <= maxRepairs) {
        const sessionId = `${task.sessionId || `aisep-${randomUUID().slice(0, 8)}`}-a${attempt + 1}`;
        const prompt = attempt === 0
          ? basePrompt
          : `${basePrompt}\n\n[AISEP ACCEPTANCE GATE FAILURE — REPAIR ROUND ${attempt}]\nYour previous build failed \`node tests/acceptance.mjs\`:\n${JSON.stringify(acceptance?.failure || acceptance?.error || {}, null, 2)}\nFix ONLY the root cause while preserving all contract boundaries, then re-verify \`node tests/acceptance.mjs\`.`;

        options.onEvent?.({
          seq: allTraces.length + 1,
          at: new Date().toISOString(),
          type: 'harness/attempt',
          summary: attempt === 0 ? `Launching DeepSeek Harness (${strategy})...` : `Repair round ${attempt} after acceptance failure...`,
        });

        lastRun = await runDeepSeekHarnessTask({
          workspaceDir: releaseDir,
          homeDir,
          sessionId,
          prompt,
          env: runEnv,
          reasoningEffort: task.reasoningEffort || 'low',
          timeoutMs: options.timeoutMs ?? 15 * 60_000,
          signal: options.signal,
          onEvent: (ev) => {
            allTraces.push(ev);
            options.onEvent?.(ev);
          },
        });
        mergeUsage(singleUsage, lastRun?.usage);

        options.onEvent?.({
          seq: allTraces.length + 1,
          at: new Date().toISOString(),
          type: 'acceptance/start',
          summary: 'Running AISEP black-box acceptance gate (node tests/acceptance.mjs)...',
        });
        acceptance = await runTrustedReleaseAcceptance(releaseDir, { timeoutMs: 90_000 });
        if (acceptance.passed) break;
        attempt++;
      }

      const passed = Boolean(acceptance?.passed);
      const sealInfo = passed ? resealVerifiedRelease(releaseDir, acceptance) : null;
      const receipt = {
        harnessId: id,
        track: 'B',
        executionMode: 'single-guided',
        strategy,
        ...(compiledWorkflow ? { workflowSummary: compiledWorkflow.summary } : {}),
        model: lastRun?.model || runtimeInfo.model,
        reasoningEffort: lastRun?.reasoningEffort || 'low',
        repairs: attempt,
        durationMs: Date.now() - startedAt,
        completedAt: new Date().toISOString(),
        passed,
        ...(sealInfo ? sealInfo : {}),
        usage: finalizeUsage(singleUsage),
        finalResponse: (lastRun?.finalResponse || '').slice(0, 2000),
        traceCount: allTraces.length,
        trace: allTraces.slice(-40),
        acceptance,
      };
      writeReceipt(releaseDir, receipt);
      return { ok: receipt.passed, ...receipt };
    },
    async checkHealth() {
      const live = resolveDeepSeekHarnessRuntime({ env });
      return {
        ok: live.ready,
        id,
        track: 'B',
        status: live.ready ? HARNESS_STATUS.ACTIVE : HARNESS_STATUS.READY,
        detected: live.available,
        configured: live.configured,
        model: live.model,
        profile: live.profile,
        sandbox: true,
        interrupt: true,
      };
    },
  });
}

const DEFAULT_PLANNED_HARNESSES = Object.freeze([
  Object.freeze({
    id: 'codex-cli',
    label: 'Codex CLI',
    labelEn: 'Codex CLI',
    description: 'Codex 命令行编码代理适配器（已对齐 aisep-handoff/1 接口，待接入）。',
    descriptionEn: 'Codex CLI coding agent adapter (aligned with aisep-handoff/1 interface; planned).',
    capabilities: { canEditFiles: true, canRunChecks: true, canStreamThinking: true, supportsSandbox: true, supportsInterrupt: true },
  }),
  Object.freeze({
    id: 'claude-code',
    label: 'Claude Code',
    labelEn: 'Claude Code',
    description: 'Claude Code 编码代理适配器（已对齐 aisep-handoff/1 接口，待接入）。',
    descriptionEn: 'Claude Code coding agent adapter (aligned with aisep-handoff/1 interface; planned).',
    capabilities: { canEditFiles: true, canRunChecks: true, canStreamThinking: true, supportsSandbox: true, supportsInterrupt: true },
  }),
  Object.freeze({
    id: 'antigravity-agent',
    label: 'Antigravity',
    labelEn: 'Antigravity',
    description: 'Antigravity 编码代理适配器（已对齐 aisep-handoff/1 接口，待接入）。',
    descriptionEn: 'Antigravity coding agent adapter (aligned with aisep-handoff/1 interface; planned).',
    capabilities: { canEditFiles: true, canRunChecks: true, canStreamThinking: true, supportsSandbox: true, supportsInterrupt: true },
  }),
]);

/**
 * Create a pluggable Coding Harness registry.
 * Includes Track A (kernel-native) and Track B (deepseek-harness + reserved external coding agents).
 */
export function createHarnessRegistry({ deepseekDetected = false, env = process.env } = {}) {
  const adapters = new Map();
  let defaultId = 'deepseek-harness';

  function register(adapter) {
    if (!adapter || typeof adapter !== 'object' || typeof adapter.id !== 'string' || !adapter.id.trim()) {
      throw new TypeError('Harness adapter must provide a non-empty string id.');
    }
    if (typeof adapter.execute !== 'function' || typeof adapter.checkHealth !== 'function') {
      throw new TypeError(`Harness adapter "${adapter.id}" must implement execute() and checkHealth().`);
    }
    const id = adapter.id.trim();
    adapters.set(id, adapter);
    return publicMetaOf(adapter);
  }

  register(createKernelNativeAdapter());
  register(createDeepSeekHarnessAdapter({ detected: deepseekDetected, env }));
  for (const spec of DEFAULT_PLANNED_HARNESSES) {
    register(createPlannedHarnessAdapter(spec));
  }

  return {
    register,
    get(id) {
      if (typeof id !== 'string') return null;
      return adapters.get(id.trim()) ?? null;
    },
    has(id) {
      return typeof id === 'string' && adapters.has(id.trim());
    },
    list() {
      return [...adapters.values()].map(publicMetaOf);
    },
    getDefaultId() {
      return defaultId;
    },
    setDefaultId(id) {
      const key = typeof id === 'string' ? id.trim() : '';
      if (!adapters.has(key)) {
        const err = new Error(`Unknown harness adapter "${key}".`);
        err.code = 'HARNESS_NOT_FOUND';
        err.harnessId = key;
        throw err;
      }
      defaultId = key;
      return defaultId;
    },
    async execute(id, task, options) {
      const targetId = id || defaultId;
      const adapter = adapters.get(targetId);
      if (!adapter) {
        const err = new Error(`Unknown harness adapter "${targetId}".`);
        err.code = 'HARNESS_NOT_FOUND';
        err.harnessId = targetId;
        throw err;
      }
      return adapter.execute(task, options);
    },
    async checkHealth(id) {
      const targetId = id || defaultId;
      const adapter = adapters.get(targetId);
      if (!adapter) {
        return { ok: false, id: targetId, status: 'missing', reason: 'HARNESS_NOT_FOUND' };
      }
      return adapter.checkHealth();
    },
  };
}
