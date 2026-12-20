// Additive full-case conversation path. Legacy conversation semantics are untouched.
import fs from 'node:fs';
import path from 'node:path';
import {canonicalHash} from '../../../requirements/identity.mjs';
import {writeJsonAtomic} from '../../../store.mjs';
import {readSpaceRecord, mutateSpaceRecord, spaceDir} from '../../../requirements/space/space-store.mjs';
import {workingIdentity} from '../../../requirements/space/hci/governance.mjs';
import {savePrototypeComparison} from '../../../requirements/space/hci/prototype-trials.mjs';
import {normalizeConversationImages, normalizeImageDescriptions, saveImageEvidence, imageDescriptionClarification} from '../../../requirements/space/hci/image-evidence.mjs';
import {draftObjects, requireTargets, requireWorking, safeId, same, reject, list} from './common.mjs';
import {scopedRuleContext, proposeScopedRuleChange} from './feedback.mjs';
import {isCanonicalEnglish} from '../../../requirements/space/drafting/draft-language.mjs';
import {projectSelectedPropertyChanges} from './property-edits.mjs';
import {nativeObjects, projectScopedNativeChange} from './native-patch.mjs';
import {openRecurringClarification, answerRecurringClarification} from './clarification.mjs';
import {validateNewRecurringQuestions} from '../../../requirements/space/hci/recurring-clarification.mjs';
import {buildFullcaseRuntimeContract,FULLCASE_COMPONENTS} from './source.mjs';

