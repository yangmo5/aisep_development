import { activeRules, records, visibleMessages } from './business.mjs'

// Session-local, read-only evidence. Never store message text or transfer trial
// observations between projects, adopted revisions and preview copies.
const scope = (p) => JSON.stringify([p.id, p.versions.length, p.preview?.id, activeRules(p)])
export function recordRead(previous, p, renderedIds, unfiltered) {
  const key = scope(p)
  const prior = previous?.key === key ? previous.entries : {}
  const entries = {},
    shown = new Set(renderedIds)
  const rows = records(p)
  const control = unfiltered && rows.some((m) => m.approved && shown.has(m.id))
  for (const row of rows) {
    const visible = shown.has(row.id)
    const prev = prior[row.id]
    if (row.owner === 't' || (!prev && (!visible || (row.approved && !row.trialEntry)))) continue
    const current = row.approved ? 'approved' : 'pending'
    const role = p.actor === row.owner ? 'author' : p.actor === 't' ? 'teacher' : 'peer'
    const proof = prev || { pending: {}, approved: {} }
    const observed = visible ? 'visible' : control && p.actor !== 'x' ? 'hidden' : null
    entries[row.id] = observed
      ? { ...proof, [current]: { ...proof[current], [role]: observed } }
      : proof
  }
  // Trial writes prepend a row. Select it before projecting the current reader's
  // visibility, so a role change can never silently substitute a different post.
  const latest = rows.find((m) => m.owner !== 't' && m.trialEntry)
  const selected =
    latest?.id ??
    (previous?.key === key ? previous.selected : undefined) ??
    rows.find((m) => entries[m.id])?.id
  return { key, entries, selected }
}
export function observedPost(state, p) {
  if (p.kind !== 'board' || state?.key !== scope(p)) return
  const row = visibleMessages(p).find((m) => m.id === state.selected && state.entries[m.id])
  if (row) return { row, proof: state.entries[row.id] }
}
