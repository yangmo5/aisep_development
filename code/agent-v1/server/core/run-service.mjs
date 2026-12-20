// server/core/run-service.mjs：run 生命周期与 active run 注册表。
// 不创建 agent loop，只负责：创建 run、写开始/消息事件、active 管理、恢复中断 run。
//
// T14：显式 `rdl` 项目模式的运行期接入点。模式标记持久化在项目记录（project.json 的
// rdlMode，schema/version 化）；run 创建时把模式与包身份写入 run scope + run_started 事件，
// 便于轨迹把一次 run 归到“消费已验证开发包”的路径上。legacy 项目不写任何新字段。
import {
  PROJECT_MODE_SCHEMA,
  RDL_PROJECT_MODE,
  isRdlProject,
  projectModeOf,
  rdlProjectModeMarker,
} from '../engine2/requirements-package-adapter.mjs';

export class RunBusyError extends Error {
  constructor() {
    super('busy');
    this.name = 'RunBusyError';
    this.code = 'busy';
  }
}

export class RunService {
  constructor({ store, events, nowIso, modelName = 'unknown' }) {
    if (!store) throw new Error("RunService requires store");
    if (!events) throw new Error("RunService requires events");
    this.store = store;
    this.events = events;
    this.nowIso = typeof nowIso === 'function' ? nowIso : () => new Date().toISOString();
    this.modelName = modelName;
    this.active = null;
  }

  get busy() {
    return Boolean(this.active);
  }

  activeFor(projectId) {
    return this.active && this.active.projectId === projectId ? this.active : null;
  }

  /** 当前项目的显式模式（legacy/rdl）与标记；读不到项目时按 legacy。 */
  projectMode(projectOrId) {
    let project = projectOrId;
    if (typeof projectOrId === 'string') {
      try { project = this.store.readProject(projectOrId); } catch { project = null; }
    }
    const resolved = projectModeOf(project);
    return { ...resolved, packageIdentity: resolved.marker ? resolved.marker.packageIdentity : null };
  }

  /** 显式启用 rdl 项目模式（工程/产品采纳动作；模型无权调用）。返回更新后的项目。 */
  enableRdlProjectMode(projectId, { packageIdentity, developmentInputPath, developmentInputHash, note } = {}) {
    return setProjectRdlMode(this.store, projectId, { packageIdentity, developmentInputPath, developmentInputHash, note });
  }

  /** 关闭 rdl 项目模式（回到 legacy 路径）；用于显式回退/测试。 */
  disableRdlProjectMode(projectId) {
    return this.store.updateProject(projectId, (current) => {
      const next = { ...current };
      delete next.rdlMode;
      return next;
    });
  }

  /** 显式 scope 用于内部任务；其指令不作为 user_message 来源证据。attach 后才算 active。 */
  begin(project, { prompt, continuation = null, images = [], model = this.modelName, scope = null, inputHash = null, businessVersion = null } = {}) {
    if (this.active) throw new RunBusyError();
    const attachments = images.map(({ dataUrl, ...meta }) => meta);
    const run = this.store.createRun(project.id, {
      prompt,
      model,
      attachments,
    });
    // T14：rdl 项目把模式与包身份固化到 run，便于轨迹/工作台把实现与检查归到被消费的包身份。
    const mode = this.projectMode(project);
    const rdlRun = mode.mode === RDL_PROJECT_MODE && mode.marker
      ? {
          projectMode: RDL_PROJECT_MODE,
          projectModeSchema: PROJECT_MODE_SCHEMA,
          packageIdentity: mode.marker.packageIdentity,
          developmentInputPath: mode.marker.developmentInputPath,
          developmentInputHash: mode.marker.developmentInputHash,
        }
      : null;
    const previousRunId = this.store.readProject(project.id)?.activeRunId ?? null;
    let started = false;
    try {
      // Persist before notifying event subscribers, which may read legacy views.
      if (scope || rdlRun) {
        this.store.updateRun(project.id, run.id, { ...(scope ? { scope } : {}), ...(rdlRun ? { rdl: rdlRun } : {}) });
        if (scope) run.scope = scope;
        if (rdlRun) run.rdl = rdlRun;
      }
      this.store.updateProject(project.id, (current) => ({
        ...current,
        activeRunId: run.id,
        updatedAt: this.nowIso(),
      }));
      this.events.append(project.id, run.id, 'run_started', {
        prompt,
        model,
        ...(scope ? { scope } : {}),
        ...(rdlRun || {}),
        // Keep the canonical semantic input separate from the exact adopted file digest.
        ...(rdlRun && inputHash ? {inputHash} : {}),
        ...(rdlRun && inputHash && /^V[1-9]\d*$/u.test(businessVersion) ? {businessVersion} : {}),
        ...(continuation ? { continuation } : {}),
      });
      started = true;
      this.events.append(project.id, run.id, scope ? 'internal_message' : 'user_message', {
        text: prompt,
        ...(scope ? { scope } : {}),
        ...(attachments.length ? { attachments } : {}),
        ...(continuation
          ? {
              continuation: true,
              questionId: continuation.questionId,
              originalQuestion: continuation.originalQuestion,
            }
          : {}),
      });
      return run;
    } catch(error) {
      // The loop has not been attached. Failed startup must not look like a
      // running consumer or discard the pending question needed for repair.
      try { this.store.updateRun(project.id,run.id,{status:'failed',endedAt:this.nowIso(),error:'run startup failed'}); } catch {}
      try { this.store.updateProject(project.id,current => current.activeRunId===run.id
        ? {...current,activeRunId:previousRunId,updatedAt:this.nowIso()} : current); } catch {}
      if(started) try { this.events.append(project.id,run.id,'run_finished',{status:'failed',error:'run startup failed'}); } catch {}
      throw error;
    }
  }