const schema = 'aisep-fullcase-requirements-source/1';
const directory = projectDir => path.join(projectDir, '.aisep', 'fullcase-requirements');
const active = globalThis[Symbol.for('aisep.fullcase.feedback.active')] ??= new Set();
const read = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
function save(file, value) {fs.mkdirSync(path.dirname(file), {recursive:true}); writeJsonAtomic(file, value);}
function signed(body) {return {...body, hash:canonicalHash(body)};}
function workflowReceipt(value, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) reject(code,'The requirements workflow returned an invalid evidence receipt.');
  try {
    const serialized=JSON.stringify(value);
    if(serialized.length>160000)throw new Error('Receipt exceeds its evidence bound');
    return JSON.parse(serialized);
  } catch {reject(code,'The requirements workflow returned an invalid evidence receipt.');}
}
function verify(record) {const {hash, ...body} = record ?? {}; if (!record || hash !== canonicalHash(body)) reject('FULLCASE_FEEDBACK_STORAGE_CORRUPT', 'The saved full-case requirements record failed its integrity check.'); return record;}
export function registerFullcaseRequirements(projectDir, {draft, contract, space = readSpaceRecord(projectDir)?.space} = {}) {
  if (!space || !draft || !contract) reject('FULLCASE_FEEDBACK_SOURCE_INVALID', 'Register the actual full-case draft, contract and installed native working space.');
  const working=requireWorking(workingIdentity(space));
  const provenance=Object.fromEntries(Object.entries(contract.originals ?? {}).map(([key,item])=>[key,item.provenance]));
  const runtimeContract=FULLCASE_COMPONENTS.every(component=>contract.components?.[component])
    ? {...buildFullcaseRuntimeContract({draft,contract,provenance}),working} : null;
  const body = {schema, draft:structuredClone(draft), contract:structuredClone(contract), runtimeContract, working,currentWorking:working,
    nativeHashes:[...nativeObjects(space).values()].map(item => ({kind:item.kind, id:item.id, hash:canonicalHash(item.value)}))};
  const record = signed(body);
  save(path.join(directory(projectDir), 'sources', record.hash + '.json'), record);
  save(path.join(directory(projectDir), 'source.json'), record);
  return record;
}
export function readFullcaseRequirements(projectDir,{recover=true}={}) {
  if(recover)recoverPendingAdoption(projectDir);
  else{
    const journal=read(path.join(directory(projectDir),'pending-adoption.json'));
    if(journal&&verify(journal).status!=='complete')reject('FULLCASE_FEEDBACK_RECOVERY_REQUIRED','The committed feedback handoff needs recovery before a read-only projection is available.');
  }
  const record = read(path.join(directory(projectDir), 'source.json'));
  return record ? verify(record) : null;
}
function requireSourceCurrent(source, space) {
  const objects = nativeObjects(space);
  if(objects.size!==source.nativeHashes.length)reject('FULLCASE_FEEDBACK_SOURCE_STALE','The registered DSL object inventory differs from the current native definitions.');
  for (const expected of source.nativeHashes) if (!objects.has(expected.kind + ':' + expected.id)
    || canonicalHash(objects.get(expected.kind + ':' + expected.id).value) !== expected.hash) {
    reject('FULLCASE_FEEDBACK_SOURCE_STALE', 'The registered DSL no longer matches the current native definitions.', {objectId:expected.id});
  }
}
function conversationRecord(projectDir) {
  return read(path.join(spaceDir(projectDir), 'conversation.json')) ?? {schema:'aisep-requirements-conversation/1', turns:[]};
}
function appendTurn(projectDir, turn) {
  const record = conversationRecord(projectDir);
  if (record.schema !== 'aisep-requirements-conversation/1' || !Array.isArray(record.turns)) reject('FULLCASE_FEEDBACK_STORAGE_CORRUPT', 'The requirements conversation is unreadable.');
  const prior = record.turns.find(item => item.requestId === turn.requestId);
  if (prior) {
    if (prior.fullcaseRequestHash !== turn.fullcaseRequestHash) reject('FULLCASE_FEEDBACK_REQUEST_CONFLICT', 'This request ID already belongs to another message.');
    return prior;
  }
  record.turns.push(turn); save(path.join(spaceDir(projectDir), 'conversation.json'), record); return turn;
}
function recoverPendingAdoption(projectDir){
  const file=path.join(directory(projectDir),'pending-adoption.json'),raw=read(file);
  if(!raw)return null;
  const journal=verify(raw);
  if(journal.schema!=='aisep-fullcase-adoption-journal/1'||!['prepared','complete'].includes(journal.status))reject('FULLCASE_FEEDBACK_STORAGE_CORRUPT','The adoption journal has an unsupported shape.');
  if(journal.status==='complete')return null;
  const tx=journal.transaction,record=readSpaceRecord(projectDir),transactionHash=canonicalHash(tx);
  if(!record)reject('FULLCASE_FEEDBACK_ADOPTION_RECOVERY_CONFLICT','A prepared adoption has no native working space.');
  const event=record.space.events.find(event=>event.id===tx.eventId&&event.transactionHash===transactionHash);
  if(!event){
    // A durable prepare alone has no authority to change the native working version.
    if(same(requireWorking(workingIdentity(record.space)),tx.baseWorking))return null;
    reject('FULLCASE_FEEDBACK_ADOPTION_RECOVERY_CONFLICT','The native working version changed without the prepared adoption commit.');
  }
  requireSourceCurrent({nativeHashes:tx.nativeHashes},record.space);
  if(record.revision<tx.working.revision||workingIdentity(record.space).hash!==tx.working.hash||canonicalHash(record.space.sources)!==tx.sourcesHash)reject('FULLCASE_FEEDBACK_ADOPTION_RECOVERY_CONFLICT','The committed adoption semantics or sources no longer match its recovery journal.');
  registerFullcaseRequirements(projectDir,{draft:tx.draft,contract:tx.contract,space:record.space});
  const receipt=signed({candidateId:tx.candidateId,proof:tx.proof,working:tx.working,adoptedAt:tx.adoptedAt});
  save(path.join(directory(projectDir),'adoptions',tx.turn.requestId+'.json'),receipt);
  const turn=appendTurn(projectDir,tx.turn);
  save(file,signed({schema:journal.schema,status:'complete',transaction:tx}));
  return turn;
}
function responseJson(response) {
  if (typeof response?.content !== 'string' || response.content.length > 100000) reject('FULLCASE_FEEDBACK_MODEL_INVALID', 'The model must return a bounded JSON response.');
  try {return JSON.parse(response.content.replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, ''));}
  catch {reject('FULLCASE_FEEDBACK_MODEL_INVALID', 'The model response was not a valid JSON object.');}
}
async function ask(projectDir, requestId, stage, payload, context) {
  if (!context.modelClient?.chat) reject('FULLCASE_FEEDBACK_MODEL_UNAVAILABLE', 'A configured model is required for scoped rule feedback.');
  const system = stage === 'scope'
    ? 'Select only the existing DSL objects explicitly affected by the exact feedback. Return JSON {objectIds:[{kind,id}]}. The index contains labels only; never invent objects. Select one to sixteen IDs. If scope is ambiguous, return {objectIds:[],question:"English question",candidates:[{kind,id}]}.'
    : 'Revise only the supplied selected DSL objects. Dependencies are read-only. Preserve each stable ID, exact business literals and unaffected behavior. Return JSON {questions:[{id,text,required:true,options:[{id,label,text},{id,label,text}]}]} when any business rule is unclear; ask one to four specific English questions before proposing replacements, each with two or three useful business-specific alternatives grounded in the supplied context. Each option contains only id, label and text: a distinct letter-leading ID of at most 64 characters, an English label of at most 80 characters, and distinct complete English answer text of at most 500 characters. The interface supplies Other and Let AI decide; omit those choices. Alternatives grant no scope, adoption or source-fact authority. AI delegation authorizes an AI-decided proposal with its rationale only; keep missing observations, identities and physical limits unknown. Otherwise return {changes:[{kind,id,replacement:<complete selected draft AST>}],interpretations:[<English interpretation for each deterministic feedback clause>],clauseKinds:[<existing language kind for each clause>]}. Both arrays MUST contain exactly clauses.length strings, in the same order. Entry i interprets and classifies clauses[i] only; include clarification directions and preservation clauses, and never merge, omit, or duplicate clauses. clauseKinds must use behavior, policy, observation, quality, exception, scope, goal, example, interaction_request, or unknown. Pure procedural clarification directions or conversational questions use interaction_request; actual grading, guard, role, data-preservation or mixed business requirements keep their business kind, commonly policy. Never relabel a business requirement as process-only to bypass implementation. Use the existing DSL shape exactly; do not generate a second interpreter or change unselected objects. Preserve source actors, quantities, units, comparator, preconditions, negation and exceptions. User originals and answers are verbatim. Pending interpretations require real review.';
  const propertyFormat = ' For each changes entry use {kind,id,baseObjectHash:<the exact selected object hash>,properties:[{path:"/existingTopLevelProperty",baseValueHash:<the exact supplied propertyHashes value>,value:<complete new DSL property value>}]}. Emit only properties that must change; the server copies all other selected-object properties unchanged. Never include replacement, stable id edits, unknown properties or nested property paths. Dependencies cannot be edited. This property format avoids recopying unchanged AST subtrees. Each English interpretation must be at most 300 characters. Return strict multiline JSON with indentation and correctly matched object/array delimiters. Do not minify the response.';
  const preservation = ' Preserve explicit restriction and prohibition words in each interpretation: retain only/exclusively, forbidden/prohibited/must not, before/after/if/when, all numeric quantities and exact literals when present in its original clause. Use double quotes around verbatim literals. A conditional or scope statement must not become an unconditional broader statement.';
  const messages = [{role:'system', content:system + (stage === 'proposal' ? propertyFormat + preservation : '')}, {role:'user', content:JSON.stringify(payload)}];
  const initialCallId = requestId + '.' + stage;
  let callId=initialCallId,attempt=1;
  while(fs.existsSync(path.join(directory(projectDir),'model-recordings',callId)))callId=initialCallId+'.retry-'+(++attempt);
  const callDir = path.join(directory(projectDir), 'model-recordings', callId);
  save(path.join(callDir, 'request.json'), {messages, selection:context.selection ?? null});
  const response = await context.modelClient.chat(messages, [], {...context.selection, responseFormat:'json_object', maxTokens:24000,
    temperature:0.1, signal:AbortSignal.timeout(180000)});
  save(path.join(callDir, 'response.json'), response);
  const parsed = responseJson(response);
  return {parsed, generation:{schema:'aisep-recorded-rule-change/1', origin:'provider-recording',
    provider:response.provider ?? context.selection?.provider ?? 'configured-provider', model:response.model ?? context.selection?.model ?? 'configured-model', requestId:callId,
    requestHash:canonicalHash(messages), responseHash:canonicalHash(response), outputHash:canonicalHash(parsed.changes ?? [])}};
}

