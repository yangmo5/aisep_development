// Adopted business snapshots are independent of rolling revision files. Only
// references carried by a committed space event make a snapshot discoverable.
import fs from 'node:fs';
import path from 'node:path';
import {canonicalHash} from '../../identity.mjs';
import {writeJsonAtomic} from '../../../store.mjs';
import {spaceIdentity} from '../schema.mjs';
import {summaryAccessClaim} from './summary-access.mjs';
import {deriveClaims} from './business-claims.mjs';

const changes=new Set(['space-created','space-evolution-adopted','space_structure_adopted','space_slice_adopted',
  'space_policy_guard_repaired','space_structural_repair_applied','space_feedback_applied','space_decision']);
const types=[['role','roles'],['entity','entities'],['action','actions'],['query','queries']];
const withoutSources=value=>JSON.parse(JSON.stringify(value,(key,v)=>key==='sourceRefs'?undefined:v));
const file=(dir,digest)=>path.join(dir,'business-versions',`${digest}.json`);
const refs=space=>(space?.events??[]).flatMap(e=>e.businessVersion?[e.businessVersion]:[]);
const eligible=s=>['space.llm.workspace','space.llm.collection','space.llm.interaction','space.llm.allocation'].includes(s?.id)&&s.base?.model?.actions?.length&&
  !s.holes?.length&&s.trajectories?.length;
export function businessDigest(space){
  const {model,defaults,slots}=space.base;
  // RDL operations can remain identical when a calculation or a timed
  // effect changes. Appearance alone does not change the accepted behavior.
  const surface=space.presentation?.surface;
  let behavior;
  if(surface&&['space.llm.interaction','space.llm.allocation'].includes(space.id)){
    behavior={...surface};
    if(surface.kind==='pulse')delete behavior.layout;
    if(surface.kind==='worksheet')delete behavior.display;
  }
  const rules=deriveClaims({messages:space.sources}).filter(c=>c.decision==='specified')
    .map(({kind,scope,limit,author,reviewer,item,description})=>[kind,scope??null,limit??null,author??null,reviewer??null,item??null,description??null]);
  return canonicalHash(withoutSources({objects:types.map(([,key])=>model[key]??[]),defaults,slots,
    constraints:space.constraints,invariants:model.invariants,terms:model.terms,form:space.presentation?.recordForm,rules,...(behavior?{behavior}:{})}));
}
export function versionObjects(space,previous=[]){
  const model=space.base.model;
  const items=types.flatMap(([kind,field])=>(model[field]??[]).map(obj=>{
    const parent=model.entities.find(e=>e.id===obj.entityId)?.name??'';
    const name=obj.name??obj.id;
    const shape=withoutSources({...obj,name:undefined});
    return {kind,name,id:obj.id,parent,shape:canonicalHash(shape),signature:canonicalHash([kind,parent,name])};
  }));
  const unique=(all,item)=>all.filter(o=>o.signature===item.signature).length===1;
  const matched=new Set();
  for(const item of items){
    if(!unique(items,item)||!unique(previous,item))continue;
    item.key=previous.find(o=>o.signature===item.signature).key;matched.add(item.key);
  }
  for(const item of items)if(!item.key){
    const rename=previous.find(o=>!matched.has(o.key)&&o.id===item.id&&o.kind===item.kind&&o.shape===item.shape);
    item.key=rename?.key??canonicalHash([space.id,space.revision??0,item.id,item.signature]).slice(0,24);
    matched.add(item.key);
  }
  return items;
}
function load(dir,ref){
  if(!/^[0-9a-f]{64}$/u.test(ref?.digest))return null;
  try{
    const data=JSON.parse(fs.readFileSync(file(dir,ref.digest),'utf8'));
    return data.id===ref.id&&data.behavior===ref.behavior&&canonicalHash(data)===ref.digest?data:null;
  }catch{return null;}
}
function summarize(space,objects,previous){
  const roles=space.base.model.roles.map(r=>({name:r.name,actions:space.base.model.actions.filter(a=>
    !a.allowedRoles?.length||a.allowedRoles.includes(r.id)).map(a=>a.name)}));
  const claims=deriveClaims({messages:space.sources}).filter(c=>c.decision==='specified');
  const p=claims.findLast(c=>['hiddenBefore','immediate'].includes(c.kind));
  const exception=claims.findLast(c=>['direct','reviewedPost'].includes(c.kind));
  const publication=p?{author:p.author,reviewer:p.reviewer,item:p.item??'',immediate:p.kind==='immediate',
    direct:exception?.kind==='direct',reviewedPost:exception?.kind==='reviewedPost'}:null;
  const rules=claims.flatMap(c=>c.description?[c.description]:[]);
  const delta=[];
  for(const o of objects.filter(o=>['action','query','role'].includes(o.kind))){
    const old=previous.find(x=>x.key===o.key);
    if(!old||old.shape!==o.shape||old.name!==o.name)delta.push({name:o.name,kind:old?'changed':'added'});
  }
  for(const o of previous)if(!objects.some(x=>x.key===o.key))delta.push({name:o.name,kind:'removed'});
  const access=summaryAccessClaim(space);
  return {roles,publication,rules,delta,...(access?{summaryAccess:access}:{})};
}
// The caller holds the writer lock. Stage first, then publish with space.json.
export function stageBusinessVersion(dir,space,events){
  const event=events.find(e=>changes.has(e.kind));
  if(!event||!eligible(space))return;
  const prior=refs(space).at(-1),behavior=businessDigest(space);
  if(prior?.behavior===behavior)return;
  const previous=load(dir,prior)?.objects??[];
  const id=`V${(prior?.number??0)+1}`,parent=prior?.id??null;
  const objects=versionObjects(space,previous);
  const {events:history,evidence,artifacts,...specification}=space;
  const migration=!prior&&event.kind!=='space-created';
  const data={schema:'aisep-business-version/1',id,parent,behavior,objects,specification,
    previousDigest:prior?.digest??null,workingHash:spaceIdentity(space).spaceHash,
    summary:summarize(space,objects,previous)};
  const digest=canonicalHash(data),target=file(dir,digest);
  const ref={id,parent,number:(prior?.number??0)+1,revision:space.revision,behavior,digest,eventId:event.id,
    turnId:event.candidateId??event.requestId??null,...(migration?{migration:true}:{})};
  fs.mkdirSync(path.dirname(target),{recursive:true});
  if(!fs.existsSync(target))writeJsonAtomic(target,data);
  if(!load(dir,ref))throw Object.assign(Error('Business snapshot could not be verified'),{code:'BUSINESS_VERSION_INVALID'});
  event.businessVersion=ref;
}
export function listBusinessVersions(space){
  return refs(space).map(({id,parent,eventId,turnId,migration})=>({id,parent,eventId,turnId,...(migration?{migration:true}:{})}));
}
export function readBusinessVersion(projectDir,id,describe){
  const dir=path.join(projectDir,'dsl','requirement-space');
  const data=JSON.parse(fs.readFileSync(path.join(dir,'space.json'),'utf8'));
  const ref=refs(data.space??data).find(v=>v.id===id);
  if(!ref)return null;
  const snapshot=load(dir,ref);
  if(!snapshot)return {id,unavailable:true};
  const version={id,parent:ref.parent,...snapshot.summary};
  if(describe&&['space.llm.interaction','space.llm.allocation'].includes(snapshot.specification?.id)&&snapshot.specification.presentation?.surface){
    try{
      const lines=describe(snapshot.specification.presentation.surface,{hash:snapshot.workingHash,revision:ref.revision});
      if(lines?.en?.length&&lines['zh-CN']?.length)version.lines=lines;
    }catch{ /* A retired UI schema can still use its original role summary. */ }
  }
  return version;
}

