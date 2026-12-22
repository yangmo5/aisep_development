import { kernelTerms, localizedKernelLabels } from './kernel-language.mjs';
import { readDraftTranslations } from '../requirements/space/hci/dsl-translations.mjs';
import { createTranslator } from '../../ui/shared/i18n.js';
import { adviseQuestions } from '../knowledge/decision-guidance.mjs';
import { locateTrialAgent } from '../../ui/studio/kernel-locate.js';
import { trialFormAgent } from '../../ui/studio/kernel-drafts.js';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readJsonFile, writeJsonAtomic } from '../store.mjs';
import { generateTurn, generateUi, intakeEvidence, materialize } from '../../../kernel/gen/pipeline.mjs';
import { exportApplication } from '../../../kernel/export/index.mjs';
import { verificationSummary } from '../../../kernel/gen/expectation.mjs';
import { createMeter } from '../../../kernel/gen/usage.mjs';
import { diffRules, previewChange, startTrial, version } from '../../../kernel/gen/change.mjs';
import { canPreserveLayout } from '../../../kernel/runtime/layout.mjs';
import { openKernel } from '../../../kernel/runtime/runtime.mjs';
import { digest, rebuildTrialTables } from '../../../kernel/runtime/storage.mjs';
import { prototypePage, queryArgs, validateUi } from '../../../kernel/http.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const basis = spec => spec && ({ revision: spec.number, hash: digest(spec.contract) });
const actors = ({ contract }) => Object.fromEntries(contract.roles.flatMap(role => [1, 2].map(i => {
  const id = `${role}-${i}`;
  return [id, { id, roles: [role] }];
})));
function recordExcerpt(contract,entity,row) {
  const fields=contract.entities.find(e=>e.id===entity).fields;
  for (const type of ['text','integer','enum','time']) {
    const field=fields.find(f=>f.type===type && row[f.id]!=null && String(row[f.id]).trim());
    if (field) return ` · ${[...String(row[field.id])].slice(0,60).join('')}`;
  }
  return '';
}
// Quote whole sentences from this submission. A comma can separate the
// condition from the action. Never choose between two different contexts.
function sourceSentence(text,phrase) {
  if (!text || !intakeEvidence(text,[phrase]).length) return;
  const at=text.indexOf(phrase);
  if (text.indexOf(phrase,at+1)!==-1) return;
  const stop=i=>/[。！？!?\n\r]/u.test(text[i]) || (text[i]==='.' && !/\d/u.test(text[i+1]));
  let start=at, end=at+phrase.length;
  while (start>0 && !stop(start-1)) start--;
  while (end<text.length && !stop(end-1)) end++;
  return text.slice(start,end).trim();
}
function unresolvedRequirements(contract, originals, current) {
  const quotes=new Set();
  let unlocated=0;
  for (const gap of contract.gaps) {
    const phrase=gap.text.trim();
    const contexts=originals.filter(text=>text?.includes(phrase));
    const quote=contexts.length===1 && sourceSentence(contexts[0],phrase);
    if (quote && contract.sources.some(s=>gap.sources.includes(s.id) && s.text.includes(quote))) quotes.add(quote);
    else unlocated++;
  }
  return {quotes:[...quotes],unlocated,...(current && {revision:current.number})};
}
async function cardFor(requestId, decisions, current, text, ask) {
  const original = decisions.map(({ text, reason, options }, i) => ({ id: `q${i}`, text, required: true,
    options: options.map((label, j) => ({ id: `o${j}`, label, text: label })),
    recommendation: { kind: 'ai', optionId: 'o0', reason } }));
  const questions = await adviseQuestions(original, decisions, text, ask);
  const hash = digest({ requestId, questions, working: basis(current) });
  return current ? { clarification: { schema: 'aisep-recurring-feedback-clarification/2', requestId,
    questionnaireHash: hash, working: basis(current), revision: current.number, questions } }
    : { intake: { schema: 'aisep-hci-initial-intake/1', requestId, hash, questions } };
}

