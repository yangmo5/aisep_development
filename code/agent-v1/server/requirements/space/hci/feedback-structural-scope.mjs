// A related-object request is data until its exact server-sealed scope is confirmed.
import fs from 'node:fs';
import path from 'node:path';
import {canonicalHash} from '../../identity.mjs';
import {writeJsonAtomic} from '../../../store.mjs';
import {buildCandidates} from '../materialize.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {structuralEvolutionWorkset} from './structural-evolution.mjs';
import {workingIdentity} from './governance.mjs';
import {closed,same} from './evolution-candidate-store.mjs';
import {isCanonicalEnglish} from '../drafting/draft-language.mjs';
import {isFragmentMember,fragmentStructuralEntries,structuralComponentKey,structuralTargetIdentity} from './fragment-structural-targets.mjs';

export const FEEDBACK_STRUCTURAL_SCOPE_SCHEMA='aisep-feedback-structural-scope/1';
const key=structuralComponentKey;
const pair=structuralTargetIdentity;
const selection=item=>({...pair(item),objectHash:item.objectHash});
const sorted=items=>[...items].sort((a,b)=>key(a).localeCompare(key(b),'en'));
const reject=(code,message)=>{throw Object.assign(new Error(message),{code,status:/(?:STALE|ALREADY|CONFLICT)/u.test(code)?409:400});};
const requireThat=(condition,code,message)=>{if(!condition)reject(code,message);};
const fileFor=(projectDir,requestId)=>{
 requireThat(typeof requestId==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(requestId),'FEEDBACK_SCOPE_INVALID','Use an exact feedback request identifier.');
 return path.join(projectDir,'.aisep','requirements-feedback-scope-v1',requestId+'.json');
};
const workingOf=space=>{const {revision,hash}=workingIdentity(space);return {revision,hash};};
// Bind the exact JSON workset sent to inference, including legacy optional-key omission.
export const feedbackStructuralWorksetHash=workset=>canonicalHash(JSON.parse(JSON.stringify(workset)));

function storageReferences(object,fieldIds) {
 const refs=new Set();
 const walk=value=>{
  if(!value||typeof value!=='object')return;
  if(value.op==='literal')return;
  if(value.op==='field'&&fieldIds.has(value.id))refs.add(value.id);
  for(const child of Object.values(value))if(Array.isArray(child))child.forEach(walk);else walk(child);
 };
 walk(object);
 for(const effect of object?.effects??[])if(fieldIds.has(effect.fieldId))refs.add(effect.fieldId);
 return refs;
}

