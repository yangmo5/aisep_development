// Provisional suggestions are versioned evidence, not proof of implementation.
// Reconstruct old snapshots only through their adopted request / preview chain.
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value.trim() : '';
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(value) ? value : undefined;

export function projectAiDefaults({ spec, versions = [], turns = [], previewSteps = [] } = {}) {
  if (!spec) return [];
  const byTurn = new Map(list(turns).filter(turn => turn?.requestId).map(turn => [turn.requestId, turn]));
  const first = list(turns).find(turn => turn?.initial && turn.status !== 'blocked');
  const records = new Map(), visited = new Set();
  let unidentified = 0, missingLink = false;

  function ingest(entries, attribution = 'recorded') {
    for (const entry of list(entries)) {
      if (!entry || typeof entry !== 'object') continue;
      const id = safeId(entry.id) ?? `unidentified-${++unidentified}`;
      const key = id.toLowerCase();
      const prior = records.get(key);
      const item = {
        id, label: text(entry.label) || id, summary: text(entry.summary),
        ruleRefs: list(entry.ruleRefs).filter(ref => typeof ref === 'string'),
        reversible: entry.reversible !== false, active: entry.active !== false,
        attribution, applicability: 'unknown', verification: 'unverified',
      };
      const earlier = [...list(prior?.previousSuggestions)];
      const sameSuggestion = prior && prior.label === item.label && prior.summary === item.summary &&
        JSON.stringify(prior.ruleRefs) === JSON.stringify(item.ruleRefs);
      if (prior && !sameSuggestion) {
        const before = { label: prior.label, summary: prior.summary,
          ...(prior.revocationRequested && { revocationRequested: true }) };
        if (!earlier.some(value => value.label === before.label && value.summary === before.summary)) earlier.push(before);
      }
      if (earlier.length) item.previousSuggestions = earlier;
      if (sameSuggestion && prior?.revocationRequested) item.revocationRequested = true;
      records.set(key, item);
    }
  }

  function linkedTurn(turn) {
    if (!turn || turn.status === 'blocked' || visited.has(turn.requestId)) return;
    visited.add(turn.requestId);
    const parent = turn.intakeRequestId ?? turn.feedbackRequestId ?? turn.result?.preview?.parentRequestId;
    if (parent) linkedTurn(byTurn.get(parent));
    // Older preview chains recorded their complete path instead of a parent.
    for (const id of list(turn.result?.preview?.steps)) if (id !== turn.requestId) linkedTurn(byTurn.get(id));
    const entries = list(turn.result?.aiDefaults).length ? turn.result.aiDefaults : turn.result?.productDraft?.aiDefaults;
    ingest(entries);
    for (const id of list(turn.result?.revokedDefaults)) {
      const item = records.get(String(id).toLowerCase());
      if (item) item.revocationRequested = true;
    }
  }

  const snapshots = list(versions).length ? list(versions) : [spec];
  for (const snapshot of snapshots) {
    if (!snapshot || (Number.isFinite(spec.number) && Number.isFinite(snapshot.number) && snapshot.number > spec.number)) continue;
    const owner = snapshot.request ? byTurn.get(snapshot.request) : snapshot.number === 1 ? first : undefined;
    if (owner) linkedTurn(owner);
    else if (!Array.isArray(snapshot.aiDefaults)) missingLink = true;
    ingest(snapshot.aiDefaults);
  }
  // A net appearance-only preview uses the adopted business snapshot, even
  // when intermediate drafts in the chain temporarily changed business rules.
  const steps = list(previewSteps);
  for (const step of steps.at(-1)?.presentationOnly ? [] : steps) {
    linkedTurn(byTurn.get(step.requestId));
    ingest(step.spec?.aiDefaults);
  }

  // If an old version has lost its originating turn, preserve genuinely
  // unattributed records as uncertain, but never promote known preview turns.
  if (missingLink) for (const turn of list(turns)) {
    if (visited.has(turn?.requestId) || turn?.status === 'blocked' || turn?.result?.preview) continue;
    const entries = list(turn?.result?.aiDefaults).length ? turn.result.aiDefaults : turn?.result?.productDraft?.aiDefaults;
    for (const entry of list(entries)) if (safeId(entry?.id) && !records.has(entry.id.toLowerCase())) ingest([entry], 'unknown');
  }
  return [...records.values()].sort((a, b) => a.id.localeCompare(b.id));
}
