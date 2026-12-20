// The exact default Studio request can be compiled from an adopted model.
// Any unfilled business file, new instruction or repair still needs an author.
import {DEVELOPMENT_PROMPT} from '../../ui/shared/development-request.js';
export function canUseCompiledApplication({task,prompt,images=[],imageEvidence='',continuation}){
  const hash=task?.sourcePins?.inputHash;
  return Boolean(task?.attempt===1 && task.scaffoldSeeded && task.processApplicationPrefilled && task.applicationProfileHash &&
    !task.taskAuthoringHash && !images.length && !imageEvidence && !continuation && /^[a-f0-9]{64}$/u.test(hash) &&
    prompt===DEVELOPMENT_PROMPT+'\nDevelopment input: '+hash);
}
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {canonicalHash} from '../requirements/identity.mjs';
import {ToolRunner} from '../tools.mjs';
import {runRdlDevelopmentChecks} from '../engine2/hard-checks.mjs';
import {writeJsonAtomic} from '../store.mjs';
import {readCurrentDevelopmentInput} from '../core/project-lifecycle.mjs';
import {prepareHarnessTask, assertHarnessTaskCurrent, collectHarnessChanges, importHarnessChanges, harnessCheckInputs} from './task-package.mjs';
import {dispatchApplicationChecks} from '../engine2/application-check-dispatch.mjs';
import {runApplicationTasks} from '../core/task-execution.mjs';
import {saveApplicationDispatch} from '../core/publication-record.mjs';
import {runScaffoldModelAuthor} from './scaffold-model-author.mjs';

const fault = (code, message) => Object.assign(new Error(message), {code});
const text = (value, limit = 2000) => String(value ?? '').slice(0, limit);
const terminalSuccess = new Set(['stop', 'end_turn', 'completed', 'finished']);
const MAX_EVENT_BYTES = 2 * 1024 * 1024;
const MAX_EVENT_PREVIEW = 64 * 1024;
function messageText(data) {
  const content = data?.message?.content ?? data?.text ?? data?.content;
  return typeof content === 'string' ? content
    : Array.isArray(content) ? content.filter(item => item?.type === 'text').map(item => item.text ?? '').join('\n') : '';
}

/**
 * Project an application-delivery failure into bounded repair evidence.
 *
 * The suite identity and its root cause must survive into staged-checks.json, otherwise the
 * next attempt repairs blind. Only bounded, structural text is retained.
 */
export function applicationDeliveryFailureCheck(failure) {
  const hostBlocked=['APPLICATION_DISPATCH_EFFECT_CHECK_REQUIRED','APPLICATION_DISPATCH_EFFECT_RESOURCE_BUSY',
    'APPLICATION_DISPATCH_EFFECT_UNRESOLVED'].includes(failure?.code);
  const suite = typeof failure?.suiteId === 'string' && /^[A-Za-z0-9_.-]{1,120}$/u.test(failure.suiteId) ? failure.suiteId : null;
  const cause = typeof failure?.cause === 'string' && failure.cause ? failure.cause : null;
  const message = typeof failure?.message === 'string' && failure.message ? failure.message : 'Application verification failed.';
  const detail = [suite ? '[suite=' + suite + ']' : null, message.slice(0, 1400), cause ? '(cause: ' + cause.slice(0, 120) + ')' : null]
    .filter(Boolean).join(' ');
  return {id: 'application-delivery', level: 'fail', code: failure?.code ?? 'APPLICATION_VERIFICATION_FAILED',
    message: detail.slice(0, 1600), ...(hostBlocked ? {repairable:false} : {}), ...(suite ? {suiteId: suite} : {}), ...(cause ? {cause} : {})};
}

export class DeepSeekHarnessExecutor {
  constructor({store, events, project, run, workspace, adapter, config = {}, publishRunner = null,
    applicationDelivery = null, dependencyRegistry = null, hooks = {}, images = [], imageEvidence = '', prompt = '', continuation = null,
    modelClient = null, modelSelection = null}) {
    Object.assign(this, {store, events, project, run, workspace, adapter, config, publishRunner,
      applicationDelivery, dependencyRegistry, hooks, images, imageEvidence, prompt: prompt || run.prompt || '', continuation,
      modelClient, modelSelection});
    this.status = 'idle';
    this.promise = null;
    this.pending = null;
    this.controller = new AbortController();
    this.externalActive = false;
    this.stopReason = null;
    this.attempts = [];
    this.authorCalls = 0;
    this.authorUsage = {inputTokens: 0, outputTokens: 0, totalTokens: 0};
  }

