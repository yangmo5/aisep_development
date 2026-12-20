import {EventStream} from '../api.js';

import {DEVELOPMENT_PROMPT} from './development-request.js';
export {DEVELOPMENT_PROMPT};
const clone = value => structuredClone(value);
const array = value => Array.isArray(value) ? value : [];
const hashPattern = /^[a-f0-9]{64}$/;
const deploymentSourceFields = ['inputHash', 'specHash', 'verifiedPinsHash', 'releaseHash', 'baselineId'];
const fail = (code, message) => Object.assign(new Error(message), {code});

export function currentProjectDeployment(lifecycle, projectId) {
  if (lifecycle?.schema !== 'aisep-project-lifecycle/1' || lifecycle.projectId !== projectId) return null;
  const deployment = lifecycle?.deployment;
  const development = lifecycle.development;
  const graph = development?.taskGraph;
  const packageIdentity = development?.packageIdentity;
  const packageSource = packageIdentity ? {inputHash: development.inputHash,
    specHash: packageIdentity.specHash ?? null, verifiedPinsHash: packageIdentity.verifiedPinsHash ?? null,
    releaseHash: packageIdentity.releaseHash ?? null, baselineId: packageIdentity.baselineId ?? null} : null;
  const matches = (actual, expected) => Boolean(actual && expected && deploymentSourceFields.every(key =>
    Object.hasOwn(actual, key) && actual[key] === expected[key]));
  if (graph && (graph.schema !== 'aisep-development-task-graph/1' || graph.current !== true)) return null;
  const source = graph?.source ?? packageSource;
  return deployment?.schema === 'aisep-project-deployment/1' && deployment.projectId === projectId &&
    deployment.supported === true && deployment.current === true && development?.current === true &&
    hashPattern.test(deployment.inputHash || '') && deployment.inputHash === development.inputHash &&
    source?.inputHash === development.inputHash && matches(deployment.source, source) &&
    (!packageSource || matches(source, packageSource)) &&
    hashPattern.test(deployment.buildHash || '') && deployment.buildHash === lifecycle.preview?.buildHash &&
    /^rev_\d+$/u.test(deployment.revision || '') && deployment.revision === lifecycle.preview?.revision ? deployment : null;
}

