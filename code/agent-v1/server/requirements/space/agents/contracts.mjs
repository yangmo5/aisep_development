import {createHash} from 'node:crypto';
import {canonicalHash} from '../../identity.mjs';
import {isSafeSpaceId} from '../schema.mjs';
import {buildCandidates, candidateDefaults} from '../materialize.mjs';
import {chooseWorkingCandidate} from '../hci/projection.mjs';
import {splitInputClauses} from '../drafting/draft-schema.mjs';

export const REQUIREMENTS_AGENTS_SCHEMA = 'aisep-requirements-agents/1';
export const DEFAULT_AGENT_LIMITS = Object.freeze({maxJobs: 4, maxConcurrency: 2, maxWorkerCalls: 6,
  timeoutMs: 480_000, maxInputChars: 20_000, maxPacketChars: 20_000, maxContextChars: 60_000,
  maxReviewChars: 120_000});
export const sourceHash = text => createHash('sha256').update(text, 'utf8').digest('hex');
export const clone = value => structuredClone(value);
export const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
export function immutable(value) {
  const copy = clone(value);
  const freeze = item => {
    if (!item || typeof item !== 'object' || Object.isFrozen(item)) return item;
    for (const child of Object.values(item)) freeze(child);
    return Object.freeze(item);
  };
  return freeze(copy);
}
export function stop(code, message, details = {}, status = 'blocked') {
  const error = new Error(message);
  error.agents = {status, diagnostic: {code, message, ...details}};
  throw error;
}
export function normalizeAgentLimits(limits = {}) {
  if (!plain(limits)) stop('AGENTS_LIMIT_INVALID', 'Limits must be a plain object.');
  const normalized = {...DEFAULT_AGENT_LIMITS};
  for (const key of Object.keys(normalized)) {
    const value = key === 'timeoutMs' ? limits.timeoutMs ?? limits.deadlineMs ?? normalized[key] : limits[key] ?? normalized[key];
    if (!Number.isSafeInteger(value) || value < 1) stop('AGENTS_LIMIT_INVALID', `${key} must be a positive safe integer.`);
    normalized[key] = value;
  }
  normalized.maxConcurrency = Math.min(normalized.maxConcurrency, 2);
  normalized.maxJobs = Math.min(normalized.maxJobs, 4);
  // Native composer validates its own separate, closed budget object.
  const composeBudgets = limits.composeBudgets ?? {};
  const composeKeys = ['maxCandidates', 'maxMaterializations', 'maxClosureChecks', 'maxTrajectorySteps'];
  if (!plain(composeBudgets) || Object.entries(composeBudgets).some(([key, value]) =>
    !composeKeys.includes(key) || !Number.isSafeInteger(value) || value < 1)) {
    stop('AGENTS_LIMIT_INVALID', 'Native composition budgets require supported keys and positive safe integers.');
  }
  normalized.composeBudgets = clone(composeBudgets);
  return normalized;
}
export function exactClauses(text) {
  return splitInputClauses(text).map((clause, index) => ({index, ...clause}));
}
export function validateAgentPlan(proposal, {clauses, hasBase, maxJobs}) {
  const invalid = message => stop('AGENTS_PLAN_INVALID', message);
  if (!plain(proposal) || Object.keys(proposal).some(key => key !== 'jobs') || !Array.isArray(proposal.jobs)
      || !proposal.jobs.length || proposal.jobs.length > maxJobs) invalid(`Plan requires 1..${maxJobs} jobs.`);
  const ids = new Set(), assignments = new Map();
  for (const job of proposal.jobs) {
    if (job?.mode && !['core', 'slice', 'additive'].includes(job.mode)) {
      stop('AGENTS_MODE_UNSUPPORTED', 'This pilot supports initial core and additive slices; replace/edit requests need a separate change contract.');
    }
    if (!plain(job) || Object.keys(job).some(key => !['id', 'title', 'clauseIndexes', 'dependsOn'].includes(key))
        || !isSafeSpaceId(job.id) || ids.has(job.id) || typeof job.title !== 'string' || !job.title.trim() || job.title.length > 160
        || !Array.isArray(job.clauseIndexes) || !job.clauseIndexes.length || !Array.isArray(job.dependsOn)) invalid('Each job needs a unique safe stable ID, title, whole-clause indexes and dependencies.');
    ids.add(job.id);
    for (const index of job.clauseIndexes) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= clauses.length || assignments.has(index)) {
        stop('AGENTS_CLAUSE_COVERAGE_INVALID', 'Every source clause must belong to exactly one job.', {clauseIndex: index});
      }
      assignments.set(index, job.id);
    }
    if (new Set(job.dependsOn).size !== job.dependsOn.length) invalid('Dependencies cannot be duplicated.');
  }
  if (assignments.size !== clauses.length) stop('AGENTS_CLAUSE_COVERAGE_INVALID', 'The plan omits source clauses.',
    {omittedClauseIndexes: clauses.filter(clause => !assignments.has(clause.index)).map(clause => clause.index)});
  const byId = new Map(proposal.jobs.map(job => [job.id, job]));
  for (const job of proposal.jobs) for (const dependency of job.dependsOn) {
    if (!ids.has(dependency) || dependency === job.id) invalid('Dependencies must reference another declared job.');
  }
  const visiting = new Set(), visited = new Set();
  const visit = id => {
    if (visiting.has(id)) invalid('Job dependencies contain a cycle.');
    if (visited.has(id)) return;
    visiting.add(id); for (const dependency of byId.get(id).dependsOn) visit(dependency);
    visiting.delete(id); visited.add(id);
  };
  for (const job of proposal.jobs) visit(job.id);
  if (!hasBase) {
    const core = proposal.jobs[0];
    if (core.dependsOn.length) invalid('The first job is the initial core and cannot depend on a slice.');
    const reachesCore = job => job.dependsOn.some(id => id === core.id || reachesCore(byId.get(id)));
    for (const job of proposal.jobs.slice(1)) if (!reachesCore(job)) invalid('Every initial slice must depend on the core.');
  }
  return proposal.jobs.map(job => ({...clone(job), clauseIndexes: [...job.clauseIndexes].sort((a, b) => a - b)}));
}