/** One storage hop from the original anchor; shared roles, sources and entity membership never add authority. */
export function relatedStructuralScopeTargets(space,baseTargets) {
 const base=new Set(baseTargets.map(key)),fields=space.base.model.entities.flatMap(entity=>entity.fields),fieldIds=new Set(fields.map(item=>item.id));
 const selected=chooseWorkingCandidate(buildCandidates(space,{maxCandidates:4096}),space);
 const effective=selected?.model??space.base.model;
 const owners=new Map();
 for(const [kind,values]of [['action',space.base.model.actions],['query',space.base.model.queries],['model-constraint',space.base.model.constraints]])
  for(const value of values??[])owners.set(key({kind,id:value.id}),{kind,id:value.id,value});
 for(const [kind,values]of [['action',effective.actions],['query',selected?.queryModule?.queries??effective.queries],['model-constraint',effective.constraints]])
  for(const value of values??[])if(owners.has(key({kind,id:value.id})))owners.get(key({kind,id:value.id})).value=value;
 const references=new Map([...owners].map(([id,item])=>[id,storageReferences(item.value,fieldIds)]));
 const entityFields=new Map(space.base.model.entities.map(entity=>[entity.id,entity.fields??[]]));
 const seeds=new Set(baseTargets.filter(item=>['field','default','fragment-field','fragment-default'].includes(item.kind)).map(item=>item.id).filter(id=>fieldIds.has(id)));
 const policyFragments=new Map(),fullFragmentIds=new Set();
 const operationIds=new Set(baseTargets.filter(item=>['action','query','fragment-action','fragment-query'].includes(item.kind)).map(item=>item.id));
 const operationKeys=new Set(baseTargets.filter(item=>['action','query','fragment-action','fragment-query'].includes(item.kind))
  .map(item=>key({kind:item.kind.replace('fragment-',''),id:item.id})));
 const matchingOperation=entry=>['fragment-action','fragment-query'].includes(entry.kind)
  &&operationKeys.has(key({kind:entry.kind.replace('fragment-',''),id:entry.id}));
 for(const fragment of space.fragments??[])if(fragmentStructuralEntries({fragments:[fragment]}).some(matchingOperation))
  policyFragments.set(fragment.id,fragment);
 for(const target of baseTargets){
  for(const id of references.get(key(target))??[])seeds.add(id);
  // An entity anchor names its own declared record fields. Operations that read or
  // write those fields are the directly dependent editable objects, and they still
  // need an exact sealed related-scope confirmation before their preparation.
  if(target.kind==='entity')for(const field of entityFields.get(target.id)??[])seeds.add(field.id);
  if(target.kind==='hole'){
   const hole=space.holes.find(item=>item.id===target.id);
   const ids=new Set([...(hole?.alternatives??[]),...(hole?.domain??[])].map(option=>option.fragmentId));
   for(const fragment of space.fragments.filter(item=>ids.has(item.id))){policyFragments.set(fragment.id,fragment);fullFragmentIds.add(fragment.id);}
  }
  if(target.kind==='fragment'){
   const fragment=space.fragments.find(item=>item.id===target.id);
   if(fragment){policyFragments.set(fragment.id,fragment);fullFragmentIds.add(fragment.id);}
  }
  if(isFragmentMember(target.kind)){
   const fragment=space.fragments.find(item=>item.id===target.parentId);
   if(fragment)policyFragments.set(fragment.id,fragment);
  }
 }
 const eligible=[];
 // A policy's exact fragment bindings are evidence of relatedness, never write
 // authority. Offer them on the same sealed scope card as storage dependencies.
 // Stage, source and role membership cannot expand this set.
 for(const fragment of policyFragments.values()){
  eligible.push({kind:'fragment',id:fragment.id,label:fragment.name??fragment.id,objectHash:canonicalHash(fragment)});
  // Only an explicitly selected hole or fragment relates the whole overlay.
  // Merely sharing a parent with a selected operation/member cannot expose
  // sibling operations, their storage or their consuming trajectories.
  const members=fragmentStructuralEntries({fragments:[fragment]}).filter(entry=>fullFragmentIds.has(fragment.id)
   ||matchingOperation(entry)
   ||baseTargets.some(target=>isFragmentMember(target.kind)&&target.kind===entry.kind&&target.id===entry.id));
  for(const entry of members){
   eligible.push({...pair(entry),label:entry.value?.name??entry.value?.title??entry.id,objectHash:canonicalHash(entry.value)});
   if(['fragment-action','fragment-query'].includes(entry.kind)){
    operationIds.add(entry.id);operationKeys.add(key({kind:entry.kind.replace('fragment-',''),id:entry.id}));
   }
   for(const id of storageReferences(entry.value,fieldIds))seeds.add(id);
   for(const item of owners.values())if(item.id===entry.id)for(const id of references.get(key(item))??[])seeds.add(id);
   if(['fragment-field','fragment-default'].includes(entry.kind)&&fieldIds.has(entry.id))seeds.add(entry.id);
  }
 }
 for(const field of fields)if(seeds.has(field.id)) {
  eligible.push({kind:'field',id:field.id,label:field.name??field.id,objectHash:canonicalHash(field)});
  if(Object.hasOwn(space.base.defaults,field.id))eligible.push({kind:'default',id:field.id,label:field.name??field.id,objectHash:canonicalHash(space.base.defaults[field.id])});
 }
 for(const [id,item]of owners)if([...references.get(id)].some(field=>seeds.has(field))) {
  // Hash the editable native object, rather than a materialized policy overlay.
  const collection=item.kind==='action'?'actions':item.kind==='query'?'queries':'constraints';
  const native=space.base.model[collection].find(value=>value.id===item.id);
  eligible.push({kind:item.kind,id:item.id,label:native.name??native.text??item.id,objectHash:canonicalHash(native)});
  if(['action','query'].includes(item.kind)){operationIds.add(item.id);operationKeys.add(key(item));}
 }
 // A compiled invariant can have both a descriptive model form and an enforcing Space policy.
 const relatedModelConstraints=new Set([...baseTargets,...eligible].filter(item=>item.kind==='model-constraint').map(item=>item.id));
 for(const constraint of space.constraints??[])if(relatedModelConstraints.has(constraint.id)
  || [...storageReferences(constraint,fieldIds)].some(id=>seeds.has(id))) {
  eligible.push({kind:'space-constraint',id:constraint.id,label:constraint.name??constraint.id,objectHash:canonicalHash(constraint)});
 }
 // A writer/readback found by the single storage hop may be overridden by
 // another policy. Offer its exact overlay and the native containers that name
 // it, without making those containers traversal roots for sibling members,
 // other alternatives, their storage or their consuming trajectories.
 const offered=new Set(eligible.map(key)),overlayParents=new Set();
 const offer=item=>{if(!offered.has(key(item))){eligible.push(item);offered.add(key(item));}};
 for(const entry of fragmentStructuralEntries(space))if(matchingOperation(entry)){
  offer({...pair(entry),label:entry.value?.name??entry.id,objectHash:canonicalHash(entry.value)});
  overlayParents.add(entry.parentId);
 }
 for(const fragment of space.fragments??[])if(overlayParents.has(fragment.id))
  offer({kind:'fragment',id:fragment.id,label:fragment.name??fragment.label??fragment.id,objectHash:canonicalHash(fragment)});
 for(const hole of space.holes??[])if([...(hole.alternatives??[]),...(hole.domain??[])].some(option=>overlayParents.has(option.fragmentId)))
  offer({kind:'hole',id:hole.id,label:hole.title??hole.id,objectHash:canonicalHash(hole)});
 function seedsStructuredInitialValue(item, seeds) {
  for (const [fieldId, value] of Object.entries(item?.initial?.values ?? {})) {
    if (!seeds.has(fieldId)) continue;
    if (Array.isArray(value) ? value.length > 0 : value !== null && typeof value === 'object') return true;
  }
  return false;
 }
 // Only explicit operation edges identify a directly affected trajectory, plus
 // trajectories whose initial world seeds structured rows for a targeted field.
 // Shared roles or stages never make an unrelated scenario eligible.
 for(const trajectory of space.trajectories??[])if((trajectory.steps??[]).some(step=>operationIds.has(step.actionId)||operationIds.has(step.queryId))
  ||seedsStructuredInitialValue(trajectory,seeds))
  offer({kind:'trajectory',id:trajectory.id,label:trajectory.name??trajectory.id,objectHash:canonicalHash(trajectory)});
 for(const scenario of space.base.model.scenarios??[])if((scenario.steps??[]).some(step=>operationIds.has(step.actionId)||operationIds.has(step.queryId))
  ||seedsStructuredInitialValue(scenario,seeds))
  offer({kind:'scenario',id:scenario.id,label:scenario.name??scenario.id,objectHash:canonicalHash(scenario)});
 return sorted(eligible.filter(item=>!base.has(key(item)))).slice(0,128);
}

