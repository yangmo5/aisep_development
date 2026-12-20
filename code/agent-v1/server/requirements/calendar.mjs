// Civil dates are facts (YYYY-MM-DD), not instants. These self-contained
// functions are also embedded verbatim in the generated application runtime.
export function calendarDay(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(iso) || iso.startsWith('0000')) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === iso ? ms / 86400000 : null;
}

export function localBusinessDate(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// This suffix cannot be expressed by a project input key (no dots allowed).
// Recorded scenarios bind a fixed date; only the live command boundary reads a clock.
export function clockInput(action) {
  if (!action?.id?.startsWith('action.rules.')) return null;
  const key = action.id.slice('action.'.length) + '.system.today';
  return action.inputFields?.some(f => f.id === key) ? key : null;
}

export function clientInputs(operation) {
  const clock = clockInput(operation);
  return (operation.inputFields ?? []).filter(f => f.id !== clock);
}
