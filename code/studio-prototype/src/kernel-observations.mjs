export function observationScope(projectId, kernel) {
  const { current, preview, session } = kernel ?? {}
  if (!projectId || !session || !current || (preview && !preview.request)) return null
  return JSON.stringify([
    projectId, session, kernel.formDraftScope, kernel.working?.hash,
    current.number, current.request, current.appearances?.at(-1),
    preview ? ['preview', preview.number, preview.request] : ['working'],
  ])
}

export function observationTarget(kernel, actor, reference) {
  const current = kernel?.preview ?? kernel?.current
  if (!current || !actor || reference?.actor !== actor || reference.session !== kernel.session ||
      reference.revision !== current.number || typeof reference.binding !== 'string' || !reference.binding ||
      !Number.isSafeInteger(reference.id) || reference.id <= 0 ||
      !current.contract?.entities?.some(entity => entity.id === reference.entity) ||
      !kernel.actors?.some(identity => identity.id === actor)) return null
  return {
    entity: reference.entity,
    id: reference.id,
    ...(reference.read && { readBinding: reference.binding }),
  }
}

export function sameObservationTarget(before, after) {
  return !!before && !!after && before.entity === after.entity && before.id === after.id &&
    before.readBinding === after.readBinding
}

function detailInput(query, target, read) {
  if (!query.fields.includes('_id')) return null
  const fields = query.input ?? []
  if (!fields.length) return { _id: target.id }
  if (query.id !== read?.query || !read.input) return null
  // Reuse only the server-bound inputs for this query and use the exact record selector.
  const input = { _id: target.id }
  for (const { id } of fields) {
    if (id !== '_id' && Object.hasOwn(read.input, id)) input[id] = read.input[id]
  }
  return input
}

const unknown = reason => ({ kind: 'unmeasured', reason })

async function readAs(actor, actorRoles, paths, target, query, signal) {
  let reason = paths.length ? null : 'coverage'
  let blocked = true
  for (const { id, input, filtered, roles } of paths) {
    signal?.throwIfAborted()
    if (!input) {
      // Only treat a missing detail path as a coverage gap when this actor holds
      // a role authorized on that query. Unrelated roles would be ROLE-denied.
      if (!roles?.length || !actorRoles?.length || roles.some((role) => actorRoles.includes(role))) {
        reason ??= filtered ? 'filter' : 'coverage'
      }
      continue
    }
    let result
    try {
      result = await query(actor, id, input, signal)
    } catch (error) {
      signal?.throwIfAborted()
      if (error.code === 'STALE_BASE' || error.code === 'NO_TRIAL') throw error
      reason = 'unavailable'
      continue
    }
    if (result?.status === 'denied' && result.code === 'ROLE' && result.ruleId === id) continue
    if (result?.status !== 'ok' || !Array.isArray(result.rows)) {
      reason = 'unavailable'
      continue
    }
    if (result.rows.some(row => row?._id === target.id)) return { kind: 'readable' }
    blocked = false
    if (filtered || result.rows.length) reason ??= filtered ? 'filter' : 'coverage'
  }
  return reason ? unknown(reason) : { kind: blocked ? 'refused' : 'not-returned' }
}

// Return observation categories only. Rows, filters and server errors never enter the record of checks.
export async function observeRecord({ kernel, target, read, query, signal }) {
  const { contract } = kernel.preview ?? kernel.current
  const paths = contract.queries.filter(query => query.entity === target.entity).map(query => ({
    id: query.id,
    input: detailInput(query, target, read),
    filtered: !!(query.input?.length || query.impl),
    roles: Array.isArray(query.roles) ? query.roles : [],
  }))
  const entries = await Promise.all(kernel.actors.map(async ({ id, roles }) => [id, await readAs(id, roles, paths, target, query, signal)]))
  signal?.throwIfAborted()
  // With no readback of this record at this checkpoint, an empty result could also be a deletion.
  const witnessed = entries.some(([, result]) => result.kind === 'readable')
  return {
    recordedAt: new Date().toISOString(),
    byActor: Object.fromEntries(entries.map(([id, result]) => [id,
      witnessed || result.kind === 'unmeasured' ? result : unknown('no-record'),
    ])),
  }
}
