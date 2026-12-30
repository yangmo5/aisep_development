import { isDeepStrictEqual } from 'node:util';
import { digest } from '../runtime/storage.mjs';
import { validValue } from '../runtime/contract.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { parseUnique } from '../parse-unique.mjs';

const failure = (reason, detail = {}) => Object.assign(new Error('BUSINESS_REGRESSION'), {
  code: 'BUSINESS_REGRESSION', diagnostic: { reason, ...detail },
});
const maxRows = 10_000;
const system = ['_id', '_rev', '_createdAt', '_createdBy'];

function uniqueId(base, used) {
  let id = base, suffix = 1;
  while (used.has(id.toLowerCase())) id = `${base}_${suffix++}`;
  used.add(id.toLowerCase());
  return id;
}

// These inspection queries exist only inside an in-memory replay. They cannot
// be reached by the application, and use an otherwise unused synthetic role.
function instrument(raw, scenario) {
  const contract = structuredClone(raw);
  const roleNames = new Set(contract.roles.map(role => role.toLowerCase()));
  const role = uniqueId('preservationInspector', roleNames);
  const queryNames = new Set(contract.queries.map(query => query.id.toLowerCase()));
  const source = contract.sources[0]?.id;
  if (!source) throw failure('CHECKPOINT_SOURCE_UNAVAILABLE');
  const inspections = contract.entities.map((entity, index) => ({
    id: uniqueId(`preservationInspect${index + 1}`, queryNames), entity: entity.id,
    sources: [source], roles: [role], where: true,
    fields: [...system, ...entity.fields.map(field => field.id)], limit: maxRows,
  }));
  contract.roles.push(role);
  contract.queries.push(...inspections);
  contract.scenarios = [{ ...scenario, sources: [source] }];
  return { contract, inspections, actor: { id: 'preservation-inspector', roles: [role] } };
}

function snapshot(kernel, fixture) {
  const state = {};
  for (const query of fixture.inspections) {
    const result = kernel.query(query.id, fixture.actor);
    if (result.status !== 'ok' || !Array.isArray(result.rows) || result.rows.length >= maxRows) {
      throw failure('CHECKPOINT_SNAPSHOT_UNAVAILABLE', { entity: query.entity });
    }
    if (result.rows.length) state[query.entity] = result.rows;
  }
  return state;
}

function invoke(kernel, step) {
  return step.command ? kernel.command(step.command, step.actor, step.input)
    : kernel.query(step.query, step.actor, step.input, { id: step.id });
}

