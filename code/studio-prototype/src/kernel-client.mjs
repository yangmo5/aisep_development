import { create } from './model.mjs'
import { limitProjectTitle } from '../../agent-v1/ui/shared/project-title.js'

export const root = '/api/projects'
export const base = (id) => `${root}/${encodeURIComponent(id)}/requirement-space`
export async function api(path, { method = 'GET', body, signal } = {}) {
  const fail = (code) => Object.assign(new Error(code), { code })
  if (!/^https?:$/.test(location.protocol)) throw fail('OFFLINE')
  const response = await fetch(path, {
    method,
    signal,
    cache: 'no-store',
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  if (!response.headers.get('content-type')?.includes('application/json')) throw fail('OFFLINE')
  const result = await response.json()
  if (!response.ok) throw fail(result.error || 'UNAVAILABLE')
  return result
}
export function kernelProject(text = '') {
  return { ...create(), backend: 'kernel', drafts: text ? { start: { text } } : {} }
}
// The browser owns navigation and unsent drafts. Never cache a working contract,
// trial records or an iframe session as another copy of the project.
export function mergeProjects(state, remote, options = {}) {
  const hasProjectLink = Object.hasOwn(options, 'projectId') && options.projectId !== undefined
  const projectId = options.projectId
  const byId = new Map(
    (Array.isArray(remote) ? remote : [])
      .filter((r) => r.trialBackend === 'kernel')
      .map((r) => [r.id, r]),
  )
  const projects = state.projects.map((p) => {
    const row = byId.get(p.remoteId)
    if (!row) return p
    byId.delete(row.id)
    return { ...p, title: row.title, updatedAt: row.updatedAt }
  })
  const found = [...byId.values()].map((row) => ({
    ...kernelProject(),
    id: row.id,
    remoteId: row.id,
    title: row.title,
    updatedAt: row.updatedAt,
  }))
  const merged = [
    ...found,
    ...projects.map((p) => (p.welcome ? { ...p, welcome: false } : p)),
  ]
  const linked =
    hasProjectLink && typeof projectId === 'string'
      ? merged.find((p) => p.remoteId === projectId)
      : null
  const fresh = projects.find(
    (p) =>
      p.id === state.current &&
      p.welcome &&
      !p.remoteId &&
      !p.inFlight &&
      !p.title &&
      !p.drafts.start?.text,
  )
  const auto = !hasProjectLink && fresh && found.length
  return {
    ...state,
    current: linked?.id || (auto ? found[0].id : state.current),
    projects: merged.filter((p) => !auto || p.id !== fresh.id),
  }
}
export async function createRemote(p, text) {
  const { project } = await api(root, {
    method: 'POST',
    body: { title: p.title || limitProjectTitle(text), titleSource: p.title ? 'user' : 'opening' },
  })
  if (project?.trialBackend !== 'kernel') throw new Error('WRONG_BACKEND')
  return project
}
export async function readProject(id, signal) {
  const path = base(id)
  const [{ kernel }, log] = await Promise.all([
    api(path + '/workbench', { signal }),
    api(path + '/conversation', { signal }),
  ])
  if (!kernel?.session || !Array.isArray(log.turns)) throw new Error('WRONG_BACKEND')
  return { kernel, turns: log.turns, title: log.prototypeTitle }
}
export function currentCard(turns, kernel) {
  // An unimplemented answer leaves the original card open for revision.
  const last = turns.findLast((turn) => turn.status !== 'blocked')
  if (last?.status !== 'clarification') return null
  const card = last.result.intake || last.result.clarification
  if (!card || card.confirmedByRequestId) return null
  const previewRequestId = card.previewRequestId ?? last.previewRequestId
  return !previewRequestId || !kernel || previewRequestId === kernel.preview?.request ? card : null
}
export function workingRequest(body, kernel) {
  return kernel?.current
    ? { ...body, session: kernel.session, ...(kernel.preview?.request && { previewRequestId: kernel.preview.request }) }
    : body
}

export function finishSubmission(project, flight, turn, error) {
  if (project.inFlight?.requestId !== flight.requestId) return project
  const succeeded = turn && turn.status !== 'blocked'
  const draft = { ...project.drafts[flight.owner] }
  if (succeeded && flight.answers) delete draft.answers
  // Older tabs left the submitted text in the editor while waiting for a reply.
  if (succeeded && !flight.detached && draft.text === flight.text) delete draft.text
  if (!succeeded && draft.text === undefined && flight.text !== undefined) draft.text = flight.text
  return {
    ...project,
    inFlight: null,
    error,
    failed: succeeded ? null : flight,
    sync: flight.requestId,
    drafts: { ...project.drafts, [flight.owner]: draft },
    answers: succeeded && flight.answers ? undefined : project.answers,
  }
}

export function assignOpeningDraft(project, actor) {
  const { text, ...opening } = project.drafts.start ?? {}
  if (!text?.trim() || !actor) return project
  const draft = project.drafts[actor] ?? {}
  return { ...project, drafts: {
    ...project.drafts,
    start: opening,
    [actor]: { ...draft, text: [draft.text, text].filter(Boolean).join('\n\n') },
  } }
}
export function answerBody(card, answers) {
  return {
    ...(card.previewRequestId && { previewRequestId: card.previewRequestId }),
    ...(card.hash
      ? { intent: 'confirm-intake', intakeRequestId: card.requestId, intakeHash: card.hash }
      : {
          intent: 'confirm-feedback',
          feedbackRequestId: card.requestId,
          questionnaireHash: card.questionnaireHash,
        }),
    answers: card.questions.map((q) => ({ questionId: q.id, text: answers[q.id]?.trim() })),
  }
}
export function blockedChange(kernel, turns) {
  if (Array.isArray(kernel?.unimplemented)) return kernel.unimplemented.length > 0
  const blocked = turns.findLast((turn) => turn.status === 'blocked')
  // Older workbenches can omit the list. Their legacy turns only had a status.
  if (blocked?.result?.unimplemented) return false
  if (!blocked || !kernel?.current) return false
  return (
    turns.indexOf(blocked) >
    turns.findLastIndex((turn) => turn.requestId === kernel.current.request)
  )
}
export function issue(code, t) {
  const messages = {
    OFFLINE: [
      '请在本机 Studio 服务中打开此项目。',
      'Open this project in your local Studio service.',
    ],
    WRONG_BACKEND: [
      '当前服务没有启用 Kernel，请检查启动入口。',
      'Kernel is unavailable on this service.',
    ],
    NOT_FOUND: [
      '当前工作区没有这个项目，请检查项目目录。',
      'This project is missing from the current workspace.',
    ],
    STALE_BASE: ['项目已更新，请重新载入。', 'The project changed. Reload it.'],
    STALE_PREVIEW: ['预览已更新，已保留输入。请在当前稿上继续。', 'The preview changed. Your text is saved. Continue from the current draft.'],
    PREVIEW_ACTIVE: ['当前已有预览，请重新载入后继续。', 'A preview is open. Reload and continue.'],
    NO_PREVIEW: ['这份预览已结束，请重新载入。', 'This preview has ended. Reload the project.'],
    UNIMPLEMENTED_CHANGE: ['还有未落实的要求。解决或撤回后再生成应用。', 'Resolve or withdraw the outstanding changes before generating the app.'],
    STALE_CARD: ['问题已更新，请重新载入后作答。', 'Questions changed. Reload and answer again.'],
    STALE_REFERENCE: ['引用已变动，请在原型中重新选择。', 'Select the changed record again.'],
    TARGET: [
      '这条记录已不可用，请重新选择。',
      'This record is no longer available. Select another one.',
    ],
    BUSY: ['上一轮仍在进行，请稍后重试。', 'A request is still running. Try again shortly.'],
    MODEL_NOT_CONFIGURED: [
      '请先在本机配置模型。',
      'Set up the local model first.',
    ],
    CONTRACT_INVALID: [
      '生成的业务规则未通过检查。',
      'The generated business rules didn’t pass checks.',
    ],
    EXPECTATION_INVALID: [
      'AISEP 没能为独立检查生成可用的样例。',
      'AISEP couldn’t prepare valid examples for the independent check.',
    ],
    OUTPUT_TRUNCATED: [
      '这次生成达到长度上限，没能返回完整结果。',
      'The generated response hit its length limit and was cut off.',
    ],
    VIEW_INTERRUPTED: ['原型页面生成中断。', 'Page generation stopped.'],
    UI_INVALID: ['原型页面未通过检查。', 'Page checks failed.'],
    STALE_VIEW: [
      '这次续画已失效。再次提交会重新检查规则。',
      'This page can no longer be resumed. Submitting again will recheck the rules.',
    ],
    MODEL_ERROR: ['模型请求中断。', 'The model request stopped.'],
    INTERRUPTED: ['未收到完整结果。', 'No complete response was received.'],
    TRANSLATION_FAILED: ['翻译未完成，已保留原文。', 'Translation failed. Original text kept.'],
    'project-title-too-long': ['项目名称最多 32 个字。', 'Use at most 32 characters.'],
  }
  if (Object.hasOwn(messages, code)) return t(...messages[code])
  const detail = /^[A-Z_]+$/.test(code) ? ` (${code})` : ''
  return (
    t(
      '这次操作未完成，请重试。',
      'The operation did not finish. Try again.',
    ) + detail
  )
}