  get pendingQuestionId() { return this.pending?.questionId ?? null; }
  get modelCallCount() {
    if (this.attempts.length && this.attempts.every(a => a.executor === 'local')) return 0;
    if (this.config.scaffoldModelAuthor === true) return this.authorCalls;
    return null;
  }
  get toolCallCount() { return this.observedToolCalls ?? 0; }

  start() {
    if (!this.promise) this.promise = this.execute();
    return this.promise;
  }

  stop(reason = 'Stopped by the user.') {
    if (['completed', 'failed', 'stopped'].includes(this.status)) return false;
    this.stopReason = text(reason, 500);
    this.controller.abort(fault('HARNESS_CANCELLED', this.stopReason));
    return true;
  }

  answer(answer) {
    const pending = this.pending;
    if (!pending || answer?.questionId !== pending.questionId) return false;
    let result;
    if (answer.mode === 'option') {
      const option = pending.options.find(item => item.id === answer.value);
      if (!option) return false;
      result = {id: pending.nativeId, selected: [option.label]};
    } else if (answer.mode === 'text' && typeof answer.value === 'string' && answer.value.trim()) {
      if (pending.requiresSelection) return false;
      result = {id: pending.nativeId, selected: [], custom: answer.value};
    } else return false;
    this.pending = null;
    pending.resolve(result);
    return true;
  }

  emit(type, payload = {}) {
    return this.events.append(this.project.id, this.run.id, type, payload);
  }

  assertRunning() {
    if (this.controller.signal.aborted) throw this.controller.signal.reason ?? fault('HARNESS_CANCELLED', 'The execution was stopped.');
  }

  async question(request, {signal = this.controller.signal} = {}) {
    if (!Array.isArray(request?.questions) || !request.questions.length || request.questions.length > 12 || this.pending) {
      throw fault('HARNESS_QUESTION_INVALID', 'The harness returned an invalid or overlapping question batch.');
    }
    const ids = new Set();
    const answers = [];
    for (const item of request.questions) {
      this.assertRunning();
      if (!item || typeof item.id !== 'string' || ids.has(item.id) || typeof item.question !== 'string' || !item.question.trim()) {
        throw fault('HARNESS_QUESTION_INVALID', 'Every engineering question needs a distinct identity and question text.');
      }
      ids.add(item.id);
      if (item.multiSelect) throw fault('HARNESS_QUESTION_UNSUPPORTED', 'The current engineering card supports one selection or free text.');
      if (item.options !== undefined && (!Array.isArray(item.options) || item.options.some(option =>
        !option || typeof option.label !== 'string' || option.label.length > 2000))) {
        throw fault('HARNESS_QUESTION_INVALID', 'Engineering option labels must be bounded text without truncation.');
      }
      const options = (item.options ?? []).map((option, index) => ({id: `option-${index + 1}`, label: option.label, description: text(option.description, 1000)}));
      if (options.length > 12 || options.some(option => !option.label)) throw fault('HARNESS_QUESTION_INVALID', 'Invalid engineering question options.');
      const questionId = `hq_${randomUUID().replaceAll('-', '')}`;
      let answered = false;
      try {
        const answer = await new Promise((resolve, reject) => {
          const cancel = () => {
            if (this.pending?.questionId === questionId) this.pending = null;
            reject(signal.reason ?? fault('HARNESS_QUESTION_CANCELLED', 'The harness stopped waiting for this question.'));
          };
          const finish = value => {
            signal.removeEventListener('abort', cancel);
            resolve(value);
          };
          this.pending = {questionId, nativeId: item.id, options,
            requiresSelection: item.intent?.kind === 'approval', resolve: finish};
          signal.addEventListener('abort', cancel, {once: true});
          if (signal.aborted) return cancel();
          this.status = 'waiting_user';
          this.store.updateRun(this.project.id, this.run.id, {status: 'waiting_user'});
          this.store.updateProject(this.project.id, current => ({...current,
            clarification: {...current.clarification, pendingQuestionId: questionId}}));
          this.emit('question_asked', {questionId, question: text(item.question, 8000), options,
            allowFreeText: item.intent?.kind !== 'approval', why: text(item.detail, 8000), mode: 'engineering',
            harness: {requestId: request.requestId, sessionId: request.sessionId, nativeQuestionId: item.id}});
        });
        answers.push(answer);
        answered = true;
        this.assertRunning();
      } finally {
        if (this.pending?.questionId === questionId) this.pending = null;
        if (!this.controller.signal.aborted) {
          this.status = 'running';
          this.store.updateRun(this.project.id, this.run.id, {status: 'running'});
        }
        this.store.updateProject(this.project.id, current => ({...current,
          clarification: {...current.clarification,
            pendingQuestionId: current.clarification?.pendingQuestionId === questionId ? null : current.clarification?.pendingQuestionId}}));
        if (!answered) this.emit('question_cancelled', {questionId, mode: 'engineering', reason: 'The harness stopped waiting for this question.'});
      }
    }
    return {answers};
  }

