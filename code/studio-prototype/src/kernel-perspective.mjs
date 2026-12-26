import { label, term } from '../../agent-v1/ui/shared/kernel-vocabulary.js'
import { observeRecord } from './kernel-observations.mjs'
import { trialPeople } from './trial-people.mjs'

const list = (v) => (Array.isArray(v) ? v : [])

function normalizeServerPerspective(payload, kernel, zh) {
  const people = new Map(trialPeople(kernel, zh).map((p) => [p.id, p]))
  const view = kernel?.preview ?? kernel?.current
  return {
    entity: payload.entity,
    recordId: payload.recordId,
    rev: Number.isSafeInteger(payload.rev) ? payload.rev : undefined,
    version: payload.version ?? view?.number,
    requestId: payload.requestId ?? (kernel?.preview?.request ?? kernel?.current?.request),
    capturedAt: payload.capturedAt || new Date().toISOString(),
    basis: payload.basis || (kernel?.preview ? 'preview' : 'working'),
    source: 'server',
    actors: list(payload.actors).map((actor) => {
      const person = people.get(actor.id)
      const roles = list(actor.roles)
      const status = actor.untested ? 'untested' : actor.visible ? 'readable' : actor.denied ? 'refused' : 'not-returned'
      return {
        id: actor.id,
        label: person?.name || actor.label || actor.id,
        roleLabel: person?.role || roles.map((r) => term(view?.labels, 'roles', r, zh, label(r, zh))).join(zh ? '、' : ', '),
        roles,
        isOutsider: actor.isOutsider === true,
        untested: actor.untested === true,
        visible: actor.visible === true,
        status,
        fields: actor.fields && typeof actor.fields === 'object' ? actor.fields : null,
        allowedActions: list(actor.allowedActions).map((a) => ({
          command: a.command,
          label: term(view?.labels, 'commands', a.command, zh, a.label || label(a.command, zh)),
        })),
        deniedActions: list(actor.deniedActions).map((a) => ({
          command: a.command,
          label: term(view?.labels, 'commands', a.command, zh, a.label || label(a.command, zh)),
          reason: a.reason || '',
          rulePath: a.rulePath || (a.command ? `commands.${a.command}` : ''),
        })),
      }
    }),
  }
}

async function fallbackPerspective({ projectId, kernel, target, read, signal, api, base, zh }) {
  const view = kernel?.preview ?? kernel?.current
  const contract = view?.contract
  const people = trialPeople(kernel, zh)
  const queryFn = (identity, id, input, sig) => api(base(projectId) + '/kernel', {
    method: 'POST',
    signal: sig,
    body: { method: 'query', session: kernel.session, actor: identity, id, input },
  })
  const observed = await observeRecord({ kernel, target, read, signal, query: queryFn })
  const targetCommands = list(contract?.commands).filter((cmd) => cmd.target?.entity === target.entity)

  const actors = people.map((person) => {
    const actorObj = list(kernel?.actors).find((a) => a.id === person.id)
    const roles = list(actorObj?.roles)
    const obs = observed.byActor[person.id] ?? { kind: 'unmeasured' }
    const visible = obs.kind === 'readable'
    const allowedActions = []
    const deniedActions = []
    for (const cmd of targetCommands) {
      const cmdLabel = term(view?.labels, 'commands', cmd.id, zh, label(cmd.id, zh))
      const hasRole = list(cmd.roles).some((r) => roles.includes(r))
      if (!hasRole) {
        deniedActions.push({ command: cmd.id, label: cmdLabel, reason: 'ROLE', rulePath: `commands.${cmd.id}` })
      } else if (!visible) {
        deniedActions.push({ command: cmd.id, label: cmdLabel, reason: 'TARGET', rulePath: `commands.${cmd.id}` })
      } else {
        allowedActions.push({ command: cmd.id, label: cmdLabel })
      }
    }
    const isOutsider = list(contract?.queries).every((q) => !list(q.roles).some((r) => roles.includes(r))) &&
      list(contract?.commands).every((c) => !list(c.roles).some((r) => roles.includes(r)))
    return {
      id: person.id,
      label: person.name,
      roleLabel: person.role,
      roles,
      isOutsider,
      untested: obs.kind === 'unmeasured',
      visible,
      status: obs.kind,
      fields: null,
      allowedActions,
      deniedActions,
    }
  })

  if (!actors.some((a) => a.isOutsider)) {
    actors.push({
      id: '__outsider__',
      label: zh ? '未登记/群体外身份' : 'Non-member / outsider',
      roleLabel: zh ? '未声明' : 'Undeclared',
      roles: [],
      isOutsider: true,
      untested: true,
      visible: false,
      status: 'untested',
      fields: null,
      allowedActions: [],
      deniedActions: [],
    })
  }

  return {
    entity: target.entity,
    recordId: target.id,
    rev: undefined,
    version: view?.number,
    requestId: kernel?.preview?.request ?? kernel?.current?.request,
    capturedAt: observed.recordedAt,
    basis: kernel?.preview ? 'preview' : 'working',
    source: 'fallback',
    actors,
  }
}

export async function fetchPerspective({ projectId, kernel, target, read, signal, api, base, zh }) {
  const basis = kernel?.preview ? 'preview' : 'working'
  try {
    const payload = await api(`/api/kernel/${encodeURIComponent(projectId)}/perspective`, {
      method: 'POST',
      signal,
      body: { entity: target.entity, recordId: target.id, basis },
    })
    if (payload && Array.isArray(payload.actors)) {
      return normalizeServerPerspective(payload, kernel, zh)
    }
  } catch (error) {
    if (signal?.aborted) throw error
    if (error.code === 'STALE_BASE' || error.code === 'NO_TRIAL') throw error
  }
  return fallbackPerspective({ projectId, kernel, target, read, signal, api, base, zh })
}

export function diffPerspectives(before, after) {
  if (!before || !after) return new Map()
  const beforeMap = new Map(list(before.actors).map((a) => [a.id, a]))
  const deltas = new Map()
  for (const next of list(after.actors)) {
    const prev = beforeMap.get(next.id)
    if (!prev) continue
    const prevAllowed = new Set(list(prev.allowedActions).map((a) => a.command))
    const nextAllowed = new Set(list(next.allowedActions).map((a) => a.command))
    const addedActions = list(next.allowedActions).filter((a) => !prevAllowed.has(a.command))
    const removedActions = list(prev.allowedActions).filter((a) => !nextAllowed.has(a.command))
    const visibilityChanged = prev.visible !== next.visible || prev.status !== next.status
    if (visibilityChanged || addedActions.length || removedActions.length) {
      deltas.set(next.id, {
        visibilityChanged,
        beforeStatus: prev.status,
        afterStatus: next.status,
        beforeVisible: prev.visible,
        afterVisible: next.visible,
        addedActions,
        removedActions,
      })
    }
  }
  return deltas
}
