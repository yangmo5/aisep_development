import {canonicalHash} from '../../identity.mjs';
import {composeRequirementSlice} from '../incremental-composition.mjs';
import {validateCompiledSpace} from '../drafting/draft-gate.mjs';
import {validateDraft} from '../drafting/draft-schema.mjs';
import {compileDraft} from '../drafting/draft-compiler.mjs';
import {gateCandidate} from '../incremental-composition/gate.mjs';
import {REQUIREMENTS_AGENTS_SCHEMA, clone, immutable, plain, stop, normalizeAgentLimits, sourceHash,
  exactClauses, validateAgentPlan, sharedCanonicalContext, createAgentPacket, validateAgentReview,
  validateAgentBindings, validateRoleAuthorities} from './contracts.mjs';

const compositionDefaults = {maxCandidates: 4096, maxMaterializations: 4096, maxClosureChecks: 1_000_000, maxTrajectorySteps: 65_536};
const diagnosticsFor = error => error.agents?.diagnostic ? [error.agents.diagnostic]
  : error.composition?.diagnostic ? [error.composition.diagnostic]
    : [{code: error.code ?? 'AGENTS_WORKER_FAILED', message: String(error?.message ?? error)}];
function compactJob(job) {
  return {id: job.id, title: job.title, clauseIndexes: job.clauseIndexes, dependsOn: job.dependsOn,
    status: job.status, source: job.packet?.source ?? null, outputHash: job.outputHash ?? null,
    diagnostics: job.diagnostics ?? [], ...(job.composition ? {composition: job.composition} : {})};
}
function checkDraft(result, packet, budgets) {
  if (!plain(result) || typeof result.ok !== 'boolean') stop('AGENTS_DRAFT_INVALID', 'Draft worker must return the native draft result shape.');
  if (!result.ok) {
    const blockers = result.blockers?.length ? result.blockers : result.validation?.diagnostics;
    const error = new Error('Drafting was blocked.');
    error.agents = {status: 'blocked', diagnostic: {code: 'AGENTS_DRAFT_BLOCKED', message: 'Draft worker did not produce a valid candidate.', jobId: packet.id}};
    error.diagnostics = Array.isArray(blockers) ? clone(blockers) : [];
    throw error;
  }
  if (!plain(result.draft) || !plain(result.space)) stop('AGENTS_DRAFT_INVALID', 'Successful drafting requires both native draft and compiled Space.');
  const draft = clone(result.draft);
  const nestedBindings = draft.sliceBindings;
  delete draft.sliceBindings;
  const validation = validateDraft(draft, {inputText: packet.text, requireProposedAssignment: true});
  if (!validation.valid) stop('AGENTS_DRAFT_INVALID', 'The draft does not preserve its source packet or native schema.', {diagnostics: validation.diagnostics});
  if (draft.sources.some(source => source.kind !== 'user_stated' || !packet.text.includes(source.text))) {
    stop('AGENTS_SOURCE_AUTHORITY_INVALID', 'Fresh text sources may only carry verbatim user-stated authority; no answers, imported facts or approvals can be invented.');
  }
  const compiled = compileDraft(draft, {now: result.space.createdAt});
  if (!compiled.space || compiled.diagnostics.length || canonicalHash(compiled.space) !== canonicalHash(result.space)) {
    stop('AGENTS_SOURCE_AUTHORITY_INVALID', 'The supplied compiled Space differs from deterministic compilation of the exact draft.');
  }
  const gate = validateCompiledSpace(result.space);
  if (!gate.ok) stop('AGENTS_DRAFT_INVALID', 'The native compiled-space gate rejected the worker output.', {diagnostics: gate.diagnostics});
  // Native admission checks all declared trajectories, including expectation assertions.
  const admission = gateCandidate(result.space, {budgets: {...compositionDefaults, ...budgets},
    previousQueryIds: new Set(), previousConstraintIds: new Set(), sharedFields: new Set()});
  const bindings = result.sliceBindings ?? nestedBindings ?? [];
  validateAgentBindings(bindings, packet.mode);
  if (result.sliceBindings && nestedBindings && canonicalHash(result.sliceBindings) !== canonicalHash(nestedBindings)) {
    stop('AGENTS_DRAFT_INVALID', 'Top-level and draft slice bindings disagree.');
  }
  return {space: clone(result.space), bindings: clone(bindings), gate: admission};
}