  observe(notification, file) {
    // The adapter redacts secrets before callbacks. Provider records are separate
    // from the user conversation; progress cannot certify task completion. A single
    // provider event can carry a large tool result; recording it whole would abort an
    // otherwise healthy generation, so oversized events are recorded as a bounded,
    // explicitly truncated record and the run continues.
    const encoded = JSON.stringify(notification);
    const bytes = Buffer.byteLength(encoded);
    const record = bytes > MAX_EVENT_BYTES ? JSON.stringify({schema: 'aisep-harness-record/2', truncated: true,
      originalBytes: bytes, sha256: createHash('sha256').update(encoded).digest('hex'),
      method: typeof notification?.method === 'string' ? notification.method : null,
      preview: encoded.slice(0, MAX_EVENT_PREVIEW)}) : encoded;
    this.eventBytes = (this.eventBytes ?? 0) + Buffer.byteLength(record) + 1;
    if (this.eventBytes > 32 * 1024 * 1024) throw fault('HARNESS_EVENT_BUDGET', 'The harness event recording limit was reached.');
    fs.appendFileSync(file, record + '\n');
    const event = notification?.params?.event ?? notification?.params;
    if (notification?.method !== 'session.event' || !event) return;
    if (event.type === 'tool/call') {
      this.observedToolCalls = (this.observedToolCalls ?? 0) + 1;
      this.emit('harness_progress', {executor: 'deepseek', kind: 'tool', tool: text(event.data?.name ?? event.data?.toolName, 120)});
    } else if (event.type === 'assistant/message') {
      const content = messageText(event.data);
      if (content) this.emit('assistant_message', {text: text(content, 12000), executor: 'deepseek'});
    }
  }