export function validateFeedbackScopeRequest(space,{baseTargets,authorizedTargets=baseTargets,requestedTargets}) {
 const eligible=new Map(relatedStructuralScopeTargets(space,baseTargets).map(item=>[key(item),item]));
 const authorized=new Set(authorizedTargets.map(key));
 requireThat(Array.isArray(requestedTargets)&&requestedTargets.length>0&&requestedTargets.length<=31
  &&authorizedTargets.length+requestedTargets.length<=32
  &&requestedTargets.every(item=>closed(item,['kind','id','reason'],isFragmentMember(item?.kind)?['parentId']:[])
   &&(!isFragmentMember(item.kind)||typeof item.parentId==='string')&&eligible.has(key(item))&&!authorized.has(key(item))
   &&typeof item.reason==='string'&&item.reason.trim().length>0&&item.reason.length<=500&&!item.reason.includes('\0')&&isCanonicalEnglish(item.reason)),
 'FEEDBACK_SCOPE_OUTSIDE','Request exact existing related objects with concise English reasons; unrelated or invented targets are outside this feedback.');
 requireThat(new Set(requestedTargets.map(key)).size===requestedTargets.length,'FEEDBACK_SCOPE_OUTSIDE','Request each additional related object once.');
 return sorted(requestedTargets.map(item=>({...eligible.get(key(item)),reason:item.reason})));
}

