import {canonicalHash, canonicalize} from '../../identity-core.mjs';
import {validateDraft} from '../drafting/draft-schema.mjs';
import {validateStagedRepairBoundary} from './staged-repair.mjs';
import {LOCAL_REPAIR_PACKET_SCHEMA, buildLocalRepairPacket, buildLocalRepairMessages} from './local-repair-contracts.mjs';

// V2 changes coordination context only. Planning, inventory, ownership and
// dependency validation remain the exact frozen v1 contract.
export {buildLocalRepairPlanMessages, validateLocalRepairPlan} from './local-repair-contracts.mjs';
export const LOCAL_REPAIR_PACKET_V2_SCHEMA = 'aisep-requirements-local-repair-packet/2';
export const LOCAL_REPAIR_V2_PROMPT_VERSION = 'aisep-requirements-local-repair-prompt/2';
const list = value => Array.isArray(value) ? value : [];
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const same = (left, right) => canonicalHash(left) === canonicalHash(right);
const closed = (value, keys) => plain(value) && keys.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => keys.includes(key));
function reject(message) {
  const code = 'AGENTS_LOCAL_REPAIR_PACKET_INVALID';
  throw Object.assign(new Error(message), {code, diagnostics: [{code, path: '/coordination', message}]});
}
function immutable(value) {
  const copy = structuredClone(value);
  const freeze = item => {
    if (item && typeof item === 'object' && !Object.isFrozen(item)) {Object.values(item).forEach(freeze); Object.freeze(item);}
    return item;
  };
  return freeze(copy);
}

function transition(input, job, entry) {
  if (!closed(entry, ['jobId', 'status', 'baseDraft', 'outputDraft']) || entry.jobId !== job.id
    || !['repaired', 'no-change'].includes(entry.status) || !plain(entry.baseDraft) || !plain(entry.outputDraft)) {
    reject('Completed jobs require exact plan ownership, actual base/output drafts and a terminal contribution status.');
  }
  const baseDraftHash = canonicalHash(entry.baseDraft), outputDraftHash = canonicalHash(entry.outputDraft);
  if (entry.status === 'no-change' ? baseDraftHash !== outputDraftHash : baseDraftHash === outputDraftHash) {
    reject('A no-change contribution must preserve its full draft hash; a repaired contribution must contain an actual change.');
  }
  const beforeQueries = list(entry.baseDraft.queries), afterQueries = list(entry.outputDraft.queries);
  const withoutQueries = draft => Object.fromEntries(Object.entries(draft).filter(([key]) => key !== 'queries'));
  // The original whole-input validator requires an existing editable object.
  // A plan may validly give a local job only new-query authority; enforce that
  // narrower transition directly rather than inventing an editable sentinel.
  const local = job.editableObjectIds.length
    ? validateStagedRepairBoundary({originalDraft: entry.baseDraft, repairedDraft: entry.outputDraft,
      editableObjectIds: job.editableObjectIds, allowedNewQueryIds: job.allowedNewQueryIds})
    : {ok: same(withoutQueries(entry.baseDraft), withoutQueries(entry.outputDraft)) && afterQueries.length >= beforeQueries.length
      && beforeQueries.every((query, index) => same(query, afterQueries[index]))
      && afterQueries.slice(beforeQueries.length).every(query => job.allowedNewQueryIds.includes(query.id))};
  const global = validateStagedRepairBoundary({originalDraft: input.draft, repairedDraft: entry.outputDraft,
    editableObjectIds: input.editableObjectIds, allowedNewQueryIds: input.allowedNewQueryIds});
  const native = validateDraft(entry.outputDraft, {inputText: input.draft.inputText, requireProposedAssignment: true});
  if (!local.ok || !global.ok || !native.valid) reject('A completed contribution crossed its local/global boundary or failed the native draft schema.');
  const entityFieldAdditions = [];
  for (const [index, before] of entry.baseDraft.entities.entries()) {
    const after = entry.outputDraft.entities[index];
    if (after.fields.length > before.fields.length) entityFieldAdditions.push({entityId: before.id, fields: after.fields.slice(before.fields.length)});
  }
  return {jobId: job.id, status: entry.status, baseDraftHash, outputDraftHash, entityFieldAdditions,
    newQueries: afterQueries.slice(beforeQueries.length),
    updatedActionIds: entry.baseDraft.actions.filter((action, index) => !same(action, entry.outputDraft.actions[index])).map(action => action.id),
    updatedQueryIds: beforeQueries.filter((query, index) => !same(query, afterQueries[index])).map(query => query.id)};
}

function ancestorsOf(plan, job) {
  const ancestors = new Set();
  const visit = id => {
    if (ancestors.has(id)) return;
    ancestors.add(id); plan.jobs.find(item => item.id === id).dependsOn.forEach(visit);
  };
  job.dependsOn.forEach(visit);
  return ancestors;
}
function compatibilityOf(input, packet) {
  const actionIds = new Set(packet.context.actions.map(action => action.id));
  const relevant = scenario => list(scenario?.steps).some(step => actionIds.has(step.actionId));
  return {authority: 'unaccepted original fixtures; read-only caller compatibility, not business authority',
    ...(relevant(input.draft.trajectory) ? {trajectory: input.draft.trajectory} : {}),
    ...(Array.isArray(input.draft.scenarios) ? {scenarios: input.draft.scenarios.filter(relevant)} : {}),
    ...(Array.isArray(input.draft.notes) ? {notes: input.draft.notes} : {})};
}

