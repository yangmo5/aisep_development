// Callers fold case before searching. English prefixes allow plural forms and IDs,
// while an unsegmented phrase such as 库存预占 remains searchable in Chinese.
export function includesSearchTerm(body, term) {
  if (!/^[a-z0-9]/.test(term)) return body.includes(term);
  for (let pos = body.indexOf(term); pos >= 0; pos = body.indexOf(term, pos + 1)) {
    if (pos === 0 || !/[a-z0-9]/.test(body[pos - 1])) return true;
  }
  return false;
}