  async execute() {
    this.status = 'running';
    let error = null;
    let status = 'failed';
    let result = null;
    let timer;
    let previous = null;
    let activeAttempt = null;
    try {
      const isScaffoldAuthor = this.config.scaffoldModelAuthor === true;
      if (!this.config.compiledOnly && !isScaffoldAuthor && (!this.adapter || typeof this.adapter.run !== 'function')) throw fault('HARNESS_UNAVAILABLE', 'DeepSeek Harness is not configured.');
      if (isScaffoldAuthor && (!this.modelClient || typeof this.modelClient.chat !== 'function')) throw fault('HARNESS_UNAVAILABLE', 'Model client is not configured for bounded scaffold authoring.');
      if (this.images.length && !this.adapter?.capabilities?.images) throw fault('HARNESS_IMAGES_UNSUPPORTED', 'This harness profile requires confirmed textual image interpretation.');
      const currentInput = readCurrentDevelopmentInput(this.store.projectDir(this.project.id), this.store.readProject(this.project.id));
      const applicationProfile = currentInput.record.input.applicationProfile;
      if (applicationProfile && (!this.applicationDelivery || typeof this.applicationDelivery.verifyCandidate !== 'function'
        || typeof this.applicationDelivery.acceptPublished !== 'function' || typeof this.publishRunner !== 'function')) {
        throw fault('HARNESS_APPLICATION_VERIFICATION_REQUIRED', 'The complete application requires its independent application verification controller and publication service.');
      }
      const runner = new ToolRunner({store: this.store, events: this.events, projectId: this.project.id,
        runId: this.run.id, run: this.run, engine: 'v2', workspace: this.workspace,
        modelName: this.config.model, planGateRequired: true});
      const plan = await runner.execute('write_plan', {fromDevelopmentInput: true});
      if (!plan.ok) throw fault('HARNESS_PLAN_BLOCKED', plan.summary);
      const maxRepairs = this.config.compiledOnly ? 0 : Number.isSafeInteger(this.config.maxRepairs) ? Math.max(0, Math.min(2, this.config.maxRepairs)) : 2;
      const timeoutMs = Number.isSafeInteger(this.config.timeoutMs) && this.config.timeoutMs > 0 ? this.config.timeoutMs : 30 * 60 * 1000;
      timer = setTimeout(() => this.stop('The generation execution time limit was reached.'), timeoutMs);
      timer.unref?.();
      for (let number = 1; number <= maxRepairs + 1; number++) {
        this.assertRunning();
        const task = prepareHarnessTask({store: this.store, projectId: this.project.id,
          runId: this.run.id, workspace: this.workspace, attempt: number, prompt: this.prompt, imageEvidence: this.imageEvidence,
          requireTaskAuthoring: this.config.requireTaskAuthoring === true,
          ...(this.dependencyRegistry?{dependencyRegistry:this.dependencyRegistry}: {})});
        if (task.taskAuthoringHash && ((this.config.provider ?? 'deepseek-official') !== 'deepseek-official'
          || (this.config.model ?? 'deepseek-v4-flash') !== 'deepseek-v4-flash'
          || (this.config.reasoningEffort ?? 'high') !== 'high')) {
          throw fault('TASK_AUTHORING_EXECUTOR_INVALID', 'GPT-assigned coding requires DeepSeek official Flash with High reasoning.');
        }
        if (previous) {
          const previousChanges = collectHarnessChanges(previous.task);
          for (const file of previousChanges.files) {
            const destination = path.join(task.workspaceDir, file.path);
            fs.mkdirSync(path.dirname(destination), {recursive: true});
            fs.copyFileSync(path.join(previous.task.workspaceDir, file.path), destination);
          }
          for (const file of previousChanges.deletions) {
            const stale = path.join(task.workspaceDir, file.path);
            if (fs.existsSync(stale)) fs.unlinkSync(stale);
          }
        }
        const receiptFile = path.join(task.root, 'attempt.json');
        const eventFile = path.join(task.root, 'provider-events.jsonl');
        const local=canUseCompiledApplication({task,prompt:this.prompt,images:this.images,imageEvidence:this.imageEvidence,continuation:this.continuation});
        if(!local&&this.config.compiledOnly)throw fault('APPLICATION_AUTHOR_REQUIRED','The current package needs additional implementation before publication.');
        const author = !local && this.config.scaffoldModelAuthor === true;
        const executorKind = local ? 'local' : author ? 'internal' : 'deepseek';
        const receipt = {schema: 'aisep-harness-attempt/1', executor: executorKind, attempt: number,
          projectId: this.project.id, runId: this.run.id, sourcePins: task.sourcePins,
          ...(task.taskAuthoringHash ? {taskAuthoringHash: task.taskAuthoringHash, taskAuthoringSha256: task.taskAuthoringSha256} : {}),
          taskPlanHash: task.taskPlanHash, ...(local ? {calls:0,model:null,reasoningEffort:null,runtimeProfile:'compiled-application'} :
            {model:this.config.model ?? 'deepseek-v4-flash',reasoningEffort:this.config.reasoningEffort ?? 'high',
             runtimeProfile: author ? 'scaffold-model-author' : 'local-process'}),
          osSandbox: false, startedAt: new Date().toISOString(), status: 'running', verified: false};
        writeJsonAtomic(receiptFile, receipt);
        activeAttempt = {receipt, file: receiptFile};
        this.attempts.push(receipt);
        this.emit('harness_attempt_started', {...receipt, artifactPath: path.relative(this.store.projectDir(this.project.id), receiptFile).replaceAll('\\', '/')});
        let external;
        assertHarnessTaskCurrent(task, {store: this.store, workspace: this.workspace});
        if(local){
          this.store.updateRun(this.project.id,this.run.id,{executor:'local',terminationConfirmed:true,model:null,reasoningEffort:null,calls:0});
          Object.assign(receipt,{terminationConfirmed:true,compiledAt:new Date().toISOString(),files:task.scaffoldFiles.length});
          writeJsonAtomic(receiptFile,receipt);
          this.emit('application_compiled',{executor:'local',attempt:number,files:receipt.files,inputHash:task.sourcePins.inputHash});
          this.assertRunning();
        }else if(author){
          this.store.updateRun(this.project.id, this.run.id, {
            executor: 'internal', terminationConfirmed: true,
            model: this.config.model ?? this.modelSelection?.model ?? null,
            reasoningEffort: this.config.reasoningEffort ?? this.modelSelection?.reasoningEffort ?? null,
          });
          const diagnostics = previous ? '\n\n# Repair diagnostics\nRepair the previous candidate using the independently observed failures below. Preserve adopted business meaning.\n' +
            JSON.stringify(previous.report.checks.filter(check => check.level === 'fail'), null, 2).slice(0, 24000) : '';
          let attemptCalls = 0;
          let attemptUsage = {inputTokens: 0, outputTokens: 0, totalTokens: 0};
          const authored = await runScaffoldModelAuthor({
            task,
            modelClient: this.modelClient,
            modelSelection: this.modelSelection ?? {model: this.config.model, reasoningEffort: this.config.reasoningEffort},
            diagnostics,
            signal: this.controller.signal,
            ...(Number.isSafeInteger(this.config.maxAuthorCalls) ? {maxCalls: this.config.maxAuthorCalls} : {}),
            ...(Number.isSafeInteger(this.config.maxAuthorTokens) ? {maxTotalTokens: this.config.maxAuthorTokens} : {}),
            onEvent: evt => {
              if (evt.kind === 'usage') {
                this.authorCalls += (evt.calls - attemptCalls);
                attemptCalls = evt.calls;
                this.authorUsage.inputTokens += (evt.usage.inputTokens - attemptUsage.inputTokens);
                this.authorUsage.outputTokens += (evt.usage.outputTokens - attemptUsage.outputTokens);
                this.authorUsage.totalTokens += (evt.usage.totalTokens - attemptUsage.totalTokens);
                attemptUsage = {...evt.usage};
              } else if (evt.kind === 'tool') {
                this.observedToolCalls = (this.observedToolCalls ?? 0) + 1;
                this.emit('harness_progress', {executor: 'internal', kind: 'tool', tool: text(evt.tool, 120)});
              }
            },
          });
          Object.assign(receipt, {
            calls: authored.calls, toolCalls: authored.toolCalls, usage: authored.usage,
            taskPlanExecutionPath: path.relative(this.store.projectDir(this.project.id), authored.taskPlanExecutionPath).replaceAll('\\', '/'),
            finishReason: authored.finishReason, terminationConfirmed: true, harnessEndedAt: new Date().toISOString(),
          });
          writeJsonAtomic(receiptFile, receipt);
          this.assertRunning();
        }else{
          this.externalActive = true;
          this.store.updateRun(this.project.id, this.run.id, {executor: 'deepseek', terminationConfirmed: false});
          try {
            const diagnostics = previous ? '\n\n# Repair diagnostics\nRepair the previous candidate using the independently observed failures below. Preserve adopted business meaning.\n' +
              JSON.stringify(previous.report.checks.filter(check => check.level === 'fail'), null, 2).slice(0, 24000) : '';
            external = await this.adapter.run({workspaceDir: task.workspaceDir, homeDir: task.homeDir,
              sessionId: `aisep-${this.run.id}-attempt-${number}`, prompt: task.prompt + (this.imageEvidence ? '\n\n' + this.imageEvidence : '') + diagnostics,
              images: this.images, onEvent: notification => this.observe(notification, eventFile),
              onQuestion: (request, context) => this.question(request, context), signal: this.controller.signal});
            if (external?.terminationConfirmed !== true) throw Object.assign(fault('HARNESS_TERMINATION_UNKNOWN', 'The external process exit has not been confirmed.'), {terminationConfirmed: false});
            this.externalActive = false;
          } catch (failure) {
            if (failure.terminationConfirmed === true) this.externalActive = false;
            Object.assign(receipt, {status: this.controller.signal.aborted ? 'stopped' : 'failed',
              error: text(failure.message, 1200), terminationConfirmed: !this.externalActive, endedAt: new Date().toISOString()});
            writeJsonAtomic(receiptFile, receipt);
            throw failure;
          }
          Object.assign(receipt, {sessionId: external.sessionId, finishReason: external.finishReason,
            terminationConfirmed: true, harnessEndedAt: new Date().toISOString()});
          writeJsonAtomic(receiptFile, receipt);
          this.assertRunning();
          if (!terminalSuccess.has(external.finishReason)) throw fault('HARNESS_EXECUTION_FAILED', `The harness ended without a successful terminal reason: ${text(external.finishReason, 200)}.`);
        }
        assertHarnessTaskCurrent(task, {store: this.store, workspace: this.workspace});
        const changes = collectHarnessChanges(task);
        this.emit('harness_checking', {attempt: number, files: changes.files.length, sourcePins: task.sourcePins});
        const report = runRdlDevelopmentChecks({projectDir: this.store.projectDir(this.project.id),
          workspaceDir: task.workspaceDir, projectMeta: this.store.readProject(this.project.id), writeEvidence: false});
        let applicationCandidate = null;
        if (applicationProfile) {
          try {
            const projectId = this.project.id, runId = this.run.id;
            const active = this.store.readRun(projectId,runId);
            const packageDirectory = path.join(task.workspaceDir,applicationProfile.contract.package.root);
            const gateInput = report.metrics?.developmentInput;
            const checkInputs=harnessCheckInputs(task,changes);
            applicationCandidate = await dispatchApplicationChecks({
              ...checkInputs,
              schedule:batch=>runApplicationTasks({...batch,store:this.store,workspaceDir:task.workspaceDir,signal:this.controller.signal,
                current:()=>this.store.readProject(projectId)?.rdlMode?.developmentInputHash===task.sourcePins.developmentInputSha256,
                authorized:()=>this.store.readProject(projectId)?.activeRunId===runId&&this.store.readRun(projectId,runId)?.status==='running',
                inspect:candidate=>this.applicationDelivery.candidateEvidence({projectId,candidate})}),
              binding:{projectId,runId,attempt:number,planHash:task.taskPlanHash,inputHash:task.sourcePins.inputHash,
                profileHash:applicationProfile.profileHash,developmentInputSha256:task.sourcePins.developmentInputSha256},
              businessChecker:checkInputs.plan.source.businessReadback?this.applicationDelivery.registeredBusinessCheck?.({projectId,packageDirectory}):null,
              registered:this.applicationDelivery.registeredChecks?.() ?? [],
              effectCheckers:checkInputs.plan.nodes.some(node=>node.kind==='presentation-effect-check') ?
                this.applicationDelivery.registeredEffectChecks?.({projectId,packageDirectory}) ?? [] : [],
              gates:report.ok===true && gateInput?.inputHash===task.sourcePins.inputHash && gateInput.sha256===task.sourcePins.developmentInputSha256,
              policy:!this.controller.signal.aborted && active.status==='running' && active.rdl?.developmentInputHash===task.sourcePins.developmentInputSha256 &&
                this.store.readProject(projectId).activeRunId===runId,
              resources:fs.statSync(packageDirectory,{throwIfNoEntry:false})?.isDirectory()===true,
              save:row=>{receipt.applicationDispatch=saveApplicationDispatch(this.store,row);},
              verify:typeof this.applicationDelivery.verifyCandidate==='function' ? ()=>this.applicationDelivery.verifyCandidate({projectId,
                packageDirectory,evidenceDirectory:path.join(task.root,'application-verification')}) : null,
            });
            if (!applicationCandidate || typeof applicationCandidate.issuanceId !== 'string') {
              throw fault('HARNESS_APPLICATION_CERTIFICATE_INVALID', 'Independent application verification returned no trusted issuance identity.');
            }
            this.assertRunning();
            assertHarnessTaskCurrent(task, {store: this.store, workspace: this.workspace});
            if (canonicalHash(collectHarnessChanges(task)) !== canonicalHash(changes)) {
              throw fault('HARNESS_CANDIDATE_CHANGED', 'Generated candidate bytes changed during independent verification.');
            }
            receipt.applicationCandidate = {issuanceId: applicationCandidate.issuanceId};
          } catch (failure) {
            report.ok = false;
            report.checks.push(applicationDeliveryFailureCheck(failure));
          }
        }
        writeJsonAtomic(path.join(task.root, 'staged-checks.json'), report);
        Object.assign(receipt, {verified: report.ok === true, status: report.ok === true ? 'verified' : 'failed',
          changes, checks: {passed: report.ok === true, failed: report.checks.filter(check => check.level === 'fail').map(check => check.id)},
          endedAt: new Date().toISOString()});
        writeJsonAtomic(receiptFile, receipt);
        this.emit('harness_attempt_finished', {...receipt});
        if (!report.ok) {
          const unavailable=report.checks.find(check=>check.id==='application-delivery' && check.repairable===false);
          if(unavailable)throw fault(unavailable.code,unavailable.message);
          previous = {task, report};
          if (number <= maxRepairs) continue;
          throw fault('HARNESS_CHECKS_FAILED', `Independent implementation checks failed: ${report.checks.filter(check => check.level === 'fail').map(check => check.id).join(', ')}.`);
        }
        this.assertRunning();
        assertHarnessTaskCurrent(task, {store: this.store, workspace: this.workspace});
        importHarnessChanges(task, {store: this.store, workspace: this.workspace});
        const admitted = await runner.execute('run_rdl_hard_checks', {});
        if (!admitted.ok) throw fault('HARNESS_CURRENT_CHECKS_FAILED', admitted.summary);
        this.assertRunning();
        const current = readCurrentDevelopmentInput(this.store.projectDir(this.project.id), this.store.readProject(this.project.id),
          {expectedDevelopmentInputHash: task.sourcePins.inputHash});
        if (current.record.input.inputHash !== task.sourcePins.inputHash || current.record.sha256 !== task.sourcePins.developmentInputSha256) throw fault('HARNESS_SOURCE_CHANGED', 'The adopted input changed before publication.');
        Object.assign(receipt, {imported: true, importedAt: new Date().toISOString()});
        writeJsonAtomic(receiptFile, receipt);
        // Publication is delegated to its existing owner. User acceptance is never invoked.
        if (this.publishRunner) {
          const publication = await this.publishRunner({task, receipt, applicationCandidate,
            reportSha256:admitted.data.artifactSha256});
          this.assertRunning();
          const publishedSource = readCurrentDevelopmentInput(this.store.projectDir(this.project.id), this.store.readProject(this.project.id),
            {expectedDevelopmentInputHash: task.sourcePins.inputHash});
          if (publishedSource.record.sha256 !== task.sourcePins.developmentInputSha256) throw fault('HARNESS_SOURCE_CHANGED', 'The adopted input changed during publication.');
          if (!publication?.ok) {
            // Publication hard checks are repairable candidate defects (for example an
            // absolute asset path or a missing image alt). Feed them to the next harness
            // attempt instead of discarding a complete candidate and its verified checks.
            const publicationChecks = Array.isArray(publication?.checks) ? publication.checks.filter(check => check?.level === 'fail') : [];
            Object.assign(receipt, {publication: {revision: publication?.revision ?? null, buildHash: publication?.buildHash ?? null,
              failedChecks: publicationChecks.map(check => check.id)}, status: 'failed', endedAt: new Date().toISOString()});
            writeJsonAtomic(receiptFile, receipt);
            const retry=number<=maxRepairs && !publicationChecks.some(check=>
              ['PUBLICATION_EFFECT_EVIDENCE_REQUIRED','PUBLICATION_UNRESOLVED'].includes(check.id));
            this.emit('harness_publication_failed', {attempt: number, revision: publication?.revision ?? null,
              failedChecks: publicationChecks.map(check => check.id), recovery: retry ? 'repair-attempt' : 'stop'});
            if (retry) {
              previous = {task, report: {ok: false, checks: publicationChecks}};
              continue;
            }
            throw fault('HARNESS_PUBLICATION_FAILED', `The generated candidate did not pass the existing publication checks: ${publicationChecks.map(check => check.id).join(', ')}.`);
          }
          if (applicationProfile && publication.applicationCertified) {
            receipt.applicationCertified = true;
          } else if (applicationProfile) {
            const accepted = await this.applicationDelivery.acceptPublished({projectId: this.project.id, candidate: applicationCandidate,
              revision: publication.revision, buildHash: publication.buildHash});
            this.assertRunning();
            if (!accepted?.ok || accepted.required !== true) throw fault('HARNESS_APPLICATION_PUBLICATION_INVALID', 'The exact publication has no current generated application certificate.');
            receipt.applicationCertified = true;
          }
          Object.assign(receipt, {published: true, revision: publication.revision});
          this.emit('present', {summary: 'The generated application passed the configured engineering checks. User delivery acceptance remains pending.',
            files: changes.files.map(file => file.path), executor: receipt.executor, revision: publication.revision});
        }
        Object.assign(receipt, {status: 'completed', endedAt: new Date().toISOString()});
        writeJsonAtomic(receiptFile, receipt);
        status = 'completed';
        this.emit('assistant_message', {text: 'Generation and independent implementation checks completed. Delivery acceptance remains pending.', executor: receipt.executor});
        break;
      }
    } catch (failure) {
      status = this.controller.signal.aborted ? 'stopped' : 'failed';
      error = text(failure?.message ?? failure, 2000);
      if (activeAttempt) {
        Object.assign(activeAttempt.receipt, {status, error, terminationConfirmed: !this.externalActive, endedAt: new Date().toISOString()});
        writeJsonAtomic(activeAttempt.file, activeAttempt.receipt);
      }
      if (status === 'failed') this.emit('error', {message: error, code: failure?.code ?? 'HARNESS_FAILED'});
    } finally {
      clearTimeout(timer);
      this.status = status;
      const endedAt = new Date().toISOString();
      const terminationConfirmed = !this.externalActive;
      const author = this.config.scaffoldModelAuthor === true && !this.attempts.every(a => a.executor === 'local');
      const local = !author && (this.modelCallCount === 0 || this.config.compiledOnly === true);
      const executor=local?'local':author?'internal':'deepseek';
      result = {status, error, executor, terminationConfirmed, attempts: this.attempts.length};
      this.store.updateRun(this.project.id, this.run.id, {status, error, endedAt, executor,
        model: local?null:this.config.model ?? 'deepseek-v4-flash',
        reasoningEffort: local?null:(author?(this.config.reasoningEffort??null):(this.config.reasoningEffort ?? 'high')),
        terminationConfirmed, attempts: this.attempts.length, calls: local?0:author?this.authorCalls:null, toolCalls: this.toolCallCount,
        usage: local?{inputTokens:0,outputTokens:0,totalTokens:0}:author?{...this.authorUsage}:null, usageMissing: !(local||author)});
      if (terminationConfirmed) {
        this.store.updateProject(this.project.id, current => ({...current,
          activeRunId: current.activeRunId === this.run.id ? null : current.activeRunId,
          clarification: {...current.clarification, pendingQuestionId: null}, updatedAt: endedAt}));
        this.emit('run_finished', result);
        this.hooks.onFinished?.({projectId: this.project.id, runId: this.run.id, ...result});
      } else {
        this.emit('harness_termination_unknown', {message: 'Execution state must be reconciled before another writer can start.', ...result});
      }
    }
    return result;
  }
}