/** Experimental, add-only orchestration. It never persists, accepts or approves a Space. */
export async function runRequirementsAgents({text, baseSpace = null, workers, limits = {}, signal, onEvent, assertCurrent} = {}) {
  const started = Date.now(), jobs = [], diagnostics = [];
  let source = null, expectedBaseHash = null, config, controller, timer, abortHandler, workerCalls = 0, review;
  const emit = event => { if (onEvent) onEvent(immutable(event)); };
  const output = (status, candidateSpace) => ({schema: REQUIREMENTS_AGENTS_SCHEMA, status, ok: status === 'candidate',
    approvalGranted: false, sourceHash: source, baseHash: expectedBaseHash, jobs: clone(jobs), diagnostics: clone(diagnostics),
    ...(review ? {review: clone(review)} : {}), ...(candidateSpace ? {candidateSpace: clone(candidateSpace)} : {}),
    stats: {workerCalls, elapsedMs: Date.now() - started}});
  try {
    config = normalizeAgentLimits(limits);
    controller = new AbortController();
    const cancelled = () => stop(signal?.aborted ? 'AGENTS_CANCELLED' : 'AGENTS_DEADLINE_EXCEEDED',
      signal?.aborted ? 'Requirements-agent run was cancelled.' : 'Requirements-agent run exceeded its whole-run deadline.');
    const check = () => {
      if (signal?.aborted || controller.signal.aborted || Date.now() - started >= config.timeoutMs) cancelled();
    };
    const abortPromise = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => {
        try { cancelled(); } catch (error) { reject(error); }
      }, {once: true});
    });
    // The guard is also consumed between calls; avoid unhandled rejection while synchronous native gates run.
    abortPromise.catch(() => {});
    abortHandler = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', abortHandler, {once: true});
    timer = setTimeout(() => controller.abort(), config.timeoutMs);
    const bounded = async operation => {
      check();
      const value = await Promise.race([Promise.resolve().then(operation), abortPromise]);
      check(); return value;
    };
    const current = async () => {
      check();
      if ((baseSpace ? canonicalHash(baseSpace) : null) !== expectedBaseHash) stop('AGENTS_STALE_BASE', 'The caller baseline changed during drafting.');
      if (assertCurrent) {
        let valid;
        try { valid = await bounded(() => assertCurrent(immutable({sourceHash: source, baseHash: expectedBaseHash}))); }
        catch (error) {
          if (error.agents) throw error;
          stop('AGENTS_STALE_BASE', 'The current-baseline assertion failed.', {reason: String(error?.message ?? error)});
        }
        if (valid === false) stop('AGENTS_STALE_BASE', 'The pinned source or baseline is no longer current.');
      }
      // An async assertion can yield while another caller edits the baseline.
      if ((baseSpace ? canonicalHash(baseSpace) : null) !== expectedBaseHash) stop('AGENTS_STALE_BASE', 'The caller baseline changed during its current-state assertion.');
    };
    const call = async (role, args) => {
      check();
      if (workerCalls >= config.maxWorkerCalls) stop('AGENTS_CALL_BUDGET_EXCEEDED', 'The worker call budget has been exhausted.');
      workerCalls++; emit({type: 'worker-started', worker: role, ...(args.packet ? {jobId: args.packet.id} : {})});
      return bounded(() => workers[role]({...args, signal: controller.signal}));
    };
    if (typeof text !== 'string' || !text.trim() || text.length > config.maxInputChars) stop('AGENTS_INPUT_INVALID', 'Provide nonempty exact source text within the input budget.');
    source = sourceHash(text);
    if (!plain(workers) || ['plan', 'draft', 'review'].some(role => typeof workers[role] !== 'function')) stop('AGENTS_WORKERS_INVALID', 'Independent plan, draft and review workers are required.');
    expectedBaseHash = baseSpace ? canonicalHash(baseSpace) : null;
    let staged = baseSpace ? clone(baseSpace) : null;
    if (staged && !validateCompiledSpace(staged).ok) stop('AGENTS_BASE_INVALID', 'The baseline failed native compiled-space validation.');
    const clauses = exactClauses(text);
    if (!clauses.length) stop('AGENTS_INPUT_INVALID', 'Source text contains no complete native clauses.');
    await current();
    const proposal = await call('plan', {text, clauses: immutable(clauses)});
    const planned = validateAgentPlan(proposal, {clauses, hasBase: !!staged, maxJobs: config.maxJobs});
    jobs.push(...planned.map(job => ({...job, status: 'pending', diagnostics: []})));
    if (workerCalls + jobs.length + 1 > config.maxWorkerCalls) stop('AGENTS_CALL_BUDGET_EXCEEDED', 'The plan exceeds the worker budget including independent review.');
    await current();
    while (jobs.some(job => job.status === 'pending')) {
      await current();
      const completed = new Set(jobs.filter(job => job.status === 'composed').map(job => job.id));
      const ready = jobs.filter(job => job.status === 'pending' && job.dependsOn.every(id => completed.has(id)))
        .slice(0, staged ? config.maxConcurrency : 1);
      if (!ready.length) stop('AGENTS_DEPENDENCY_BLOCKED', 'No pending job has satisfied prerequisites.');
      const context = sharedCanonicalContext(staged, config);
      for (const job of ready) {
        job.packet = createAgentPacket(job, {textHash: source, clauses, baseSpace: staged, sharedContext: context, core: !staged, limits: config});
        job.status = 'running';
      }
      const settled = await Promise.all(ready.map(async job => {
        try {
          const value = await call('draft', {packet: job.packet});
          job.evidence = clone({draft: value?.draft ?? null, meta: value?.meta ?? null,
            blockers: value?.blockers ?? [], attempts: value?.attempts ?? []});
          const verified = checkDraft(value, job.packet, config.composeBudgets);
          job.outputHash = canonicalHash(verified.space); job.gate = verified.gate;
          job.status = 'drafted'; return {job, verified};
        } catch (error) {
          job.status = error.agents?.status === 'failed' || !error.agents && !error.composition ? 'failed' : 'blocked';
          job.diagnostics = [...diagnosticsFor(error), ...(error.diagnostics ?? [])];
          return {job, error};
        }
      }));
      check();
      const failed = settled.find(item => item.error);
      if (failed) {
        diagnostics.push(...settled.filter(item => item.error).flatMap(item => item.job.diagnostics));
        for (const item of settled.filter(item => !item.error)) item.job.status = 'staged-only';
        stop('AGENTS_WAVE_FAILED', 'A drafting wave failed; dependent jobs and review were not dispatched.', {},
          settled.some(item => item.job.status === 'failed') ? 'failed' : 'blocked');
      }
      await current();
      for (const {job, verified} of settled) {
        check();
        if (!staged) staged = verified.space;
        else {
          validateRoleAuthorities(staged, verified.space, verified.bindings);
          const result = composeRequirementSlice({space: staged, sliceSpace: verified.space, sliceId: job.id,
            bindings: verified.bindings, budgets: config.composeBudgets, sliceInputText: job.packet.text});
          job.composition = clone({status: result.status, diff: result.diff, diagnostics: result.diagnostics});
          if (result.status !== 'review') {
            job.status = 'blocked'; job.diagnostics = result.diagnostics;
            stop('AGENTS_COMPOSITION_BLOCKED', 'Native slice composition rejected the staged addition.', {jobId: job.id, diagnostics: result.diagnostics});
          }
          staged = result.candidateSpace;
        }
        job.status = 'composed'; emit({type: 'job-composed', jobId: job.id, candidateHash: canonicalHash(staged)});
      }
    }
    await current();
    const reviewArgs = {text, candidateSpace: immutable(staged), jobs: immutable(jobs.map(compactJob))};
    const requested = JSON.stringify(reviewArgs).length;
    if (requested > config.maxReviewChars) stop('context-budget-blocked', 'The complete candidate and source exceed the independent-review budget.', {requested, limit: config.maxReviewChars});
    const objectIds = new Set();
    const collectIds = value => {
      if (!value || typeof value !== 'object') return;
      if (typeof value.id === 'string') objectIds.add(value.id);
      for (const child of Object.values(value)) collectIds(child);
    };
    collectIds(staged);
    review = validateAgentReview(await call('review', reviewArgs), new Set(jobs.map(job => job.id)), objectIds);
    if (!review.ok) {
      diagnostics.push(...review.findings); stop('AGENTS_REVIEW_REJECTED', 'Independent review rejected the staged candidate.');
    }
    await current();
    emit({type: 'candidate-ready', sourceHash: source, candidateHash: canonicalHash(staged), approvalGranted: false});
    await current();
    return output('candidate', staged);
  } catch (error) {
    diagnostics.push(...diagnosticsFor(error));
    for (const job of jobs) if (job.status === 'pending' || job.status === 'running') job.status = 'skipped';
    return output(error.agents?.status ?? (error.composition ? 'blocked' : 'failed'));
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', abortHandler);
    controller?.abort();
  }
}
