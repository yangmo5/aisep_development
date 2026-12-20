// Shared source-bound candidate persistence. Business authority remains space.json.
import fs from 'node:fs';
import path from 'node:path';
import {canonicalHash} from '../../identity.mjs';
import {writeJsonAtomic} from '../../../store.mjs';
import {readSpaceRecord, mutateSpaceRecord, spaceDir} from '../space-store.mjs';
import {workingIdentity} from './governance.mjs';

export const evolutionError=(code,message,extra={})=>Object.assign(new Error(message),{code,...extra});
export const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
export const closed=(value,required,optional=[])=>plain(value)&&required.every(key=>Object.hasOwn(value,key))&&Object.keys(value).every(key=>required.includes(key)||optional.includes(key));
export const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
export function assertEvolution(condition,code,message,extra={}) {if(!condition) throw evolutionError(code,message,extra);}
export function requireEvolutionWorking(space,expected) {
  const actual=workingIdentity(space);
  assertEvolution(closed(expected,['revision','hash'])&&expected.revision===actual.revision&&expected.hash===actual.hash,
    'EVOLUTION_WORK_STALE','Refresh and prepare the candidate against the current working revision and hash.');
  return {revision:actual.revision,hash:actual.hash};
}
const validId=value=>typeof value==='string'&&/^[a-z][a-z0-9-]{0,63}$/u.test(value);
function file(projectDir,type,id) {
  assertEvolution(validId(id)&&['structural','application-environment'].includes(type),'EVOLUTION_REQUEST_INVALID','Use a bounded portable candidate identifier.');
  return path.join(spaceDir(projectDir),'evolution-candidates',type,`${id}.json`);
}
function read(file) {try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw evolutionError('EVOLUTION_CANDIDATE_INVALID','The stored candidate cannot be read.');}}
export function currentEvolutionSpace(projectDir,expected) {
  const space=readSpaceRecord(projectDir)?.space;
  assertEvolution(space,'SPACE_NOT_FOUND','This project has no native requirement Space.');
  requireEvolutionWorking(space,expected);return space;
}
const seal=(type,request,result)=>{
  const content={schema:'aisep-space-evolution-candidate/1',type,request:structuredClone(request),afterHash:workingIdentity(result.space).hash,
    changes:result.changes,impact:result.impact??null};
  return {...content,proposalHash:canonicalHash(content)};
};
export function prepareEvolutionCandidate(projectDir,type,request,build) {
  const destination=file(projectDir,type,request?.candidateId);
  const space=currentEvolutionSpace(projectDir,request.expectedWorking);
  const result=build(space,request), proposal=seal(type,request,result);
  const previous=read(destination);
  assertEvolution(!previous||same(previous,proposal),'EVOLUTION_CANDIDATE_CONFLICT','A different proposal already uses this candidate identifier.');
  // The build is pure; preparation never mutates the native working record.
  currentEvolutionSpace(projectDir,request.expectedWorking);
  if(!previous)writeJsonAtomic(destination,proposal);
  return {candidateId:request.candidateId,proposalHash:proposal.proposalHash,expectedWorking:request.expectedWorking,
    changes:proposal.changes,impact:proposal.impact,...(result.workset?{workset:result.workset}:{}),
    ...(result.warnings?.length?{warnings:result.warnings}:{})};
}
// Sealed metadata can also recover an already committed adoption receipt.
export function readEvolutionCandidate(projectDir,type,body) {
  assertEvolution(closed(body,['candidateId','proposalHash','expectedWorking']),'EVOLUTION_CANDIDATE_INVALID','Preview the exact prepared candidate identity.');
  const proposal=read(file(projectDir,type,body.candidateId));
  assertEvolution(proposal,'EVOLUTION_CANDIDATE_INVALID','Prepare this candidate before comparison.');
  const {proposalHash,...content}=proposal;
  assertEvolution(canonicalHash(content)===proposalHash&&body.proposalHash===proposalHash&&proposal.type===type
    &&proposal.request.candidateId===body.candidateId&&same(body.expectedWorking,proposal.request.expectedWorking),
    'EVOLUTION_CANDIDATE_INVALID','The prepared candidate identity or seal differs.');
  return structuredClone(proposal);
}
// A preview is recomputed from the sealed typed request, never from a model snapshot.
export function previewEvolutionCandidate(projectDir,type,body,build,{space=null}={}) {
  const proposal=readEvolutionCandidate(projectDir,type,body);
  const before=space??currentEvolutionSpace(projectDir,body.expectedWorking);
  requireEvolutionWorking(before,body.expectedWorking);
  const result=build(before,proposal.request);
  assertEvolution(same(seal(type,proposal.request,result),proposal),'EVOLUTION_CANDIDATE_INVALID','The candidate differs when replayed against its source.');
  return {request:structuredClone(proposal.request),space:result.space,changes:proposal.changes,impact:proposal.impact,afterHash:proposal.afterHash,
    ...(result.warnings?.length?{warnings:result.warnings}:{})};
}
export function adoptEvolutionCandidate(projectDir,type,body,{trustedUser=false}={},build) {
  assertEvolution(trustedUser===true,'EVOLUTION_HUMAN_REQUIRED','A trusted human adoption action is required.');
  assertEvolution(closed(body,['candidateId','proposalHash','expectedWorking','reviewedChanges','requestId'])&&typeof body.requestId==='string'
    &&/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/u.test(body.requestId),'EVOLUTION_REQUEST_INVALID','Adoption requires the exact candidate, review set and stable request identifier.');
  const proposal=read(file(projectDir,type,body.candidateId));
  assertEvolution(proposal,'EVOLUTION_CANDIDATE_INVALID','Prepare this candidate before adoption.');
  const {proposalHash,...content}=proposal;
  assertEvolution(canonicalHash(content)===proposalHash,'EVOLUTION_CANDIDATE_INVALID','The stored candidate seal is invalid.');
  const current=readSpaceRecord(projectDir)?.space;
  const previous=current?.events.find(event=>event.kind==='space-evolution-adopted'&&event.requestId===body.requestId);
  assertEvolution(!previous||(previous.proposalHash===body.proposalHash&&previous.candidateId===body.candidateId&&previous.evolutionType===type
    &&same(previous.expectedWorking,body.expectedWorking)&&same(previous.reviewedChanges,body.reviewedChanges)),
  'EVOLUTION_REQUEST_CONFLICT','This adoption request identifier already belongs to another review.');
  assertEvolution(body.proposalHash===proposalHash&&proposal.type===type&&proposal.request.candidateId===body.candidateId,
    'EVOLUTION_CANDIDATE_INVALID','The candidate identity or proposal hash differs.');
  const expectedIds=proposal.changes.map(change=>change.id);
  assertEvolution(Array.isArray(body.reviewedChanges)&&body.reviewedChanges.length===expectedIds.length
    &&new Set(body.reviewedChanges).size===expectedIds.length&&expectedIds.every(id=>body.reviewedChanges.includes(id)),
    'EVOLUTION_REVIEW_REQUIRED','Review every exact proposed change before adoption.');
  assertEvolution(same(body.expectedWorking,proposal.request.expectedWorking),'EVOLUTION_WORK_STALE','Adoption must use the prepared working identity.');
  if(previous)return {space:current,revision:current.revision,replayed:true,proposalHash};
  requireEvolutionWorking(current,body.expectedWorking);
  const adopted=mutateSpaceRecord(projectDir,{expectedRevision:body.expectedWorking.revision},space=>{
    requireEvolutionWorking(space,body.expectedWorking);
    const recomputed=build(space,proposal.request);
    assertEvolution(same(seal(type,proposal.request,recomputed),proposal),'EVOLUTION_CANDIDATE_INVALID','The candidate differs when replayed against its source.');
    const next=recomputed.space;
    next.events.push({id:`event.evolution.${canonicalHash(body.requestId).slice(0,24)}`,kind:'space-evolution-adopted',evolutionType:type,
      atRevision:space.revision,candidateId:body.candidateId,requestId:body.requestId,proposalHash,expectedWorking:body.expectedWorking,
      reviewedChanges:body.reviewedChanges,acceptedBy:'user',changes:proposal.changes});
    return next;
  });
  return {...adopted,replayed:false,proposalHash};
}
