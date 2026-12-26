import { constraintCondition, ruleRows } from '../../agent-v1/ui/studio/kernel-understanding.js'
import { term, label } from '../../agent-v1/ui/shared/kernel-vocabulary.js'
import { independentStatus } from '../../agent-v1/ui/shared/independent-status.js'

import { turnDuration, workTime } from '../../agent-v1/ui/shared/conversation-content.js'
import { blockedChange, currentCard } from './kernel-client.mjs'
import { recoverView, viewFailure } from './kernel-resume.mjs'
import { accessScopeOf, recordedLabel } from './kernel-access-scope.mjs'
import { authorReadEvidence, roundImpact } from './kernel-impact.mjs'
import { resolveVisualModel } from './kernel-visual-model.mjs'

const stages = {
  received: ['收到需求', 'Received'],
  productDraft: ['自由起草产品方案', 'Draft product ideas'],
  productReview: ['复核设计建议', 'Review design'],
  intake: ['分析需求', 'Intake'],
  feedback: ['分析改动', 'Review change'],
  advice: ['核对建议', 'Check guidance'],
  clarify: ['澄清', 'Clarification'],
  draft: ['起草规则', 'Draft rules'],
  reviseRules: ['修正规则', 'Revise rules'],
  independent: ['独立预期', 'Independent checks'],
  reviseChecks: ['修正检查', 'Revise checks'],
  resumeView: ['沿用已检查的规则', 'Reuse checked rules'],
  drawing: ['生成界面', 'Create UI'],
  reviseView: ['修正界面', 'Revise UI'],
  inspectView: ['运行界面检查', 'Run UI checks'],
  install: ['准备试用', 'Prepare trial'],
  preview: ['准备预览', 'Prepare preview'],
}
const num = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : undefined)
const list = (v) => (Array.isArray(v) ? v : [])
const publicKeys = [
  'version',
  'roles',
  'entities',
  'commands',
  'queries',
  'sources',
  'invariants',
  'scenarios',
  'gaps',
]
const privateKey =
  /^(?:session(?:id)?|api[_-]?key|access[_-]?token|authorization|password|cookie|headers|secret|env|config|token|baseURL)$/i
function scrubber(session) {
  return (value) => {
    if (typeof value !== 'string') return ''
    const text = typeof session === 'string' && session ? value.replaceAll(session, '…') : value
    return text.replace(
      /\b(?:authorization\s*[:=]\s*)?bearer\s+[^\s,;]+|\bsk-[\w-]{8,}|\b(?:api[_-]?key|access[_-]?token|session(?:id)?|password|secret|cookie)["']?\s*[:=]\s*["']?[^\s"',;]+/gi,
      '…',
    )
  }
}
// Serialize only the selected public contract. Nothing from the surrounding
// transport, selection, generated HTML, model client or trial rows is included.
function publicContract(contract, clean) {
  const source = Object.fromEntries(
    publicKeys.filter((k) => Object.hasOwn(contract, k)).map((k) => [k, contract[k]]),
  )
  return JSON.parse(
    JSON.stringify(source, (key, value) =>
      privateKey.test(key) ? '…' : typeof value === 'string' ? clean(value) : value,
    ),
  )
}
export function workStageName(key, t) {
  return Object.hasOwn(stages, key) ? t(...stages[key]) : key
}

function timeline(steps, t) {
  return list(steps)
    .filter((s) => Object.hasOwn(stages, s?.key))
    .map((s) => {
      // These events can overlap. The next event does not close this one.
      const at = new Date(typeof s.at === 'string' ? s.at : NaN)
      const valid = Number.isFinite(at.getTime())
      return {
        key: s.key,
        name: workStageName(s.key, t),
        ...(['low', 'high'].includes(s.reasoningEffort) && { effort: s.reasoningEffort }),
        at: valid ? at.toISOString() : null,
        time: valid ? at.toLocaleTimeString('en-GB', { hour12: false }) : null,
      }
    })
}
function activityOf(turn, t) {
  const work = turn.result?.trialWork
  const usage =
    work && num(work.calls) != null
      ? {
          mode: ['live', 'simulated'].includes(work.mode) ? work.mode : null,
          calls: work.calls,
          retries: num(work.retries),
          tokens: num(work.knownTokens),
          unknown: num(work.unknown),
        }
      : null
  const elapsed = turnDuration(turn)
  return {
    usage,
    steps: timeline(turn.workSteps, t),
    duration: elapsed == null ? null : workTime(elapsed, t('zh-CN', 'en-US')),
  }
}
const cardOf = (turn) => turn?.result?.intake ?? turn?.result?.clarification
const ownerId = (turn) => turn?.intakeRequestId ?? turn?.feedbackRequestId
const snapshotAppearance = (state, spec) => state === 'appearance' || spec?.presentationOnly === true

