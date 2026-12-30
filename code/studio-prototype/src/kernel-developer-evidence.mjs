import { deliveryPackages } from './kernel-library.mjs'

const list = (value) => Array.isArray(value) ? value : []

export function findAvailableRelease(releases, revision, current, working) {
  if (!current || !Array.isArray(releases)) return null
  const intact = (item) => item && ['verified', 'legacy'].includes(item.integrity)
  if (revision && revision.state !== 'preview') return deliveryPackages(releases, revision).exact.find(intact) ?? null
  return releases.find((item) => intact(item) && item.number === current.number &&
    (!working?.hash || item.hash === working.hash)) || null
}

// Old delivery runs sometimes registered task results only after Harness returned.
// A task has an observed interval only when the run recorded its dispatch event.
export function observedDeliveryTasks(run) {
  return new Set(list(run?.events).filter((event) => event.type === 'task/dispatch' && event.taskId)
    .map((event) => event.taskId))
}

export function deliveryTaskReason(run, node) {
  if (!node) return null
  const task = list(run?.deliveryEvidence?.tasks).find((item) => item.taskId && item.taskId === node.taskId)
  const event = list(run?.events).findLast((item) => item.taskId && item.taskId === node.taskId && item.reason)
  return node.reason ?? task?.reason ?? event?.reason ?? list(task?.waitReasons).at(-1) ?? null
}

export function executionFacts(run) {
  const nodes = list(run?.nodes)
  const modelCalls = nodes.filter((node) => node.executor === 'model' && node.startedAt)
  const reported = modelCalls.filter((node) => Number.isSafeInteger(node.tokens) && node.tokens >= 0)
  const decisions = list(run?.events).filter((event) => event.type === 'decision')
  return {
    calls: modelCalls.length,
    tokens: reported.length ? reported.reduce((sum, node) => sum + node.tokens, 0) : null,
    unreportedCalls: modelCalls.length - reported.length,
    decisions,
    exceptions: nodes.filter((node) => ['failed', 'blocked'].includes(node.status)),
  }
}

// A receipt is evidence of recorded checks, not independent acceptance,
// deployment or an identified human approval.
export function deliveryFacts(evidence) {
  if (!evidence || typeof evidence !== 'object') return null
  const acceptance = evidence.acceptance && typeof evidence.acceptance === 'object' ? evidence.acceptance : {}
  return {
    status: ['passed', 'failed', 'blocked', 'running', 'not_checked'].includes(acceptance.status) ? acceptance.status : 'not_checked',
    basis: ['traceable_expectations', 'same_source', 'no_business_scenarios', 'unverified_expectations'].includes(acceptance.basis) ? acceptance.basis : 'unknown',
    executions: Number.isSafeInteger(acceptance.executions) && acceptance.executions >= 0 ? acceptance.executions : null,
    scenarios: Number.isSafeInteger(acceptance.expectationScenarios) && acceptance.expectationScenarios >= 0 ? acceptance.expectationScenarios : null,
    steps: Number.isSafeInteger(acceptance.expectationSteps) && acceptance.expectationSteps >= 0 ? acceptance.expectationSteps : null,
    code: acceptance.code,
    blockedReason: evidence.blockedReason,
    defaultsStatus: ['none', 'review_required', 'confirmed'].includes(evidence.defaultsReview?.status) ? evidence.defaultsReview.status : null,
    tasks: list(evidence.tasks),
  }
}