// The SQLite version is authoritative. Discarded candidate files are only for an explicit re-preview.
export function createKernelTrial(projectDir, { modelClient, inspect, authoring = 'rdl' } = {}) {
  const root = join(projectDir, 'kernel'), file = join(root, 'working.sqlite'), journal = join(root, 'conversation.json');
  mkdirSync(root, { recursive: true });
  const state = readJsonFile(journal, { turns: [], authoring });
  // Persist the chosen front end on the first turn. Earlier projects keep their original protocol.
  const mode = state.authoring ?? 'rdl';
  const persist = () => writeJsonAtomic(journal, state);
  let meter, draft, active, translating=false, session = randomUUID();
  function progress(requestId) {
    return active && active.requestId===requestId
      ? {running:true,steps:structuredClone(active.workSteps)} : {running:false};
  }
  const working = () => existsSync(file) ? version(file) : null;
  const externDir = spec => materialize(join(root, 'sources', digest(spec.contract)), spec.contract, spec.extern);
  // Pre-K9 projects have no saved verification. Recover only adopted turns from the conversation.
  function adoptedSources(current) {
    if (!current) return [];
    if (current.verification) return current.verification.sources;
    const sources = [];
    for (let n = 1; n <= current.number; n++) {
      const request = version(file, n).request;
      const turn = state.turns.find(t => request ? t.requestId === request : t.initial);
      if (!turn) continue;
      if (!turn.answers) sources.push({ text:turn.text });
      else {
        const owner = state.turns.find(t => t.requestId === (turn.intakeRequestId ?? turn.feedbackRequestId));
        const card = owner.result.intake ?? owner.result.clarification;
        sources.push({ text:owner.text }, ...card.questions.map(q => ({ text:q.text })),
          { text:turn.answers.map(a => a.text).join('\n') });
      }
    }
    return sources;
  }
  function openPreview(current) {
    if (!state.candidate || current.number !== state.candidate.base) fail('STALE_BASE');
    const { spec } = state.candidate;
    const change = previewChange({ filename: file, candidate: { ...spec, externDir: externDir(spec) },
      actors: actors(current), nextActors: actors(spec), externDir: externDir(current), preserveRows: state.candidate.preserveRows === true, presentationOnly:state.candidate.presentationOnly === true });
    draft = { spec, change };
    session = randomUUID();
  }
  function ensureMeter() {
    // An explicitly submitted turn can recover from a failed transport. Keep the
    // original stopped meter and its unknown usage on disk. Never replay automatically.
    if (!meter || meter.summary().stopped === 'MODEL_ERROR') {
      const run = join(root, randomUUID());
      mkdirSync(run);
      meter = createMeter(run, modelClient);
    }
  }
  // The language menu uses the same call limits and ledger as user submissions.
  // No meter or model request is started when the local vocabulary is sufficient.
  async function translateTerms(instruction,items) {
    if (modelClient===null) fail('MODEL_NOT_CONFIGURED');
    if (active || translating || draft) fail('TRANSLATION_BUSY');
    translating=true;
    try {
      ensureMeter();
      const before=meter.summary().knownTokens;
      const content=await meter.forLevel('translate.'+randomUUID())('translation',instruction,items);
      return {content,usage:{total_tokens:meter.summary().knownTokens-before}};
    } finally { translating=false; }
  }
  function translationBasis() {
    const current=working();
    if (!current || active || draft) return {};
    return {trial:{working:basis(current)},kernelTerms:kernelTerms(current).map(t=>t.text)};
  }
  function view() {
    const current = working();
    const kernel = { session, history: [], working: current && basis(current) };
    if (current) {
      const translator=createTranslator(readDraftTranslations(projectDir),'zh-CN');
      let last;
      function present(spec, request) {
        const { number, contract } = spec;
        const changes = last ? diffRules(last, spec).map(({ group, id, kind }) => ({ group, id, kind })) : [];
        last = spec;
        return { number, request, contract, changes, ...(spec.appearances && {appearances:spec.appearances}), labels:localizedKernelLabels(spec,translator), verification:verificationSummary(spec.verification) };
      }
      const requestOf = v => v.request ?? state.turns.find(r => r.initial)?.requestId;
      for (let n = 1; n < current.number; n++) {
        const old = version(file, n);
        kernel.history.push(present(old, requestOf(old)));
      }
      kernel.current = present(current, requestOf(current));
      kernel.actors = Object.values(actors(draft?.spec ?? current));
      kernel.canPreview = !draft && state.candidate?.base === current.number;
      if (draft) {
        const { layoutChanged, clearedRows, preservedRows, visibility, actionImpact } = draft.change;
        kernel.preview = { ...present(draft.spec, state.candidate.requestId), layoutChanged, clearedRows, preservedRows, visibility, actionImpact };
        if (state.candidate.presentationOnly) {
          kernel.preview.presentationOnly=true;
          kernel.preview.number=current.number;
        }
      }
    }
    return { kernel, workingDraft: basis(current) };
  }
  function checkSession(key) { if (session !== key) fail('STALE_BASE'); }
  function frame(key) {
    checkSession(key);
    const active = draft?.spec ?? working();
    if (!active) fail('NO_TRIAL');
    return prototypePage(active.html, undefined, `<script>(${trialFormAgent})();(${locateTrialAgent})();</script>`);
  }
  function action({ method, session: key, actor, id, input, entity, read, confirmed, requestId, hash, number }) {
    checkSession(key);
    const current = working();
    if (!current) fail('NO_TRIAL');
    if (method === 'export') {
      if (active) fail('BUSY');
      if (draft) fail('PREVIEW_ACTIVE');
      if (confirmed !== true) fail('EXPORT_CONFIRMATION');
      if (current.number !== number || digest(current.contract) !== hash) fail('STALE_BASE');
      const exports = join(projectDir, 'exports');
      mkdirSync(exports, { recursive:true });
      return exportApplication(current, join(exports, `V${current.number}-${randomUUID()}`));
    }
    if (['preview','discard','adopt','reset'].includes(method)) {
      if (active) fail('BUSY');
      if (method === 'preview') {
        if (draft) fail('PREVIEW_ACTIVE');
        openPreview(current);
      } else if (method === 'reset') {
        if (draft) fail('PREVIEW_ACTIVE');
        if (confirmed !== true) fail('CLEAR_CONFIRMATION');
        using db = new DatabaseSync(file);
        db.exec('BEGIN IMMEDIATE');
        try {
          rebuildTrialTables(db, current.contract, current.contract);
          // A reset can reuse a record number even if its displayed values are identical.
          state.resetId=randomUUID();
          persist();
          db.exec('COMMIT');
        } finally { if (db.isTransaction) db.exec('ROLLBACK'); }
      } else {
        if (!draft) fail('NO_PREVIEW');
        if (method === 'adopt') {
          if (draft.change.layoutChanged && draft.change.preservedRows === undefined && confirmed !== true) fail('CLEAR_CONFIRMATION');
          draft.change.adopt(state.candidate.requestId);
          delete state.candidate;
        } else draft.change.discard();
        draft = null;
        persist();
      }
      session = randomUUID();
      return view();
    }
    const spec = draft?.spec ?? current, identity = actors(spec)[actor];
    if (!identity?.roles) fail('ROLE');
    using kernel = openKernel(spec.contract, { filename: draft?.change.filename ?? file, externDir: externDir(spec) });
    if (method === 'caps') return kernel.caps(identity);
    if (method === 'command') return kernel.command(id, identity, input, { idempotencyKey: requestId });
    if (method === 'query') {
      const query = spec.contract.queries.find(q => q.id === id);
      const args = queryArgs(query, new URLSearchParams(input));
      return kernel.query(id, identity, args.input, { id: args.id });
    }
    if (method !== 'select' || !Number.isSafeInteger(id)) fail('TARGET');
    for (const q of spec.contract.queries.filter(q => q.entity === entity)) {
      // A scoped selection cannot fall through to another, broader query.
      // Decode it like the original page read, then check this actor anew.
      let scope;
      if (read!==undefined) {
        if (q.id!==read?.query) continue;
        let args;
        try { args=queryArgs(q,new URLSearchParams(read.input)); } catch { fail('TARGET'); }
        if (args.id!==undefined && args.id!==id) fail('TARGET');
        scope={query:q.id,input:{...args.input}};
      }
      const row = kernel.query(q.id, identity, scope?.input ?? {}, { id }).rows?.find(r => r._id === id);
      if (row) {
        // Only after an authorized read, pin the server's identity and revision. Never
        // send hidden columns or presenter text to the generation model.
        using db=new DatabaseSync(draft?.change.filename ?? file,{readOnly:true});
        const stamp=db.prepare(`SELECT _createdAt, _rev FROM "${q.entity}" WHERE _id=?`).get(id);
        if (!stamp) fail('TARGET');
        const binding=digest({actor,entity,id,stamp,version:basis(spec),reset:state.resetId,scope});
        return {actor,session,entity,id,binding,...(scope && {read:scope}),revision:spec.number,quote:`${entity} #${id}${recordExcerpt(spec.contract,entity,row)}`};
      }
    }
    fail('TARGET');
  }
  async function submit(body) {
    const { requestId, intent = 'requirements' } = body;
    if (typeof requestId !== 'string' || !requestId.trim()) fail('REQUEST_REQUIRED');
    const saved = state.turns.find(t => t.requestId === requestId);
    if (saved) return saved;
    if (active || translating) fail('BUSY');
    if (draft) fail('PREVIEW_ACTIVE');
    if (modelClient === null) fail('MODEL_NOT_CONFIGURED');
    if (body.images?.length || body.materials?.length) fail('TEXT_ONLY');
    const current = working();
    // A stopped attempt leaves the existing card open. A successful draft
    // clears decisions and a replacement card gets its own id and hash.
    const last = state.decisions && state.turns.findLast(t=>t.result.intake || t.result.clarification);
    const turn = { requestId, intent, createdAt: new Date().toISOString(), text: body.text ?? '', result: {} };
    let resume, text = turn.text, reference = body.reference, pendingRead;
    if (body.answers || intent.startsWith('confirm-')) {
      const card = last?.result?.intake ?? last?.result?.clarification;
      const { answers } = body;
      if (!card || card.requestId !== (body.intakeRequestId ?? body.feedbackRequestId) ||
        (card.hash ?? card.questionnaireHash) !== (body.intakeHash ?? body.questionnaireHash) ||
        card.working?.hash !== basis(current)?.hash || card.revision !== current?.number ||
        !Array.isArray(answers) || answers.length !== card.questions.length || answers.some((a, i) =>
          a.questionId !== card.questions[i].id || typeof a.text !== 'string' || !a.text.trim())) fail('STALE_CARD');
      turn.answers = answers.map(({ questionId, text }) => ({ questionId, text }));
      turn[current ? 'feedbackRequestId' : 'intakeRequestId'] = last.requestId;
      const replies = turn.answers.map(a => a.text);
      resume = { decisions: state.decisions, replies, answer: replies.join('\n') };
      text = last.text;
      reference = last.reference && {...last.reference,read:state.pendingRead};
    }
    if (typeof text !== 'string' || !text.trim()) fail('TEXT_REQUIRED');
    if (reference) {
      // Only the server's previously saved question can outlive the iframe session.
      // Recheck the same role's visibility, version and physical record before reuse.
      const restore = resume && reference.binding;
      const {read,...selected}=action({ ...reference, method:'select', ...(restore && {session}) });
      pendingRead=read;
      if (reference.binding && reference.binding!==selected.binding) fail('STALE_REFERENCE');
      turn.reference=selected;
    }
    const selection = reference && { entity: reference.entity, id: reference.id };
    active=turn;
    turn.workSteps=[{key:'received',at:turn.createdAt}];
    const stage=key=>{
      if (turn.workSteps.at(-1).key!==key) turn.workSteps.push({key,at:new Date().toISOString()});
    };
    try {
      ensureMeter();
      const dir = join(root, randomUUID());
      mkdirSync(dir);
      const send=meter.forLevel(requestId), before=meter.summary().product;
      function finish() {
        const {mode:usageMode,product:after}=meter.summary();
        turn.result.trialWork={mode:usageMode,calls:after.calls-before.calls,retries:after.retries-before.retries,
          knownTokens:after.knownTokens-before.knownTokens,unknown:after.unknown-before.unknown};
        turn.finishedAt = new Date().toISOString();
        state.turns.push(turn);
        persist();
        return turn;
      }
      const ask=(kind,instruction,data,retry=0)=>{
        if (kind==='advice') stage('advice');
        else if (kind==='ui') stage(retry?'reviseView':'drawing');
        else if (kind==='expectation') stage(retry?'reviseChecks':'independent');
        else if (kind==='question') stage('clarify');
        else if (retry) stage('reviseRules');
        else if (kind==='contract' && turn.workSteps.at(-1).key==='intake') stage('draft');
        else stage(current?'feedback':resume?'draft':'intake');
        return send(kind,instruction,data,retry);
      };
      const inspectPage=(...args)=>{stage('inspectView');return (inspect ?? validateUi)(...args);};
      const generated = await generateTurn({ ask, text, conversation:true, authoring:mode, sources:adoptedSources(current), previous: current && { contract: current.contract, extern: current.extern, ...(current.labels && {labels:current.labels}) }, selection, resume, dir });
      const presentationOnly = generated.presentationOnly === true;
      if (generated.reply) {
        turn.status='answered';
        turn.result.message=generated.reply;
      } else if (!generated.contract && !presentationOnly) {
        turn.status = 'clarification';
        turn.result = await cardFor(requestId, generated.decisions, current, text, ask);
        const presented = turn.result.intake ?? turn.result.clarification;
        // Only an open card needs a private read context across restarts.
        // Keep filters out of the public transcript and the authoring prompt.
        state.pendingRead=pendingRead;
        // Ordinal replies refer to the choices in the order the person saw.
        state.decisions = presented.questions.map((q,i) => ({...generated.decisions[i],
          options:q.options.map(o=>o.text),reason:q.recommendation.reason}));
      } else {
        const source = presentationOnly ? current : generated;
        const { contract, extern, labels, verification } = source;
        const location = presentationOnly ? externDir(current) : generated.externDir;
        if (contract.gaps.length) {
          turn.status='blocked';
          turn.result.unimplemented=unresolvedRequirements(contract,[text,resume?.answer],current);
          return finish();
        }
        const restyle = presentationOnly || generated.refreshUi;
        const { html, title } = await generateUi({ ask, contract, labels, dir, externDir:location, inspect:inspectPage, previous:current,
          uiRequested:restyle, request:restyle ? [text,resume?.answer].filter(Boolean).join('\n') : undefined });
        const spec = { contract, extern, html, labels, selection:presentationOnly ? current.selection : selection, verification };
        turn.result.verification = verificationSummary(spec.verification);
        if (!current) {
          stage('install');
          const pending = join(dir, 'initial.sqlite');
          openKernel(contract, { filename: pending, externDir:location }).close();
          startTrial(pending, spec);
          renameSync(pending, file);
          turn.initial = true;
          if (title) turn.result.title = title;
          turn.status = 'prototype';
          session = randomUUID();
        } else {
          stage('preview');
          const priorCandidate = state.candidate;
          const preserveRows=mode==='thin' || canPreserveLayout(current.contract,contract,file);
          state.candidate = { spec, base: current.number, requestId, preserveRows, presentationOnly };
          try { openPreview(current); }
          catch (error) { state.candidate = priorCandidate; throw error; }
          turn.status = 'note';
          if (presentationOnly) turn.result.presentationOnly=true;
          turn.result.message = '改动已生成，可在右侧试用并决定是否采用。';
        }
        delete state.decisions;
        delete state.pendingRead;
        if (resume && last.result.intake) last.result.intake.confirmedByRequestId = requestId;
      }
      return finish();
    } finally { active = undefined; }
  }
  return { submit, action, frame, view, translationBasis, translateTerms, progress, turns: () => state.turns, close: () => draft?.change.discard() };
}