// A round pairs one submitted answer set with its own question card. A rejected
// answer and a later correction stay separate, even on the same card.
function roundsOf(kernel, turns, pending, processing, interrupted) {
  const versions = [...list(kernel?.history), kernel?.current].filter(Boolean)
  const owners = new Map()
  const submitted = new Set()
  const byId = new Map(turns.map((item) => [item.requestId, item]))
  for (const turn of turns) {
    if (!list(turn.answers).length) continue
    const parent = ownerId(turn)
      ? byId.get(ownerId(turn))
      : turn.requestId && turns.find((r) => cardOf(r)?.confirmedByRequestId === turn.requestId)
    if (parent && cardOf(parent)) {
      owners.set(turn, parent)
      submitted.add(parent)
    }
  }
  const results = new Map()
  for (const spec of versions) {
    const state = spec === kernel.current ? 'current' : 'history'
    const request = spec.request ?? (spec.number === 1 && turns.find((r) => r.initial)?.requestId)
    if (request) results.set(request, { state, spec })
    for (const id of list(spec.appearances)) results.set(id, { state: 'appearance', spec })
  }
  if (kernel?.preview?.request)
    results.set(kernel.preview.request, { state: 'preview', spec: kernel.preview })
  const previewTurn = byId.get(kernel?.preview?.request)
  const previewSteps = new Set(list(previewTurn?.result?.preview?.steps))
  const rounds = []
  for (const turn of turns) {
    const answerOnly = turn.status === 'answered' && typeof turn.result?.message === 'string' &&
      !!turn.result.message.trim()
    if (submitted.has(turn) || (turn.status === 'answered' && !answerOnly)) continue
    const result = results.get(turn.requestId)
    const card = cardOf(turn)
    if (
      !result &&
      !card &&
      !answerOnly && !['blocked', 'note', 'prototype'].includes(turn.status) &&
      !turn.answers
    )
      continue
    const state =
      result?.state ??
      (card && card === pending && interrupted
        ? 'interrupted'
        : turn.status === 'blocked'
          ? 'blocked'
          : card && card === pending
            ? processing
              ? 'processing'
              : 'pending'
            : answerOnly ? 'answer'
              : turn.status === 'note'
                ? previewSteps.has(turn.requestId) ? 'replaced' : 'inactive'
                : 'unlinked')
    const owner = owners.get(turn) ?? (!ownerId(turn) && !turn.answers ? turn : null)
    rounds.push({ turn, owner, state, spec: result?.spec })
  }
  // Legacy snapshots can lack request ids. Never attach the most recent text by proximity.
  const missing = versions.filter(
    (v) => !rounds.some((r) => r.spec === v && r.state !== 'appearance'),
  )
  rounds.unshift(
    ...missing.map((spec) => ({ spec, state: spec === kernel.current ? 'current' : 'history' })),
  )
  if (kernel?.preview && !rounds.some((r) => r.spec === kernel.preview))
    rounds.push({ state: 'preview', spec: kernel.preview })
  return rounds
}
function questionsOf({ owner, turn }, clean) {
  const questions = list(cardOf(owner)?.questions),
    answers = list(turn?.answers)
  const linked = new Set()
  const exactAnswers = new Map()
  const items = questions.map((question, indexOfQuestion) => {
    const options = list(question.options),
      recommendation = question.recommendation
    const matching = question.id == null || question.id === ''
      ? [] : answers.filter((a) => a.questionId === question.id)
    const answer =
      matching.length === 1 && questions.filter((q) => q.id === question.id).length === 1
        ? matching[0]
        : null
    if (answer) linked.add(answer)
    const choices = options.map((o) => o.text ?? o.label)
    const sameAnswerAs = exactAnswers.get(answer?.text)
    if (answer?.text && sameAnswerAs === undefined) exactAnswers.set(answer.text, indexOfQuestion + 1)
    const index = choices.findIndex((s) => s && s === answer?.text)
    const recommended =
      recommendation?.optionId && options.findIndex((o) => o.id === recommendation.optionId) + 1
    return {
      text: clean(question.text),
      answer: clean(answer?.text),
      ...(sameAnswerAs != null && { sameAnswerAs }),
      options: choices.map(clean),
      // Studio stores the submitted text, not whether the person clicked or typed it.
      match:
        answer &&
        choices.length &&
        choices.every(Boolean) &&
        choices.indexOf(answer.text) === choices.lastIndexOf(answer.text)
          ? index + 1
          : null,
      practice: recommendation?.kind === 'practice',
      reference:
        recommended && recommendation.kind === 'practice' &&
        /^knowledge\.practice\.[a-z][a-z0-9-]*$/.test(recommendation.practice?.id) &&
        /^\d+\.\d+\.\d+$/.test(recommendation.practice.version)
          ? clean(recommendation.practice.id.slice('knowledge.practice.'.length) + ' · ' + recommendation.practice.version)
          : '',
      recommended: recommended || null,
      reason: recommended ? clean(recommendation.reason) : '',
    }
  })
  for (const answer of answers)
    if (!linked.has(answer)) items.push({ text: '', answer: clean(answer.text), options: [] })
  return items
}
function originOf({ owner, turn }, questions, clean, t) {
  if (!turn) return null
  return {
    text: clean(owner?.text),
    answers: questions.filter((q) => q.answer).map((q) => ({ question: q.text, answer: q.answer })),
    clarification: owner && turn !== owner ? activityOf(owner, t) : null,
    ...activityOf(turn, t),
  }
}
function outcome(result, t, clean) {
  if (Array.isArray(result?.rows)) {
    const count = result.rows.length
    return t(`${count} 条记录`, `${count} ${count === 1 ? 'row' : 'rows'}`)
  }
  if (result?.code) return clean(result.code)
  if (result?.status === 'ok') return t('成功', 'Success')
  return t('未记录摘要', 'No summary')
}
function scopeEvidence(scope, { spec, previous, questions = [], request }, clean, t) {
  const zh = t(true, false)
  const { code, direction, disagreement, query, scenario, step, creator, actor } = scope
  const identity = (value) => {
    const id = clean(typeof value === 'string' ? value : value?.id).trim()
    const roles = list(value?.roles)
      .map((role) => clean(recordedLabel(spec?.labels, 'roles', role, zh) || role))
      .filter(Boolean)
    return id && (roles.length ? `${id} (${roles.join(', ')})` : id)
  }
  const creators = list(scope.creators).map((item) => ({
    id: item.id,
    label: identity(item.creator),
  }))
  const { expected, actual, id, sources } = disagreement ?? {}
  const rowIds = new Set([...list(expected?.rows), ...list(actual?.rows)]
    .map((row) => row?._id)
    .filter((key) => Number.isSafeInteger(key) && key > 0))
  const inherited = new Set(list(previous?.contract?.sources).map((item) => item.text))
  const citedQuestions = questions.filter((q) =>
    q.text && q.answer && q.answer !== request && !inherited.has(q.answer) &&
    list(sources).includes(q.answer) && questions.filter((item) => item.answer === q.answer).length === 1,
  )
  return {
    code, direction,
    query: clean(query),
    name: clean(recordedLabel(spec?.labels, 'queries', query, zh)),
    scenario: clean(scenario),
    step: num(step),
    record: num(id) || (rowIds.size === 1 ? rowIds.values().next().value : undefined),
    creator: identity(creator) || (creators.length === 1 ? creators[0].label : ''),
    creators,
    reader: identity(actor),
    expected: expected ? outcome(expected, t, clean) : '',
    actual: actual ? outcome(actual, t, clean) : '',
    quotes: list(sources).map(clean).filter(Boolean),
    questions: citedQuestions.map((q) => q.text),
  }
}
function checksFor(check, clean, t, context = {}) {
  const { count, unresolved, reasonsDiffer, passed, differences } = independentStatus(check)
  const scope = accessScopeOf(check)
  const scopeIssue = scope?.disagreement
  const otherIssues = list(check?.disagreements).filter((item) =>
    !scopeIssue || !(item === scopeIssue || (
      scope.query && scope.scenario && num(scope.step) != null &&
      item.query === scope.query && item.scenario === scope.scenario && item.step === scope.step
    )),
  )
  const zh = t(true, false)
  const issues = [...otherIssues, ...list(differences)].map((item) => {
    const group = item.query ? 'queries' : item.command ? 'commands' : undefined
    const id = clean(item.command ?? item.query)
    const roles = list(item.actor?.roles).map((role) =>
      clean(recordedLabel(context.spec?.labels, 'roles', role, zh) || label(role, zh)),
    ).filter(Boolean)
    const authorRead = authorReadEvidence(check, item, context, clean, t)
    return {
      scenario: clean(item.scenario),
      step: num(item.step),
      operation: id || clean(item.actual?.ruleId),
      group, id,
      action: group && clean(recordedLabel(context.spec?.labels, group, id, zh) || label(id, zh)),
      role: roles.join(t('、', ', ')),
      expected: outcome(item.expected, t, clean),
      actual: outcome(item.actual, t, clean),
      quotes: list(item.sources).map(clean).filter(Boolean),
      ...(authorRead && { authorRead }),
      unchanged: item.unchanged === true,
      order: item.kind === 'order',
      contentMismatch:
        item.kind !== 'order' &&
        Array.isArray(item.expected?.rows) &&
        item.expected.rows.length === item.actual?.rows?.length &&
        item.expected.rows.length > 0,
    }
  })
  return { count, unresolved, reasonsDiffer, passed: passed && !scope, issues,
    ...(scope && { accessScope: scopeEvidence(scope, context, clean, t) }) }
}
function actionFacts(entry) {
  if (!entry || !['success', 'visible', 'empty', 'denied'].some((k) => num(entry[k]) > 0)) return
  return {
    success: num(entry.success),
    visible: num(entry.visible),
    empty: num(entry.empty),
    denied: num(entry.denied),
    unchanged: num(entry.unchanged),
    different: entry.separateReaders === true,
    transition: entry.transition === true,
    control: entry.control === true,
  }
}
export function onlyRejections(a) {
  return !!a?.denied && !a.success && !a.empty && !a.visible
}
function pageResult(turn) {
  const attempts = num(turn?.result?.stageSummary?.uiAttempts)
  if (attempts != null) return attempts === 0 ? 'reuse' : attempts === 1 ? 'generated' : 'revised'
  const stages = list(turn?.workSteps).map((s) => s.key)
  if (!stages.includes('inspectView') || !['note', 'prototype'].includes(turn?.status))
    return 'unknown'
  if (stages.includes('reviseView')) return 'revised'
  if (stages.includes('drawing')) return 'generated'
  return 'checked'
}
function correctionFor(turn, spec, clean, zh, t) {
  const summary = turn?.result?.stageSummary?.alignment
  if (
    !spec?.contract ||
    !summary ||
    num(summary.passed) == null ||
    !num(summary.total) ||
    summary.passed > summary.total
  )
    return null
  const name = (group, id) => clean(term(spec.labels, group, id, zh, label(id, zh)))
  const action = ({ group, id }) => {
    if (
      ['commands', 'queries', 'invariants'].includes(group) &&
      list(spec?.contract?.[group]).some((op) => op.id === id)
    )
      return name(group, id)
  }
  const measured = (value) => {
    if (num(value?.rows) != null) return t(`${value.rows} 条`, `${value.rows} rows`)
    if (value?.ok === true) return t('成功', 'success')
    if (/^[A-Z_]{2,32}$/.test(value?.code)) return clean(value.code)
  }
  const disputed = list(summary.disputed).flatMap((item) => {
    const title = action(item)
    if (!title) return []
    const role = spec.contract.roles.includes(item.role) ? name('roles', item.role) : ''
    const expected = measured(item.expected),
      actual = measured(item.actual)
    const statement =
      expected &&
      actual &&
      t(`预期 ${expected}，实测 ${actual}`, `Expected ${expected}, observed ${actual}`)
    const difference =
      item.mismatch === 'content'
        ? t('记录或字段不同', 'Different content')
        : item.mismatch === 'order'
          ? t('排序不同', 'Different order')
          : ''
    return [[role, title, statement, difference].filter(Boolean).join(' · ')]
  })
  return {
    count: `${summary.passed}/${summary.total}`,
    disputed: [...new Set(disputed)],
    changed: list(summary.changed).map(action).filter(Boolean),
  }
}
const choiceDispositions = new Set(['asked', 'given', 'design', 'outside', 'deferred', 'unresolved'])
// Only the original draft contains reviewer notes. Keep ordinary punctuation,
// addresses, user requests and the host's verified quotations intact.
const draftNote = /^\s*(?:[-*+]\s+)?[?？@＠]\s+(?=\S)/u
function withoutDraftNotes(text) {
  return text.split(/\r?\n/u).filter((line) => !draftNote.test(line)).join('\n').trim()
}

