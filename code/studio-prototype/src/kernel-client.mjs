import { createProject, needsOpeningTitle, openingTitleFromTurns } from './studio-helpers.mjs'
import { limitProjectTitle } from '../../shared/project-title.js'

export const root = '/api/projects'
export const base = (id) => `${root}/${encodeURIComponent(id)}/requirement-space`
export async function api(path, { method = 'GET', body, signal } = {}) {
  const fail = (code, extra) => Object.assign(new Error(code), { code, ...extra })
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
  if (!response.ok) throw fail(result.error || 'UNAVAILABLE', result.recovery ? { recovery: result.recovery } : undefined)
  return result
}
export function kernelProject(text = '') {
  return createProject(text)
}
export function isUntouchedDraft(project) {
  if (!project || project.remoteId || project.inFlight || project.title || project.hasDraftAttachments) return false
  const drafts = project.drafts && typeof project.drafts === 'object' ? Object.values(project.drafts) : []
  return !drafts.some(
    (entry) =>
      String(entry?.text || '').trim() ||
      (entry?.answers && Object.keys(entry.answers).length > 0),
  )
}
// The browser owns navigation and unsent drafts. Never cache a working contract,
// trial records or an iframe session as another copy of the project.
export function mergeProjects(state, remote, options = {}) {
  const hasProjectLink = Object.hasOwn(options, 'projectId') && options.projectId !== undefined
  const projectId = options.projectId
  const remoteList = Array.isArray(remote) ? remote.filter((r) => r.trialBackend === 'kernel' && !r.archived) : null
  const byId = new Map((remoteList || []).map((r) => [r.id, r]))
  const projects = state.projects
    .filter((p) => !p.remoteId || !remoteList || byId.has(p.remoteId))
    .map((p) => {
      const row = byId.get(p.remoteId)
      if (!row) return p
      byId.delete(row.id)
      return { ...p, title: row.title, titleSource: row.titleSource, updatedAt: row.updatedAt }
    })
  const found = [...byId.values()].map((row) => ({
    ...kernelProject(),
    id: row.id,
    remoteId: row.id,
    title: row.title,
    ...(row.titleSource && { titleSource: row.titleSource }),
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
      isUntouchedDraft(p),
  )
  const auto = !hasProjectLink && fresh && found.length
  const nextProjects = merged.filter((p) => !auto || p.id !== fresh.id)
  const fallbackList = nextProjects.length ? nextProjects : [kernelProject()]
  const currentExists = fallbackList.some((p) => p.id === state.current)
  return {
    ...state,
    current: linked?.id || (auto ? found[0].id : currentExists ? state.current : fallbackList[0].id),
    projects: fallbackList,
  }
}

// Fetch only ambiguous automatic names; the short display title is derived
// from recorded input and cannot overwrite a rename that happened meanwhile.
export async function readShortProjectOpenings(remote, signal, read = api) {
  const candidates = (Array.isArray(remote) ? remote : [])
    .filter((row) => row?.trialBackend === 'kernel' && !row.archived && needsOpeningTitle(row))
  const results = []
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
    while (cursor < candidates.length && !signal?.aborted) {
      const row = candidates[cursor++]
      try {
        const log = await read(`${base(row.id)}/conversation`, { signal })
        if (signal?.aborted || (log.titleSource && log.titleSource !== row.titleSource) ||
          (log.projectTitle && log.projectTitle !== row.title)) continue
        const openingTitle = openingTitleFromTurns(log.turns)
        if (openingTitle) results.push({ id: row.id, title: row.title, titleSource: row.titleSource, openingTitle })
      } catch { /* Keep the saved title when the conversation is unavailable. */ }
    }
  }))
  return results
}

