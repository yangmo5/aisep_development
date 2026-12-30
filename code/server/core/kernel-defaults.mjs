// Provisional suggestions are versioned evidence, not proof of implementation.
// Reconstruct old snapshots only through their adopted request / preview chain.
// Separates decision status (provisional/accepted/rejected/superseded),
// structural implementation evidence in the contract, and verification status.
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value.trim() : '';
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(value) ? value : undefined;
const VALID_DECISION_STATUSES = new Set(['provisional', 'accepted', 'rejected', 'superseded']);

export function resolvePresentRuleRefs(contract, ruleRefs) {
  if (!contract || typeof contract !== 'object') return [];
  const present = [];
  const groupIds = {
    commands: new Set(list(contract.commands).map(item => item?.id).filter(Boolean)),
    queries: new Set(list(contract.queries).map(item => item?.id).filter(Boolean)),
    invariants: new Set(list(contract.invariants).map(item => item?.id).filter(Boolean)),
    entities: new Set(list(contract.entities).map(item => item?.id).filter(Boolean)),
    roles: new Set(list(contract.roles).filter(r => typeof r === 'string')),
  };
  // Accept both RDL tuple short aliases (C.foo, Q.bar, I.baz, S.ent, R.role) and plural names.
  const aliasMap = {
    C: 'commands', commands: 'commands', command: 'commands',
    Q: 'queries', queries: 'queries', query: 'queries',
    I: 'invariants', invariants: 'invariants', invariant: 'invariants',
    S: 'entities', entities: 'entities', entity: 'entities',
    R: 'roles', roles: 'roles', role: 'roles',
  };
  for (const raw of list(ruleRefs)) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    const dot = trimmed.indexOf('.');
    if (dot <= 0) continue;
    const group = aliasMap[trimmed.slice(0, dot)];
    const id = trimmed.slice(dot + 1);
    if (group && id && groupIds[group]?.has(id)) present.push(trimmed);
  }
  return present;
}

function classifyImplementationEvidence(item, contract) {
  if (!contract || typeof contract !== 'object') return { implementationEvidence: 'unknown' };
  const refs = list(item.ruleRefs).filter(ref => typeof ref === 'string' && ref.includes('.'));
  if (!refs.length) return { implementationEvidence: 'unlinked' };
  const present = resolvePresentRuleRefs(contract, refs);
  const isRejectedOrRevoked = item.revocationRequested === true || item.active === false || item.decisionStatus === 'rejected';
  if (isRejectedOrRevoked) {
    if (present.length > 0) {
      return { implementationEvidence: 'still_present_after_revoke', remainingRuleRefs: present };
    }
    return { implementationEvidence: 'removed_from_contract' };
  }
  if (present.length === refs.length) return { implementationEvidence: 'declared_in_contract' };
  if (present.length > 0) return { implementationEvidence: 'partially_declared', presentRuleRefs: present };
  return { implementationEvidence: 'not_in_contract' };
}