/** Add validated coordination without changing the frozen source or dependency closure. */
export function buildLocalRepairPacketV2({input, plan, job, stagedDraft, completedJobs = [], maxContextChars = 262144} = {}) {
  stagedDraft ??= input?.draft;
  // V1 performs all original-source, normalized-plan, native-schema, global
  // boundary and exact local-closure checks. The larger v2 envelope is budgeted
  // again below; this call never prunes required context.
  const base = buildLocalRepairPacket({input, plan, job, stagedDraft, maxContextChars});
  const currentIndex = plan.jobs.findIndex(item => item.id === job.id);
  if (!Array.isArray(completedJobs) || completedJobs.length !== currentIndex) reject('Completed contributions must be the exact executed plan prefix before the current job.');
  let previous = input.draft;
  const handoffs = [];
  for (const [index, entry] of completedJobs.entries()) {
    if (!plain(entry) || !same(previous, entry.baseDraft)) reject('Completed contribution base/output drafts do not form an exact current-state chain.');
    handoffs.push(transition(input, plan.jobs[index], entry));
    previous = entry.outputDraft;
  }
  if (!same(previous, stagedDraft)) reject('The dispatched staged draft differs from the last actual completed contribution.');
  const ancestors = ancestorsOf(plan, job);
  const findings = job.findingIndexes.map(index => ({index, diagnostic: input.findings[index],
    contributions: plan.jobs.filter(owner => owner.findingIndexes.includes(index)).map(owner => ({jobId: owner.id,
      editableObjectIds: owner.editableObjectIds.filter(id => list(input.findings[index].objectIds).includes(id)),
      allowedNewQueryIds: owner.allowedNewQueryIds.filter(id => list(input.findings[index].allowedNewQueryIds).includes(id)), current: owner.id === job.id}))}));
  const {packetHash: ignored, ...rest} = base;
  const packet = {...rest, schema: LOCAL_REPAIR_PACKET_V2_SCHEMA, findings,
    coordination: {planHash: plan.planHash, currentJobId: job.id,
      jobs: plan.jobs.map((owner, index) => ({...owner,
        status: index < currentIndex ? completedJobs[index].status : index === currentIndex ? 'running' : 'pending'})),
      handoffs: handoffs.filter(handoff => ancestors.has(handoff.jobId)), compatibility: compatibilityOf(input, base)}};
  if (canonicalize(packet).length > maxContextChars) {
    const code = 'AGENTS_LOCAL_REPAIR_CONTEXT_BUDGET_EXCEEDED';
    throw Object.assign(new Error('The complete coordination packet exceeds its budget; no finding, fixture, declaration or handoff was omitted.'), {code});
  }
  return immutable({...packet, packetHash: canonicalHash(packet)});
}

function v1PacketOf(packet) {
  if (!plain(packet) || packet.schema !== LOCAL_REPAIR_PACKET_V2_SCHEMA || !plain(packet.coordination)
    || !Array.isArray(packet.findings)) reject('V2 messages require an exact immutable v2 coordination packet.');
  const {packetHash, coordination, ...rest} = packet;
  if (canonicalHash({...rest, coordination}) !== packetHash || coordination.currentJobId !== packet.job?.id
    || coordination.planHash !== packet.scopes?.planHash) reject('The v2 packet, coordination or ownership hash has changed.');
  const v1 = {...rest, schema: LOCAL_REPAIR_PACKET_SCHEMA, findings: packet.findings.map(finding => finding.diagnostic)};
  return {...v1, packetHash: canonicalHash(v1)};
}

/** A contribution may patch owned objects, declare no change, or block for true context needs. */
export function buildLocalRepairMessagesV2({packet} = {}) {
  const base = buildLocalRepairMessages({packet: v1PacketOf(packet)});
  const coordination = 'Coordination contract v2: contribute only your owned contribution to each indexed finding. '
    + 'A shared finding describes a system obligation with multiple owners; your job is not responsible for completing every peer action or state change. '
    + 'Use the validated peer ownership map and dependency statuses to identify the parts that peers will finish. Never edit a peer object. '
    + 'A field-append owner can add justified state while dependent action owners implement their own guards/effects; it need not modify every consumer itself. '
    + 'Typed handoffs contain only actual completed ancestor changes with exact hashes and native schemas. They promise no future fields or semantics. '
    + 'Preserve original caller/fixture compatibility, including exact supplied input vocabulary, phone/record linkage and existing history identifiers. '
    + 'Compatibility fixtures and notes are unaccepted original proposals, not business authority; they cannot invent a business restriction or waive a source obligation. '
    + 'If your owned contribution needs no change after inspecting the current staged context, return exactly '
    + '{"status":"no-change","reason":"Specific English explanation"}, with no extra keys and a nonempty English reason of at most 2000 characters. '
    + 'No-change records only this contribution and never resolves a shared finding or approves the whole candidate. '
    + 'A need for a peer to perform its assigned future contribution is not missing semantic context. '
    + 'Use the exact needs-context alternative only for indispensable missing facts, declarations, policies or schemas; it blocks the run. '
    + 'Return exactly one of a closed flat patch, no-change or needs-context. Full native and finite checks decide the final assembled proposal.\n';
  return immutable([{role: 'system', content: coordination + base[0].content}, {role: 'user', content: JSON.stringify(packet)}]);
}
