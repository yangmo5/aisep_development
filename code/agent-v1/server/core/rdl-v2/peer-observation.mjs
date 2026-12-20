// Exercise the same typed operations as Studio on a fresh state. We never use
// a model-supplied expected result as evidence of who may read a submission.
import {isDeepStrictEqual} from 'node:util';
import {canonicalHash} from '../../requirements/identity.mjs';
import {withReplayValidationScope} from '../../requirements/replay-validation.mjs';
import {clockInput} from '../../requirements/calendar.mjs';
import {planLinkedRecords} from '../../requirements/space/hci/linked-records.mjs';
import {planTrialPeople,trialOperation} from '../../requirements/space/hci/trial-flow.mjs';
import {buildInitialState,candidateSpecification} from '../../requirements/space/projectors.mjs';
import {buildCandidates} from '../../requirements/space/materialize.mjs';
import {publicationDecision} from '../../../ui/shared/publication.js';
import {audienceExpectation,trialAudience} from './audience-expectation.mjs';

const receipts=new Map();
const one=xs=>xs.length===1?xs[0]:null;
const mismatch={status:'mismatch'};
const unchecked={status:'unchecked'};
const rejectName=/驳回|拒绝|不通过|退回|\b(?:reject|decline|deny)\b/iu;
const releaseName=/通过|批准|发布|公开|\b(?:approve|publish|release|accept)\b/iu;