// A checkpoint is the complete state produced by replaying the old synthetic
// scenario, never the application's live records. Restrict the first version
// to inserts: a reconstructed initial fixture cannot represent a deleted row's
// former SQLite sequence, so deletion/update histories remain on the existing
// conservative preservation path.
export function prepareCommandCheckpoints({ before, after, scenario, sources, now, beforeExtern, afterExtern }) {
  if (!isDeepStrictEqual(before.entities, after.entities)) throw failure('CHECKPOINT_LAYOUT_CHANGED');
  const commands = new Map(before.commands.map(command => [command.id, command]));
  if (scenario.steps.some(step => {
    if (!step.command) return false;
    const command = commands.get(step.command);
    return !command || command.impl || (command.effects ?? []).some(effect => effect.op !== 'insert');
  })) throw failure('CHECKPOINT_UNSUPPORTED_HISTORY');
  const oldContract = testContract(before, { sources, scenarios: [scenario] });
  const oldReplay = replay(oldContract, oldContract.scenarios, { now, externDir: beforeExtern });
  if (!oldReplay.passed) throw failure('CHECKPOINT_PRIOR_REPLAY_FAILED', { rule: scenario.id });

  const oldFixture = instrument(oldContract, oldContract.scenarios[0]);
  const checkpoints = [], probes = [];
  using old = openKernel(oldFixture.contract, { now, externDir: beforeExtern, scenarioId: scenario.id });
  for (const [index, step] of scenario.steps.entries()) {
    const initial = snapshot(old, oldFixture);
    const nextScene = { id: `preservationCheckpoint${index + 1}`, sources: [], initial, steps: [step] };
    const nextFixture = instrument(after, nextScene);
    let actual, unchanged, nextState;
    try {
      using next = openKernel(nextFixture.contract, { now, externDir: afterExtern, scenarioId: nextScene.id });
      const digest = next.stateDigest();
      actual = invoke(next, step);
      unchanged = digest === next.stateDigest();
      nextState = snapshot(next, nextFixture);
    } catch (error) {
      throw failure('CHECKPOINT_CURRENT_REPLAY_FAILED', { rule: scenario.id, step: index + 1, cause: error.code ?? 'REPLAY_FAILED' });
    }
    const oldDigest = old.stateDigest();
    const prior = invoke(old, step);
    const oldUnchanged = oldDigest === old.stateDigest();
    const priorState = snapshot(old, oldFixture);
    if (!isDeepStrictEqual(prior, step.expect)) throw failure('CHECKPOINT_PRIOR_REPLAY_CHANGED', { rule: scenario.id, step: index + 1 });
    if (step.command && prior.status !== 'ok' && (!oldUnchanged || !unchanged)) {
      throw failure('CHECKPOINT_REJECTION_WROTE', { rule: scenario.id, step: index + 1 });
    }
    const sameResult = isDeepStrictEqual(prior, actual);
    if (sameResult && isDeepStrictEqual(priorState, nextState)) {
      checkpoints.push({ step: index + 1, initial, expected: structuredClone(step.expect), after: priorState });
      continue;
    }
    if (!step.command || prior.status !== 'ok' || actual.status !== 'denied' || actual.code !== 'GUARD' ||
        actual.ruleId !== step.command || !unchanged || !isDeepStrictEqual(initial, nextState)) {
      throw failure('CHECKPOINT_UNAUTHORIZED_CHANGE', { rule: scenario.id, step: index + 1,
        operation: step.command ?? step.query, expected: prior, actual });
    }
    const id = `checkpoint${index + 1}`;
    probes.push({ id, initial, actor: structuredClone(step.actor), command: step.command, input: structuredClone(step.input ?? {}) });
    checkpoints.push({ step: index + 1, initial, expected: actual, after: nextState, probe: id });
  }
  return { scenario: structuredClone(scenario), checkpoints, probes };
}

// Source evidence must be decided independently of the candidate's result.
// A citation is necessary but not sufficient: the exact input and unchanged
// state were already executed in both versions by prepareCommandCheckpoints.
export function approveCommandCheckpoints(prepared, { answers, sources, originals }) {
  if (!Array.isArray(answers) || answers.length !== prepared.probes.length) throw failure('CHECKPOINT_EVIDENCE_INCOMPLETE');
  const approved = new Map();
  for (const answer of answers) {
    const probe = prepared.probes.find(item => item.id === answer?.id);
    const source = sources.find(item => item.id === answer?.source && item.kind !== 'question' && originals.includes(item.text));
    if (!probe || approved.has(answer.id) || answer.outcome !== 'deny' || typeof answer.quote !== 'string' ||
        !answer.quote.trim() || !source?.text.includes(answer.quote) ||
        Object.keys(answer).some(key => !['id', 'outcome', 'source', 'quote'].includes(key))) {
      throw failure('CHECKPOINT_EVIDENCE_UNGROUNDED');
    }
    approved.set(answer.id, { source: source.text, quote: answer.quote });
  }
  return { scenario: prepared.scenario, checkpoints: prepared.checkpoints.map(item => ({
    ...item, ...(item.probe && { evidence: approved.get(item.probe) }),
  })) };
}

const independentInstruction = `你是独立业务核验者。依据 sources 中按时间排列的用户原话和实际回答，判断每个固定的合成初态和单次操作是否应被允许。initial 是操作之前已存在的历史记录，不代表本次重新创建；不得修改、忽略或重算其中的值。不得把候选实现、常识、角色名或问题当成政策。较新的明确改变仅适用于其明确范围，未改行为仍受原有原话和回答约束。对每一项分别输出 allow、deny 或 unresolved；判断 deny 必须引用本轮原话或实际回答的来源编号和支持该结论的连续原文。只有问题或建议不能作为来源。不足以确定时输出 unresolved。只输出 JSON：{"answers":[{"id":"给定编号","outcome":"allow或deny或unresolved","source":"来源编号","quote":"连续原文"}]}。不得增加、删除或改变操作、身份、输入及历史记录。`;