// This reference travels with the confirmed Space. Never select the newest
// snapshot on disk when evaluating an older engineering input.
export function adoptedBusinessVersion(space){
  const ref=refs(space).at(-1);
  if(!ref||!eligible(space))return null;
  const {id,digest,behavior}=ref;
  if(!/^V[1-9]\d*$/u.test(id)||!/^[a-f0-9]{64}$/u.test(digest)||behavior!==businessDigest(space))
    throw Object.assign(Error('Review the current business version before generation.'),{code:'BUSINESS_VERSION_STALE'});
  return {id,digest,behavior};
}
export function verifyBusinessSnapshot(projectDir,space){
  const ref=adoptedBusinessVersion(space);
  if(!ref)return;
  const snapshot=load(path.join(projectDir,'dsl','requirement-space'),ref);
  if(!snapshot||businessDigest(snapshot.specification)!==ref.behavior)
    throw Object.assign(Error('The adopted business version could not be read.'),{code:'BUSINESS_VERSION_UNAVAILABLE'});
}

export function adoptedPublication(space){
  if(space.id!=='space.llm.workspace')return null;
  const claims=deriveClaims({messages:space.sources}).filter(c=>c.decision==='specified');
  const policy=claims.findLast(c=>['hiddenBefore','immediate'].includes(c.kind));
  const removal=claims.some(c=>c.removal);
  if(!policy){
    const writers=space.base.model.actions.find(a=>a.id==='action.work.add0')?.allowedRoles;
    if(!removal||writers?.length!==1)return null;
    return {writer:writers[0],reviewer:null,visible:true,approve:false,reviewerPost:null,removal:true};
  }
  const role=name=>space.base.model.roles.find(r=>r.name===name)?.id??null;
  return {...(removal?{removal:true}:{}),writer:role(policy.author),reviewer:role(policy.reviewer),visible:policy.kind==='immediate',
    approve:policy.kind==='hiddenBefore'||!!policy.reviewAction,
    reviewerPost:claims.findLast(c=>['direct','reviewedPost'].includes(c.kind))?.kind??null};
}