function probe(resolved,query,expected){
 const {candidate,plans,initial,ir}=resolved;
 const immediate=expected?.kind==='immediate-visibility';
 const plan=one(planLinkedRecords(candidate,resolved.space).filter(p=>p.queryId===query.id));
 if(!plan||plan.parent||plan.hierarchy||plan.filter||!Array.isArray(initial[plan.source])||initial[plan.source].length)return;
 const command=id=>candidate.model.actions.find(a=>a.id===id);
 const create=one(plan.create.filter(c=>c.auto));
 if(!create)return;
 const submit=command(create.actionId);
 // A second, undeclared writer must not prevent diagnosis of a concrete
 // violation for the named submitter. It still prevents a passing receipt.
 const multiple=submit.allowedRoles.length>1;
 const author=multiple&&expected?.author?one(candidate.model.roles.filter(r=>r.name===expected.author&&submit.allowedRoles.includes(r.id)))?.id:one(submit.allowedRoles);
 if(!author||clockInput(submit))return;
 const roleName=id=>candidate.model.roles.find(r=>r.id===id)?.name;
 if(expected?.author&&roleName(author)!==expected.author)return mismatch;
 const actors=candidate.model.roles;
 if(!immediate&&actors.length!==2)return;
 const reviewer=one(actors.filter(role=>role.id!==author))?.id;
 if(!immediate&&expected?.reviewer&&roleName(reviewer)!==expected.reviewer)return mismatch;
 const second=id=>!ir||ir.R.find(r=>r.id===id)?.subjects.includes(2);
 if(!expected?.reader&&!second(author)||expected?.otherReviewer!==undefined&&!second(reviewer))return;
 const links=plan.links.filter(l=>!l.child&&!l.related&&command(l.actionId)?.allowedRoles.includes(reviewer));
 if(!immediate&&!expected?.reader&&(!links.length||links.length>4))return;
 // All writers of this table must be accounted for. Another edit, second
 // create or hand-off may reassign the handler or bypass the transition.
 if(!immediate&&candidate.model.actions.some(op=>op.effects.some(e=>e.fieldId===plan.source)&&
   op.id!==submit.id&&!links.some(l=>l.actionId===op.id)))return;
 if(ir?.C.some(c=>c.mode!=='direct'&&(c.id===submit.id||links.some(l=>l.actionId===c.id))))return;
 const seed=plans.flatMap(p=>p.steps).find(s=>s.declaration.id===submit.id&&s.roleId===author&&s.step.expect?.status==='allowed');
 if(!seed)return;
 const declaration=candidate.queryModule.queries.find(q=>q.id===query.id);
 const keyField=declaration.projection?.fields?.[plan.key]?.fieldId??plan.key;
 const read=(state,roleId,number=1)=>{
  const r=trialOperation(resolved,{query:true,declaration,state,input:{},roleId,number});
  return r.status==='allowed'?new Set(r.rows.map(row=>row[plan.key])):null;
 };
 if(expected?.reader){
  if(multiple)return mismatch;
  const reader=reviewer;
  if(roleName(reader)!==expected.reader||actors.length!==2||candidate.model.actions.length!==1)return mismatch;
  const createAs=(state,roleId,id)=>trialOperation(resolved,{declaration:submit,state,roleId,input:{...seed.step.input,[create.inputId]:id}});
  const first=createAs(structuredClone(initial),author,'read.a');
  if(first.status!=='allowed'||!read(first.state,reader)?.has('read.a'))return mismatch;
  const snapshot=structuredClone(first.state);
  const denied=createAs(first.state,reader,'read.b');
  const visible=read(denied.state,reader);
  if(denied.status!=='denied'||!isDeepStrictEqual(snapshot,denied.state)||
     !visible?.has('read.a')||visible.has('read.b'))return mismatch;
  // A fresh key and identical values must succeed as the publisher. A denial
  // due to uniqueness or invalid data says nothing about who can publish.
  const control=createAs(snapshot,author,'read.b');
  const admitted=read(control.state,reader);
  if(control.status!=='allowed'||!admitted?.has('read.a')||!admitted.has('read.b'))return;
  return {status:'passed',query:query.id,operation:submit.id,peerRole:author,readerRole:reader};
 }
 const [target,other,own]=['probe.a','probe.b','probe.c'];
 let pending=structuredClone(initial);
 for(const [id,number] of [[target,1],[other,1],[own,2]]){
  const input={...seed.step.input,[create.inputId]:id};
  const r=trialOperation(resolved,{declaration:submit,state:pending,input,roleId:author,number});
  if(r.status!=='allowed')return;
  pending=r.state;
 }
 const writer=read(pending,author),before=read(pending,author,2);
 if(!writer||!before)return;
 if(immediate){
  const named=expected.namedReader;
  const audience=named&&one(actors.filter(r=>r.name===named));
  // Anonymous visitor and guest can be the same role if the source uses both.
  if(named&&!audience&&!(['游客','访客'].includes(named)&&['游客','访客'].includes(roleName(author))))return mismatch;
  const readers=audience&&audience.id!==author?[writer,before,read(pending,audience.id)]:[writer,before];
  return !multiple&&readers.every(rows=>rows&&[target,other,own].every(id=>rows.has(id)))?{status:'passed',peerRole:author,immediate:true}:mismatch;
 }
 const narrowing=expected?.after===false;
 const prior=expected?.before??before.has(target);
 const inbox=read(pending,reviewer);
 const all=[target,other,own];
 const ownerVisible=writer.has(target);
 if(expected?.ownerBefore!==undefined&&inbox){
  const observed={creator:ownerVisible,peer:before.has(target),reviewer:inbox.has(target)};
  const required={creator:expected.ownerBefore,peer:prior,reviewer:true};
  if(!isDeepStrictEqual(observed,required))return {...mismatch,observed,required};
 }
 if(multiple)return unchecked;
 if(!inbox||!all.every(id=>inbox.has(id)))return mismatch;
 if(writer.has(own)!==prior||before.has(target)!==prior||before.has(other)!==prior||
    writer.has(other)!==ownerVisible||before.has(own)!==ownerVisible||
    (expected?.ownerBefore!==undefined&&expected.ownerBefore!==ownerVisible))return mismatch;
 if(!expected&&prior)return;
 const controls=state=>state[plan.source].filter(row=>row[keyField]!==target);
 const unchanged=(left,right)=>left&&right&&[other,own].every(id=>left.has(id)===right.has(id));
 const releases=[];
 const refused=(result,state)=>result.status==='denied'&&isDeepStrictEqual(result.state,state);
 // Every decision starts from the same snapshot. Compare both sides of the
 // visibility boundary and keep the two unrelated rows unchanged throughout.
 for(const link of links){
  const op=command(link.actionId);
  if(op.inputFields.length!==1||clockInput(op))return;
  const attempt=(state,roleId,number=1,id=target)=>trialOperation(resolved,{declaration:op,state:structuredClone(state),input:{[link.inputId]:id},roleId,number});
  for(const n of [1,2])if(!refused(attempt(pending,author,n),pending))return mismatch;
  const result=attempt(pending,reviewer);
  if(result.status!=='allowed')return;
  const after=read(result.state,author,2),mine=read(result.state,author),remaining=read(result.state,reviewer);
  if(!unchanged(before,after)||!unchanged(writer,mine)||!unchanged(inbox,remaining)||
     !remaining.has(target)||!isDeepStrictEqual(controls(pending),controls(result.state))||
     isDeepStrictEqual(pending,result.state))return mismatch;
  const negative=rejectName.test(op.name);
  if(after.has(target)===prior){
   if(!negative&&(releaseName.test(op.name)||expected?.event&&op.name.includes(expected.event)))return mismatch;
   continue;
  }
  if(negative||!mine.has(target)||expected?.event&&!op.name.includes(expected.event))return mismatch;
  if(expected?.rejectRepeat&&!refused(attempt(result.state,reviewer),result.state))return mismatch;
  const colleagues=expected?.otherReviewer;
  if(colleagues!==undefined){
   const previous=read(pending,reviewer,2),next=read(result.state,reviewer,2);
   if(!previous?.has(target)||!unchanged(previous,next)||next.has(target)!==colleagues)return mismatch;
   if(expected.rejectRepeat&&!refused(attempt(result.state,reviewer,2),result.state))return mismatch;
   // Alternate handlers on a second record. The first decision and the other
   // writer's untreated row must survive the second transition unchanged.
   const secondResult=attempt(result.state,reviewer,2,other);
   if(secondResult.status!=='allowed')return;
   for(const n of [1,2]){
    const seen=read(secondResult.state,reviewer,n);
    if(!seen?.has(own)||seen.has(target)!==(n===1||colleagues)||seen.has(other)!==(n===2||colleagues))return mismatch;
   }
   if(!isDeepStrictEqual(result.state[plan.source].filter(x=>x[keyField]!==other),secondResult.state[plan.source].filter(x=>x[keyField]!==other)))return mismatch;
  }
  releases.push(op.id);
 }
 if(releases.length!==1)return expected?mismatch:unchecked;
 return {status:'passed',query:query.id,operation:releases[0],peerRole:author,before:prior,after:!prior,
   ownVisible:ownerVisible,otherHidden:!prior,...(narrowing?{handlerRole:reviewer,...(expected.otherReviewer!==undefined?{otherReviewer:expected.otherReviewer}:{})}:{})};
}

