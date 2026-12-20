// server/core/release-service.mjs：发布/版本的单一入口。
// 发布永远可以产出 draft revision；verified 由 ProjectStatusService 的 blockers/advisories 分级决定。
//
// S75 闭环重构（docs/minimal-agent-v1/S75-CLOSED-LOOP-REFACTOR.md §2.3 / §3.1）：
// - evaluateRelease 增加可选 status 入参：传 status 走新分级逻辑，不传保留旧逻辑（既有单测兼容）；
// - ReleaseService 可注入 statusService；evaluate(pid) 优先走 status；
// - release.json 记录 blockers / advisories / advisoriesHash / acceptedAdvisoriesHash；
// - 新增 acceptAdvisories(pid, { confirmedBy, note }) 与 readAcceptance(pid)（release-acceptance.json）。
// 任何 AI / 服务端逻辑都不能代用户接受建议项：接受只能由用户经 API/UI 触发。

import path from 'node:path';

import { readJsonFile, writeJsonAtomic } from '../store.mjs';
import {
  RELEASE_ACCEPTANCE_SCHEMA,
  computeAdvisoriesHash,
  evaluateVerified,
  readReleaseAcceptance,
  releaseAcceptancePath,
} from './project-status-service.mjs';

export const RELEASE_SCHEMA = 'aisep-release/1';

function shortHash(hash) {
  return typeof hash === 'string' && hash.length >= 12 ? hash.slice(0, 12) : String(hash || '');
}

