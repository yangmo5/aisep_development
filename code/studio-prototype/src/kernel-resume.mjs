import { currentCard } from './kernel-client.mjs'

const filled = (s) => typeof s === 'string' && !!s.trim()

export function sameReplies(input, submission) {
  return Array.isArray(input?.answers) && Array.isArray(submission?.answers) &&
    input.answers.length === submission.answers.length &&
    ['intakeRequestId', 'intakeHash', 'feedbackRequestId', 'questionnaireHash', 'previewRequestId'].every(
      (key) => input[key] === submission[key],
    ) && input.answers.every((a, i) =>
      a.questionId === submission.answers[i]?.questionId && a.text === submission.answers[i]?.text,
    )
}

// The server owns the checked candidate. Local drafts can neither authorize a
// retry nor identify the owner of someone else's unscoped feedback.
export function recoverView(kernel, turns, project, actor) {
  const input = kernel?.resumeInput
  if (kernel?.canResumeView !== true || !kernel.session || !filled(input?.text) ||
      !['VIEW_INTERRUPTED', 'UI_INVALID'].includes(kernel.viewError?.code) ||
      ['STALE_VIEW', 'STALE_REFERENCE', 'STALE_BASE', 'STALE_CARD'].includes(project.error) ||
      project.inFlight) return null
  const { current, working, preview } = kernel
  const previewRequestId = preview?.request
  if (previewRequestId !== input.previewRequestId || (preview && !filled(previewRequestId))) return null
  const { intent, text, reference, answers } = input
  const card = currentCard(turns, kernel)
  const last = turns.findLast((turn) => turn.status !== 'blocked')
  const body = { intent, text, ...(previewRequestId && { previewRequestId }) }
  if (card) {
    if (last.requestId !== card.requestId || last.text !== text || !filled(card.requestId) ||
        !Array.isArray(answers) || !answers.length || answers.length !== card.questions?.length ||
        new Set(card.questions.map((q) => q.id)).size !== answers.length ||
        card.questions.some((q, i) => !filled(q.id) || q.id !== answers[i]?.questionId || !filled(answers[i]?.text)))
      return null
    if (current) {
      if (intent !== 'confirm-feedback' || input.intakeRequestId || input.intakeHash ||
          input.feedbackRequestId !== card.requestId ||
          !filled(card.questionnaireHash) || input.questionnaireHash !== card.questionnaireHash ||
          (preview
            ? card.previewRequestId !== previewRequestId
            : card.revision !== current.number || !filled(working?.hash) || card.working?.hash !== working.hash ||
              working.revision !== current.number || card.working.revision !== working.revision))
        return null
      body.feedbackRequestId = card.requestId
      body.questionnaireHash = card.questionnaireHash
    } else {
      if (intent !== 'confirm-intake' || input.feedbackRequestId || input.questionnaireHash ||
          input.intakeRequestId !== card.requestId ||
          !filled(card.hash) || input.intakeHash !== card.hash) return null
      body.intakeRequestId = card.requestId
      body.intakeHash = card.hash
    }
    body.answers = answers.map(({ questionId, text }) => ({ questionId, text }))
    if (Boolean(last.reference) !== Boolean(reference)) return null
    if (reference && ['actor', 'binding', 'revision', 'entity', 'id'].some(
      (key) => last.reference[key] !== reference[key],
    )) return null
  } else if (intent !== 'requirements' || answers || input.intakeRequestId || input.feedbackRequestId ||
      input.intakeHash || input.questionnaireHash) {
    return null
  }
  if (current && (!actor || !kernel.actors?.some((a) => a.id === actor))) return null
  if (reference) {
    const { session, binding, revision, entity, id, quote } = reference
    if (!current || reference.actor !== actor || session !== kernel.session ||
        revision !== (preview?.number ?? current.number) || !filled(binding) || !filled(entity) || id == null || !filled(quote))
      return null
    body.reference = { actor, session, binding, revision, entity, id, quote }
  } else if (current) {
    const { failed } = project
    if (failed?.owner !== actor || failed.binding || failed.previewRequestId !== previewRequestId ||
        (card ? !sameReplies(body, failed) : failed.text !== text || failed.answers)) return null
  }
  return body
}

export function questionState(card, stored, resume) {
  const hash = card.hash ?? card.questionnaireHash
  if (stored?.id === card.requestId && stored.hash === hash && card.questions[stored.index])
    return stored
  const state = { id: card.requestId, hash, index: 0, values: {}, custom: {} }
  if (resume?.answers) {
    state.index = card.questions.length - 1
    card.questions.forEach((q, i) => {
      const answer = resume.answers[i].text
      const matches = q.options.filter((o) => o.text === answer)
      state.values[q.id] = matches.length === 1 ? matches[0].id : 'custom'
      if (matches.length !== 1) state.custom[q.id] = answer
    })
  }
  return state
}

export function answerValues(card, { values, custom }) {
  return Object.fromEntries(card.questions.map(({ id, options }) => [
    id, values[id] === 'custom' ? custom[id] : options.find((o) => o.id === values[id])?.text,
  ]))
}

export function viewFailure(error, t) {
  if (error?.code !== 'UI_INVALID') return t('页面生成中断。', 'Page generation stopped.')
  const attempts = Number.isSafeInteger(error.attempts) && error.attempts > 0 ? error.attempts : 0
  const reason = {
    UI_RECORD_QUERY: t('页面未能正确读取记录。', 'The page could not read records correctly.'),
    UI_RECORD_BINDING: t('页面未能正确关联记录。', 'The page could not link records correctly.'),
    OUTPUT_TRUNCATED: t('生成的页面内容不完整。', 'The generated page was incomplete.'),
  }
  const status = attempts
    ? t(`页面生成 ${attempts} 次仍未通过检查。`, `Page checks failed after ${attempts} ${attempts === 1 ? 'attempt' : 'attempts'}.`)
    : t('页面未通过检查。', 'Page checks failed.')
  return Object.hasOwn(reason, error.cause) ? status + t('', ' ') + reason[error.cause] : status
}
