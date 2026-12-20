/** Select distinct note IDs with the required visibility in the caller's own context. */
export function selectNotes(notes, ids, archived) {
  if (!Array.isArray(ids) || ids.length === 0 || new Set(ids).size !== ids.length
    || !Array.from(ids).every(id => typeof id === 'string' && id.trim().length > 0)) return undefined;
  const selected = ids.map(id => notes.get(id));
  return selected.every(note => note?.archived === archived) ? selected : undefined;
}