function questionStatus(question, state, recorded) {
  if (!question?.text) return 'unlinked'
  if (recorded && question.answer.trim()) return 'answered'
  if (state === 'pending') return 'pending'
  if (question.answer && (state === 'processing' || state === 'interrupted')) return state
  return 'asked'
}

// Use only the public fields from this card and its exact submission. The
// submission can add evidence without repeating the content of the card.
function requestEvidence({ turn, owner, state }, questions, clean, recorded) {
  const results = owner && owner !== turn ? [owner.result, turn?.result] : [turn?.result]
  const tidy = (value) => clean(value)
    .split(/\r?\n/u)
    .map((line) => line.replace(draftNote, ''))
    .join('\n').trim()
  const strings = (values) => [...new Set(values.map(tidy).filter(Boolean))]
  const understandingItems = (key) => results.flatMap((result) => list(result?.understanding?.[key]))
  const reviews = results.map((result) => result?.visualReview).filter(Boolean)

  const choices = new Map()
  for (const item of understandingItems('choices')) {
    const text = tidy(item?.text)
    if (!text) continue
    const number = num(item.question)
    const key = JSON.stringify([text, number])
    const previous = choices.get(key)
    const disposition = choiceDispositions.has(item.disposition)
      ? item.disposition
      : previous?.disposition
    const prior = previous?.disposition === disposition ? previous : null
    const supplied = clean(item.quote)
    const quote = supplied.trim() ? supplied : prior?.quote
    const status = disposition === 'asked' ? questionStatus(questions[number - 1], state, recorded) : undefined
    choices.set(key, {
      text,
      disposition,
      reason: tidy(item.reason) || prior?.reason || '',
      ...(disposition === 'given' && quote && { quote }),
      question: status && status !== 'unlinked' ? number : undefined,
      status,
    })
  }
  const understanding = {
    facts: strings(understandingItems('facts')),
    inferences: strings(understandingItems('inferences')),
    suggestions: strings(understandingItems('suggestions')),
    concepts: strings(understandingItems('concepts')),
    choices: [...choices.values()],
  }
  const evidence = new Set([
    tidy(owner?.text), ...understanding.facts, ...understanding.inferences,
    ...understanding.choices.flatMap(({ text, reason, quote }) => [text, reason, quote]),
  ])
  understanding.suggestions = understanding.suggestions.filter((idea) => !evidence.has(idea))

  const knowledge = new Map()
  for (const item of results.flatMap((result) => list(result?.knowledge))) {
    const id = tidy(item?.id)
    const title = tidy(item?.title)
    if (!id && !title) continue
    const version = tidy(item.version)
    const purpose = ['check', 'recommend'].includes(item.purpose) ? item.purpose : ''
    const key = JSON.stringify([id, version, purpose, id ? '' : title])
    const previous = knowledge.get(key)
    const status = ['provided', 'excluded'].includes(item.status) ? item.status : previous?.status
    knowledge.set(key, {
      id,
      title: title || previous?.title || '',
      version,
      purpose,
      status,
      reason: tidy(item.reason) || (previous?.status === status ? previous?.reason : ''),
    })
  }

  const sizes = new Map()
  for (const item of reviews.flatMap((review) => list(review.sizes))) {
    const width = num(item?.width)
    const height = num(item?.height)
    if (!width || !height) continue
    const issues = Array.isArray(item.issues) ? strings(item.issues) : null
    sizes.set(`${width}x${height}`, {
      width,
      height,
      issues: item.issues?.length && !issues?.length ? null : issues,
    })
  }
  const guidance = Object.fromEntries(
    ['focus', 'action', 'feedback', 'mood'].map((key) => [
      key,
      reviews.map((review) => tidy(review[key])).findLast(Boolean) ?? '',
    ]),
  )
  const practices = strings(reviews.flatMap((review) => list(review.practices)))
  const limitations = strings(reviews.flatMap((review) => list(review.limitations)))
  return {
    understanding: Object.values(understanding).some((items) => items.length) ? understanding : null,
    knowledge: [...knowledge.values()],
    visualReview:
      Object.values(guidance).some(Boolean) || practices.length || sizes.size || limitations.length
        ? { ...guidance, practices, sizes: [...sizes.values()], limitations }
        : null,
  }
}

