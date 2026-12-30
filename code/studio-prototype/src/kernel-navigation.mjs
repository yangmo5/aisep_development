import { trialDrafts } from '../../shared/studio/kernel-drafts.js'

export const workspaceGroups = [
  { id: 'prototype', label: ['原型', 'Prototype'], views: ['prototype'] },
  { id: 'dsl', label: ['规格', 'Specification'], views: ['dsl', 'understanding', 'changes', 'knowledge', 'policy'] },
  { id: 'collaboration', label: ['执行', 'Execution'], views: ['collaboration'] },
  { id: 'delivery', label: ['交付', 'Delivery'], views: ['delivery'] },
]

export const workspaceViews = workspaceGroups.flatMap((group) => group.views)

export function deliveryHeaderLabel(version, checksPassed, t) {
  return checksPassed
    ? t(`随包检查通过 V${version}`, `Package checks passed V${version}`)
    : t(`已打包 V${version}`, `Packaged V${version}`)
}

export function groupForView(view) {
  return workspaceGroups.find((group) => group.views.includes(view))?.id ?? 'prototype'
}

export function workspaceNavigation(initialView) {
  const view = workspaceViews.includes(initialView) ? initialView : null
  return { view, opened: view ? [view] : [], focuses: {}, trail: [] }
}

export function openWorkspaceView(state, view, selection) {
  if (!workspaceViews.includes(view)) return state
  const { view: previous, opened, focuses, trail } = state
  const rules = groupForView(view) === 'dsl'
  const detail = rules && view !== 'dsl'
  const configViews = ['knowledge', 'policy']
  let nextTrail = []
  if (detail && view === previous) nextTrail = trail
  else if (detail && configViews.includes(view) && configViews.includes(previous)) {
    nextTrail = trail.length ? trail : [{ view: 'dsl', focus: focuses.dsl }]
  } else if (detail && groupForView(previous) === 'dsl') {
    nextTrail = [...trail.filter((entry) => entry.view !== view && entry.view !== previous),
      { view: previous, focus: focuses[previous] }]
  } else if (detail) {
    nextTrail = [{ view: 'dsl', focus: selection?.requestId ? { requestId: selection.requestId } : focuses.dsl }]
  }
  return {
    view,
    opened: opened.includes(view) ? opened : [...opened, view],
    focuses: selection ? { ...focuses, [view]: { ...focuses[view], ...selection } } : focuses,
    trail: nextTrail,
  }
}

export function returnToRuleView(state) {
  const origin = state.trail.at(-1)
  if (!origin) return openWorkspaceView(state, 'dsl')
  return {
    view: origin.view,
    opened: state.opened.includes(origin.view) ? state.opened : [...state.opened, origin.view],
    focuses: { ...state.focuses, [origin.view]: origin.focus },
    trail: state.trail.slice(0, -1),
  }
}

export function activeRequestId(kernel) {
  return kernel?.preview?.request ?? kernel?.current?.appearances?.at(-1) ?? kernel?.current?.request
}

export function prototypeTarget(kernel, actor, focus, role) {
  const { requestId, kind, id } = focus
  if (requestId && requestId !== activeRequestId(kernel)) return { reason: 'history' }
  const spec = kernel?.preview ?? kernel?.current
  const rule = ['commands', 'queries'].includes(kind) && spec?.contract[kind].find((item) => item.id === id)
  if (!rule) return { reason: 'unbound' }
  const roles = kernel.actors.find((identity) => identity.id === actor)?.roles ?? []
  const matched = role ?? rule.roles.find((name) => roles.includes(name))
  if (!rule.roles.includes(matched) || !roles.includes(matched)) return { reason: 'identity' }
  return { target: { group: kind, id, role: matched } }
}

// Only carry tab-local edits for the same allowed command and input. Row-bound
// inputs need a fresh authorized read on the new preview before they can be used.
export function carryPreviewInputs(projectId, previous, next, storage) {
  if (!previous?.preview || !next?.preview || previous.session === next.session ||
      !previous.working?.hash || previous.working.hash !== next.working?.hash ||
      previous.working.revision !== next.working?.revision) return
  const old = trialDrafts(projectId, previous, storage)
  const current = trialDrafts(projectId, next, storage)
  const prior = new Map(previous.preview.contract.commands.map((cmd) => [cmd.id, cmd]))
  const available = new Map(next.preview.contract.commands.map((cmd) => [cmd.id, cmd]))
  for (const { id, roles } of next.actors) {
    const oldRoles = previous.actors.find((identity) => identity.id === id)?.roles ?? []
    const existing = new Set(current.entries(id).map((input) => input.key))
    for (const input of old.entries(id)) {
      const before = prior.get(input.group)
      const after = available.get(input.group)
      if (input.row || existing.has(input.key) || !before || !after || before.target || after.target ||
          !before.roles.some((role) => oldRoles.includes(role)) || !after.roles.some((role) => roles.includes(role))) continue
      const field = after.input?.find((spec) => spec.id === input.field)
      const previousField = before.input?.find((spec) => spec.id === input.field)
      if (field && JSON.stringify(field) === JSON.stringify(previousField)) current.edit(id, input.key, input)
    }
  }
}