export function mergeProjectOpenings(state, openings) {
  const byId = new Map(openings.map((item) => [item.id, item]))
  return { ...state, projects: state.projects.map((project) => {
    const found = byId.get(project.remoteId)
    return found && project.title === found.title && project.titleSource === found.titleSource
      ? { ...project, openingTitle: found.openingTitle } : project
  }) }
}
export async function archiveRemote(id, archived) {
  return api(`${root}/${encodeURIComponent(id)}/archive`, {
    method: 'PUT',
    body: { archived: Boolean(archived) },
  })
}
export async function deleteRemote(id) {
  return api(`${root}/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}
export async function createRemote(p, text, signal) {
  const { project } = await api(root, {
    method: 'POST',
    body: { title: p.title || limitProjectTitle(text), titleSource: p.title ? 'user' : 'opening' },
    signal,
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
  return {
    kernel,
    turns: log.turns,
    title: log.projectTitle || log.prototypeTitle,
    openingTitle: openingTitleFromTurns(log.turns),
    ...(log.titleSource && { titleSource: log.titleSource }),
  }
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

export function conversationScope(kernel, actor) {
  return { session:kernel.session, actor, working:kernel.working ?? null,
    previewRequestId:kernel.preview?.request ?? null }
}
export function requestStatusPath(path, flight) {
  return `${path}/conversation?requestStatus=${encodeURIComponent(flight.requestId)}&scope=${encodeURIComponent(JSON.stringify(flight.requestScope))}`
}

export function finishSubmission(project, flight, turn, error) {
  if (project.inFlight?.requestId !== flight.requestId) return project
  const succeeded = turn?.requestId === flight.requestId && turn.status !== 'blocked' && !error
  const blockedCode = turn?.requestId === flight.requestId && turn.status === 'blocked'
    ? turn.result?.unimplemented?.code
    : null
  const blockedError = blockedCode && isGenerationFailure(blockedCode) ? blockedCode : null
  const draft = { ...project.drafts[flight.owner] }
  if (succeeded && flight.answers) delete draft.answers
  // Older tabs left the submitted text in the editor while waiting for a reply.
  if (succeeded && !flight.detached && draft.text === flight.text) delete draft.text
  if (!succeeded && !draft.text?.trim() && flight.text !== undefined) draft.text = flight.text
  return {
    ...project,
    inFlight: null,
    error: error ?? blockedError,
    requestNotice: succeeded && project.inFlight.stopRequested ? 'committed' : null,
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
export function isQuestionOptional(question) {
  return question?.optional === true || question?.required === false
}

export function answerBody(card, answers) {
  const entries = []
  for (const q of card.questions) {
    const text = answers[q.id]?.trim()
    if (isQuestionOptional(q) && !text) continue
    entries.push({ questionId: q.id, text })
  }
  return {
    ...(card.previewRequestId && { previewRequestId: card.previewRequestId }),
    ...(card.hash
      ? { intent: 'confirm-intake', intakeRequestId: card.requestId, intakeHash: card.hash }
      : {
          intent: 'confirm-feedback',
          feedbackRequestId: card.requestId,
          questionnaireHash: card.questionnaireHash,
        }),
    answers: entries,
  }
}

export function failedCardAnswers(card, failed, owner) {
  if (!card?.requestId || card.confirmedByRequestId || !Array.isArray(card.questions) ||
      !failed || failed.owner !== owner || failed.previewRequestId !== card.previewRequestId ||
      !Array.isArray(failed.answers) || !failed.answers.length || failed.answers.length > card.questions.length) return
  const sameCard = card.hash
    ? failed.intakeRequestId === card.requestId && failed.intakeHash === card.hash
    : card.questionnaireHash && failed.feedbackRequestId === card.requestId && failed.questionnaireHash === card.questionnaireHash
  if (!sameCard) return
  const indexById = new Map(card.questions.map((question, index) => [question.id, index]))
  const answered = new Set()
  let lastIndex = -1
  for (const answer of failed.answers) {
    const index = indexById.get(answer?.questionId)
    if (index === undefined || index <= lastIndex || typeof answer.text !== 'string' || !answer.text.trim()) return
    lastIndex = index
    answered.add(answer.questionId)
  }
  if (card.questions.some((question) => !isQuestionOptional(question) && !answered.has(question.id))) return
  return failed.answers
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

const generationFailures = new Set([
  'UNVERIFIED_CHANGE',
  'CONTRACT_INVALID',
  'BUSINESS_REGRESSION',
  'EXPECTATION_INVALID',
  'EXPECTATION_MISMATCH',
  'OUTPUT_TRUNCATED',
  'TURN_INVALID',
  'MODEL_RESPONSE_EMPTY',
  'GAPS',
])
export const isGenerationFailure = (code) => generationFailures.has(code)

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
    STALE_REFERENCE: ['引用已过期或目标不可用，请重新选择或移除引用。', 'The reference expired or its target is unavailable. Reselect or remove it.'],
    TARGET: [
      '这条记录已不可用，请重新选择。',
      'This record is no longer available. Select another one.',
    ],
    BUSY: ['上一轮仍在进行，请稍后重试。', 'A request is still running. Try again shortly.'],
    MODEL_NOT_CONFIGURED: [
      '请先在本机配置模型。',
      'Set up the local model first.',
    ],
    UNVERIFIED_CHANGE: [
      '独立核对未能确认这次改动符合预期。',
      'The independent check couldn’t confirm the change worked as expected.',
    ],
    CONTRACT_INVALID: [
      '生成的业务规则未通过检查。',
      'The generated business rules didn’t pass checks.',
    ],
    BUSINESS_REGRESSION: [
      '这次改稿影响了原有业务行为，未通过保持检查。',
      'The proposed change regressed existing behavior and didn’t pass preservation checks.',
    ],
    EXPECTATION_INVALID: [
      'AISEP 没能为独立检查生成可用的样例。',
      'AISEP couldn’t prepare valid examples for the independent check.',
    ],
    EXPECTATION_MISMATCH: [
      '独立检查发现业务结果与预期不一致。',
      'Independent checks found a mismatch between expected and observed results.',
    ],
    DELIVERY_NATIVE_EXPECTATIONS_UNRESOLVED: [
      '当前版本仍有未对齐的独立检查分歧，请先在对话中修正规则后再生成本机应用。',
      'This version still has unresolved independent check disagreements. Align the rules in chat before generating a local app.',
    ],
    DELIVERY_NATIVE_EXPECTATIONS_UNTRUSTED: [
      '独立检查基线尚未验证，无法生成本机应用。',
      'Independent check evidence is unverified; local app generation is blocked.',
    ],
    DELIVERY_NATIVE_EXPECTATION_DUPLICATED: [
      '独立检查样例与规则来源重合，请重新核验后再生成本机应用。',
      'Independent check scenarios overlap the rule source. Re-verify before generating a local app.',
    ],
    DELIVERY_NATIVE_EXTERN_UNAVAILABLE: [
      '本机应用暂不支持包含外部扩展函数的规则，请改用工程生成。',
      'Local app export does not support external functions; use engineering build instead.',
    ],
    OUTPUT_TRUNCATED: [
      '这次生成达到长度上限，没能返回完整结果。',
      'The generated response hit its length limit and was cut off.',
    ],
    TURN_INVALID: [
      '本轮生成的回复格式未通过校验。',
      'The generated turn response didn’t pass format checks.',
    ],
    MODEL_RESPONSE_EMPTY: [
      '模型没有返回有效内容，请稍后重试。',
      'The model returned an empty response. Try again shortly.',
    ],
    GAPS: [
      '部分要求暂未落实到本地业务规则中。',
      'Some requested requirements could not be implemented in the local rules yet.',
    ],
    VIEW_INTERRUPTED: ['原型页面生成中断。', 'Page generation stopped.'],
    UI_INVALID: ['原型页面未通过检查。', 'Page checks failed.'],
    STALE_VIEW: [
      '这次续画已失效。再次提交会重新检查规则。',
      'This page can no longer be resumed. Submitting again will recheck the rules.',
    ],
    MODEL_ERROR: ['模型请求中断。', 'The model request stopped.'],
    CANCELLED: ['已暂停等待。请刷新检查服务器的实际结果。', 'Stopped waiting. Reload to check the server outcome.'],
    REQUEST_STOPPED: ['已停止本轮处理，已发出的模型请求可能仍在完成。', 'This turn has stopped. A model request already sent may still finish.'],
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
