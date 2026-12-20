import {questionLimit} from '../../hci/question-round.mjs';
import {createHash} from 'node:crypto';
import {isSafeSpaceId} from '../../schema.mjs';
import {splitInputClauses} from '../../drafting/draft-schema.mjs';
import {validateKnowledgeRecords} from '../session/contracts.mjs';
import {jsonClone, workflowError, plainWorkflowObject as plain, validateWorkflowRoleResult} from './contracts.mjs';
import {canonicalHash} from '../../../identity-core.mjs';
import {analysisCoverageSignals} from './analysis-audit.mjs';

const exact = (value, required, optional = []) => plain(value) && required.every(key => Object.hasOwn(value,key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const list = (value, maximum = 128) => Array.isArray(value) && value.length <= maximum;
const text = (value, maximum = 4000) => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum && !value.includes('\0');
const unique = values => new Set(values).size === values.length;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const cardId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value);
const authoritativeKinds = new Set(['user_stated','user_answer','feedback','imported']);
const requireThat = (condition, code, message) => {if(!condition) throw workflowError(code,message);};
const span = (start,end,body) => Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start && end <= body.length;
const reference = item => plain(item) && (Object.hasOwn(item,'knowledgeSelection') || Object.hasOwn(item,'readEvidence')) || item?.kind === 'knowledge'
  || item?.sourceKind === 'knowledge' || item?.role === 'assistant';
const bundleFields=['kind','spanUnit','entries','sourceRefs','bundleSha256','perCardAttribution','resolutionAsserted',
  'workingInput','userConfirmed','adopted'];
const sha256 = value => createHash('sha256').update(value).digest('hex');
const unicodeBoundary = (body,index) => !(index>0 && index<body.length
  && /[\uD800-\uDBFF]/u.test(body[index-1]) && /[\uDC00-\uDFFF]/u.test(body[index]));
function validSubmittedBundle(item,byId,sourceOrder) {
  if(!exact(item,['id','text',...bundleFields]) || item.kind!=='submitted-answer-bundle' || item.spanUnit!=='utf-16'
    || item.perCardAttribution!==false || item.resolutionAsserted!==false || item.workingInput!==true
    || item.userConfirmed!==false || item.adopted!==false || !item.text.isWellFormed()
    || !list(item.entries,128) || !item.entries.length || !unique(item.entries.map(entry=>entry?.questionId))
    || !item.entries.every((entry,index)=>exact(entry,['questionId','questionStart','questionEnd']) && cardId(entry.questionId)
      && span(entry.questionStart,entry.questionEnd,item.text) && unicodeBoundary(item.text,entry.questionStart)
      && unicodeBoundary(item.text,entry.questionEnd)
      && (index===0 ? entry.questionStart===0 : entry.questionStart===item.entries[index-1].questionEnd+1
        && item.text.slice(entry.questionStart-1,entry.questionStart)==='\n'))
    || item.entries.at(-1).questionEnd!==item.text.length || !list(item.sourceRefs,128) || !item.sourceRefs.length
    || !unique(item.sourceRefs.map(ref=>ref?.sourceId)) || !hash(item.bundleSha256)) return false;
  const parts=[];
  for(const [index,ref] of item.sourceRefs.entries()) {
    const source=byId.get(ref?.sourceId);
    if(!exact(ref,['sourceId','start','end','sha256']) || !source || !source.text.isWellFormed()
      || ref.start!==0 || ref.end!==source.text.length || !hash(ref.sha256) || ref.sha256!==sha256(source.text)
      || index>0 && sourceOrder.get(ref.sourceId)<=sourceOrder.get(item.sourceRefs[index-1].sourceId)) return false;
    parts.push(source.text);
  }
  return item.bundleSha256===sha256(parts.join(''));
}

/** Validate the sole model-visible representation of admitted native user evidence. */
export function validateWorkflowEvidence(input) {
  const code='WORKFLOW_EVIDENCE_INVALID', value=jsonClone(input,code);
  requireThat(exact(value,['sources','clauses','interactionContext']) && list(value.sources,1000)
    && list(value.clauses,10000) && list(value.interactionContext,1000),code,'Evidence requires only exact sources, source spans and question/answer context.');
  requireThat(value.sources.every(item=>exact(item,['id','kind','text']) && isSafeSpaceId(item.id)
    && authoritativeKinds.has(item.kind) && text(item.text,2_000_000)) && unique(value.sources.map(item=>item.id)),code,
  'Authoritative evidence requires unique native source IDs, admitted user kinds and complete original bodies.');
  const byId=new Map(value.sources.map(item=>[item.id,item]));
  requireThat(value.clauses.every(item=>exact(item,['sourceId','start','end']) && byId.has(item.sourceId)
    && span(item.start,item.end,byId.get(item.sourceId).text)),code,'Evidence clauses require exact UTF-16 spans into an admitted source.');
  const sourceOrder=new Map(value.sources.map((item,index)=>[item.id,index]));
  requireThat(unique(value.interactionContext.map(item=>item?.id)) && value.interactionContext.every(item=>
    plain(item) && isSafeSpaceId(item.id) && !byId.has(item.id) && text(item.text,2_000_000)
    && (item.kind==='submitted-answer-bundle' ? validSubmittedBundle(item,byId,sourceOrder)
      : exact(item,['id','text','answerSourceId','entries'])
    && byId.has(item.answerSourceId) && list(item.entries,128) && unique(item.entries.map(entry=>entry?.questionId))
    && item.entries.every(entry=>exact(entry,['questionId','questionStart','questionEnd','answerStart','answerEnd'])
      && cardId(entry.questionId) && span(entry.questionStart,entry.questionEnd,item.text)
      && span(entry.answerStart,entry.answerEnd,byId.get(item.answerSourceId).text)))),code,
  'Question context must retain native question IDs and exact question/answer spans without creating authoritative sources.');
  return value;
}

/** Adapt existing native sources. This does not alter or mint native source identity. */
export function buildWorkflowEvidence(nativeContext = {}) {
  requireThat(plain(nativeContext),'WORKFLOW_EVIDENCE_INVALID','A native evidence context is required.');
  if(exact(nativeContext,['sources','clauses','interactionContext'])) return validateWorkflowEvidence(nativeContext);
  const {sourceBundle=null,space=null,draft=null}=nativeContext;
  const sources=[], clauses=[], interactionContext=[];
  const add=(item,kind) => {
    if(reference(item)) return;
    requireThat(plain(item) && isSafeSpaceId(item.id) && text(item.text,2_000_000)
      && (item.kind===undefined || authoritativeKinds.has(item.kind))
      && (item.role===undefined || item.role==='user'),'WORKFLOW_EVIDENCE_INVALID',
      'Each admitted native source must retain its original ID and complete text.');
    const source={id:item.id,kind:authoritativeKinds.has(item.kind)?item.kind:kind,text:item.text};
    const previous=sources.find(value=>value.id===source.id);
    if(previous) {
      requireThat(previous.kind===source.kind && previous.text===source.text,'WORKFLOW_EVIDENCE_INVALID','Conflicting native source identities cannot be merged.');
      return;
    }
    sources.push(source);
    if(item.clauses!==undefined) {
      requireThat(list(item.clauses,10000) && item.clauses.every(clause=>plain(clause)
        && span(clause.start,clause.end,source.text) && typeof clause.text==='string'
        && source.text.slice(clause.start,clause.end)===clause.text),'WORKFLOW_EVIDENCE_INVALID',
      'Native material clauses must retain exact UTF-16 spans and verbatim text from the original complete source.');
      clauses.push(...item.clauses.map(({start,end})=>({sourceId:source.id,start,end})));
    } else clauses.push(...splitInputClauses(source.text).map(({start,end})=>({sourceId:source.id,start,end})));
  };
  if(sourceBundle) {
    requireThat(plain(sourceBundle) && Array.isArray(sourceBundle.userMessages) && Array.isArray(sourceBundle.userMaterials),
      'WORKFLOW_EVIDENCE_INVALID','A frozen source bundle must supply its native user message and material arrays.');
    sourceBundle.userMessages.forEach(item=>add(item,'user_stated'));
    sourceBundle.userMaterials.forEach(item=>add(item,'imported'));
  } else if(Array.isArray(nativeContext.sourceMessages)) {
    nativeContext.sourceMessages.forEach(item=>add(item,'user_stated'));
  } else {
    const nativeSources=[...(draft?.sources??[]),...(space?.sources??[])].filter(item=>authoritativeKinds.has(item?.kind));
    nativeSources.forEach(item=>add(item,item.kind));
    if(typeof nativeContext.text === 'string' && nativeContext.text.trim() && !sources.some(item=>item.text===nativeContext.text))
      add({id:'source.user.1',text:nativeContext.text},'user_stated');
  }
  for(const material of nativeContext.materials??[]) add(material,'imported');
  const contexts=[...(nativeContext.interactionContext??[])];
  for(const entry of sourceBundle?.knowledge??[]) if(entry?.applicability?.source==='initial-intake-question') {
    contexts.push({id:entry.id,text:entry.text,answerSourceId:entry.applicability.answerSourceId,entries:entry.applicability.entries});
  } else if(entry?.applicability?.source==='initial-intake-submitted-answer-bundle') {
    requireThat(exact(entry.applicability,['source','requestId',...bundleFields]) && cardId(entry.applicability.requestId),
      'WORKFLOW_EVIDENCE_INVALID','Submitted answer context requires closed submission-only metadata.');
    const {source,requestId,...bundle}=entry.applicability;
    contexts.push({id:entry.id,text:entry.text,...bundle});
  }
  for(const item of contexts) {
    const previous=interactionContext.find(value=>value.id===item.id);
    if(previous) requireThat(JSON.stringify(previous)===JSON.stringify(item),'WORKFLOW_EVIDENCE_INVALID','Conflicting native questionnaire identities cannot be merged.');
    else interactionContext.push(item);
  }
  return validateWorkflowEvidence({sources,clauses,interactionContext});
}

// Native provenance varies by source owner. Preserve every supported native field,
// including rejected selection metadata, while checking exact selected identities.
const provenanceKeys=['recordId','kind','version','excerptHash','status','adopted','selected','rationale',
  'sourceEntryHash','title','applicability','templatePins','provenance','templateId','templateTitle','clauseId',
  'sourcePath','sourceHash','registeredHash','sourceState','score','matchedQuestions','snapshot','path','start','end',
  'fileSha256','ledgerPath','ledgerHash','sourceId','pdfPage','textSha256','excerptId','role','sourceStatus'];
function validProvenanceFields(item) {
  const optional=(key,valid)=>item[key]===undefined || valid(item[key]);
  return ['kind','title','templateId','templateTitle','clauseId','sourcePath','path','ledgerPath','sourceId','excerptId']
    .every(key=>optional(key,value=>text(value,4000)))
    && ['sourceEntryHash','sourceHash','fileSha256','ledgerHash','textSha256'].every(key=>optional(key,hash))
    && optional('registeredHash',value=>value===null || hash(value))
    && optional('status',value=>['pinned','provided','retrieved'].includes(value))
    && optional('sourceState',value=>['registered-source','published-working-copy'].includes(value))
    && optional('score',value=>typeof value==='number' && Number.isFinite(value) && value>=0)
    && optional('matchedQuestions',value=>list(value,1024) && value.every(item=>text(item)))
    && ['role','sourceStatus'].every(key=>optional(key,value=>value===null || text(value,4000)))
    && ['applicability','provenance'].every(key=>optional(key,plain))
    && optional('templatePins',Array.isArray)
    && ['start','end'].every(key=>optional(key,value=>Number.isSafeInteger(value) && value>=0))
    && (item.start===undefined || item.end===undefined || item.end>=item.start)
    && optional('pdfPage',value=>Number.isSafeInteger(value) && value>0)
    && optional('snapshot',value=>exact(value,['id','version','hash']) && text(value.id,200) && text(value.version,128) && hash(value.hash));
}

export function validateWorkflowKnowledgeContext(input) {
  const code='WORKFLOW_KNOWLEDGE_CONTEXT_INVALID', value=jsonClone(input,code);
  requireThat(exact(value,['records','provenance']) && list(value.provenance,64),code,'Knowledge context requires exact records and native provenance only.');
  try {value.records=validateKnowledgeRecords(value.records);} catch {throw workflowError(code,'Knowledge records must retain their exact native IDs, versions, text and SHA-256 identities.');}
  const byId=new Map(value.records.map(item=>[item.id,item]));
  requireThat(unique(value.provenance.map(item=>item?.recordId)) && value.provenance.every(item=> {
    if(!plain(item) || Object.keys(item).some(key=>!provenanceKeys.includes(key)) || !isSafeSpaceId(item.recordId) || !validProvenanceFields(item)
      || item.version!==undefined && !text(item.version,128) || item.excerptHash!==undefined && !hash(item.excerptHash)
      || item.selected!==undefined && typeof item.selected!=='boolean' || item.adopted!==undefined && typeof item.adopted!=='boolean'
      || item.rationale!==undefined && item.rationale!==null && !text(item.rationale)) return false;
    const record=byId.get(item.recordId);
    return record ? (item.version===undefined || item.version===record.version) && (item.excerptHash===undefined || item.excerptHash===record.sha256)
      : item.selected===false;
  }),code,'Knowledge provenance must retain exact record bindings and native selection metadata.');
  return value;
}

export function buildWorkflowKnowledgeContext(nativeRetrieval) {
  requireThat(plain(nativeRetrieval),'WORKFLOW_KNOWLEDGE_CONTEXT_INVALID','A native Knowledge retrieval result is required.');
  return validateWorkflowKnowledgeContext({records:nativeRetrieval.records,provenance:nativeRetrieval.provenance});
}

const roleFields={
  analysis:['evidence','currentObjects','currentWorkset','scope','knowledge','previousAnalysis','findings'],
  'analysis.audit':['evidence','currentObjects','currentWorkset','scope','knowledge','findings','inputAnalysis','evidenceHash','analysisHash','signals'],
  knowledge:['evidence','requirements','questions','records'],
  clarification:['evidence','gaps','decisions'],
  review:['evidence','currentObjects','knowledge','candidateDraft','candidateSpecification','validation','scope','beforeHash','sourceBundleHash','decisionProposals'],
};
function validObjects(objects) {
  return list(objects,10000) && unique(objects.map(item=>item?.id)) && objects.every(item=>exact(item,['id','kind','name'])
    && isSafeSpaceId(item.id) && text(item.kind,200) && text(item.name));
}
function validWorkset(workset) {
  return workset===null || exact(workset,['target','writable','related','sources','materials','index'],['holes','decisions'])
    && plain(workset.target) && ['writable','related','sources','materials','index'].every(key=>Array.isArray(workset[key]))
    && workset.related.every(item=>plain(item) && isSafeSpaceId(item.objectId) && text(item.objectKind,200)
      && plain(item.ast) && item.ast.id===item.objectId
      && Object.keys(item.ast).some(key=>!['id','name','label','kind'].includes(key)));
}
function partialAnalysis(value,packet) {
  return validateWorkflowRoleResult('analysis',{requirements:[],gaps:[],knowledgeQuestions:[],affectedObjectIds:[],decisions:[],...value},packet);
}

/** Closed model-visible assignments; trusted controls are supplied separately. */
export function validateWorkflowRolePacket(role,input) {
  const code='WORKFLOW_PACKET_INVALID', name=role==='knowledge_advisor'?'knowledge':role, fields=roleFields[name];
  requireThat(fields,'WORKFLOW_ROLE_INVALID','The requested role has no specialist input contract.');
  const value=jsonClone(input,code);
  requireThat(exact(value,fields),code,'The specialist assignment must contain exactly its role input fields.');
  value.evidence=validateWorkflowEvidence(value.evidence);
  if(name==='analysis' || name==='analysis.audit' || name==='review') {
    requireThat(validObjects(value.currentObjects) && (value.scope===null || plain(value.scope)),code,'Current objects require a native object index and a nullable read-only scope.');
    value.knowledge=validateWorkflowKnowledgeContext(value.knowledge);
  }
  try {
    if(name==='analysis' || name==='analysis.audit') {
      requireThat(validWorkset(value.currentWorkset) && list(value.findings,256) && value.findings.every(plain),code,
        'Analysis requires actual native semantic workset objects, nullable on initial requests, and bounded actual diagnostics.');
      if(name==='analysis') {
        if(value.previousAnalysis!==null) validateWorkflowRoleResult('analysis',value.previousAnalysis,value);
      } else {
        validateWorkflowRoleResult('analysis',value.inputAnalysis,value);
        requireThat(value.evidenceHash===canonicalHash(value.evidence)&&value.analysisHash===canonicalHash(value.inputAnalysis)
          &&canonicalHash(value.signals)===canonicalHash(analysisCoverageSignals(value.evidence,value.inputAnalysis)),code,
        'The audit assignment must retain exact evidence, original Analysis and server-derived coverage signals.');
      }
    } else if(name==='knowledge') {
      partialAnalysis({requirements:value.requirements,knowledgeQuestions:value.questions},value);
      validateWorkflowKnowledgeContext({records:value.records,provenance:[]});
    } else if(name==='clarification') {
      requireThat(list(value.gaps,questionLimit) && value.gaps.length>0,code,'Clarification requires one to four selected unresolved gaps.');
      partialAnalysis({gaps:value.gaps,decisions:value.decisions},value);
    } else if(name==='review') {
      requireThat((value.candidateDraft===null || plain(value.candidateDraft)) && plain(value.candidateSpecification) && plain(value.validation)
        && (value.beforeHash===null || hash(value.beforeHash)) && hash(value.sourceBundleHash),code,
      'Review requires the actual candidate, native validation and exact source/before identities.');
      partialAnalysis({decisions:value.decisionProposals},value);
    }
  } catch(error) {
    if(error.code===code || error.code==='WORKFLOW_KNOWLEDGE_CONTEXT_INVALID') throw error;
    throw workflowError(code,'A predecessor artifact does not satisfy its existing specialist result contract.',error.diagnostics);
  }
  return value;
}

export const buildWorkflowRolePacket=(role,input)=>validateWorkflowRolePacket(role,input);