// This controller contains no requirement model, sample data, or business inference.
// The server owns phase, source identity, action eligibility and execution results.
export function createProjectSession({api, onState, onError, onEvent, shouldInspectBuild=()=>true,
  schedule = (fn, delay) => globalThis.setTimeout(fn, delay),
  cancel = id => globalThis.clearTimeout(id),
  createStream = options => new EventStream(options), storage} = {}) {
  if (typeof api !== 'function') throw new TypeError('A project API is required.');
  let generation = 0, readVersion = 0, loadVersion = 0, destroyed = false;
  let pendingLoad = null, pendingInspection = null, refreshVersion = 0;
  let stream = null, reconnectTimer = null, refreshTimer = null, reconnectAttempts = 0;
  let phaseOverride = null, phaseOverrideKey = null, restoredPhaseKey = null;
  const observedRuns = new Map();
  let observedRunSeq = 0;
  let state = empty('');
  function empty(projectId) {
    return {projectId, lifecycle: null, events: [], lastSeq: 0, interactionPhase: 'requirements', phaseReady: false,
      loading: false, busy: null, error: null, connection: 'idle', observedRun: null, previewSource: null,
      buildInspection: null, buildInspectionLoading: false, buildInspectionError: null,
      lifecycleStale: true, lifecycleRefreshPending: false};
  }
  const context = () => ({projectId: state.projectId, generation});
  const current = identity => !destroyed && identity.generation === generation && identity.projectId === state.projectId;
  const base = identity => '/api/projects/' + encodeURIComponent(identity.projectId);
  const snapshot = () => clone(state);
  const emit = () => { if (!destroyed) onState?.(snapshot()); };
  function updatePhase() {
    const source = state.previewSource ? {interactionPhase:'development'} : state.lifecycle;
    const phase = ['requirements', 'development', 'delivered'].includes(source?.interactionPhase)
      ? source.interactionPhase : source?.development?.current === true
        ? source.delivery?.confirmed === true ? 'delivered' : 'development' : 'requirements';
    state.interactionPhase = phaseOverride ?? phase;
  }
  function report(error, action, identity) {
    if (!current(identity)) return;
    state.error = {message: error?.message || String(error), code: error?.code || error?.payload?.error || 'PROJECT_SESSION_FAILED',
      status: error?.status || 0, action};
    emit();
    onError?.(clone(state.error));
  }
  const phaseKey = (projectId, inputHash) => hashPattern.test(inputHash || '')
    ? 'aisep.project.interaction-phase.v1.' + encodeURIComponent(projectId) + '.' + inputHash : null;
  const phaseStorage = () => storage === undefined ? globalThis.localStorage : storage;
  function preference(work, identity) {
    try { return work(phaseStorage()); }
    catch {
      report(fail('PROJECT_PHASE_STORAGE_FAILED', 'The discussion mode could not be saved or restored. The current draft is retained in this session.'), 'storage', identity);
      return null;
    }
  }
  function removePhase(key, identity) {
    if (key) preference(target => target?.removeItem(key), identity);
  }
  function savePhase(key, inputHash, identity) {
    preference(target => target?.setItem(key, JSON.stringify({schema: 'aisep-project-interaction-phase/1',
      projectId: identity.projectId, inputHash, phase: 'requirements'})), identity);
  }
  function restorePhase(value, identity) {
    const inputHash = value.development?.inputHash;
    const key = phaseKey(identity.projectId, inputHash);
    // An unreadable input is not a new adoption. Retain a deliberate discussion
    // until a verified input identity or an explicit user action replaces it.
    if (!key || phaseOverrideKey && phaseOverrideKey !== key && value.development?.current !== true) {
      state.phaseReady = true;
      return;
    }
    if (phaseOverride === 'requirements' && !phaseOverrideKey) {
      if (value.development?.current === true) {
        phaseOverrideKey = restoredPhaseKey = key;
        savePhase(key, inputHash, identity);
      }
      state.phaseReady = true;
      return;
    }
    const previousReadError = state.error?.code === 'PROJECT_PHASE_STORAGE_FAILED' ? state.error : null;
    if (phaseOverrideKey && phaseOverrideKey !== key) {
      removePhase(phaseOverrideKey, identity);
      phaseOverride = phaseOverrideKey = null;
    }
    if (restoredPhaseKey === key && state.phaseReady) return;
    phaseOverride = phaseOverrideKey = null;
    state.phaseReady = false;
    const restored = preference(target => {
      const raw = target?.getItem(key);
      if (!raw) return true;
      // On a corrupt saved choice, keep the explicit requirements boundary until
      // it is deliberately cleared instead of routing a new requirement to code.
      phaseOverride = 'requirements';
      phaseOverrideKey = key;
      const saved = JSON.parse(raw);
      if (saved?.schema !== 'aisep-project-interaction-phase/1' || saved.projectId !== identity.projectId ||
          saved.inputHash !== inputHash || saved.phase !== 'requirements' ||
          Object.keys(saved).some(field => !['schema', 'projectId', 'inputHash', 'phase'].includes(field))) {
        throw fail('PROJECT_PHASE_STORAGE_FAILED', 'The saved discussion mode is invalid.');
      }
      return true;
    }, identity);
    if (restored === true) {
      restoredPhaseKey = key;
      state.phaseReady = true;
      if (previousReadError && state.error === previousReadError) state.error = null;
    }
  }
  function clearTimers() {
    if (reconnectTimer !== null) cancel(reconnectTimer);
    if (refreshTimer !== null) cancel(refreshTimer);
    reconnectTimer = refreshTimer = null;
  }
  function closeStream() { stream?.close(); stream = null; }
  const terminalRun = status => ['completed', 'failed', 'stopped', 'finished'].includes(status);
  const deferLifecycle = () => Boolean(state.observedRun && state.observedRun.status !== 'waiting_user' &&
    !terminalRun(state.observedRun.status));
  function markLifecyclePending() {
    state.lifecycleStale = state.lifecycleRefreshPending = true;
  }
  function observeRunEvent(event) {
    const id = event.runId;
    if (typeof id !== 'string' || !id) return true;
    const prior = observedRuns.get(id);
    if (prior && event.seq <= prior.seq) return false;
    const type = event.type;
    const status = type === 'run_finished' ? (terminalRun(event.payload?.status) ? event.payload.status : 'finished')
      : type === 'question_asked' ? 'waiting_user'
        : type === 'harness_termination_unknown' ? 'blocked'
          : ['run_started', 'harness_attempt_started', 'question_answered', 'question_answer_resumed', 'question_cancelled'].includes(type)
            ? 'running' : null;
    if (!status) {
      if (prior) observedRuns.set(id, {...prior, seq: event.seq});
      return false;
    }
    observedRuns.set(id, {seq: event.seq, status});
    const selected = state.observedRun;
    // A terminal record for an older run cannot release a newer writer. Late
    // history is still retained in the transcript without replacing its status.
    if ((selected && selected.id !== id && !['run_started', 'harness_attempt_started'].includes(type)) || event.seq < observedRunSeq) return false;
    observedRunSeq = event.seq;
    state.observedRun = {id, status};
    return status === 'waiting_user' || terminalRun(status);
  }
  function observeLifecycleRun(value) {
    const active = value.execution?.activeRun;
    if (active?.id && !terminalRun(observedRuns.get(active.id)?.status)) {
      const status = active.status || 'running';
      state.observedRun = {id: active.id, status};
      observedRunSeq = state.lastSeq;
      observedRuns.set(active.id, {seq: state.lastSeq, status});
    } else if (!active && state.observedRun && !terminalRun(state.observedRun.status)) state.observedRun = null;
  }
  function observeAdmission(id, sinceSeq) {
    if (typeof id !== 'string' || !id) return;
    const observed = observedRuns.get(id);
    // A question or terminal event may precede its HTTP admission response.
    if (observed && (observed.seq > sinceSeq || terminalRun(observed.status))) return;
    state.observedRun = {id, status: 'running'};
    observedRunSeq = state.lastSeq;
    observedRuns.set(id, {seq: state.lastSeq, status: 'running'});
    markLifecyclePending();
    readVersion++;
  }
  function readBuildInspection(identity) {
    if (!current(identity) || state.lifecycle) return Promise.resolve(false);
    if (pendingInspection && current(pendingInspection.identity)) return pendingInspection.promise;
    const request = {identity, promise: null};
    pendingInspection = request;
    state.buildInspectionLoading = true;
    state.buildInspectionError = null;
    request.promise = Promise.resolve().then(() => api(base(identity) + '/build-inspection')).then(value => {
      if (!current(identity) || pendingInspection !== request || state.lifecycle) return false;
      if (value?.schema !== 'aisep-build-inspection/1' || value.verification?.status !== 'pending' ||
          value.development?.current !== false) {
        throw fail('BUILD_INSPECTION_INVALID', 'The pending task inspection is unavailable.');
      }
      if (value.projectId !== identity.projectId) {
        throw fail('BUILD_INSPECTION_PROJECT_MISMATCH', 'The task inspection belongs to another project.');
      }
      // Inspection is a separate, unverified read model. It never establishes
      // lifecycle authority, interaction phase or eligibility for an action.
      state.buildInspection = value;
      return true;
    }).catch(error => {
      if (current(identity) && pendingInspection === request && !state.lifecycle) {
        state.buildInspectionError = {message: error?.message || String(error),
          code: error?.code || error?.payload?.error || 'BUILD_INSPECTION_FAILED', status: error?.status || 0};
      }
      return false;
    }).finally(() => {
      if (pendingInspection !== request) return;
      pendingInspection = null;
      if (!current(identity)) return;
      state.buildInspectionLoading = false;
      emit();
    });
    return request.promise;
  }
  async function readLifecycle(identity, {authority = false} = {}) {
    if (!authority && deferLifecycle()) { markLifecyclePending(); return null; }
    const ticket = ++readVersion;
    const value = await api(base(identity) + '/lifecycle');
    if (!current(identity)) return null;
    if (value?.schema !== 'aisep-project-lifecycle/1') throw fail('LIFECYCLE_SCHEMA_INVALID', 'The project lifecycle is unavailable.');
    if (value.projectId !== identity.projectId) throw fail('LIFECYCLE_PROJECT_MISMATCH', 'The lifecycle belongs to another project.');
    if (ticket === readVersion) {
      state.lifecycle = value;
      if(!value.execution?.activeRun)state.previewSource = null;
      state.buildInspection = state.buildInspectionError = null;
      state.buildInspectionLoading = false;
      observeLifecycleRun(value);
      syncPreview(identity);
      state.lifecycleStale = state.lifecycleRefreshPending = deferLifecycle();
      restorePhase(value, identity);
      updatePhase();
    }
    return value;
  }
  function syncPreview(identity){
    if(state.previewSource&&terminalRun(state.observedRun?.status)&&state.previewSource.runId===state.observedRun.id){
      state.previewSource.syncing=true;
      return;
    }
    // On reload, the ordinary lifecycle read waits for generation to finish.
    // Bind a discussion preference to the admitted input without granting
    // authority to build, approve or deploy from events.
    if (deferLifecycle() && state.previewSource?.runId !== state.observedRun.id) {
      const runId=state.observedRun.id;
      const pin=state.events.findLast(e=>e.runId===runId&&e.type==='run_started')?.payload;
      state.previewSource=null;
      if(pin?.packageIdentity?.source==='confirmed-space-release'&&hashPattern.test(pin.inputHash)&&hashPattern.test(pin.developmentInputHash)){
        state.previewSource={runId,inputHash:pin.inputHash,version:/^V[1-9]\d*$/u.test(pin.businessVersion)?pin.businessVersion:null};
        restorePhase({development:{inputHash:pin.inputHash}},identity);
        updatePhase();
      }
    }
  }
  function ingest(batch, identity) {
    if (!current(identity)) return;
    const known = new Set(state.events.map(event => event.seq));
    const accepted = [];
    for (const event of array(batch)) {
      const owner = event?.projectId || event?.project_id || event?.payload?.projectId;
      if (!event || owner && owner !== identity.projectId || !Number.isSafeInteger(event.seq) || event.seq < 1 || known.has(event.seq)) continue;
      known.add(event.seq);
      accepted.push(event);
    }
    if (!accepted.length) return;
    accepted.sort((a, b) => a.seq - b.seq);
    state.events = [...state.events, ...accepted].sort((a, b) => a.seq - b.seq);
    state.lastSeq = Math.max(state.lastSeq, ...accepted.map(event => event.seq));
    let refresh = false;
    for (const event of accepted) refresh = observeRunEvent(event) || refresh;
    syncPreview(identity);
    if (refresh || deferLifecycle()) scheduleRefresh(identity);
    for (const event of accepted) onEvent?.(clone(event));
    emit();
  }
  async function backfill(identity, after = state.lastSeq) {
    let cursor = after;
    while (current(identity)) {
      const result = await api(base(identity) + '/trajectory?after=' + cursor + '&limit=500');
      if (!current(identity)) return false;
      const batch = array(result?.events);
      ingest(batch, identity);
      const next = batch.reduce((value, event) => Number.isSafeInteger(event?.seq) ? Math.max(value, event.seq) : value, cursor);
      if (batch.length < 500 || next <= cursor) return true;
      cursor = next;
    }
    return false;
  }
  function scheduleRefresh(identity) {
    if (!current(identity)) return;
    refreshVersion++;
    readVersion++;
    markLifecyclePending();
    if (deferLifecycle()) {
      if (refreshTimer !== null) { cancel(refreshTimer); refreshTimer = null; }
      return;
    }
    if ((pendingLoad && current(pendingLoad.identity)) || refreshTimer !== null) return;
    refreshTimer = schedule(async () => {
      refreshTimer = null;
      if (current(identity)) await load();
    }, 300);
  }
  function connect(identity) {
    if (!current(identity) || stream) return;
    state.connection = 'connecting';
    emit();
    const source = createStream({
      url: base(identity) + '/events?after=' + state.lastSeq,
      onOpen: () => {
        if (!current(identity) || stream !== source) return;
        reconnectAttempts = 0;
        state.connection = 'connected';
        emit();
      },
      onEvent: event => {
        if (!current(identity) || stream !== source) return;
        ingest([event], identity);
      },
      onError: () => {
        if (!current(identity) || stream !== source) return;
        closeStream();
        state.connection = 'reconnecting';
        emit();
        if (reconnectTimer !== null) return;
        const delay = Math.min(10000, 700 * (2 ** Math.min(reconnectAttempts++, 4)));
        reconnectTimer = schedule(async () => {
          reconnectTimer = null;
          if (!current(identity)) return;
          try { await load({fresh: true}); }
          catch (error) { report(error, 'load', identity); }
          if (current(identity)) connect(identity);
        }, delay);
      },
    });
    stream = source;
    source.open();
  }
  function load({fresh = false} = {}) {
    if (destroyed || !state.projectId) return Promise.resolve(false);
    if (refreshTimer !== null) { cancel(refreshTimer); refreshTimer = null; }
    if (fresh) {
      refreshVersion++;
      readVersion++;
      markLifecyclePending();
    }
    if (pendingLoad && current(pendingLoad.identity)) return pendingLoad.promise;
    const request = {identity: context(), ticket: ++loadVersion, promise: null};
    let resolve, reject;
    request.promise = new Promise((done, failed) => { resolve = done; reject = failed; }).finally(() => {
      if (pendingLoad === request) pendingLoad = null;
    });
    pendingLoad = request;
    void drainLoad(request).then(resolve, reject);
    return request.promise;
  }
  async function drainLoad({identity, ticket}) {
    state.loading = true;
    if(shouldInspectBuild())void readBuildInspection(identity);
    emit();
    while (current(identity)) {
      // History can reveal a live provider run before the expensive lifecycle
      // request starts. It must not race that request through Promise.all.
      let rejected = null;
      try { await backfill(identity); } catch (error) { rejected = error; }
      if (!current(identity) || ticket !== loadVersion) return false;
      if (deferLifecycle()) {
        markLifecyclePending();
        state.loading = false;
        if (rejected) report(rejected, 'load', identity);
        connect(identity);
        emit();
        if (!current(identity) || ticket !== loadVersion || deferLifecycle()) return false;
        state.loading = true;
        emit();
        continue;
      }
      const version = refreshVersion;
      let value = null;
      try { value = await readLifecycle(identity); } catch (error) { rejected ??= error; }
      if (!current(identity) || ticket !== loadVersion) return false;
      if (deferLifecycle()) {
        markLifecyclePending();
        state.loading = false;
        if (rejected) report(rejected, 'load', identity);
        connect(identity);
        emit();
        if (!current(identity) || ticket !== loadVersion || deferLifecycle()) return false;
        state.loading = true;
        emit();
        continue;
      }
      // Read-only callers share this request. New events or completed writes
      // require a result captured after the change before callers can finish.
      if (version !== refreshVersion) continue;
      state.loading = false;
      if (rejected) { markLifecyclePending(); report(rejected, 'load', identity); }
      else if (state.error?.action === 'load') state.error = null;
      if (value) connect(identity);
      emit();
      if (version === refreshVersion) return current(identity) && !rejected;
      // Publishing state may itself expose a newly arrived completion event.
      if (current(identity)) { state.loading = true; emit(); }
    }
    return false;
  }
  async function setProject(projectId) {
    if (destroyed) return false;
    const id = typeof projectId === 'string' ? projectId : '';
    if (id === state.projectId) return load();
    generation++;
    readVersion++;
    loadVersion++;
    clearTimers();
    closeStream();
    reconnectAttempts = 0;
    observedRuns.clear();
    observedRunSeq = 0;
    phaseOverride = phaseOverrideKey = restoredPhaseKey = null;
    state = empty(id);
    emit();
    return id ? load() : true;
  }
  async function action(name, work) {
    if (destroyed || !state.projectId || state.busy) return false;
    const identity = context();
    state.busy = name;
    state.error = null;
    emit();
    try {
      // Explicit mutations retain fresh source/action preflight. Deferred
      // background snapshots never become action authority.
      const authority = await readLifecycle(identity, {authority: true});
      if (!current(identity) || !authority) return false;
      const sinceSeq = state.lastSeq;
      const result = await work(authority, identity);
      if (!current(identity)) return false;
      if (['start', 'message'].includes(name) && result?.accepted === true) observeAdmission(result.runId, sinceSeq);
      if (name === 'answer' && result?.ok === true) observeAdmission(result.runId || authority.execution?.activeRun?.id, sinceSeq);
      await load({fresh: true});
      return current(identity) ? result : false;
    } catch (error) {
      report(error, name, identity);
      return false;
    } finally {
      if (current(identity)) { state.busy = null; emit(); }
    }
  }
  function requireDevelopment(authority) {
    if (!state.phaseReady) {
      throw fail('PROJECT_PHASE_STORAGE_FAILED', 'Restore the saved discussion mode before sending an engineering message.');
    }
    if (phaseOverride === 'requirements' || authority.development?.current !== true || !hashPattern.test(authority.development?.inputHash || '')) {
      throw fail('DEVELOPMENT_NOT_CURRENT', 'The current adopted development input is required.');
    }
  }
  function requirePermission(authority, name) {
    if (authority.permittedActions?.[name] !== true) throw fail('LIFECYCLE_ACTION_UNAVAILABLE', 'This action is currently unavailable.');
  }
  function startDevelopment() {
    return action('start', (authority, identity) => {
      requireDevelopment(authority);
      requirePermission(authority, 'start');
      const inputHash = authority.development.inputHash;
      return api(base(identity) + '/messages', {method: 'POST', body: {
        text: DEVELOPMENT_PROMPT + '\nDevelopment input: ' + inputHash, expectedDevelopmentInputHash: inputHash,
      }});
    });
  }
  function sendEngineering(fields = {}) {
    return action('message', (authority, identity) => {
      requireDevelopment(authority);
      if (authority.execution?.busy === true || authority.execution?.activeRun) throw fail('busy', 'Another run is active.');
      const text = typeof fields.text === 'string' ? fields.text : '';
      const images = array(fields.images);
      if (text.length > 20000) throw fail('ENGINEERING_MESSAGE_TOO_LONG', 'Submit up to 20,000 characters at a time. The complete draft is retained.');
      if (!text.trim() && !images.length) throw fail('ENGINEERING_MESSAGE_EMPTY', 'Enter a message or attach an image.');
      return api(base(identity) + '/messages', {method: 'POST', body: {text, ...(images.length ? {images} : {}),
        ...(images.length && Array.isArray(fields.imageDescriptions) ? {imageDescriptions: fields.imageDescriptions} : {}),
        expectedDevelopmentInputHash: authority.development.inputHash}});
    });
  }
  function deploy() {
    return action('deploy', (authority, identity) => {
      requireDevelopment(authority);
      requirePermission(authority, 'deploy');
      const deployment = currentProjectDeployment(authority, identity.projectId);
      if (!deployment) throw fail('PROJECT_DEPLOYMENT_NOT_CURRENT', 'The current deployment source changed. Refresh and try again.');
      if (!['ready', 'stopped', 'failed'].includes(deployment.status)) {
        throw fail('PROJECT_DEPLOYMENT_NOT_READY', 'This version is not ready to deploy.');
      }
      return api(base(identity) + '/deployment', {method: 'POST', body: {
        expectedInputHash: deployment.inputHash, expectedRevision: deployment.revision, expectedBuildHash: deployment.buildHash,
      }});
    });
  }
  const existingAction = (name, path, body = {}) => action(name, (authority, identity) => {
    requirePermission(authority, name);
    return api(base(identity) + path, {method: 'POST', body});
  });
  function answerQuestion(questionId, payload) {
    return action('answer', (authority, identity) => {
      const pending = authority.execution?.pendingQuestion;
      if (!pending || (pending.questionId || pending.question_id || pending.id) !== questionId) {
        throw fail('ENGINEERING_QUESTION_STALE', 'This question is no longer pending.');
      }
      return api(base(identity) + '/questions/' + encodeURIComponent(questionId) + '/answer', {method: 'POST', body: payload});
    });
  }
  async function handleAdopted({start = true} = {}) {
    setInteractionPhase(null);
    if (!await load({fresh: true})) return false;
    setInteractionPhase(null);
    return start ? startDevelopment() : snapshot();
  }
  function setInteractionPhase(phase = null) {
    if (destroyed) return;
    if (phase !== null && phase !== 'requirements') throw new TypeError('Only an explicit requirements override is supported.');
    const identity = context();
    const inputHash=state.previewSource?.inputHash??state.lifecycle?.development?.inputHash;
    const key = phaseKey(identity.projectId, inputHash);
    if (phase === null) {
      removePhase(phaseOverrideKey || key, identity);
      phaseOverrideKey = null;
      restoredPhaseKey = key;
    } else {
      phaseOverrideKey = key;
      restoredPhaseKey = key;
      if (key) savePhase(key, inputHash, identity);
    }
    phaseOverride = phase;
    state.phaseReady = Boolean(state.lifecycle||state.previewSource);
    updatePhase();
    emit();
  }
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    generation++;
    clearTimers();
    closeStream();
  }
  return {snapshot, load, setProject, inspectBuild:()=>readBuildInspection(context()), startDevelopment, sendEngineering, deploy, answerQuestion, handleAdopted, setInteractionPhase,
    stop: () => existingAction('stop', '/stop'),
    recheck: () => existingAction('recheck', '/hard-checks'),
    deliver: () => existingAction('deliver', '/deliver-confirm', {confirmedBy: 'user'}), destroy};
}
