// Phase routing belongs to the project session; a failed engineering run does
// not reopen business clarification. Explicit requirement actions stay governed.
export function isEngineeringInput(phase, fields = {}) {
  return ['development', 'verification', 'delivered'].includes(phase)
    && !['adopt', 'confirm-intake'].includes(fields.intent);
}

export function orderConversationEntries(entries) {
  return entries.map((entry, index) => ({entry, index, time: Date.parse(entry.createdAt) || 0}))
    .sort((left, right) => left.time - right.time || left.index - right.index)
    .map(({entry}) => entry);
}