  /** 绑定真实 loop；成功后 active 生效。 */
  attach({ projectId, runId, loop }) {
    if (this.active) throw new RunBusyError();
    this.active = { projectId, runId, loop };
    return this.active;
  }

  /** loop 结束时清理 active；只清自己，避免误清新 run。 */
  finish(loop) {
    // No live owner exists after recovery to certify this external execution.
    if (this.active?.unresolvedHarness) return;
    if (this.active && this.active.loop === loop) this.active = null;
  }

  /** Recover internal runs; retain the global lease for unconfirmed external exits. */
  recoverInterrupted() {
    const interrupted = this.store.markInterruptedRuns();
    const unresolved = interrupted.filter(item => item.unresolvedHarness);
    if (this.active?.unresolvedHarness) this.active = null;
    if (unresolved.length) {
      const first = unresolved[0];
      // This is a blocking placeholder, never a native Harness resume. A trusted
      // operator must confirm every recorded process exit before recovery can
      // release it. Stop/answer cannot manufacture that confirmation.
      this.active = {
        projectId: first.projectId,
        runId: first.runId,
        unresolvedHarness: true,
        unresolvedRuns: unresolved.map(({projectId, runId}) => ({projectId, runId})),
        loop: Object.freeze({
          executor: 'deepseek', status: 'blocked', pendingQuestionId: null,
          modelCallCount: null, toolCallCount: 0, resumeSupported: false,
          stop: () => false, answer: () => false,
        }),
      };
    }
    for (const item of interrupted) {
      if (item.unresolvedHarness) {
        this.events.append(item.projectId, item.runId, 'harness_termination_unknown', {
          status: item.run.status, executor: 'deepseek', terminationConfirmed: false,
          message: 'The external process exit must be independently confirmed before another writer can start. Native session resume is unavailable.',
        });
        continue;
      }
      this.events.append(item.projectId, item.runId, 'run_finished', {
        status: 'stopped',
        usage: item.run.usage || null,
        error: "Interrupted by a service restart (interrupted)",
      });
    }
    return interrupted;
  }
}

/**
 * 显式启用 rdl 项目模式并持久化版本化标记。
 * 这是工程/产品采纳动作（可信工作区/人工采纳当前规格身份），不是模型工具，
 * 也不构成客户批准；legacy 项目记录不写该字段。
 */
export function setProjectRdlMode(store, projectId, { packageIdentity, developmentInputPath, developmentInputHash, note } = {}) {
  if (!store || typeof store.updateProject !== 'function') throw new Error("setProjectRdlMode requires store");
  const marker = rdlProjectModeMarker({ packageIdentity, developmentInputPath, developmentInputHash, note });
  const updated = store.updateProject(projectId, (current) => ({ ...current, rdlMode: marker }));
  if (!updated) throw new Error(`setProjectRdlMode: project does not exist ${projectId}`);
  return updated;
}

/** 读项目显式模式（纯读取；供 HTTP/UI/测试无 store 依赖使用）。 */
export function resolveProjectMode(project) {
  return projectModeOf(project);
}