export function projectAiDefaults({ spec, versions = [], turns = [], previewSteps = [] } = {}) {
  if (!spec) return [];
  const byTurn = new Map(list(turns).filter(turn => turn?.requestId).map(turn => [turn.requestId, turn]));
  const first = list(turns).find(turn => turn?.initial && turn.status !== 'blocked');
  const records = new Map(), visited = new Set();
  let unidentified = 0, missingLink = false;

  function ingest(entries, attribution = 'recorded', sourceTurnId = null) {
    for (const entry of list(entries)) {
      if (!entry || typeof entry !== 'object') continue;
      const id = safeId(entry.id) ?? `unidentified-${++unidentified}`;
      const key = id.toLowerCase();
      const prior = records.get(key);
      const rawRuleRefs = list(entry.ruleRefs).filter(ref => typeof ref === 'string');
      const incomingLabel = text(entry.label) || id;
      const incomingSummary = text(entry.summary);
      const sameSuggestion = Boolean(
        prior &&
        prior.label === incomingLabel &&
        prior.summary === incomingSummary &&
        JSON.stringify(prior.ruleRefs) === JSON.stringify(rawRuleRefs),
      );
      const priorRejected = Boolean(prior && (prior.active === false || prior.revocationRequested || prior.decisionStatus === 'rejected'));
      const explicitlyReaccepted = entry.origin === 'user' && entry.decisionStatus === 'accepted';
      // Never allow later automatic retrieval to silently resurrect an identical rejected suggestion.
      const active = (sameSuggestion && priorRejected && !explicitlyReaccepted)
        ? false
        : (entry.active !== false);
      const decisionStatus = (sameSuggestion && priorRejected && !explicitlyReaccepted)
        ? 'rejected'
        : VALID_DECISION_STATUSES.has(entry.decisionStatus)
          ? entry.decisionStatus
          : (!active ? 'rejected' : 'provisional');
      const subject = text(entry.subject) || prior?.subject || undefined;
      const scope = (entry.scope && typeof entry.scope === 'object' && !Array.isArray(entry.scope))
        ? entry.scope
        : prior?.scope;
      const effectiveAttribution = entry.attribution === 'unknown' ? 'unknown' : attribution;
      const sourceRef = effectiveAttribution === 'unknown' ? undefined
        : (text(entry.sourceRef) || (effectiveAttribution === 'recorded' && sourceTurnId ? `${sourceTurnId}/turn` : prior?.sourceRef));
      const item = {
        id,
        label: incomingLabel,
        summary: incomingSummary,
        ruleRefs: rawRuleRefs,
        ...(subject && { subject }),
        ...(scope && { scope }),
        ...(sourceRef && { sourceRef }),
        reversible: entry.reversible !== false,
        active,
        decisionStatus,
        attribution: effectiveAttribution,
        applicability: 'unknown',
        verification: 'unverified',
      };
      const earlier = [...list(prior?.previousSuggestions)];
      if (prior && !sameSuggestion) {
        const before = { label: prior.label, summary: prior.summary,
          ...(prior.revocationRequested && { revocationRequested: true }) };
        if (!earlier.some(value => value.label === before.label && value.summary === before.summary)) earlier.push(before);
      }
      if (earlier.length) item.previousSuggestions = earlier;
      if (sameSuggestion && prior?.revocationRequested && !explicitlyReaccepted) item.revocationRequested = true;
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
    ingest(entries, 'recorded', turn.requestId);
    for (const id of list(turn.result?.revokedDefaults)) {
      const item = records.get(String(id).toLowerCase());
      if (item) {
        item.revocationRequested = true;
        item.decisionStatus = 'rejected';
      }
    }
  }

  const snapshots = list(versions).length ? list(versions) : [spec];
  for (const snapshot of snapshots) {
    if (!snapshot || (Number.isFinite(spec.number) && Number.isFinite(snapshot.number) && snapshot.number > spec.number)) continue;
    const owner = snapshot.request ? byTurn.get(snapshot.request) : snapshot.number === 1 ? first : undefined;
    if (owner) linkedTurn(owner);
    else if (!Array.isArray(snapshot.aiDefaults)) missingLink = true;
    const snapshotAttribution = snapshot.request && !owner ? 'unknown' : 'recorded';
    ingest(snapshot.aiDefaults, snapshotAttribution, owner?.requestId ?? (snapshotAttribution === 'recorded' ? snapshot.request : null));
  }
  // A net appearance-only preview uses the adopted business snapshot, even
  // when intermediate drafts in the chain temporarily changed business rules,
  // and cosmetic style edits never upgrade provisional decisions to accepted.
  const steps = list(previewSteps);
  for (const step of steps.at(-1)?.presentationOnly ? [] : steps) {
    linkedTurn(byTurn.get(step.requestId));
    ingest(step.spec?.aiDefaults, 'recorded', step.requestId ?? null);
  }

  // If an old version has lost its originating turn, preserve genuinely
  // unattributed records as uncertain, but never promote known preview turns.
  if (missingLink) for (const turn of list(turns)) {
    if (visited.has(turn?.requestId) || turn?.status === 'blocked' || turn?.result?.preview) continue;
    const entries = list(turn?.result?.aiDefaults).length ? turn.result.aiDefaults : turn?.result?.productDraft?.aiDefaults;
    for (const entry of list(entries)) if (safeId(entry?.id) && !records.has(entry.id.toLowerCase())) ingest([entry], 'unknown', null);
  }

  return [...records.values()]
    .map(item => ({ ...item, ...classifyImplementationEvidence(item, spec.contract) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
