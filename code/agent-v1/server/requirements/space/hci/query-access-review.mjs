import fs from 'node:fs';
import {removedColumn} from './record-target.mjs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../../identity.mjs';
import {nowIso, writeJsonAtomic} from '../../../store.mjs';
import {spaceDir} from '../space-store.mjs';
import {scopeFor} from '../requirements-release/contracts.mjs';
import {REQUIREMENTS_QUERY_ACCESS_POLICY_SCHEMA, requirementsQueryAccessPolicyBasis,
  queryScopeReview,validateRequirementsQueryAccessPolicies} from '../requirements-release/access-policy.mjs';

const area = projectDir => path.join(spaceDir(projectDir), 'requirements-release', 'query-access');
const semanticFields = ['access', 'roleIds', 'rowRangeHash', 'obligationId', 'sourcePins', 'scope'];
const fail = (status, code, message) => Object.assign(new Error(message), {status, code});
const same = (left, right) => canonicalHash(left) === canonicalHash(right);

export function matchesQueryAccessPolicyBasis(policy, basis) {
  if (!policy || !basis) return false;
  const {schema, id, decision, supersedes, authority, receipt, reason, scopeReview, ...policyBasis} = policy;
  return same(policyBasis, basis);
}

export function readQueryAccessHistory(projectDir, space) {
  const policies = [];
  let previous = canonicalHash(policies);
  while (true) {
    let entry;
    try { entry = JSON.parse(fs.readFileSync(path.join(area(projectDir), `after-${previous}.json`), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') break; throw error; }
    if (entry?.previous !== previous || !Array.isArray(entry.records) || !entry.records.length) {
      throw fail(409, 'RELEASE_QUERY_ACCESS_HISTORY_INVALID', "The business access authorization archive cannot be verified.");
    }
    policies.push(...entry.records);
    previous = canonicalHash(policies);
  }
  const checked = validateRequirementsQueryAccessPolicies({space, policies});
  if (!checked.valid) throw fail(409, 'RELEASE_QUERY_ACCESS_HISTORY_INVALID', "The business access authorization history cannot be verified.");
  return {policies, ...checked};
}

function addedProjectionColumns(space,query,basis,prior,readPrior){
  if(!prior||!readPrior||prior.access!==basis.access||!same(prior.roleIds,basis.roleIds)||prior.rowRangeHash!==basis.rowRangeHash)return null;
  const before=readPrior(prior.baseWorking.revision)?.space;
  const earlier=before?.base?.model?.queries?.find(q=>q.id===query.id);
  if(!earlier||earlier.projection?.op!=='record'||query.projection?.op!=='record')return null;
  const old=earlier.projection.fields,current=query.projection.fields;
  if(!Object.keys(old).every(key=>Object.hasOwn(current,key)&&same(old[key],current[key])))return null;
  const labels=space.presentation?.queryLabels?.[query.id];
  const added=Object.keys(current).filter(key=>!Object.hasOwn(old,key)).map(key=>labels?.[key]??key);
  return added.length?{sameReaders:true,added}:null;
}

// One approved removal can narrow a parent and its dependent queries.
// Reconstruct each allowed change from the earlier publication. The old
// policy and every new query must match, not just the visible role labels.
function adoptedRemoval(space,entries,history,readPrior){
  if(space.id!=='space.llm.workspace'||!readPrior||!entries.length)return;
  const model=space.base?.model,root=model?.queries?.find(q=>q.id==='query.work.q0');
  if(!root||entries.length!==model.queries.length||history.effective.length!==entries.length)return;
  const field=removedColumn(model);if(!field)return;
  const prior=history.effective[0];
  if(!prior?.baseWorking||!history.effective.every(p=>same(p.baseWorking,prior.baseWorking)))return;
  const before=readPrior(prior.baseWorking.revision)?.space,old=before?.base?.model;
  if(!old||!same(old.roles,model.roles)||old.queries?.length!==model.queries.length)return;
  // A change to who may publish, or to the initial approval value, can
  // expose content even if the read predicate itself stays unchanged.
  if(model.actions.length!==old.actions.length+1)return;
  for(const action of old.actions){
    const now=model.actions.find(a=>a.id===action.id);
    if(!now||!same(action.allowedRoles,now.allowedRoles)||!same(action.inputFields,now.inputFields))return;
    const conjuncts=guard=>guard.op==='all'?guard.args:[guard];
    if(!conjuncts(action.guard).every(t=>conjuncts(now.guard).some(u=>same(t,u))))return;
    if(action.entityId!=='entity.work.r0'){
      if(!same(action.effects,now.effects))return;
      continue;
    }
    const effects=structuredClone(now.effects),write=effects[0]?.value;
    const row=write?.op==='concat'?write.right?.items?.[0]:write?.value?.then;
    if(!row?.fields||!Object.hasOwn(row.fields,field))return;
    if(write.op==='concat'&&(row.fields[field]?.op!=='literal'||row.fields[field].value!==false))return;
    if(write.op==='map'&&(row.fields[field]?.op!=='get'||row.fields[field].fieldId!==field))return;
    delete row.fields[field];
    for(const type of new Set([row.valueType,write.right?.elementType].filter(Boolean))){
      if(type.fields?.at(-1)?.id!==field)return;
      type.fields.pop();
    }
    if(!same(effects,action.effects))return;
  }
  const {sourcePins}=entries[0].basis,reason=entries[0].source;
  if(sourcePins.length!==1||!reason?.trim()||reason.length>500)return;
  const {sourceId}=sourcePins[0];
  if(!space.sources.some(s=>s.id===sourceId&&s.kind==='feedback'&&s.text.trim()===reason.trim())||
      history.policies.some(p=>p.sourcePins.some(s=>s.sourceId===sourceId)))return;
  const adoption=space.events.find(e=>e.kind==='space-evolution-adopted'&&e.acceptedBy==='user'&&
    e.atRevision===prior.baseWorking.revision&&'source.evolution.'+e.candidateId===sourceId);
  if(!adoption)return;
  const expectedScope={...before.scope,sourceIds:[...before.scope.sourceIds,sourceId],
    deliveryCapabilityIds:[...before.scope.deliveryCapabilityIds,'capability.action.work.set0'+field]};
  if(!same(expectedScope,space.scope))return;
  const get=(name,fieldId)=>({op:'get',record:{op:'variable',name},fieldId});
  const live=name=>({op:'not',arg:get(name,field)});
  for(const {basis,status,source} of entries){
    const id=basis.operationId,policy=history.effective.find(p=>p.operationId===id),query=old.queries.find(q=>q.id===id);
    if(!query||status!=='requires_replacement'||policy?.access!=='restricted'||basis.access!=='restricted'||
      source!==reason||!same(basis.sourcePins,sourcePins)||!same(policy.roleIds,basis.roleIds)||
      canonicalHash(query)!==policy.queryPolicyHash||!adoption.changes.some(c=>c.kind==='query'&&c.objectId===id&&
        c.provenance?.origin==='user-stated'&&c.provenance.sourceId===sourceId&&adoption.reviewedChanges.includes(c.id)))return;
    const next=structuredClone(query),v=query.rowVariable;
    next.sourceRefs.push(sourceId);
    if(id===root.id){
      if(Object.hasOwn(next.projection.fields,field))return;
      next.projection.fields[field]=get(v,field);
      const added={id:field,valueType:{kind:'bool'},nullable:false,nonEmpty:false};
      for(const type of new Set([next.resultType.elementType,next.projection.valueType]))type.fields.push(added);
    }else if(!/^query\.work\.q[1-9]\d*$/u.test(id)||!next.projection.fields.parentId||!same(next.projection.fields.parentId,get(v,'parentId')))return;
    const linked={op:'some',as:'parent',collection:{op:'field',id:root.source.id},predicate:{op:'all',args:[
      {op:'compare',operator:'eq',left:get('parent','id'),right:get(v,'parentId')},live('parent')]}};
    next.visibility={op:'all',args:[query.visibility,id===root.id?live(v):linked]};
    if(canonicalHash(next)!==basis.queryPolicyHash)return;
  }
  return {parent:root.name,reason};
}

export function queryAccessReview({space, candidate, handoff, history, readPrior}) {
  const blockers = [];
  const declarations = Object.fromEntries(['semanticPlans', 'scenarios', 'presentationBindings', 'qualityMeasurements', 'provenance']
    .filter(key => Object.hasOwn(handoff.specification, key)).map(key => [key, handoff.specification[key]]));
  const specification = {...candidate.specification, ...declarations};
  const scoped = scopeFor({space, candidate, specification, handoff,
    add: (code, message, details) => blockers.push({code, message, ...details})});
  const entries = [];
  const sources = new Map((space.sourceLedger?.clauses ?? []).map(clause => [clause.id, clause.text]));
  const obligations = new Map((space.sourceLedger?.obligations ?? []).map(item => [item.id, item]));
  const roles = new Map(candidate.model.roles.map(role => [role.id, role.name]));
  for (const query of specification.queryModule?.queries ?? []) {
    if (!scoped?.scope.operationIds.includes(query.id)) continue;
    const declarations = (handoff.permissionAcceptance ?? []).filter(approval => approval.operationId === query.id);
    const approval = declarations[0];
    const basis = approval && requirementsQueryAccessPolicyBasis({space, query, obligationId: approval.obligationId});
    const allowedRoleIds = Array.isArray(approval?.allowedRoleIds) ? [...approval.allowedRoleIds].sort() : null;
    if (declarations.length !== 1 || !basis || (approval.access ?? 'restricted') !== basis.access || !same(allowedRoleIds, basis.roleIds)) {
      blockers.push({code: 'RELEASE_QUERY_ACCESS_AUTHORITY_MISMATCH', objectId: query.id,
        message: `Review source-matched permission acceptance and its roles for "${query.name}".`});
      continue;
    }
    const prior = history.effective.find(item => item.operationId === query.id);
    const extension=queryScopeReview(space,prior,basis);
    const changed = prior && !extension && semanticFields.some(key => !same(prior[key], basis[key]));
    const current = matchesQueryAccessPolicyBasis(prior, basis);
    const original = sources.get(obligations.get(basis.obligationId)?.clauseId);
    const projectionChange=changed&&addedProjectionColumns(space,query,basis,prior,readPrior);
    entries.push({basis, ...(projectionChange?{projectionChange}:{}), ...(extension?{additionalFeedback:true}:{}), name: query.name, roleNames: basis.roleIds.map(id => roles.get(id) ?? id), source: original,
      visibility: query.visibility, predicate: query.predicate, scopeDescription: space.scope.description,
      prior: prior ? {id: prior.id, access: prior.access, roleNames: prior.roleIds.map(id => roles.get(id) ?? id),
        rowRangeHash: prior.rowRangeHash, sourcePins: prior.sourcePins} : null,
      status: current ? 'confirmed' : changed ? 'requires_replacement' : 'requires_confirmation'});
  }
  if (blockers.length) return {ok: false, blockers, entries};
  const removalChange=adoptedRemoval(space,entries,history,readPrior);
  if(removalChange)for(const entry of entries)entry.removalChange=removalChange;
  const basisHash = canonicalHash({revision: space.revision, candidate: candidate.id, history: history.historyHash, entries});
  return {ok: true, basisHash, historyHash: history.historyHash, entries};
}

export function confirmQueryAccessReview(projectDir, {space, history, review, body}) {
  if (!review.ok) return review;
  if (body.confirmedAccess !== true || body.policyReviewBasisHash !== review.basisHash || body.policyHistoryHash !== history.historyHash) {
    throw fail(409, 'RELEASE_QUERY_ACCESS_REVIEW_STALE', "Review the business access policies for the current working version again.");
  }
  const pending = review.entries.filter(item => item.status !== 'confirmed');
  const decisions = Array.isArray(body.policyDecisions) ? body.policyDecisions : [];
  const byId = new Map(decisions.map(item => [item?.operationId, item]));
  if (!pending.length || decisions.length !== pending.length || byId.size !== decisions.length) {
    throw fail(400, 'RELEASE_QUERY_ACCESS_REVIEW_INVALID', "Explicitly confirm the listed business access policies awaiting review for this iteration.");
  }
  const acceptedAt = nowIso();
  const records = pending.map(({basis, prior, status}) => {
    const selected = byId.get(basis.operationId);
    const replacement = status === 'requires_replacement';
    const decision = replacement ? 'replace-policy' : 'confirm-source-policy';
    const supersedes = prior?.id ?? null;
    if (!selected || selected.decision !== decision || selected.supersedes !== supersedes ||
      (replacement && (typeof selected.reason !== 'string' || !selected.reason.trim() || selected.reason.length > 500))) {
      throw fail(400, 'RELEASE_QUERY_ACCESS_REVIEW_INVALID', "Permission supersession requires the exact previous policy and a reason for the change.");
    }
    const scopeReview=queryScopeReview(space,history.effective.find(p=>p.id===supersedes),basis);
    return {...basis, ...(scopeReview?{scopeReview}:{}), schema: REQUIREMENTS_QUERY_ACCESS_POLICY_SCHEMA, id: `policy.access.${randomUUID()}`,
      decision, supersedes, authority: {source: 'user', role: 'business_owner', scopeId: basis.scope.id},
      receipt: {id: `review.access.${randomUUID()}`, acceptedBy: 'user', acceptedAt}, ...(replacement ? {reason: selected.reason.trim()} : {})};
  });
  const checked = validateRequirementsQueryAccessPolicies({space, policies: [...history.policies, ...records]});
  if (!checked.valid) return {ok: false, blockers: checked.blockers};
  const directory = area(projectDir);
  const temp = path.join(directory, `staged-${randomUUID()}.json`);
  writeJsonAtomic(temp, {previous: history.historyHash, records});
  try {
    // Publish the prepared append by previous history identity. A competing append cannot overwrite it.
    fs.linkSync(temp, path.join(directory, `after-${history.historyHash}.json`));
  } catch (error) {
    if (error.code === 'EEXIST') throw fail(409, 'RELEASE_QUERY_ACCESS_REVIEW_STALE', "The business access policies changed. Review them again.");
    throw error;
  } finally { fs.unlinkSync(temp); }
  return {ok: true, historyHash: checked.historyHash, effectiveHash: checked.effectiveHash};
}