// The reviewer sees user sources and synthetic inputs only. In particular it
// does not receive either contract, the old expectation, the candidate result,
// or the reason this control was selected. One bounded call covers the scene.
export async function reviewCommandCheckpoints(prepared, { ask, sources, originals }) {
  return (await reviewCommandCheckpointBatch([prepared], { ask, sources, originals }))[0];
}

export async function reviewCommandCheckpointBatch(prepared, { ask, sources, originals }) {
  if (!Array.isArray(prepared) || prepared.length > 32) throw failure('CHECKPOINT_REVIEW_TOO_LARGE');
  const grouped = prepared.map(() => []);
  const mapping = new Map(), probes = [];
  for (const [index, item] of prepared.entries()) {
    for (const probe of item.probes) {
      const id = `scene${index + 1}_${probe.id}`;
      mapping.set(id, { index, id: probe.id });
      probes.push({ ...structuredClone(probe), id });
    }
  }
  if (!probes.length) return prepared.map(item => approveCommandCheckpoints(item, { answers: [], sources, originals }));
  const input = { sources: structuredClone(sources), probes };
  if (input.probes.length > 16 || JSON.stringify(input).length > 64_000) throw failure('CHECKPOINT_REVIEW_TOO_LARGE');
  const raw = await ask('expectation', independentInstruction, input, 0,
    { effort: 'low', lockEffort: true, responseFormat: 'json_object' });
  let answer;
  try { answer = parseUnique(raw); }
  catch { throw failure('CHECKPOINT_REVIEW_INVALID'); }
  if (!answer || typeof answer !== 'object' || Array.isArray(answer) ||
      Object.keys(answer).length !== 1 || !Array.isArray(answer.answers)) throw failure('CHECKPOINT_REVIEW_INVALID');
  const seen = new Set();
  for (const item of answer.answers) {
    const target = mapping.get(item?.id);
    if (!target || seen.has(item.id)) throw failure('CHECKPOINT_EVIDENCE_UNGROUNDED');
    seen.add(item.id);
    grouped[target.index].push({ ...item, id: target.id });
  }
  return prepared.map((item, index) => approveCommandCheckpoints(item, { answers: grouped[index], sources, originals }));
}

// Recheck a previously approved checkpoint receipt during later evolution.
// The historical pre-state and post-state are retained independently, so a
// future version cannot silently change an effect merely because its status
// still says "ok". This function does not authorize any further policy change.
export function recheckCommandCheckpoints(receipt, { contract, sources, now, externDir }) {
  if (!receipt?.scenario || !Array.isArray(receipt.checkpoints) ||
      receipt.checkpoints.length !== receipt.scenario.steps?.length) throw failure('CHECKPOINT_RECEIPT_INVALID');
  for (const [index, saved] of receipt.checkpoints.entries()) {
    const original = receipt.scenario.steps[index];
    if (saved.step !== index + 1 || !saved.initial || !saved.after || !saved.expected) throw failure('CHECKPOINT_RECEIPT_INVALID');
    if (saved.probe) {
      const source = sources.find(item => item.kind !== 'question' && item.text === saved.evidence?.source);
      if (!original.command || saved.probe !== `checkpoint${index + 1}` || !source ||
          typeof saved.evidence?.quote !== 'string' || !saved.evidence.quote.trim() ||
          !source.text.includes(saved.evidence.quote) || !isDeepStrictEqual(saved.expected,
            { status: 'denied', code: 'GUARD', ruleId: original.command })) throw failure('CHECKPOINT_RECEIPT_INVALID');
    } else if (saved.evidence || !isDeepStrictEqual(saved.expected, original.expect)) {
      throw failure('CHECKPOINT_RECEIPT_INVALID');
    }
    const scene = { id: `preservationRecheck${index + 1}`, sources: [], initial: saved.initial, steps: [original] };
    const fixture = instrument(contract, scene);
    try {
      using kernel = openKernel(fixture.contract, { now, externDir, scenarioId: scene.id });
      const before = kernel.stateDigest();
      const actual = invoke(kernel, original);
      if (!isDeepStrictEqual(actual, saved.expected) ||
          (original.command && actual.status !== 'ok' && before !== kernel.stateDigest()) ||
          !isDeepStrictEqual(snapshot(kernel, fixture), saved.after)) {
        throw failure('CHECKPOINT_RECHECK_CHANGED', { rule: receipt.scenario.id, step: index + 1 });
      }
    } catch (error) {
      if (error.code === 'BUSINESS_REGRESSION') throw error;
      throw failure('CHECKPOINT_RECHECK_FAILED', { rule: receipt.scenario.id, step: index + 1, cause: error.code ?? 'REPLAY_FAILED' });
    }
  }
  return { held: receipt.checkpoints.length };
}

