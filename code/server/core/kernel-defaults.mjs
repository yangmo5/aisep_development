// Provisional suggestions are versioned evidence, not proof of implementation.
// Reconstruct old snapshots only through their adopted request / preview chain.
// Separates decision status (provisional/accepted/rejected/superseded),
// structural implementation evidence in the contract, and verification status.
import { canonicalizeRuleRef, canonicalRuleRefs, sameBusinessDecision } from '../../kernel/gen/product-review.mjs';
import { defaultRelevance, possibleExecutableRuleRefs, resolveCanonicalRuleRef } from './kernel-default-relevance.mjs';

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
  for (const raw of list(ruleRefs)) {
    const canonical = resolveCanonicalRuleRef(contract, raw);
    if (!canonical) continue;
    const dot = canonical.indexOf('.');
    const group = canonical.slice(0, dot);
    const id = canonical.slice(dot + 1);
    if (group && id && groupIds[group]?.has(id)) present.push(raw.trim());
  }
  return present;
}

// Determine which remaining ruleRefs on an explicitly rejected decision represent
// still-executable rejected behaviors, vs shared queries, entities, or another role's lawful permission.
function blockingExecutableRefs(item, contract, activeSharedRefs) {
  if (!contract || typeof contract !== 'object') return [];
  const declaredRoles = new Set(list(contract.roles).filter(r => typeof r === 'string'));
  const scopedActor = text(item.scope?.actor);
  const actorIsDeclaredRole = Boolean(scopedActor && declaredRoles.has(scopedActor));
  const activeCommandEntities = new Set();
  for (const cmd of list(contract.commands)) {
    if (!cmd || cmd.guard === false || !list(cmd.roles).length) continue;
    if (cmd.target?.entity) activeCommandEntities.add(cmd.target.entity);
    for (const eff of list(cmd.effects)) if (eff?.entity) activeCommandEntities.add(eff.entity);
  }
  const blocking = [];
  for (const raw of list(item.ruleRefs)) {
    const candidates = possibleExecutableRuleRefs(contract, raw);
    for (const canonical of candidates) {
      const dot = canonical.indexOf('.');
      const group = canonical.slice(0, dot);
      const id = canonical.slice(dot + 1);
      if (group === 'commands') {
        const cmd = list(contract.commands).find(c => c?.id === id);
        if (!cmd || cmd.guard === false || !list(cmd.roles).length) continue;
        if (actorIsDeclaredRole) {
          // Another role's lawful permission on the same command does not conflict with rejecting scopedActor.
          if (!cmd.roles.includes(scopedActor)) continue;
        } else if (candidates.length === 1 && activeSharedRefs.has(canonical)) {
          continue;
        }
        blocking.push(canonical);
      } else if (group === 'queries') {
        const q = list(contract.queries).find(entry => entry?.id === id);
        if (!q || q.where === false || !list(q.roles).length) continue;
        if (actorIsDeclaredRole) {
          if (!q.roles.includes(scopedActor)) continue;
          // A shared read used to inspect an independently rejected command is
          // not itself the rejected behavior. A decision scoped to the query
          // alone, however, must still block when that role can execute it.
          if (candidates.length === 1 && activeSharedRefs.has(canonical) && list(item.ruleRefs).some(ref =>
            possibleExecutableRuleRefs(contract, ref).some(value => value.startsWith('commands.')))) continue;
        } else if (candidates.length === 1 &&
            (activeSharedRefs.has(canonical) || (q.entity && activeCommandEntities.has(q.entity)))) continue;
        blocking.push(canonical);
      }
    }
  }
  return [...new Set(blocking)];
}

function classifyImplementationEvidence(item, contract, allItems = []) {
  if (!contract || typeof contract !== 'object') return { implementationEvidence: 'unknown' };
  const refs = list(item.ruleRefs).filter(ref => typeof ref === 'string' &&
    (canonicalizeRuleRef(ref) || resolveCanonicalRuleRef(contract, ref) ||
      ((item.revocationRequested === true || item.decisionStatus === 'rejected') && possibleExecutableRuleRefs(contract, ref).length)));
  if (!refs.length) return { implementationEvidence: 'unlinked' };
  const present = resolvePresentRuleRefs(contract, refs);
  const explicitlyRejected = item.revocationRequested === true || item.decisionStatus === 'rejected';
  const isRejectedOrRevoked = explicitlyRejected || item.active === false;
  if (isRejectedOrRevoked) {
    if (explicitlyRejected) {
      const activeSharedRefs = new Set();
      for (const other of allItems) {
        if (!other || other === item) continue;
        if (other.active === false || other.revocationRequested === true || other.decisionStatus === 'rejected') continue;
        for (const r of canonicalRuleRefs(other.ruleRefs)) {
          const resolved = resolveCanonicalRuleRef(contract, r);
          if (resolved) activeSharedRefs.add(resolved);
        }
      }
      const blocking = blockingExecutableRefs(item, contract, activeSharedRefs);
      if (blocking.length > 0) {
        return {
          implementationEvidence: 'still_present_after_revoke',
          remainingRuleRefs: present,
          blockingRuleRefs: blocking,
        };
      }
      return {
        implementationEvidence: 'removed_from_contract',
        ...(present.length > 0 && { nonBlockingRuleRefs: present }),
      };
    }
    if (present.length > 0) {
      return { implementationEvidence: 'still_present_after_revoke', remainingRuleRefs: present };
    }
    return { implementationEvidence: 'removed_from_contract' };
  }
  if (present.length === refs.length) return { implementationEvidence: 'declared_in_contract' };
  if (present.length > 0) return { implementationEvidence: 'partially_declared', presentRuleRefs: present };
  return { implementationEvidence: 'not_in_contract' };
}