function journeyOf(entry, questions, clean, zh, t, recorded, previous) {
  const { turn, owner, spec, state } = entry
  const steps = list(turn?.workSteps).map((s) => s.key)
  const appearance = snapshotAppearance(state, spec)
  const stepPresentationOnly = turn?.result?.presentationOnly === true
  const check = appearance ? null : (spec?.verification ?? turn?.result?.verification)
  const comparison = check && checksFor(check, clean, t, { spec, questions, previous, request: owner?.text })
  // Legacy drafts belong to the original request. Structured evidence can also
  // come from the linked answer, including measurements made after generation.
  const design = appearance ? null : owner?.result
  return {
    ...requestEvidence(entry, questions, clean, recorded),
    state,
    questions,
    appearance,
    stepPresentationOnly,
    start: {
      unreachable: list(spec?.startEvidence?.unreachable).map((id) =>
        clean(term(spec.labels, 'entities', id, zh, label(id, zh))),
      ),
      seeded: num(spec?.startEvidence?.seeded),
      emptyWrites: num(spec?.startEvidence?.emptyWrites),
    },
    productDraft: clean(design?.productDraft).trim(),
    brief: withoutDraftNotes(clean(design?.brief)),
    removed: list(design?.removed).map((item) => withoutDraftNotes(clean(item))).filter(Boolean),
    hasCard: !!cardOf(owner),
    answered: !!list(turn?.answers).length,
    impacts: [],
    goal: appearance ? '' : withoutDraftNotes(clean(spec?.design?.goal)),
    resumed: turn?.result?.resumedView === true || steps.includes('resumeView'),
    recordedPreview: !!turn?.result?.preview || stepPresentationOnly,
    failures: list(turn?.result?.viewFailures)
      .filter((item) => ['UI_INVALID', 'VIEW_INTERRUPTED'].includes(item?.error?.code))
      .map(({ error }) => viewFailure(error, t)),
    check: comparison,
    correction: correctionFor(turn, spec, clean, zh, t),
    revisionRejected: !!(check?.revisionError || comparison?.accessScope),
    revisedRules: steps.includes('reviseRules'),
    revisedChecks: steps.includes('reviseChecks'),
    page: pageResult(turn),
    gaps: [...new Set([
      ...list(turn?.result?.unimplemented?.quotes),
      ...(!appearance ? list(spec?.contract?.gaps).map((gap) => gap.text) : []),
    ].map(clean).filter(Boolean))],
    unlocated: num(turn?.result?.unimplemented?.unlocated),
  }
}