function uniqueHistoricalScenes(entries) {
  return entries.filter((entry, index) => entries.findIndex(other =>
    isDeepStrictEqual(other.scenario, entry.scenario) && isDeepStrictEqual(other.sources, entry.sources)) === index);
}

export function commandCheckpointHistory(previous) {
  const verification = previous.verification;
  return uniqueHistoricalScenes([
    ...(previous.contract.scenarios ?? []).map(scenario => ({ scenario, sources: previous.contract.sources })),
    ...(verification?.scenarios ?? []).filter(scenario => verification.passedIds?.includes(scenario.id))
      .map(scenario => ({ scenario, sources: verification.sources })),
    ...(verification?.preservationHistory ?? []).map(item => ({ scenario: item.scenario, sources: item.sources })),
  ]);
}

function hasTrustedSources(sources, originals) {
  return Array.isArray(sources) && Array.isArray(originals) &&
    sources.some(source => source.kind !== 'question' && originals.includes(source.text));
}

// Historical external code needs a separately versioned source directory.
// Until integration supplies that evidence, do not replay it with a newer dir.
function requireInline(spec) {
  if (Object.keys(spec.extern ?? {}).length ||
      [...(spec.contract?.commands ?? []), ...(spec.contract?.queries ?? [])].some(item => item.impl)) {
    throw failure('CHECKPOINT_EXTERN_UNSUPPORTED');
  }
}

// Prepare every historical control together; no caller may cherry-pick the
// one failing step and thereby lose unrelated historical checks.
export async function recoverCommandCheckpoints({ previous, candidate, originals, ask, beforeExtern, afterExtern, trustedVersion, trustedOriginals }) {
  const verification = candidate?.verification;
  if (!previous?.contract || !candidate?.contract || !verification?.aligned || verification.strictAligned === false ||
      verification.denialDifferences?.length || !Array.isArray(verification.scenarios) ||
      !verification.scenarios.length || !Array.isArray(verification.passedIds) ||
      !verification.scenarios.every(scene => verification.passedIds.includes(scene.id)) ||
      !hasTrustedSources(verification.sources, originals)) throw failure('CHECKPOINT_VERIFICATION_UNAVAILABLE');
  if (!validValue({ type: 'time', required: true }, verification.now)) throw failure('CHECKPOINT_CLOCK_INVALID');
  requireInline(previous);
  requireInline(candidate);
  try {
    const overlay = testContract(candidate.contract, verification);
    if (!replay(overlay, overlay.scenarios, { now: verification.now, externDir: afterExtern }).passed) {
      throw failure('CHECKPOINT_VERIFICATION_CHANGED');
    }
  } catch (error) {
    if (error.code === 'BUSINESS_REGRESSION') throw error;
    throw failure('CHECKPOINT_VERIFICATION_UNAVAILABLE');
  }
  if (!Number.isSafeInteger(previous.number) || previous.number < 1 || typeof trustedVersion !== 'function') {
    throw failure('CHECKPOINT_VERSION_ANCHOR_REQUIRED');
  }
  const adopted = trustedVersion(previous.number);
  if (!adopted || adopted.number !== previous.number || adopted.request !== previous.request ||
      !isDeepStrictEqual(adopted.contract, previous.contract) || !isDeepStrictEqual(adopted.verification, previous.verification) ||
      !isDeepStrictEqual(adopted.extern ?? {}, previous.extern ?? {})) {
    throw failure('CHECKPOINT_VERSION_ANCHOR_MISMATCH');
  }
  recheckPersistedCommandCheckpoints(previous, candidate, { beforeExtern, afterExtern, trustedVersion, trustedOriginals });
  const priorReceipts = previous.verification?.preservationCommandCheckpoints ?? [];
  const history = commandCheckpointHistory(previous);
  if (!history.length || history.length > 32) throw failure('CHECKPOINT_HISTORY_UNAVAILABLE');
  const prepared = history.map(({ scenario, sources }) => prepareCommandCheckpoints({
    before: previous.contract, after: candidate.contract, scenario, sources, now: verification.now, beforeExtern, afterExtern,
  }));
  // Only actual current-turn statements and answers are trusted here. Other
  // entries in a generated plan can be stale or model-authored and must not
  // influence the independent decision about the newly rejected operation.
  const reviewSources = verification.sources.filter(source => source.kind !== 'question' && originals.includes(source.text));
  const receipts = await reviewCommandCheckpointBatch(prepared, { ask, sources: reviewSources, originals });
  const previousContractHash = digest(previous.contract);
  const additions = receipts.map((receipt, index) => ({ sources: structuredClone(history[index].sources), receipt,
    binding: { priorVersion: previous.number, priorRequest: previous.request, priorContractHash: previousContractHash,
      priorSources: structuredClone(previous.verification?.sources ?? []), originals: [...originals], replayNow: verification.now } }));
  return { ...candidate, verification: { ...verification,
    preservationCommandCheckpoints: [...structuredClone(priorReceipts), ...additions] } };
}

