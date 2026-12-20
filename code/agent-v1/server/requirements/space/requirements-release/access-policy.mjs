import {canonicalHash} from '../../identity.mjs';
import {isSafeSpaceId, spaceIdentity} from '../schema.mjs';
import {closed, hash, ids, indexById, iso, list, record, same, sorted, text} from './contracts.mjs';

export const REQUIREMENTS_QUERY_ACCESS_POLICY_SCHEMA = 'aisep-query-access-policy/1';
const policyFields = ['operationId','queryPolicyHash','access','roleIds','rowRangeHash','obligationId','sourcePins','scope'];
const humanSources = new Set(['user_stated','user_answer','feedback','imported']);
const safeIds = values => ids(values) && values.every(isSafeSpaceId);
const isRevision = value => Number.isSafeInteger(value) && value >= 1;

// Engineering environment selection changes working identity and requires a
// fresh review, but cannot constitute a new business fact or policy replacement.
// Preserve every other scope field, including business source/capability changes.
function businessScope(space) {
  const engineering=new Set(list(space.sources).filter(source=>source.kind==='environment').map(source=>source.id));
  if(!engineering.size)return space.scope;
  return {...space.scope,sourceIds:list(space.scope.sourceIds).filter(id=>!engineering.has(id)),
    ...(Object.hasOwn(space.scope,'environmentSourceIds')?{environmentSourceIds:list(space.scope.environmentSourceIds).filter(id=>!engineering.has(id))}:{})};
}

// Ledger coordinates refer to the combined transcript. Sources can be individual answers or edits.
function queryAccessFields(space, query, obligationId) {
  if (!record(space) || !isSafeSpaceId(space.scope?.id) || !isRevision(space.revision) || !isSafeSpaceId(query?.id)
    || !safeIds(query.allowedRoles) || !safeIds(query.sourceRefs) || !record(query.source)
    || !record(query.visibility) || !record(query.predicate)) return null;
  const obligation = list(space.sourceLedger?.obligations).find(item => item.id === obligationId);
  const clause = list(space.sourceLedger?.clauses).find(item => item.id === obligation?.clauseId);
  if (!clause || !isSafeSpaceId(obligationId) || !safeIds(obligation.basis) || !obligation.basis.length
    || !list(clause.obligationIds).includes(obligationId)) return null;
  const sources = indexById(list(space.sources));
  const sourcePins = [];
  for (const sourceId of sorted(obligation.basis)) {
    const source = sources.get(sourceId);
    if (!source || !humanSources.has(source.kind) || !query.sourceRefs.includes(sourceId) || !list(clause.sourceIds).includes(sourceId)
      || !text(clause.text) || !text(source.text) || !source.text.includes(clause.text)) return null;
    const {kind, text:sourceText} = source;
    const {id:clauseId, start, end, text:clauseText} = clause;
    sourcePins.push({sourceId,sourceHash:canonicalHash({sourceId,kind,sourceText,clauseId,start,end,clauseText})});
  }
  return {operationId:query.id,queryPolicyHash:canonicalHash(query),access:query.allowedRoles.length ? 'restricted' : 'public',
    roleIds:sorted(query.allowedRoles),rowRangeHash:canonicalHash({source:query.source,rowVariable:query.rowVariable,
      visibility:query.visibility,predicate:query.predicate}),obligationId,sourcePins,
    scope:{id:space.scope.id,hash:canonicalHash(businessScope(space))}};
}

export function requirementsQueryAccessPolicyBasis({space, query, obligationId} = {}) {
  const fields = queryAccessFields(space,query,obligationId);
  if (!fields) return null;
  return {...fields,baseWorking:{revision:space.revision,hash:spaceIdentity(space).spaceHash}};
}