export async function postFullcaseRequirementsConversation(projectDir, body, context = {}) {
  const source = readFullcaseRequirements(projectDir);
  if (!source) return null;
  const intent = body?.intent ?? 'requirements';
  const candidateFile = candidateId => path.join(directory(projectDir), 'candidates', candidateId + '.json');
  if (!['requirements','feedback','confirm-feedback'].includes(intent) && !(intent === 'adopt' && safeId(body.candidateId) && fs.existsSync(candidateFile(body.candidateId)))) return null;
  if (!safeId(body?.requestId)) reject('FULLCASE_FEEDBACK_REQUEST_INVALID', 'A valid conversation request ID is required.');
  const fullcaseRequestHash = canonicalHash(body), prior = conversationRecord(projectDir).turns.find(turn => turn.requestId === body.requestId);
  if (prior) {if (prior.fullcaseRequestHash !== fullcaseRequestHash) reject('FULLCASE_FEEDBACK_REQUEST_CONFLICT', 'This request ID already belongs to another message.'); return prior;}
  const lock = path.resolve(projectDir);
  if (active.has(lock)) reject('FULLCASE_FEEDBACK_BUSY', 'Another full-case feedback operation is still running.');
  active.add(lock);
  try {
    const record = readSpaceRecord(projectDir);
    if (!record) reject('FULLCASE_FEEDBACK_WORKING_MISSING', 'The full-case working version is missing.');
    requireSourceCurrent(source, record.space);
    const working = requireWorking(workingIdentity(record.space)), now = context.now ?? new Date().toISOString();
    const assertCurrent = () => {
      const current=readSpaceRecord(projectDir)?.space;
      if(!current || !same(requireWorking(workingIdentity(current)),working)) reject('RULE_FEEDBACK_STALE','The working version changed while this feedback was being prepared.');
      requireSourceCurrent(source,current);
      return true;
    };
    const turn = {requestId:body.requestId, text:typeof body.text === 'string' ? body.text : '', topic:body.topic ?? 'Inspection requirements',
      intent, createdAt:now, fullcaseRequestHash};
    if (intent === 'adopt') {
      const saved = verify(read(candidateFile(body.candidateId)));
      const projected = projectScopedNativeChange({currentSpace:record.space, currentDraft:source.draft, candidate:saved.candidate});
      const contract = structuredClone(source.contract);
      for (const component of Object.values(contract.components ?? {})) {
        const action = projected.space.base.model.actions.find(item => item.id === component.action);
        const query = projected.space.base.model.queries.find(item => item.id === component.query);
        if (action) component.actionHash = canonicalHash(action);
        if (query) component.queryHash = canonicalHash(query);
      }
      contract.iterations = [...list(contract.iterations), {candidateId:body.candidateId,source:saved.candidate.source,generation:saved.candidate.generation,proof:projected.proof}];
      delete contract.hash; contract.hash = canonicalHash(contract);
      const adoptedTurn={...turn,status:'adopted',result:{operation:'scoped-rule-v2',candidateId:body.candidateId,
        message:'The scoped requirement changes were adopted. Affected implementation tasks require revalidation.',working:workingIdentity(projected.space),proof:projected.proof}};
      const transaction={candidateId:body.candidateId,baseWorking:working,working:requireWorking(workingIdentity(projected.space)),
        eventId:'event.fullcase-adoption.'+body.requestId,draft:projected.draft,contract,proof:projected.proof,adoptedAt:now,turn:adoptedTurn,
        nativeHashes:[...nativeObjects(projected.space).values()].map(item=>({kind:item.kind,id:item.id,hash:canonicalHash(item.value)})),
        sourcesHash:canonicalHash(projected.space.sources)};
      const journal=signed({schema:'aisep-fullcase-adoption-journal/1',status:'prepared',transaction});
      save(path.join(directory(projectDir),'adoption-transactions',body.requestId+'.json'),journal);
      save(path.join(directory(projectDir),'pending-adoption.json'),journal);
      mutateSpaceRecord(projectDir, {expectedRevision:working.revision}, current => {
        if (!same(requireWorking(workingIdentity(current)), working)) reject('RULE_FEEDBACK_STALE', 'The working version changed before adoption.');
        projected.space.events.push({id:transaction.eventId,kind:'fullcase-scoped-adoption',transactionHash:canonicalHash(transaction),recordedAt:now});
        return projected.space;
      });
      return recoverPendingAdoption(projectDir);
    }
    let original = turn.text, objectIds = null;
    if (intent === 'confirm-feedback') {
      const answered = answerRecurringClarification(projectDir, {projectId:context.projectId, requestId:body.feedbackRequestId,
        questionnaireHash:body.questionnaireHash, expectedRevision:body.expectedRevision, currentWorking:working, answers:body.answers, now});
      original = [answered.original, ...answered.answers.map(answer => answer.text)].join('\n');
      objectIds = answered.objectIds;
      turn.text = turn.text || 'Submit clarification answers';
      turn.feedbackRequestId = body.feedbackRequestId;
      turn.answers = answered.answers;
      const images = normalizeConversationImages(body.images), descriptions = normalizeImageDescriptions(body.imageDescriptions, images);
      saveImageEvidence(projectDir, images); turn.images = images; turn.imageDescriptions = descriptions;
      if (images.some(image => !descriptions.some(description => description.imageId === image.id))) reject('FULLCASE_FEEDBACK_IMAGE_DESCRIPTION_REQUIRED','Describe every image attached while answering this clarification.');
      original = [original,...descriptions.map(item => item.text)].join('\n');
    } else {
      if (typeof original !== 'string' || !original.trim() || original.length > 20000 || original.includes('\0')) reject('FULLCASE_FEEDBACK_REQUEST_INVALID', 'Provide exact nonempty feedback up to 20000 characters.');
      const images = normalizeConversationImages(body.images), descriptions = normalizeImageDescriptions(body.imageDescriptions, images);
      saveImageEvidence(projectDir, images);
      turn.images = images; turn.imageDescriptions = descriptions;
      if (images.some(image => !descriptions.some(description => description.imageId === image.id))) {
        return appendTurn(projectDir, {...turn,status:'blocked',result:{message:'Describe the requirement content relevant to each attached image.',
          clarification:imageDescriptionClarification(body.requestId, images, descriptions)}});
      }
      if (body.materials !== undefined && (!Array.isArray(body.materials) || body.materials.length > 5 || body.materials.some(item =>
        typeof item?.text !== 'string' || !item.text.trim() || item.text.includes('\0') || typeof item.name !== 'string'))) reject('FULLCASE_FEEDBACK_MATERIAL_INVALID','Attach valid text materials.');
      turn.materials = body.materials ?? [];
      original = [original,...turn.materials.map(item => item.text),...descriptions.map(item => item.text)].join('\n');
      if (original.length > 20000) reject('FULLCASE_FEEDBACK_REQUEST_INVALID','The feedback source exceeds 20000 characters.');
      if (body.reference?.objectId) {
        if (body.reference.projectId && body.reference.projectId !== context.projectId || body.reference.workingHash && body.reference.workingHash !== working.hash
          || body.reference.workingRevision && body.reference.workingRevision !== working.revision) reject('RULE_FEEDBACK_STALE','The referenced working object changed.');
        objectIds = [{kind:body.reference.objectKind, id:body.reference.objectId}];
      } else {
        const index = [...draftObjects(source.draft).values()].filter(item => ['action','query','field','invariant','role','quality','capability','scenario'].includes(item.kind))
          .map(({kind,id,value})=>({kind,id,label:value.name ?? value.text ?? id}));
        const scoped = await ask(projectDir, body.requestId, 'scope', {original,index}, context);
        objectIds = scoped.parsed.objectIds;
        if (!objectIds?.length) {
          if (scoped.parsed.question !== undefined && !isCanonicalEnglish(scoped.parsed.question, [original])) {
            reject('FULLCASE_NARRATIVE_ENGLISH_REQUIRED', 'Use English for newly generated clarification questions.');
          }
          const choices = list(scoped.parsed.candidates).map(item => {const selected=requireTargets(source.draft,[item])[0];return {objectId:selected.id,
            label:selected.value.name ?? selected.id, reference:{objectId:selected.id,objectKind:selected.kind,projectId:context.projectId,workingRevision:working.revision,workingHash:working.hash}};});
          return appendTurn(projectDir,{...turn,status:'blocked',result:{message:scoped.parsed.question ?? 'Which existing requirement should this feedback change?',
            clarification:{schema:'aisep-hci-feedback-clarification/1',working,question:scoped.parsed.question ?? 'Which requirement should change?',candidates:choices}}});
        }
      }
    }
    requireTargets(source.draft,objectIds);
    const local = scopedRuleContext({draft:source.draft,objectIds});
    if(typeof context.requirementsWorkflow?.prepareFeedback==='function') {
      assertCurrent();
      const prepared=await context.requirementsWorkflow.prepareFeedback({text:original,space:structuredClone(record.space),
        scope:structuredClone(local),materials:structuredClone(turn.materials??[]),requestId:body.requestId,assertCurrent});
      assertCurrent();
      if(!prepared || !Array.isArray(prepared.questions)) reject('WORKFLOW_ANALYSIS_INVALID','The requirements analysis must return an explicit question list.');
      const questions=prepared.questions.length?validateNewRecurringQuestions(prepared.questions,original):[];
      turn.workflowAnalysis=workflowReceipt(prepared.receipt,'WORKFLOW_ANALYSIS_INVALID');
      if(questions.length) {
        const card=openRecurringClarification(projectDir,{projectId:context.projectId,requestId:body.requestId,working,objectIds,original,questions,now});
        return appendTurn(projectDir,{...turn,status:'blocked',result:{message:'Clarify these business rules before preparing changes.',clarification:card,...(prepared.questionTranslations?{questionTranslations:prepared.questionTranslations}:{})}});
      }
    }
    const generated = await ask(projectDir,body.requestId,'proposal',{original,clauses:(await import('../../../requirements/space/drafting/draft-schema.mjs')).splitInputClauses(original).map(item=>item.text),context:local},context);
    if (!same(requireWorking(workingIdentity(readSpaceRecord(projectDir).space)),working)) reject('RULE_FEEDBACK_STALE','The working version changed during proposal generation.');
    if (Array.isArray(generated.parsed.questions) && generated.parsed.questions.length) {
      const card = openRecurringClarification(projectDir,{projectId:context.projectId,requestId:body.requestId,working,objectIds,original,questions:generated.parsed.questions,now});
      return appendTurn(projectDir,{...turn,status:'blocked',result:{message:'Clarify these business rules before preparing changes.',clarification:card}});
    }
    const propertyProjection = projectSelectedPropertyChanges({draft:source.draft,objectIds,changes:generated.parsed.changes});
    const generation = propertyProjection.proof ? {...generated.generation,rawOutputHash:generated.generation.outputHash,
      outputHash:canonicalHash(propertyProjection.changes),propertyProjection:propertyProjection.proof} : generated.generation;
    const candidate = proposeScopedRuleChange({draft:source.draft,working,objectIds,changes:propertyProjection.changes,
      feedback:{text:original,interpretations:generated.parsed.interpretations,clauseKinds:generated.parsed.clauseKinds,requireClauseKinds:true},generation,now});
    const projected = projectScopedNativeChange({currentSpace:record.space,currentDraft:source.draft,candidate});
    if(typeof context.requirementsWorkflow?.reviewCandidate==='function') {
      assertCurrent();
      const reviewed=await context.requirementsWorkflow.reviewCandidate({before:structuredClone(record.space),
        space:structuredClone(projected.space),draft:structuredClone(projected.draft),text:original,
        scope:structuredClone(local),requestId:body.requestId,assertCurrent});
      assertCurrent();
      turn.workflowReview=workflowReceipt(reviewed,'WORKFLOW_REVIEW_INVALID');
      if(turn.workflowReview.ok!==true) reject('WORKFLOW_REVIEW_INVALID','The requirements workflow did not approve the exact candidate for presentation.');
    }
    // The network call may overlap an independent working-version mutation.
    if (!same(requireWorking(workingIdentity(readSpaceRecord(projectDir).space)),working)) reject('RULE_FEEDBACK_STALE','The working version changed during proposal generation.');
    save(candidateFile(body.requestId),signed({schema:'aisep-fullcase-rule-candidate-record/1',candidate,proof:projected.proof,createdAt:now}));
    savePrototypeComparison(projectDir,body.requestId,record.space,projected.space);
    return appendTurn(projectDir,{...turn,status:'candidate',result:{operation:'scoped-rule-v2',message:'A scoped requirement change is ready for review.',
      generation:{workingRevision:working.revision,workingHash:working.hash},source:candidate.source,
      preview:{diff:candidate.changes.map(item=>({summary:'Update '+item.id})),operation:'scoped-rule-v2'},
      proof:projected.proof}});
  } catch(error) {if(!Number.isInteger(error.status)) error.status = /(?:STALE|CONFLICT|BUSY)/u.test(error.code ?? '') ? 409 : 422; throw error;}
  finally {active.delete(lock);}
}