// Rebuild every saved receipt against its originating adopted version and
// resolve its prior contract through the caller's trusted version store.
export function verifyPersistedCommandCheckpoints(previous, { externDir, trustedVersion, trustedOriginals }) {
  const entries = previous.verification?.preservationCommandCheckpoints ?? [];
  if (!Array.isArray(entries) || entries.length > 64) throw failure('CHECKPOINT_RECEIPT_INVALID');
  if (entries.length && (typeof trustedVersion !== 'function' || !Number.isSafeInteger(previous.number))) {
    throw failure('CHECKPOINT_VERSION_ANCHOR_REQUIRED');
  }
  const adopted = entries.length ? trustedVersion(previous.number) : previous;
  if (entries.length && (!adopted || adopted.number !== previous.number || adopted.request !== previous.request ||
      !isDeepStrictEqual(adopted.contract, previous.contract) || !isDeepStrictEqual(adopted.verification, previous.verification) ||
      !isDeepStrictEqual(adopted.extern ?? {}, previous.extern ?? {}))) {
    throw failure('CHECKPOINT_VERSION_ANCHOR_MISMATCH');
  }
  if (entries.length && typeof trustedOriginals !== 'function') throw failure('CHECKPOINT_SOURCE_ANCHOR_REQUIRED');
  for (const item of entries) {
    const binding = item?.binding;
    if (!Number.isSafeInteger(binding?.priorVersion) || binding.priorVersion < 1 || binding.priorVersion >= previous.number ||
        !Array.isArray(binding.priorSources) || !Array.isArray(binding.originals) ||
        !binding.originals.length || !binding.originals.every(text =>
          previous.verification.sources?.some(source => source.kind !== 'question' && source.text === text))) {
      throw failure('CHECKPOINT_RECEIPT_INVALID');
    }
    const origin = trustedVersion(binding.priorVersion + 1);
    const stored = origin?.verification?.preservationCommandCheckpoints ?? [];
    if (!origin || origin.number !== binding.priorVersion + 1 || stored.filter(entry => isDeepStrictEqual(entry, item)).length !== 1) {
      throw failure('CHECKPOINT_ORIGIN_MISSING');
    }
    const recorded = trustedOriginals(origin.number);
    if (!Array.isArray(recorded) || !binding.originals.every(text => recorded.includes(text))) {
      throw failure('CHECKPOINT_SOURCE_ANCHOR_MISMATCH');
    }
    if (!validValue({ type: 'time', required: true }, binding.replayNow) || binding.replayNow !== origin.verification?.now) {
      throw failure('CHECKPOINT_BINDING_CHANGED');
    }
    const prior = trustedVersion(binding.priorVersion);
    if (!prior || prior.number !== binding.priorVersion || prior.request !== binding.priorRequest ||
        digest(prior.contract) !== binding.priorContractHash ||
        !isDeepStrictEqual(prior.verification?.sources ?? [], binding.priorSources)) {
      throw failure('CHECKPOINT_VERSION_ANCHOR_MISMATCH');
    }
    requireInline(prior);
    requireInline(origin);
    const candidate = { contract: origin.contract, verification: {
      sources: origin.verification.sources, now: binding.replayNow, preservationCommandCheckpoints: [item],
    } };
    verifyCommandCheckpointBinding({ previous: prior, candidate, scenario: item.receipt.scenario,
      sources: item.sources, originals: binding.originals, beforeExtern: externDir, afterExtern: externDir });
  }
  return { held: entries.length };
}