function validRecord(entry, space, workingHash) {
  if (!closed(entry, ['schema','id','decision','supersedes','authority','receipt','baseWorking',...policyFields], ['reason','scopeReview'])
    || entry.schema !== REQUIREMENTS_QUERY_ACCESS_POLICY_SCHEMA || !isSafeSpaceId(entry.id)
    || !isSafeSpaceId(entry.operationId) || !isSafeSpaceId(entry.obligationId) || !hash(entry.queryPolicyHash) || !hash(entry.rowRangeHash)
    || !safeIds(entry.roleIds) || !same(entry.roleIds,sorted(entry.roleIds))
    || entry.access !== (entry.roleIds.length ? 'restricted' : 'public')
    || !closed(entry.scope,['id','hash']) || entry.scope.id !== space.scope.id || !hash(entry.scope.hash)
    || !closed(entry.baseWorking,['revision','hash']) || !isRevision(entry.baseWorking.revision)
    || !hash(entry.baseWorking.hash) || entry.baseWorking.revision > space.revision
    || (entry.baseWorking.revision === space.revision && entry.baseWorking.hash !== workingHash)
    || !closed(entry.authority,['source','role','scopeId']) || entry.authority.source !== 'user'
    || entry.authority.role !== 'business_owner' || entry.authority.scopeId !== entry.scope.id
    || !closed(entry.receipt,['id','acceptedBy','acceptedAt']) || !isSafeSpaceId(entry.receipt.id)
    || entry.receipt.acceptedBy !== 'user' || !iso(entry.receipt.acceptedAt)
    || !Array.isArray(entry.sourcePins) || !entry.sourcePins.length
    || !entry.sourcePins.every(pin => closed(pin,['sourceId','sourceHash']) && isSafeSpaceId(pin.sourceId) && hash(pin.sourceHash))) return false;
  const sourceIds = entry.sourcePins.map(pin => pin.sourceId);
  return same(sourceIds,sorted(sourceIds));
}

// A new business note can extend the transcript without changing access. Retain
// the exact business scope at review time so later revisions can replay the proof.
function unchangedAccess(prior,entry){
  return ['access','roleIds','rowRangeHash','obligationId','sourcePins'].every(key=>same(prior[key],entry[key]));
}
function appendedFeedback(space,prior,entry,scope){
  if(!prior || !record(scope) || !Array.isArray(scope.sourceIds) || !unchangedAccess(prior,entry) ||
    prior.scope.id!==entry.scope.id || scope.id!==entry.scope.id || canonicalHash(scope)!==entry.scope.hash)return false;
  const additions=new Set(list(space.events).filter(event=>event.kind==='space-evolution-adopted'&&
    event.atRevision>=prior.baseWorking.revision&&event.atRevision<entry.baseWorking.revision)
    .map(event=>'source.evolution.'+event.candidateId));
  const feedback=new Set(list(space.sources).filter(s=>s.kind==='feedback'&&additions.has(s.id)).map(s=>s.id));
  const sourceIds=scope.sourceIds.filter(id=>!feedback.has(id));
  if(sourceIds.length>=scope.sourceIds.length || !same(scope.sourceIds.slice(0,sourceIds.length),sourceIds))return false;
  if(canonicalHash({...scope,sourceIds})===prior.scope.hash)return true;
  // An explicitly adopted action can also be projected into the delivery list.
  // Account for that exact suffix only. Queries and all previous scope entries
  // must remain intact. A fresh decision is still required for every reader.
  const projected=new Set(list(space.events).filter(event=>event.kind==='space_capabilities_projected'&&event.acceptedBy==='server'&&
    event.atRevision>=prior.baseWorking.revision&&event.atRevision<entry.baseWorking.revision).flatMap(e=>list(e.capabilityIds)));
  const actions=new Map(list(space.base?.model?.actions).map(a=>['capability.'+a.id,a]));
  const additionsByAction=new Set(list(space.base?.capabilities).filter(c=>projected.has(c.id)&&c.kind==='business-operation'&&
    list(c.basis).some(id=>feedback.has(id)&&list(actions.get(c.id)?.sourceRefs).includes(id))).map(c=>c.id));
  const all=list(scope.deliveryCapabilityIds),deliveryCapabilityIds=all.filter(id=>!additionsByAction.has(id));
  return deliveryCapabilityIds.length<all.length&&same(all.slice(0,deliveryCapabilityIds.length),deliveryCapabilityIds)&&
    canonicalHash({...scope,sourceIds,deliveryCapabilityIds})===prior.scope.hash;
}
export function queryScopeReview(space,prior,basis){
  const scope=businessScope(space);
  return appendedFeedback(space,prior,basis,scope)?scope:null;
}
function extendsHistory(entry, prior, usedSources,space) {
  if ((prior?.id ?? null) !== entry.supersedes) return false;
  if (prior && (prior.baseWorking.revision > entry.baseWorking.revision
    || Date.parse(prior.receipt.acceptedAt) > Date.parse(entry.receipt.acceptedAt))) return false;
  if (Object.hasOwn(entry,'scopeReview')) return entry.decision==='confirm-source-policy' && entry.reason===undefined &&
    appendedFeedback(space,prior,entry,entry.scopeReview);
  const changed=prior&&(!same(entry.scope,prior.scope)||!unchangedAccess(prior,entry));
  if (entry.decision === 'confirm-source-policy') return !changed && entry.reason === undefined;
  return entry.decision === 'replace-policy' && prior && text(entry.reason)
    && entry.sourcePins.some(pin => !usedSources.has(pin.sourceId));
}

