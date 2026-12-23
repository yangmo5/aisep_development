import { trialDrafts } from '../../agent-v1/ui/studio/kernel-drafts.js'

export const workspaceGroups = [
  { id: 'understanding', label: ['理解与规则', 'Understanding & rules'], views: ['understanding', 'dsl', 'changes', 'knowledge'] },
  { id: 'prototype', label: ['原型', 'Prototype'], views: ['prototype'] },
  { id: 'collaboration', label: ['运行', 'Runs'], views: ['collaboration'] },
  { id: 'delivery', label: ['交付', 'Delivery'], views: ['delivery'] },
]

export const workspaceViews = workspaceGroups.flatMap((group) => group.views)

export function groupForView(view) {
  return workspaceGroups.find((group) => group.views.includes(view))?.id ?? 'prototype'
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