const immutable=card=>Object.fromEntries(['schema','projectId','requestId','working','baseReference','baseTargets','targets','contextHash'].map(name=>[name,card[name]]));
const hashCard=card=>{const {hash,...content}=card;return canonicalHash(content);};
const publicCard=content=>({...content,hash:canonicalHash(content)});
function save(projectDir,requestId,card,feedbackContext) {
 const content={card,feedbackContext};writeJsonAtomic(fileFor(projectDir,requestId),{...content,hash:canonicalHash(content)});
}
export function readFeedbackStructuralScope(projectDir,requestId) {
 const file=fileFor(projectDir,requestId);if(!fs.existsSync(file))return null;
 let stored;try{stored=JSON.parse(fs.readFileSync(file,'utf8'));}catch{reject('FEEDBACK_SCOPE_CORRUPT','The saved related-object scope cannot be read.');}
 requireThat(closed(stored,['card','feedbackContext','hash']),'FEEDBACK_SCOPE_CORRUPT','The saved related-object scope has an invalid shape.');
 const {hash,...body}=stored,card=stored.card;
 requireThat(card?.schema===FEEDBACK_STRUCTURAL_SCOPE_SCHEMA&&card.requestId===requestId&&hash===canonicalHash(body)
  &&card.hash===hashCard(card)&&card.scopeHash===canonicalHash(immutable(card))&&card.contextHash===canonicalHash(stored.feedbackContext),
 'FEEDBACK_SCOPE_CORRUPT','The saved scope or its frozen feedback failed its integrity check.');
 return stored;
}
export function openFeedbackStructuralScope(projectDir,{projectId,requestId,space,feedbackContext,baseTargets,requestedTargets,now=new Date().toISOString()}) {
 requireThat(feedbackContext?.projectId===projectId&&typeof projectId==='string'&&feedbackContext.reference,
  'FEEDBACK_SCOPE_PROJECT_MISMATCH','The related-object scope must belong to the original feedback project.');
 const roots=feedbackContext.structuralBaseTargets??baseTargets;
 const additions=validateFeedbackScopeRequest(space,{baseTargets:roots,authorizedTargets:baseTargets,requestedTargets});
 const workset=structuralEvolutionWorkset(space,{targets:baseTargets,expectedWorking:workingOf(space)});
 const targets=sorted([...workset.targets.map(target=>{
  const object=workset.objects.find(item=>key(item)===key(target));
  return {...target,objectHash:object.objectHash,label:object.ast?.name??object.ast?.title??target.id,reason:'Already selected for this feedback.'};
 }),...additions]);
 const content={schema:FEEDBACK_STRUCTURAL_SCOPE_SCHEMA,projectId,requestId,working:workingOf(space),baseReference:structuredClone(feedbackContext.reference),
  baseTargets:structuredClone(baseTargets),targets,contextHash:canonicalHash(feedbackContext)};
 const scopeHash=canonicalHash(content),prior=readFeedbackStructuralScope(projectDir,requestId);
 if(prior){requireThat(prior.card.scopeHash===scopeHash,'FEEDBACK_SCOPE_REQUEST_CONFLICT','This feedback request already belongs to a different related-object scope.');return prior.card;}
 const card=publicCard({...content,scopeHash,status:'awaiting_confirmation',revision:0,resumable:false,openedAt:now});
 save(projectDir,requestId,card,structuredClone(feedbackContext));return card;
}
export function confirmFeedbackStructuralScope(projectDir,{projectId,requestId,confirmationRequestId,space,expectedRevision,scopeConfirmation,now=new Date().toISOString()}) {
 const stored=readFeedbackStructuralScope(projectDir,requestId);
 requireThat(stored,'FEEDBACK_SCOPE_UNKNOWN','The related-object scope card was not found.');
 const {card,feedbackContext}=stored;
 requireThat(card.projectId===projectId,'FEEDBACK_SCOPE_PROJECT_MISMATCH','This related-object scope belongs to another project.');
 requireThat(closed(scopeConfirmation,['scopeHash','targets'])&&scopeConfirmation.scopeHash===card.scopeHash&&Array.isArray(scopeConfirmation.targets)
  &&scopeConfirmation.targets.every(item=>closed(item,['kind','id','objectHash'],isFragmentMember(item?.kind)?['parentId']:[])
   &&(!isFragmentMember(item.kind)||typeof item.parentId==='string'))
  &&same(sorted(scopeConfirmation.targets),sorted(card.targets.map(selection))),
 'FEEDBACK_SCOPE_CONFIRMATION_INVALID','Confirm the exact current scope hash and complete typed object selection.');
 requireThat(typeof confirmationRequestId==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(confirmationRequestId),
  'FEEDBACK_SCOPE_CONFIRMATION_INVALID','Use a stable scope confirmation request identifier.');
 if(card.status==='confirmed') {
  requireThat(card.confirmedByRequestId===confirmationRequestId,'FEEDBACK_SCOPE_ALREADY_CONFIRMED','This scope card already has a continuation. Resume that message.');
 }else {
  requireThat(expectedRevision===card.revision,'FEEDBACK_SCOPE_REVISION_STALE','Refresh the related-object scope before confirming.');
  requireThat(same(card.working,workingOf(space)),'FEEDBACK_SCOPE_STALE','The working requirements changed. Request a new related-object scope.');
 }
 const targets=card.targets.map(pair),workset=structuralEvolutionWorkset(space,{targets,expectedWorking:card.working});
 requireThat(card.targets.every(target=>workset.objects.some(item=>key(item)===key(target)&&item.objectHash===target.objectHash)),
  'FEEDBACK_SCOPE_STALE','An object in the related-object scope changed.');
 const expanded={...structuredClone(feedbackContext),structural:true,structuralTargets:targets,
  structuralBaseTargets:feedbackContext.structuralBaseTargets??card.baseTargets,worksetHash:feedbackStructuralWorksetHash(workset)};
 if(card.status==='confirmed')return {card,feedbackContext:expanded};
 const {hash,...prior}=card;
 const confirmed=publicCard({...prior,status:'confirmed',revision:card.revision+1,resumable:true,confirmedByRequestId:confirmationRequestId,confirmedAt:now});
 save(projectDir,requestId,confirmed,feedbackContext);return {card:confirmed,feedbackContext:expanded};
}