export function validateRequirementsQueryAccessPolicies({space, policies} = {}) {
  const blockers = [];
  const invalid = extra => blockers.push({code:'RELEASE_QUERY_ACCESS_HISTORY_INVALID',
    message:"Business access authorization requires a complete user confirmation record and a valid supersession chain for the same query.",...extra});
  const heads = new Map();
  const policyIds = new Set();
  const receipts = new Set();
  const recordedSources = new Map();
  if (!Array.isArray(policies) || !isSafeSpaceId(space?.scope?.id) || !isRevision(space.revision)) invalid({path:'/permissionPolicies'});
  else if (policies.length) {
    const workingHash = spaceIdentity(space).spaceHash;
    for (const [index,entry] of policies.entries()) {
      const usedSources = recordedSources.get(entry?.operationId) ?? new Set();
      if (!validRecord(entry,space,workingHash) || policyIds.has(entry.id) || receipts.has(entry.receipt.id)
        || !extendsHistory(entry,heads.get(entry.operationId),usedSources,space)) {
        invalid({path:`/permissionPolicies/${index}`,objectId:entry?.operationId ?? null});
        continue;
      }
      for (const {sourceId} of entry.sourcePins) usedSources.add(sourceId);
      recordedSources.set(entry.operationId,usedSources);
      heads.set(entry.operationId,entry);
      policyIds.add(entry.id);
      receipts.add(entry.receipt.id);
    }
  }
  if (blockers.length) return {valid:false,blockers,effective:[],historyHash:null,effectiveHash:null};
  const effective = sorted(heads.keys()).map(id => heads.get(id));
  return {valid:true,blockers,effective,historyHash:canonicalHash(policies),effectiveHash:canonicalHash(effective)};
}

export function requireCurrentQueryAccessPolicy({space, query, declaration, policy, sourceReview, add}) {
  const objectId = query.id;
  const obligationId = declaration.obligationId;
  if (!policy) {
    add('RELEASE_QUERY_ACCESS_AUTHORITY_REQUIRED',`Query ${objectId} requires independent user authorization for business access.`,{objectId,obligationId});
    return;
  }
  const basis = queryAccessFields(space,query,obligationId);
  if (!basis || policyFields.some(key => !same(policy[key],basis[key]))) {
    add('RELEASE_QUERY_ACCESS_AUTHORITY_MISMATCH',`Query ${objectId} has roles, row scope, sources or a current policy that differs from the independent authorization.`,{objectId,obligationId});
    return;
  }
  if (sourceReview && Date.parse(policy.receipt.acceptedAt) > Date.parse(sourceReview.acceptedAt)) {
    add('RELEASE_QUERY_ACCESS_AUTHORITY_MISMATCH',`Query ${objectId} requires source-summary review again after its business authorization changes.`,{objectId,obligationId});
  }
}