// Use literal, unique, whole source citations. A matching word, repeated reply or
// a source inherited from an earlier version does not explain a specific answer.
function evidenceFor(actions, row) {
  return actionFacts(
    list(actions).find((a) => a.id === row.id && a.role === row.role && a.group === row.group),
  )
}
function impactOf(spec, previous, projections, prior, entry, journey, clean, t) {
  if (journey.appearance) return []
  const oldSources = new Set(list(previous?.contract?.sources).map((s) => s.text))
  const answers = list(entry.turn?.answers)
  const quotes = new Map(list(spec.contract.sources).map((s) => [s.id, s.text]))
  const together = answers.map((a) => a.text).join('\n')
  const combined = (row) =>
    answers.length > 1 &&
    !oldSources.has(together) &&
    together !== entry.owner?.text &&
    list(row.sources).some((id) => quotes.get(id) === together)
  const matches = (row) =>
    journey.questions.flatMap((q, i) => {
      const answer = answers.find((a) => clean(a.text) === q.answer)?.text
      if (
        !answer ||
        !q.text ||
        answer !== q.answer ||
        oldSources.has(answer) ||
        answer === entry.owner?.text ||
        answers.filter((a) => a.text === answer).length !== 1 ||
        !list(row.sources).some((id) => quotes.get(id) === answer)
      )
        return []
      return [i + 1]
    })
  const same = (a, b) => a.role === b.role && a.group === b.group && a.id === b.id
  const effects = []
  for (const row of projections) {
    const before = prior.find((r) => same(r, row))
    if (previous && before && !row.changed) continue
    let summary = row.changeSummary
    if (
      summary &&
      row.group === 'queries' &&
      row.briefCondition === t('全部记录', 'All records') &&
      !summary.includes(row.briefCondition)
    ) {
      summary += ` · ${row.briefCondition}`
    }
    if (!summary && before && before.condition !== row.condition)
      summary = `${before.condition} → ${row.condition}`
    if (!summary && before && before.result !== row.result)
      summary = `${before.result} → ${row.result}`
    if (!summary)
      summary = [
        row.briefCondition || row.condition,
        row.transition || row.briefResult || row.result,
      ]
        .filter(Boolean)
        .join(' → ')
    effects.push({
      group: row.group,
      id: row.id,
      role: clean(row.roleName),
      action: clean(row.action),
      summary: clean(summary),
      evidence: evidenceFor(spec.verification?.actions, row),
      known: Array.isArray(spec.verification?.actions),
      condition: clean(row.condition),
      result: clean(row.result),
      answers: matches(row),
      combined: combined(row),
      kind: !previous ? 'rule' : before ? 'changed' : 'added',
    })
  }
  for (const old of prior)
    if (!projections.some((r) => same(old, r))) {
      effects.push({
        role: clean(old.roleName),
        action: clean(old.action),
        summary: t('本版不再提供此操作', 'No longer available to this role'),
        answers: [],
        kind: 'removed',
      })
    }
  // A shared limit can be the only change. Its cited text is evidence, not a
  // paraphrase of an arbitrary expression. Keep the exact expression in Schema.
  const limits =
    !previous && spec.number === 1
      ? list(spec.contract.invariants).map((rule) => ({ id: rule.id, kind: 'rule' }))
      : list(spec.changes).filter((c) => c.group === 'invariants')
  for (const edit of limits) {
    const removed = edit.kind === 'removed'
    const contract = removed ? previous?.contract : spec.contract
    const rule = list(contract?.invariants).find((item) => item.id === edit.id)
    if (!rule) continue
    const citations = list(contract.sources).filter((s) => list(rule.sources).includes(s.id))
    const quote = clean((citations.find((s) => !oldSources.has(s.text)) ?? citations.at(-1))?.text)
    effects.push({
      shared: true,
      group: 'invariants',
      id: rule.id,
      role: t('整体限制', 'Shared limit'),
      action: clean(rule.id),
      kind: edit.kind,
      summary:
        edit.kind === 'rule'
          ? clean(constraintCondition(rule, spec, t(true, false)))
          : quote
            ? t(`规则引用「${quote}」`, `Cites “${quote}”`)
            : t('见下方整体约束', 'See shared constraints below'),
      answers: removed ? [] : matches(rule),
      combined: !removed && combined(rule),
    })
  }
  return effects.sort((a, b) => Number(!!b.answers.length) - Number(!!a.answers.length))
}
export function inspectKernel(
  { kernel, turns = [], steps, actor, submitting, flight, resume = recoverView(kernel, turns, {}, actor),
    round: choice, requestId },
  t,
) {
  const current = kernel?.current
  const clean = scrubber(kernel?.session),
    zh = t(true, false)
  const all = list(turns),
    events = timeline(steps, t)
  const openQuestion = all.findLast((turn) => turn.status !== 'blocked')
  const pending = cardOf(openQuestion) && currentCard(all, kernel),
    processing = !!submitting || !!events.length
  const interrupted = !processing && (!!resume || (!!pending && kernel?.canResumeView === true && !kernel.resumeInput))
  const records = roundsOf(kernel, all, pending, processing, interrupted)
  // Failed page generation never publishes an answer turn or a new version.
  // Show the original submitted text, even while the user edits a new draft.
  if (interrupted && resume) {
    if (pending && records.at(-1)?.turn === openQuestion) records.pop()
    records.push({ turn: resume, owner: pending ? openQuestion : resume, state: 'interrupted' })
  }
  // A running submission has not been published in the conversation. Link only its
  // frozen answer set to the open card it actually belongs to. Keep older attempts.
  if (processing && flight?.requestId && !all.some((turn) => turn.requestId === flight.requestId)) {
    const owner = openQuestion
    if (
      pending &&
      ownerId(flight) === pending.requestId &&
      ownerId(flight) &&
      list(flight.answers).length === pending.questions.length &&
      pending.questions.every((q, i) => q.id === flight.answers[i]?.questionId)
    ) {
      if (records.at(-1)?.turn === owner) records.pop()
      records.push({ turn: flight, owner, state: 'processing' })
    } else if (flight.text && !flight.answers) {
      records.push({ turn: flight, owner: flight, state: 'processing' })
    }
  }
  const rounds = records.map(({ state, spec, owner, turn }) => {
    const requestId = turn?.requestId ?? spec?.request
    const version = num(spec?.number)
    const revisionKey = requestId ?? (state === 'preview' ? 'preview' : version != null ? `version-${version}` : undefined)
    return { state, requestId, revisionKey, version, cardRequestId: cardOf(owner) && owner.requestId,
      appearance: snapshotAppearance(state, spec), questions: list(cardOf(owner)?.questions).length }
  })
  const exact = requestId ? rounds.findIndex((item) => item.requestId === requestId) : -1
  const revision = requestId && exact < 0 ? rounds.findIndex((item) => item.revisionKey === requestId) : exact
  const linked = requestId && revision < 0 ? rounds.findLastIndex((item) => item.cardRequestId === requestId) : revision
  const round = linked >= 0 ? linked : num(choice) != null && records[choice] ? choice : records.length - 1
  const entry = records[round]
  const latest = round === records.length - 1
  const active = latest ? events : []
  const blocked = blockedChange(kernel, all) || all.at(-1)?.status === 'blocked'
  const waiting = !processing && !!pending && !interrupted
  const base = {
    active,
    stage: active.at(-1)?.key,
    blocked: latest && blocked,
    waiting: latest && waiting,
    rounds,
    round,
    missingRequest: !!requestId && linked < 0,
    workingVersion: num(current?.number),
    interrupted: latest && interrupted,
    failure: latest && interrupted && resume ? viewFailure(kernel.viewError, t) : '',
  }
  if (!entry) return base
  const { spec, state } = entry
  const previous = state === 'preview' ? current : spec && list(kernel.history).find((s) => s.number === spec.number - 1)
  const questions = questionsOf(entry, clean)
  const journey = journeyOf(entry, questions, clean, zh, t, all.includes(entry.turn), previous)
  const origin = originOf(entry, questions, clean, t)
  Object.assign(base, { journey, origin })
  base.requestId = rounds[round].requestId
  base.revisionKey = rounds[round].revisionKey
  base.livePage = !!base.requestId && !!spec && spec === (kernel?.preview ?? current) &&
    base.requestId === (kernel.preview?.request ?? list(spec.appearances).at(-1) ?? spec.request)
  if (!spec?.contract) return base
  // A submitted reference belongs to this request. Its metadata identifies the
  // row, but says nothing about how other identities can read it in this version.
  const reference = entry.turn?.reference
  if (!base.missingRequest && !journey.appearance && !journey.stepPresentationOnly && all.includes(entry.turn) &&
    typeof reference?.entity === 'string' && reference.entity && Number.isSafeInteger(reference.id) && reference.id > 0) {
    base.referencedRecordId = reference.id
  }
  const preview = state === 'preview' ? spec : null
  const contract = publicContract(spec.contract, clean)
  const identity =
    spec === (kernel.preview ?? current) ? list(kernel.actors).find((a) => a.id === actor) : null
  const name = (group, id) => clean(term(spec.labels, group, id, zh, label(id, zh)))
  const sources = new Map(list(contract.sources).map((s) => [s.id, s.text]))
  const entities = contract.entities.map((e) => ({
    id: e.id,
    name: name('entities', e.id),
    fields: e.fields.map((field) => ({
      id: field.id,
      type: field.type,
      required: field.required === true,
      values: field.values,
      name: clean(term(spec.labels, 'fields', `${e.id}.${field.id}`, zh, label(field.id, zh))),
    })),
  }))
  const constraints = list(contract.invariants).map((rule) => ({
    id: rule.id,
    expression: JSON.stringify(rule.check),
    quotes: list(rule.sources)
      .map((key) => sources.get(key))
      .filter(Boolean),
  }))
  const actions = spec.verification?.actions
  const projections = ruleRows({ ...spec, contract }, zh, previous)
  const prior = previous?.contract ? ruleRows(previous, zh) : []
  journey.impacts = impactOf(spec, previous, projections, prior, entry, journey, clean, t)
  const card = list(cardOf(entry.owner)?.questions)
  const replies = list(entry.turn?.answers)
  const answerSources = replies.filter(({ questionId }) => questionId &&
    card.filter((q) => q.id === questionId).length === 1 && replies.filter((a) => a.questionId === questionId).length === 1,
  ).map(({ text }) => text)
  base.impact = roundImpact({ spec, previous, rows: projections, prior, journey,
    request: entry.owner?.text, answers: answerSources,
    onObservation: (row) => evidenceFor(actions, row), clean, t })
  base.visualModel = resolveVisualModel({
    kernel,
    spec: { ...spec, contract },
    previous: previous?.contract ? { ...previous, contract: publicContract(previous.contract, clean) } : previous,
    entry,
    clean,
    zh,
  })
  const roles = contract.roles
    .map((id) => ({
      id,
      name: name('roles', id),
      selected: !!identity?.roles.includes(id),
      rows: projections
        .filter((row) => row.role === id)
        .map((row) => ({
          id: row.id,
          group: row.group,
          action: clean(row.action),
          condition: clean(row.condition),
          result: clean(row.result),
          changed: row.changed,
          change: clean(row.changeSummary),
          details: row.details.map(clean),
          quotes: list(row.sources)
            .map((key) => sources.get(key))
            .filter(Boolean),
          evidence: evidenceFor(actions, row),
        })),
    }))
    .sort((a, b) => Number(b.selected) - Number(a.selected))
  const rows = roles.flatMap((role) => role.rows)
  const missing =
    Array.isArray(actions) && rows.length ? rows.filter((row) => !row.evidence).length : null
  const deniedOnly = rows.filter((row) => onlyRejections(row.evidence)).length
  // The working hash belongs to the adopted version. A pending preview may have
  // no assigned version at all. Never derive its hash or call it the next V.
  const working = kernel.working
  const hash =
    spec === current &&
    working?.revision === current?.number &&
    /^[0-9a-f]{64}$/i.test(working?.hash)
      ? working.hash
      : null
  const changes = journey.appearance
    ? []
    : list(spec.changes).map((c) => ({
        group: clean(c.group),
        id: clean(c.id),
        kind: clean(c.kind),
      }))
  const layout = preview?.layoutChanged
    ? { preserved: num(preview.preservedRows), cleared: num(preview.clearedRows) }
    : null
  return {
    ...base,
    contract,
    roles,
    entities,
    constraints,
    missing,
    deniedOnly,
    changes,
    layout,
    preview: !!preview,
    appearance: journey.appearance,
    version: num(preview ? current?.number : spec.number),
    hash,
    check: journey.check ?? checksFor(spec.verification, clean, t, { spec }),
  }
}
