import { deliveryPackages } from './kernel-library.mjs'

const list = (value) => Array.isArray(value) ? value : []

export function findAvailableRelease(releases, revision, current, working) {
  if (!current || !Array.isArray(releases)) return null
  const intact = (item) => item && ['verified', 'legacy'].includes(item.integrity)
  if (revision && revision.state !== 'preview') return deliveryPackages(releases, revision).exact.find(intact) ?? null
  return releases.find((item) => intact(item) && item.number === current.number &&
    (!working?.hash || item.hash === working.hash)) || null
}

// Match packaged, running, and accepted delivery states strictly to the active
// adopted (number, hash, pageHash) revision. Never fall back to another running release
// or let an unadopted preview masquerade as an exported package.
export function matchCurrentDelivery(releases, revision, runningReleases = {}, preferredReleaseId = null) {
  const empty = { packaged: null, running: null, accepted: false, exactReleases: [] }
  if (!revision || revision.state === 'preview' || !Array.isArray(releases) || !releases.length) return empty
  const intact = (item) => item && ['verified', 'legacy'].includes(item.integrity)
  const exactReleases = deliveryPackages(releases, revision).exact.filter(intact)
  if (!exactReleases.length) return empty
  const runningMap = runningReleases && typeof runningReleases === 'object' ? runningReleases : {}
  const runtimeOf = (item) => {
    if (!item?.id) return null
    const rt = runningMap[item.id]
    return rt && rt.running !== false && typeof rt.url === 'string' && rt.url
      ? { ...rt, releaseId: item.id }
      : null
  }
  const preferred = preferredReleaseId ? exactReleases.find((item) => item.id === preferredReleaseId) ?? null : null
  const preferredRunning = preferred ? runtimeOf(preferred) : null
  const firstRunningItem = exactReleases.find((item) => Boolean(runtimeOf(item))) ?? null
  const running = preferredRunning ?? (firstRunningItem ? runtimeOf(firstRunningItem) : null)
  const packaged = preferred ?? firstRunningItem ?? exactReleases[0] ?? null
  const accepted = Boolean(
    packaged?.checks?.acceptance?.passed === true &&
    packaged?.checks?.acceptance?.strictAligned !== false,
  )
  return { packaged, running, accepted, exactReleases }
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

// Tasks that lack required artifacts or acceptance outputs are incomplete even
// if an upstream runner marked the task completed.
export function incompleteDeliveryTasks(evidence) {
  if (!evidence || typeof evidence !== 'object') return []
  const out = []
  for (const task of list(evidence.tasks)) {
    if (!task || typeof task !== 'object') continue
    const missingFromField = list(task.missingArtifacts).filter((p) => typeof p === 'string' && p.trim())
    const missingFromReason = task.reason?.code === 'TASK_ARTIFACT_MISSING'
      ? list(task.reason?.outputs).filter((p) => typeof p === 'string' && p.trim())
      : []
    const missingArtifacts = [...new Set([...missingFromField, ...missingFromReason])]
    const isMissing = missingArtifacts.length > 0
      || task.reason?.code === 'TASK_ARTIFACT_MISSING'
      || task.acceptanceStatus === 'missing'
    if (isMissing) {
      out.push({
        taskId: task.taskId || 'unknown',
        status: task.status || 'waiting',
        code: task.reason?.code || (task.acceptanceStatus === 'missing' ? 'TASK_ARTIFACT_MISSING' : undefined),
        missingArtifacts,
      })
    }
  }
  return out
}

function walkNodes(node, viewId, out) {
  if (!node || typeof node !== 'object') return
  if (node.id && (node.command || node.query || node.entity)) {
    out.push({
      viewId,
      nodeId: node.id,
      type: node.type || 'node',
      label: node.label || node.title || node.triggerLabel || node.id,
      ...(node.command && { command: node.command }),
      ...(node.query && { query: node.query }),
      ...(node.entity && { entity: node.entity }),
    })
  }
  for (const key of ['children', 'headerActions', 'rowActions']) {
    if (Array.isArray(node[key])) node[key].forEach((child) => walkNodes(child, viewId, out))
  }
  for (const key of ['content', 'item']) {
    if (node[key]) walkNodes(node[key], viewId, out)
  }
  if (Array.isArray(node.items)) node.items.forEach((item) => walkNodes(item?.content, viewId, out))
  if (Array.isArray(node.steps)) node.steps.forEach((step) => walkNodes(step?.content, viewId, out))
}

function parseRuleRef(ref) {
  if (typeof ref !== 'string') return null
  const dot = ref.indexOf('.')
  if (dot <= 0) return null
  const group = ref.slice(0, dot)
  const id = ref.slice(dot + 1)
  if (!['commands', 'queries', 'entities', 'invariants', 'roles'].includes(group) || !id) return null
  return { ref, group, id }
}

// Trace one concrete business decision (user decision, rule, or provisional default)
// across Spec -> Prototype -> Execution -> Delivery strictly from recorded evidence.
// Missing links stay unknown/unrecorded, never fabricated or borrowed from unrelated deliveries.
export function buildDecisionTrace({ decision, spec, revision = null, runs = [], releases = [], runningReleases = {}, turns = [] } = {}) {
  if (!decision || typeof decision !== 'object') return null
  const contract = spec?.contract ?? {}
  const parsedRefs = list(decision.ruleRefs)
    .map(parseRuleRef)
    .filter(Boolean)
  if (!parsedRefs.length && decision.group && decision.id) {
    const parsed = parseRuleRef(`${decision.group}.${decision.id}`)
    if (parsed) parsedRefs.push(parsed)
  }
  const specRefs = parsedRefs.map((entry) => {
    const present = entry.group === 'roles'
      ? list(contract.roles).includes(entry.id)
      : list(contract[entry.group]).some((item) => item?.id === entry.id)
    const rule = entry.group === 'roles'
      ? null
      : list(contract[entry.group]).find((item) => item?.id === entry.id) ?? null
    return { ...entry, present, sources: list(rule?.sources) }
  })

  // Provenance: strictly grounded in non-question sources or linked originating turn
  const sourceById = new Map(list(contract.sources)
    .filter((s) => s?.id && s.kind !== 'question' && typeof s.text === 'string' && s.text.trim())
    .map((s) => [s.id, s.text.trim()]))
  const quotes = new Set()
  // The current spec's request is not evidence that an unattributed legacy
  // decision came from that turn. An explicit decision request is still valid.
  const sourceTurn = decision.attribution !== 'unknown' && typeof decision.sourceRef === 'string'
    ? list(turns).find((turn) => turn?.requestId && decision.sourceRef === `${turn.requestId}/turn`)
    : null
  const hasRuleSource = specRefs.some((ref) => ref.sources.some((id) => sourceById.has(id)))
  const unlinkedUnknown = !decision.requestId && !sourceTurn &&
    (decision.attribution === 'unknown' || !hasRuleSource)
  const reqId = unlinkedUnknown ? null : decision.requestId ?? sourceTurn?.requestId ?? spec?.request ?? null
  if (decision.attribution !== 'unknown') {
    for (const ref of specRefs) {
      for (const sid of ref.sources) {
        if (sourceById.has(sid)) quotes.add(sourceById.get(sid))
      }
    }
    const linkedTurn = reqId ? list(turns).find((t) => t?.requestId === reqId) : null
    if (linkedTurn && typeof linkedTurn.text === 'string' && linkedTurn.text.trim()) {
      quotes.add(linkedTurn.text.trim())
    }
    for (const ans of list(linkedTurn?.answers)) {
      if (typeof ans?.text === 'string' && ans.text.trim()) quotes.add(ans.text.trim())
    }
  }
  const provenance = decision.attribution === 'unknown' || quotes.size === 0
    ? { status: 'unknown', quotes: [] }
    : { status: 'traced', quotes: [...quotes] }

  // Prototype bindings: real Presentation (P) nodes referencing the decision's rules
  const allNodes = []
  for (const view of list(spec?.presentation?.views)) {
    if (view?.root) walkNodes(view.root, view.id, allNodes)
  }
  const cmdIds = new Set(specRefs.filter((r) => r.group === 'commands' && r.present).map((r) => r.id))
  const qryIds = new Set(specRefs.filter((r) => r.group === 'queries' && r.present).map((r) => r.id))
  const entIds = new Set(specRefs.filter((r) => r.group === 'entities' && r.present).map((r) => r.id))
  const prototypeBindings = allNodes.filter((node) =>
    (node.command && cmdIds.has(node.command))
    || (node.query && qryIds.has(node.query))
    || (node.entity && entIds.has(node.entity)))

  // Execution: ONLY match recorded runs explicitly linked to this requestId.
  // Never borrow an unrelated delivery run when requestId is absent.
  const matchingRuns = reqId
    ? list(runs).filter((run) => run?.requestId === reqId)
    : []
  const primaryRun = matchingRuns.at(-1) ?? null
  const runIncomplete = primaryRun ? incompleteDeliveryTasks(primaryRun.deliveryEvidence) : []
  const execution = !primaryRun
    ? { status: 'unrecorded', runId: null, incompleteCount: 0, missingArtifacts: [] }
    : runIncomplete.length > 0
      ? {
        status: 'incomplete',
        runId: primaryRun.id ?? null,
        incompleteCount: runIncomplete.length,
        missingArtifacts: runIncomplete.flatMap((t) => t.missingArtifacts),
      }
      : {
        status: primaryRun.status || 'completed',
        runId: primaryRun.id ?? null,
        incompleteCount: 0,
        missingArtifacts: [],
      }

  // Delivery: exact intact package matching the selected revision (number, hash, pageHash)
  // via deliveryPackages(releases, revision).exact, regardless of release ordering.
  // Unattributed decisions without a request or revision never borrow an unrelated release.
  let matchingRelease = null
  let runningUrl = null
  if (!unlinkedUnknown && revision && revision.state !== 'preview') {
    const matched = matchCurrentDelivery(releases, revision, runningReleases)
    matchingRelease = matched.packaged
    runningUrl = matched.running?.url ?? null
  } else if (!revision && !unlinkedUnknown && spec?.number != null) {
    matchingRelease = list(releases).find((rel) =>
      rel &&
      rel.number === spec.number &&
      ['verified', 'legacy'].includes(rel.integrity) &&
      rel.matches !== false &&
      (!spec.hash || rel.hash === spec.hash) &&
      (!spec.pageHash || rel.pageHash === spec.pageHash),
    ) ?? null
    if (matchingRelease?.id && runningReleases?.[matchingRelease.id]?.url) {
      runningUrl = runningReleases[matchingRelease.id].url
    }
  }
  const releaseIncomplete = matchingRelease ? incompleteDeliveryTasks(matchingRelease.harnessReceipt?.deliveryEvidence) : []
  const delivery = !matchingRelease
    ? { status: 'not_exported', releaseId: null, incompleteCount: 0, runningUrl: null }
    : releaseIncomplete.length > 0
      ? { status: 'incomplete', releaseId: matchingRelease.id, incompleteCount: releaseIncomplete.length, runningUrl }
      : {
        status: 'exported',
        releaseId: matchingRelease.id,
        integrity: matchingRelease.integrity,
        acceptancePassed: matchingRelease.checks?.acceptance?.passed ?? null,
        incompleteCount: 0,
        runningUrl,
      }

  return {
    decision: {
      id: decision.id || parsedRefs[0]?.ref || 'decision',
      label: decision.label || parsedRefs[0]?.id || 'Decision',
      summary: decision.summary || '',
      requestId: reqId,
      active: decision.active,
      revocationRequested: Boolean(decision.revocationRequested),
    },
    provenance,
    specRefs,
    prototypeBindings,
    execution,
    delivery,
  }
}
