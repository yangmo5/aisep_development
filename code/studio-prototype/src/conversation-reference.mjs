export function referenceScope(projectId, kernel, actor) {
  return { projectId, session:kernel?.session, actor, working:kernel?.working ?? null,
    previewRequestId:kernel?.preview?.request ?? null }
}

export function makeContextReference({ projectId, kernel, actor, kind, source, target }) {
  if (!projectId || !kernel?.session || !actor || !source || !target?.id) return null
  return { id:crypto.randomUUID(), kind, scope:referenceScope(projectId, kernel, actor), source, target }
}

export function uiContextReference(projectId, kernel, actor, element) {
  const spec = kernel?.preview ?? kernel?.current
  const id = element?.dslTarget ? `dsl:${element.dslTarget}` : element?.cssPath ? `css:${element.cssPath}` : null
  if (!spec || !id) return null
  return makeContextReference({ projectId, kernel, actor, kind:'ui',
    source:{ kind:kernel.preview ? 'preview' : 'current', version:spec.number, request:spec.request ?? null,
      ...(id.startsWith('css:') && spec.pageHash && { pageHash:spec.pageHash }) },
    target:{ kind:'element', id } })
}

export function contextReferenceStale(reference, projectId, kernel, actor) {
  if (!reference) return false
  const actual = reference.scope, expected = referenceScope(projectId, kernel, actor)
  return !actual || actual.projectId !== expected.projectId || actual.session !== expected.session ||
    actual.actor !== expected.actor || actual.previewRequestId !== expected.previewRequestId ||
    actual.working?.revision !== expected.working?.revision || actual.working?.hash !== expected.working?.hash ||
    (reference.kind === 'ui' && reference.source?.pageHash &&
      reference.source.pageHash !== (kernel?.preview ?? kernel?.current)?.pageHash)
}
import { currentCard } from './kernel-client.mjs'
import { recoverView } from './kernel-resume.mjs'


export function recoverContextView(kernel, turns, project, actor, projectId) {
  const reference = kernel?.resumeInput?.contextReference
  if (!reference) return recoverView(kernel, turns, project, actor)
  if (contextReferenceStale(reference, projectId, kernel, actor)) return null
  const card = currentCard(turns, kernel)
  if (card) {
    const prior = turns.find((turn) => turn.requestId === card.requestId)?.contextReference
    if (!prior || prior.id !== reference.id || prior.kind !== reference.kind ||
        JSON.stringify(prior.source) !== JSON.stringify(reference.source) ||
        JSON.stringify(prior.target) !== JSON.stringify(reference.target)) return null
  }
  // The server has already rebound this checkpoint to its original actor.
  // Supply only ownership evidence to the existing recovery checks.
  const input = kernel.resumeInput
  const state = input.reference ? project : { ...project, failed:{ ...input, owner:actor, binding:undefined } }
  const recovered = recoverView(kernel, turns, state, actor)
  return recovered && { ...recovered, contextReference:reference }
}