// Check the final selected answer and the original request before installing a
// fast-track prototype. Unknown structures go back to full analysis with the
// original sources. A policy mismatch is not a syntax error to retry.
export function checkAudience(text,space){
 const expected=audienceExpectation(text);
 if(!expected)return;
 const {kind}=expected;
 // The dedicated workspace compiler already binds this exact publication rule.
 if(space.id==='space.llm.workspace'&&publicationDecision(text))return;
 if(expected.ambiguous||space.id!=='space.llm.rules'||space.holes?.length)return {kind,...unchecked};
 return withReplayValidationScope(()=>{
  const candidate=one(buildCandidates(space).candidates.filter(c=>c.valid!==false));
  const query=one(candidate?.queryModule?.queries??[]);
  if(!query)return {kind,...unchecked};
  const resolved={space,candidate,...candidateSpecification(candidate),...planTrialPeople(space,candidate,{compact:true}),
   initial:buildInitialState(space,candidate,space.trajectories[0]??null)};
  return {kind,...(probe(resolved,query,expected)??unchecked)};
 });
}
export function peerObservation(resolved,queries){
 if(queries.length!==1)return;
 const expected=trialAudience(resolved.space);
 if(!expected&&!queries[0].access)return;
 if(expected?.ambiguous)return unchecked;
 const key=canonicalHash([resolved.ir,resolved.initial,expected??null]);
 if(!receipts.has(key)){
  let result;
  try{result=withReplayValidationScope(()=>probe(resolved,queries[0],expected));}catch{result=unchecked;}
  if(receipts.size>=64)receipts.delete(receipts.keys().next().value);
  receipts.set(key,result??unchecked);
 }
 return structuredClone(receipts.get(key));
}