// An accepted prior receipt can survive a later change only when it still
// replays exactly. Changed receipts stay on the conservative path until a new
// independently reviewed, version-anchored replacement is available.
export function recheckPersistedCommandCheckpoints(previous, candidate, { beforeExtern, afterExtern, trustedVersion, trustedOriginals }) {
  verifyPersistedCommandCheckpoints(previous, { externDir: beforeExtern, trustedVersion, trustedOriginals });
  requireInline(candidate);
  let held = 0;
  for (const item of previous.verification?.preservationCommandCheckpoints ?? []) {
    held += recheckCommandCheckpoints(item.receipt, { contract: candidate.contract,
      sources: candidate.verification?.sources ?? [], now: item.binding.replayNow, externDir: afterExtern }).held;
  }
  return { held };
}

// Integration calls this only after its normal scope and role checks. Rebuild
// the old synthetic trace and bind every state/result to it; persisted or
// model-authored metadata alone never becomes evidence of the old behavior.
export function verifyCommandCheckpointBinding({ previous, candidate, scenario, sources, originals, beforeExtern, afterExtern }) {
  const verification = candidate?.verification;
  const entries = verification?.preservationCommandCheckpoints ?? [];
  const matching = entries.filter(item => isDeepStrictEqual(item.sources, sources) && isDeepStrictEqual(item.receipt?.scenario, scenario));
  if (matching.length !== 1 || !hasTrustedSources(verification?.sources, originals)) throw failure('CHECKPOINT_BINDING_MISSING');
  const binding = matching[0].binding;
  const expectedHash = digest(previous.contract);
  if (!binding || binding.priorVersion !== previous.number || binding.priorRequest !== previous.request ||
      binding.priorContractHash !== expectedHash ||
      !validValue({ type: 'time', required: true }, binding.replayNow) || binding.replayNow !== verification.now ||
      !isDeepStrictEqual(binding.priorSources, previous.verification?.sources ?? []) ||
      !isDeepStrictEqual(binding.originals, originals)) throw failure('CHECKPOINT_BINDING_CHANGED');
  const prepared = prepareCommandCheckpoints({ before: previous.contract, after: candidate.contract, scenario, sources,
    now: verification.now, beforeExtern, afterExtern });
  const receipt = matching[0].receipt;
  const answers = prepared.probes.map(probe => {
    const checkpoint = receipt.checkpoints.find(item => item.probe === probe.id);
    const proof = checkpoint?.evidence;
    const source = verification.sources.find(item => item.kind !== 'question' && item.text === proof?.source && originals.includes(item.text));
    return { id: probe.id, outcome: 'deny', source: source?.id, quote: proof?.quote };
  });
  const rebuilt = approveCommandCheckpoints(prepared, { answers, sources: verification.sources, originals });
  if (!isDeepStrictEqual(rebuilt, receipt)) throw failure('CHECKPOINT_BINDING_CHANGED');
  recheckCommandCheckpoints(receipt, { contract: candidate.contract, sources: verification.sources,
    now: verification.now, externDir: afterExtern });
  return { held: receipt.checkpoints.length, changed: prepared.probes.length };
}