export function projectAiDefaults({ spec, versions = [], turns = [], previewSteps = [], includeConversationDecisions = true } = {}) {
  if (!spec) return [];
  const byTurn = new Map(list(turns).filter(turn => turn?.requestId).map(turn => [turn.requestId, turn]));
  const first = list(turns).find(turn => turn?.initial && turn.status !== 'blocked');
  const records = new Map(), visited = new Set();
  const reacceptedInTurn = new Map();
  let conversationCursor = -1;
  let unidentified = 0, missingLink = false;

  function findPriorRecord(id, candidate) {
    const directKey = id.toLowerCase();
    const direct = records.get(directKey);
    if (direct && sameBusinessDecision(direct, candidate)) return { key: directKey, prior: direct, sameDecision: true };
    for (const [k, existing] of records.entries()) {
      if (sameBusinessDecision(existing, candidate)) return { key: k, prior: existing, sameDecision: true };
    }
    return { key: directKey, prior: direct ?? null, sameDecision: false };
  }

  function isTurnReaccepted(sourceTurnId, prior, incoming) {
    if (!sourceTurnId) return false;
    const allowed = reacceptedInTurn.get(sourceTurnId);
    if (!allowed || !allowed.size) return false;
    const keys = [prior?.id, incoming?.id, prior?.subject, incoming?.subject, prior?.scope?.subject, incoming?.scope?.subject]
      .filter(v => typeof v === 'string' && v.trim())
      .map(v => v.trim().toLowerCase());
    return keys.some(k => allowed.has(k));
  }

  function ingest(entries, attribution = 'recorded', sourceTurnId = null) {
    for (const entry of list(entries)) {
      if (!entry || typeof entry !== 'object') continue;
      const id = safeId(entry.id) ?? `unidentified-${++unidentified}`;
      const rawRuleRefs = list(entry.ruleRefs).filter(ref => typeof ref === 'string');
      const incomingLabel = text(entry.label) || id;
      const incomingSummary = text(entry.summary);
      const incomingCandidate = {
        id,
        label: incomingLabel,
        summary: incomingSummary,
        ruleRefs: rawRuleRefs,
        ...(text(entry.subject) && { subject: text(entry.subject) }),
        ...(entry.scope && typeof entry.scope === 'object' && !Array.isArray(entry.scope) && { scope: entry.scope }),
      };
      const { key, prior, sameDecision } = findPriorRecord(id, incomingCandidate);
      const priorExplicitlyRejected = Boolean(prior && (prior.revocationRequested || prior.decisionStatus === 'rejected'));
      const priorRejected = Boolean(prior && (prior.active === false || priorExplicitlyRejected));
      const verifiedReaccept = Boolean(sameDecision && priorRejected && isTurnReaccepted(sourceTurnId, prior, incomingCandidate));
      // Never allow model-authored origin:'user' or rewording to silently resurrect a rejected suggestion.
      // Only a traceable post-rejection user reversal (recorded by the host) lifts a rejection.
      const keepRejected = Boolean(sameDecision && priorRejected && !verifiedReaccept);
      const active = keepRejected ? false : (verifiedReaccept ? true : entry.active !== false);
      const decisionStatus = keepRejected
        ? (priorExplicitlyRejected ? 'rejected' : (entry.decisionStatus === 'rejected' ? 'rejected' : 'provisional'))
        : verifiedReaccept
          ? 'accepted'
          : VALID_DECISION_STATUSES.has(entry.decisionStatus)
            ? entry.decisionStatus
            : 'provisional';
      const effectiveId = keepRejected && prior ? prior.id : id;
      const subject = text(entry.subject) || prior?.subject || undefined;
      const scope = (entry.scope && typeof entry.scope === 'object' && !Array.isArray(entry.scope))
        ? entry.scope
        : prior?.scope;
      const effectiveRuleRefs = keepRejected && prior?.ruleRefs?.length && !rawRuleRefs.length
        ? prior.ruleRefs
        : (keepRejected && prior?.ruleRefs?.length ? [...new Set([...prior.ruleRefs, ...rawRuleRefs])] : rawRuleRefs);
      const effectiveAttribution = entry.attribution === 'unknown' ? 'unknown' : attribution;
      const sourceRef = effectiveAttribution === 'unknown' ? undefined
        : (text(entry.sourceRef) || (effectiveAttribution === 'recorded' && sourceTurnId ? `${sourceTurnId}/turn` : prior?.sourceRef));
      const item = {
        id: effectiveId,
        label: keepRejected && prior ? prior.label : incomingLabel,
        summary: keepRejected && prior ? prior.summary : incomingSummary,
        ruleRefs: effectiveRuleRefs,
        ...(subject && { subject }),
        ...(scope && { scope }),
        ...(sourceRef && { sourceRef }),
        reversible: entry.reversible !== false,
        active,
        decisionStatus,
        attribution: effectiveAttribution,
        ...(prior?.origin === 'user' && { origin: 'user' }),
        applicability: 'unknown',
        verification: 'unverified',
      };
      const earlier = [...list(prior?.previousSuggestions)];
      if (prior && !sameDecision) {
        const before = { label: prior.label, summary: prior.summary,
          ...(prior.revocationRequested && { revocationRequested: true }) };
        if (!earlier.some(value => value.label === before.label && value.summary === before.summary)) earlier.push(before);
      }
      if (earlier.length) item.previousSuggestions = earlier;
      if (keepRejected && prior?.revocationRequested) item.revocationRequested = true;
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
    ingestConversationThrough(list(turns).indexOf(turn));
    // Host-recorded explicit user reversals only count when tied to a real user utterance/answer on this turn.
    const hasUserInput = turn.intent !== 'revoke-default' &&
      (Boolean(text(turn.text)) || list(turn.answers).some(a => Boolean(text(a?.text))));
    if (hasUserInput && list(turn.result?.reacceptedDefaults).length) {
      reacceptedInTurn.set(turn.requestId, new Set(list(turn.result.reacceptedDefaults).map(v => String(v).trim().toLowerCase())));
    }
    const entries = list(turn.result?.aiDefaults).length ? turn.result.aiDefaults : turn.result?.productDraft?.aiDefaults;
    ingest(entries, 'recorded', turn.requestId);
    for (const id of list(turn.result?.revokedDefaults)) {
      const target = String(id).trim().toLowerCase();
      const item = records.get(target) ?? [...records.values()].find(rec =>
        rec.subject?.toLowerCase() === target || rec.scope?.subject?.toLowerCase() === target);
      if (item) {
        item.active = false;
        item.revocationRequested = true;
        item.decisionStatus = 'rejected';
      }
    }
  }

  // No-change decisions are explicit user statements recorded in conversation,
  // not AI suggestions and not new business versions. Insert them in turn order
  // so a later, traceable reversal may supersede only the relevant decision.
  function ingestConversationThrough(end) {
    const timeline = list(turns);
    while (conversationCursor < end && conversationCursor + 1 < timeline.length) {
      const turn = timeline[++conversationCursor];
      if (!['answered', 'blocked'].includes(turn?.status) || turn.result?.decisionBasis?.previewRequestId) continue;
      if (Number.isFinite(turn.result?.decisionBasis?.revision) &&
          Number.isFinite(spec.number) && turn.result.decisionBasis.revision > spec.number) continue;
      for (const decision of list(turn.result?.recordedDecisions)) {
        if (decision?.kind !== 'reject' || !safeId(decision.id) || !text(decision.subject) ||
            !text(decision.label) || decision.quote !== text(turn.text)) continue;
        ingest([{ id: decision.id, label: decision.label, summary: decision.quote, subject: decision.subject,
          ruleRefs: [], origin: 'user', active: false, decisionStatus: 'rejected' }], 'recorded', turn.requestId);
        const item = records.get(decision.id.toLowerCase());
        if (item) {
          item.revocationRequested = true;
          // Only the host-validated conversation path may establish this origin.
          item.origin = 'user';
        }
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
  if (includeConversationDecisions) ingestConversationThrough(list(turns).length - 1);

  // If an old version has lost its originating turn, preserve genuinely
  // unattributed records as uncertain, but never promote known preview turns.
  if (missingLink) for (const turn of list(turns)) {
    if (visited.has(turn?.requestId) || turn?.status === 'blocked' || turn?.result?.preview) continue;
    const entries = list(turn?.result?.aiDefaults).length ? turn.result.aiDefaults : turn?.result?.productDraft?.aiDefaults;
    for (const entry of list(entries)) if (safeId(entry?.id) && !records.has(entry.id.toLowerCase())) ingest([entry], 'unknown', null);
  }

  const projected = [...records.values()];
  return projected
    .map(item => {
      const relevance = defaultRelevance(item, { spec, versions, turns });
      return { ...item, ...classifyImplementationEvidence(item, spec.contract, projected), ...(relevance && { relevance }) };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