/** Complete canonical declarations, never a lossy list of names. All workers in a wave see the same snapshot. */
export function sharedCanonicalContext(space, limits) {
  if (!space) return {index: {roles: [], entities: []}, bindings: []};
  const candidates = buildCandidates(space);
  if (candidates.status !== 'sat') stop('AGENTS_BASE_INVALID', 'Canonical context cannot be materialized.', {reason: candidates.reason ?? null});
  const candidate = chooseWorkingCandidate(candidates, space);
  if (!candidate) stop('AGENTS_BASE_INVALID', 'The explicit working assignment has no valid canonical candidate.');
  const defaults = candidateDefaults(space, candidate);
  const context = {index: {roles: clone(candidate.model.roles), entities: clone(candidate.model.entities)},
    bindings: candidate.model.entities.flatMap(entity => entity.fields.map(field => ({entityId: entity.id, ...clone(field),
      ...(Object.hasOwn(defaults, field.id) ? {default: clone(defaults[field.id])} : {})}))) };
  const requested = JSON.stringify(context).length;
  if (requested > limits.maxContextChars) stop('context-budget-blocked', 'Complete required canonical declarations exceed the context budget.',
    {requested, limit: limits.maxContextChars});
  return context;
}
export function createAgentPacket(job, {textHash, clauses, baseSpace, sharedContext, core, limits}) {
  const selected = job.clauseIndexes.map(index => clauses[index]);
  const text = selected.map(clause => clause.text).join('\n');
  if (text.length > limits.maxPacketChars) stop('AGENTS_PACKET_BUDGET_EXCEEDED', 'The exact clause packet exceeds its input budget.',
    {jobId: job.id, requested: text.length, limit: limits.maxPacketChars});
  return immutable({id: job.id, title: job.title, mode: core ? 'core' : 'slice', text,
    source: {textHash, clauses: selected}, baseHash: baseSpace ? canonicalHash(baseSpace) : null, sharedContext});
}
export function validateAgentBindings(bindings, mode) {
  if (!Array.isArray(bindings) || bindings.length > 256 || mode === 'core' && bindings.length) {
    stop('AGENTS_DRAFT_INVALID', 'Only additive slices can bind canonical declarations.');
  }
  for (const binding of bindings) {
    if (!plain(binding) || Object.keys(binding).length !== 4
        || !['entity', 'field', 'role'].includes(binding.kind) || !isSafeSpaceId(binding.fromId) || !isSafeSpaceId(binding.toId)
        || !Array.isArray(binding.sourceRefs) || !binding.sourceRefs.length || binding.sourceRefs.length > 8
        || binding.sourceRefs.some(id => !isSafeSpaceId(id))) {
      stop('AGENTS_DRAFT_INVALID', 'Shared bindings require only kind, fromId, toId and exact sourceRefs.');
    }
  }
}
export function validateRoleAuthorities(space, slice, bindings) {
  const canonical = new Map(space.base.model.roles.map(role => [role.id, role]));
  const incoming = new Map(slice.base.model.roles.map(role => [role.id, role]));
  const identities = new Map(bindings.map(binding => [binding.fromId, binding.toId]));
  const project = value => typeof value === 'string' ? identities.get(value) ?? value
    : Array.isArray(value) ? value.map(project)
      : plain(value) ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, project(child)])) : value;
  for (const binding of bindings.filter(binding => binding.kind === 'role')) {
    const previous = canonical.get(binding.toId), next = incoming.get(binding.fromId);
    // Unknown endpoints remain the native composer's diagnostic responsibility.
    if (!previous || !next) continue;
    for (const property of ['name', 'userType', 'privilege', 'odooGroups', 'recordRules']) {
      const left = next[property], right = previous[property];
      if (left === undefined && right === undefined) continue;
      if (left === undefined || right === undefined || canonicalHash(project(left)) !== canonicalHash(right)) {
        stop('AGENTS_ROLE_AUTHORITY_CONFLICT', 'A shared role must preserve the full canonical authority declaration.',
          {fromId: binding.fromId, toId: binding.toId, property});
      }
    }
  }
}
export function validateAgentReview(review, jobIds, objectIds) {
  const invalid = () => stop('AGENTS_REVIEW_INVALID', 'Reviewer must return only a Boolean ok and specific findings; success requires no findings.');
  if (!plain(review) || Object.keys(review).length !== 2 || !Object.hasOwn(review, 'ok') || !Object.hasOwn(review, 'findings')
      || typeof review.ok !== 'boolean' || !Array.isArray(review.findings) || review.findings.length > 64
      || review.ok !== (review.findings.length === 0)) invalid();
  for (const finding of review.findings) {
    if (!plain(finding) || Object.keys(finding).some(key => !['code', 'message', 'jobId', 'objectIds'].includes(key))
        || typeof finding.code !== 'string' || !finding.code.trim() || finding.code.length > 100
        || typeof finding.message !== 'string' || !finding.message.trim() || finding.message.length > 4000
        || (Object.hasOwn(finding, 'jobId') && !jobIds.has(finding.jobId))
        || (Object.hasOwn(finding, 'objectIds') && (!Array.isArray(finding.objectIds) || !finding.objectIds.length || finding.objectIds.length > 64
          || new Set(finding.objectIds).size !== finding.objectIds.length
          || finding.objectIds.some(id => !isSafeSpaceId(id) || !objectIds.has(id))))) invalid();
  }
  return clone(review);
}