function countErrors(diagnostics) {
  return (diagnostics || []).filter((item) => item && item.level === 'error').length;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 纯判定：给定门禁状态与运行时验收报告，返回 draft/verified 结论（旧逻辑）。
 * 不读写文件，方便单测。传入 status（ProjectStatusService.build 结果）时走 S75 新分级逻辑。
 */
export function evaluateRelease(input = {}) {
  const status = input && input.status && typeof input.status === 'object' ? input.status : null;
  if (status) return evaluateReleaseFromStatus(status);

  const reasons = [];
  const gateStatus = input.gate && input.gate.gate ? input.gate.gate : (typeof input.gate === 'string' ? input.gate : null);
  if (!gateStatus) reasons.push('需求门禁尚未运行');
  else if (input.stale) reasons.push('需求门禁已过期');
  else if (gateStatus === 'fail') reasons.push('需求门禁失败');
  else if (gateStatus === 'warn') reasons.push('需求门禁有警告');

  const runtimeOk = Boolean(input.runtime && input.runtime.ok === true);
  if (!input.runtime) reasons.push('尚未运行行为验收');
  else if (!runtimeOk) reasons.push('行为验收失败');
  const baselineStale = Boolean(input.baseline && input.baseline.stale);
  if (baselineStale) reasons.push('需求基线已过期');
  const consistencyOk = !input.consistency || input.consistency.ok !== false;
  if (!consistencyOk) {
    reasons.push(`证据版本不一致：${(input.consistency.blockers || []).map((item) => item.message).filter(Boolean).slice(0, 3).join('；') || '存在未通过的 evidence check'}`);
  }

  const metaCopy = Array.isArray(input.copyWarnings) ? input.copyWarnings : [];
  if (metaCopy.length) reasons.push(`原型包含 ${metaCopy.length} 条无关说明/元信息文案，需先精简`);
  const verified = gateStatus === 'pass' && !input.stale && runtimeOk && !baselineStale && consistencyOk && metaCopy.length === 0;
  return {
    status: verified ? 'verified' : 'draft',
    verified,
    reasons,
    gateStatus: gateStatus || null,
    stale: Boolean(input.stale) || baselineStale,
    baselineStale,
    consistencyOk,
    runtimeOk,
  };
}

/** S75：由 ProjectStatus 派生 release 结论（verified = blockers 0 + copy 0 + advisories 已接受）。 */
function evaluateReleaseFromStatus(status) {
  const stages = status.stages && typeof status.stages === 'object' ? status.stages : {};
  const gateStage = stages.gate && typeof stages.gate === 'object' ? stages.gate : {};
  const runtimeStage = stages.runtime && typeof stages.runtime === 'object' ? stages.runtime : {};
  const baselineStage = stages.baseline && typeof stages.baseline === 'object' ? stages.baseline : {};
  const consistencyStage = stages.consistency && typeof stages.consistency === 'object' ? stages.consistency : {};
  const verdict = evaluateVerified(status);
  const gateStatus = gateStage.status && gateStage.status !== 'pending' ? gateStage.status : null;
  const baselineStale = baselineStage.stale === true;
  const runtimeOk = runtimeStage.present === true && runtimeStage.ok === true;
  return {
    status: verdict.status,
    verified: verdict.verified,
    reasons: verdict.reasons,
    gateStatus: gateStatus || null,
    stale: Boolean(gateStage.stale || baselineStale || runtimeStage.stale),
    baselineStale,
    consistencyOk: consistencyStage.ok !== false,
    runtimeOk,
    statusRevision: status.revision || null,
    blockers: asArray(status.blockers),
    advisories: asArray(status.advisories),
    advisoriesHash: verdict.advisoriesHash,
    acceptedAdvisoriesHash: verdict.acceptedAdvisoriesHash,
    advisoriesAccepted: verdict.advisoriesAccepted,
  };
}

function statusFields(evaluation) {
  if (!evaluation || !Array.isArray(evaluation.blockers)) return {};
  return {
    blockers: evaluation.blockers,
    advisories: asArray(evaluation.advisories),
    advisoriesHash: evaluation.advisoriesHash || null,
    acceptedAdvisoriesHash: evaluation.acceptedAdvisoriesHash || null,
    advisoriesAccepted: evaluation.advisoriesAccepted !== false,
  };
}

export class ReleaseService {
  constructor({
    store,
    events,
    requirementsService,
    baselineService = null,
    consistencyService = null,
    statusService = null,
  }) {
    if (!store) throw new Error('ReleaseService 需要 store');
    if (!events) throw new Error('ReleaseService 需要 events');
    if (!requirementsService) throw new Error('ReleaseService 需要 requirementsService');
    this.store = store;
    this.events = events;
    this.requirementsService = requirementsService;
    this.baselineService = baselineService;
    this.consistencyService = consistencyService;
    this.statusService = statusService;
  }

  releaseFile(pid) {
    return path.join(this.store.projectDir(pid), 'release.json');
  }

  releaseAcceptanceFile(pid) {
    return releaseAcceptancePath(this.store, pid);
  }

  readState(pid) {
    return readJsonFile(this.releaseFile(pid), null);
  }

  /** 读取用户接受建议项记录（release-acceptance.json）。 */
  readAcceptance(pid) {
    return readReleaseAcceptance(this.store, pid);
  }

  /** 旧逻辑：不依赖 ProjectStatusService。 */
  evaluateLegacy(pid) {
    const state = this.requirementsService.reviewState(pid);
    const gate = state ? state.review : null;
    const runtime = readJsonFile(path.join(this.store.projectDir(pid), 'runtime-verification.json'), null);
    const baseline = this.baselineService ? this.baselineService.stale(pid) : null;
    const consistency = this.consistencyService ? this.consistencyService.build(pid) : null;
    const latest = this.store.findLatestCompile(pid);
    const copyWarnings = latest && latest.record && Array.isArray(latest.record.copyWarnings) ? latest.record.copyWarnings : [];
    return evaluateRelease({ gate, stale: state ? state.stale : false, runtime, baseline, consistency, copyWarnings });
  }

  /** 计算当前项目当前工作稿的发布结论（不写 revision）；优先走 ProjectStatusService。 */
  evaluate(pid) {
    if (this.statusService && typeof this.statusService.build === 'function') {
      try {
        return evaluateRelease({ status: this.statusService.build(pid) });
      } catch {
        /* 状态服务异常时退回旧逻辑，避免发布路径整体失败 */
      }
    }
    return this.evaluateLegacy(pid);
  }

  /** 运行时验收后重新评估当前 revision，不新建 revision；旧项目可补建发布记录。 */
  reevaluate(pid) {
    const project = this.store.readProject(pid);
    if (!project || !project.previewRevision) return null;
    const latest = this.store.findLatestCompile(pid);
    const existing = this.readState(pid);
    const base = existing && existing.revision === project.previewRevision
      ? existing
      : {
          schema: RELEASE_SCHEMA,
          revision: project.previewRevision,
          buildHash: latest && latest.record ? latest.record.buildHash || null : null,
          status: 'draft',
          verified: false,
          reasons: ['尚未验证'],
          gateStatus: null,
          stale: false,
          runtimeOk: false,
          createdAt: new Date().toISOString(),
        };
    const evaluation = this.evaluate(pid);
    const next = {
      ...base,
      status: evaluation.status,
      verified: evaluation.verified,
      reasons: evaluation.reasons,
      gateStatus: evaluation.gateStatus,
      stale: evaluation.stale,
      runtimeOk: evaluation.runtimeOk,
      ...statusFields(evaluation),
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(this.releaseFile(pid), next);
    return next;
  }

  /**
   * 用户显式接受当前建议项集合：写入 release-acceptance.json 并重新评估。
   * 证据变化 → advisoriesHash 变化 → 旧记录自动失效（由 ProjectStatusService 校验 revision + hash）。
   * 任何自动流程（含 AI）都不应调用本方法；它由用户触发的 API 路由调用。
   */
  acceptAdvisories(pid, { confirmedBy = 'user', note = '' } = {}) {
    const project = this.store.readProject(pid);
    if (!project) return { ok: false, summary: '项目不存在', data: null };
    if (!project.previewRevision) {
      return { ok: false, summary: '还没有预览 revision，不能接受建议项', data: null };
    }
    if (!this.statusService || typeof this.statusService.build !== 'function') {
      return { ok: false, summary: '状态服务未注入，无法接受建议项', data: null };
    }
    let status = null;
    try {
      status = this.statusService.build(pid);
    } catch (err) {
      return { ok: false, summary: `构建项目状态失败：${err && err.message ? err.message : err}`, data: null };
    }
    const advisories = asArray(status.advisories);
    if (advisories.length === 0) {
      return { ok: false, summary: '当前没有需要接受的建议项', data: { status } };
    }
    const advisoriesHash = (status.release && status.release.advisoriesHash)
      || computeAdvisoriesHash(advisories);
    const acceptance = {
      schema: RELEASE_ACCEPTANCE_SCHEMA,
      projectId: pid,
      revision: project.previewRevision,
      advisoriesHash,
      advisoryCount: advisories.length,
      advisoryIds: advisories.map((advisory) => advisory.id).slice(0, 200),
      acceptedAt: new Date().toISOString(),
      acceptedBy: text(confirmedBy) ? text(confirmedBy).slice(0, 120) : 'user',
      note: text(note).slice(0, 1000),
    };
    writeJsonAtomic(this.releaseAcceptanceFile(pid), acceptance);
    const release = this.reevaluate(pid);
    let nextStatus = status;
    try {
      nextStatus = this.statusService.build(pid);
    } catch {
      /* status 重建失败时返回接受前的状态，路由仍可读 release */
    }
    try {
      const runId = project.activeRunId;
      if (runId) {
        this.events.append(pid, runId, 'release_advisories_accepted', {
          revision: project.previewRevision,
          advisoriesHash,
          advisoryCount: advisories.length,
          acceptedBy: acceptance.acceptedBy,
          releaseStatus: release ? release.status : null,
        });
      }
    } catch {
      /* 审计事件失败不影响接受结果 */
    }
    const summary = release && release.verified
      ? `已接受 ${advisories.length} 条建议项，发布状态为 verified ${project.previewRevision}`
      : `已接受 ${advisories.length} 条建议项；发布仍为 draft：${(release && release.reasons ? release.reasons : []).slice(0, 3).join('；') || '仍有阻断项'}`;
    return {
      ok: true,
      summary,
      data: { acceptance, release, status: nextStatus },
    };
  }

  /**
   * 发布最近一次成功编译为不可变 revision。
   * 无论门禁如何都允许 draft 发布；verified 是状态，不是发布前提。
   */
  publish({ projectId, runId }) {
    const pid = projectId;
    const rid = runId;
    const project = this.store.readProject(pid);
    if (!project) return { ok: false, summary: '项目不存在', data: null };
    const latest = this.store.findLatestCompile(pid);
    if (!latest) return { ok: false, summary: '还没有编译结果：请先调用 compile_prototype', data: null };
    if (!latest.record.ok) {
      return {
        ok: false,
        summary: `最近一次编译失败（${countErrors(latest.record.diagnostics)} 个 error），不能发布；请修复后重新 compile_prototype`,
        data: null,
      };
    }
    const copyWarnings = Array.isArray(latest.record.copyWarnings) ? latest.record.copyWarnings : [];
    if (copyWarnings.length) {
      return {
        ok: false,
        summary: `原型包含 ${copyWarnings.length} 条无关说明/元信息文案，不能发布；请先删除这些文案并重新 compile_prototype：${copyWarnings.slice(0, 3).map((item) => item.nodeId || item.field || '文案').join('、')}`,
        data: { copyWarnings },
      };
    }
    const currentHash = this.store.workingHash(pid);
    if (currentHash !== latest.record.workingHash) {
      return { ok: false, summary: '工作稿在最近一次编译后有改动，不能发布旧产物；请重新调用 compile_prototype', data: null };
    }
    const htmlBuffer = this.store.readCompileHtml(latest);
    if (!htmlBuffer) return { ok: false, summary: '编译产物 HTML 缺失：请重新调用 compile_prototype', data: null };
    const inputs = this.store.readWorkingInputs(pid);
    const revision = this.store.createRevision(pid, {
      specText: inputs.specText || '',
      dataText: inputs.dataText || '',
      modules: (inputs.modules || []).map((module) => ({ id: module.id, source: module.source || '' })),
      html: htmlBuffer.toString('utf8'),
      meta: {
        buildHash: latest.record.buildHash,
        specHash: latest.record.specHash,
        dataHash: latest.record.dataHash,
        modulesHash: latest.record.modulesHash,
        versions: latest.record.versions,
        coverage: latest.record.coverage,
        diagnostics: latest.record.diagnostics,
      },
    });
    this.store.updateProject(pid, (current) => ({ ...current, previewRevision: revision.revision, stage: 'P1.4', stageName: 'Solution design and prototype', stageStatus: 'in_progress', updatedAt: new Date().toISOString() }));
    const release = this.evaluate(pid);
    const state = {
      schema: RELEASE_SCHEMA,
      revision: revision.revision,
      buildHash: latest.record.buildHash,
      status: release.status,
      verified: release.verified,
      reasons: release.reasons,
      gateStatus: release.gateStatus,
      stale: release.stale,
      runtimeOk: release.runtimeOk,
      ...statusFields(release),
      createdAt: new Date().toISOString(),
    };
    try {
      writeJsonAtomic(this.releaseFile(pid), state);
    } catch {
      /* 发布状态写失败不阻断 revision；pipeline 仍可重新计算 */
    }
    const url = `/p/${pid}/${revision.revision}/index.html`;
    this.events.append(pid, rid, 'preview_published', {
      revision: revision.revision,
      buildHash: latest.record.buildHash,
      url,
      releaseStatus: state.status,
      verified: state.verified,
      reasons: state.reasons,
      blockers: state.blockers ? state.blockers.length : 0,
      advisories: state.advisories ? state.advisories.length : 0,
      advisoriesAccepted: state.advisoriesAccepted === true,
    });
    const summary = state.verified
      ? `已发布并标记 verified ${revision.revision}（buildHash=${shortHash(latest.record.buildHash)}）`
      : `已发布 draft ${revision.revision}（buildHash=${shortHash(latest.record.buildHash)}，未通过：${state.reasons.join('；') || '未验证'}）`;
    return {
      ok: true,
      summary,
      data: {
        revision: revision.revision,
        buildHash: latest.record.buildHash,
        url,
        releaseStatus: state.status,
        verified: state.verified,
        reasons: state.reasons,
        blockers: state.blockers || [],
        advisories: state.advisories || [],
        advisoriesHash: state.advisoriesHash || null,
        acceptedAdvisoriesHash: state.acceptedAdvisoriesHash || null,
        advisoriesAccepted: state.advisoriesAccepted === true,
      },
    };
  }
}
