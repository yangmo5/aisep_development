// Trusted finite business slots. Platform authorization and transaction semantics are immutable.
import {hash,objectSemanticHash} from '../hash.mjs';
import {createQuotationFixture} from '../fixtures.mjs';
import {isFixtureFeedbackSource} from './fixture-feedback.mjs';

export const CUSTOMER_ACCEPTANCE_SLOT='quotation.customer-acceptance/1';
export const BUSINESS_GUARD_SLOTS=Object.freeze([{id:CUSTOMER_ACCEPTANCE_SLOT,commandId:'quote.convert',replaces:'guard.acceptance',fieldIds:['quote.acceptance'],policies:['accepted-only','accepted-or-pending'],denyReasonCode:'CUSTOMER_ACCEPTANCE_REQUIRED'}]);
const list=x=>Array.isArray(x)?x:[];
const fail=message=>{const e=new Error(`PROJECTION_GUARD_BOUNDARY: ${message}`);e.code='PROJECTION_GUARD_BOUNDARY';throw e;};
const literal=value=>({op:'literal',valueType:{kind:'enum',enumId:'Acceptance'},value});
const field={op:'field',id:'quote.acceptance'};
const conditions={
 'accepted-only':{op:'compare',operator:'eq',left:field,right:literal('accepted')},
 'accepted-or-pending':{op:'in',arg:field,options:[literal('accepted'),literal('pending')]},
};
export function acceptancePolicy(condition){return Object.keys(conditions).find(key=>hash(conditions[key])===hash(condition));}
const fixed=createQuotationFixture().candidate;
function mountedRule(candidate){
 const assembly=candidate.domain.annotations?.projection?.assembly;
 if(!assembly)return null;
 if(assembly.schema!=='aisep-business-guard-assembly/1'||list(assembly.guardMounts).length!==1)fail('exactly one registered customer acceptance slot is supported');
 const mount=assembly.guardMounts[0];
 if(mount.slotId!==CUSTOMER_ACCEPTANCE_SLOT)fail('unknown business guard slot');
 const rule=candidate.domain.rules.find(x=>x.id===mount.ruleId);
 if(!rule||!rule.annotations?.projectedRule||rule.commandId!=='quote.convert'||!acceptancePolicy(rule.condition)||rule.denyReasonCode!=='CUSTOMER_ACCEPTANCE_REQUIRED')fail('slot permits only the registered typed customer acceptance predicates');
 if(mount.semanticHash!==objectSemanticHash(rule))fail('mounted rule changed after assembly; assemble and independently adopt a new candidate');
 if(!list(rule.sourceRefs).length||rule.sourceRefs.some(id=>!candidate.domain.sources.some(s=>s.id===id&&(s.kind==='user_stated'||isFixtureFeedbackSource(s)))))fail('business guard requires frozen requirement or explicitly synthetic feedback sources');
 const node=candidate.domain.nodes.find(x=>x.annotations?.requirementId===mount.requirementId);
 if(!node||rule.annotations.requirementId!==mount.requirementId||!node.ruleIds.includes(rule.id)||node.annotations.executable!==true)fail('mounted rule must trace to its executable requirement node');
 const commitment=candidate.domain.annotations.projection.commitment;
 if(!commitment||hash(commitment.requirementIds)!==hash([mount.requirementId])||hash(commitment.requiredLayers)!==hash(['semantic','command'])||!list(commitment.requiredSpecIds).length)fail('registered slice commitment is missing or widened');
 const expected=candidate.acceptance.specs.filter(s=>s.automation==='automatic'&&['semantic','command'].includes(s.layer)).map(s=>s.id).sort();
 if(hash([...commitment.requiredSpecIds].sort())!==hash(expected))fail('commitment must include every required automatic semantic/command spec');
 return rule;
}

/** Called before every derivation/seal; supplied trust or annotations cannot weaken this boundary. */
export function validateQuotationGuardBoundary(candidate){
 const rule=mountedRule(candidate);
 const refs=['guard.sales','guard.owner',rule?.id??'guard.acceptance'];
 const domain=candidate.domain;
 if(domain.semanticVersion!==fixed.domain.semanticVersion)fail('unsupported semantic protocol version');
 if(domain.symbols.length!==fixed.domain.symbols.length)fail('registered symbols cannot be expanded');
 for(const original of fixed.domain.symbols){
  const actual=domain.symbols.find(s=>s.id===original.id);
  const expected=original.kind==='command'?{...original,ruleIds:refs}:original;
  if(!actual||objectSemanticHash(actual)!==objectSemanticHash(expected))fail(`protected symbol/input/read/effect/actor boundary changed: ${original.id}`);
 }
 for(const original of fixed.domain.rules){
  const actual=domain.rules.find(r=>r.id===original.id);
  if(!actual||objectSemanticHash(actual)!==objectSemanticHash(original))fail(`protected guard changed: ${original.id}`);
 }
 const root=domain.nodes.find(n=>n.id==='REQ.quote.convert');
 if(!root||hash(root.ruleIds)!==hash(refs))fail('registered execution root guards cannot be changed');
 const interfaces=candidate.bindings.interfaces;
 if(interfaces.length!==fixed.bindings.interfaces.length)fail('execution interfaces cannot be expanded');
 for(const original of fixed.bindings.interfaces){
  const actual=interfaces.find(i=>i.id===original.id);
  if(!actual||objectSemanticHash(actual)!==objectSemanticHash({...original,ruleIds:refs}))fail('registered interface scope/effects/input changed');
 }
 return rule;
}

/** Assembly changes candidate semantics only. It does not grant adoption or execution authority. */
export function mountBusinessGuard(candidate,{slotId,ruleId}){
 if(slotId!==CUSTOMER_ACCEPTANCE_SLOT)fail('unknown or protected business guard slot');
 const rule=candidate.domain.rules.find(r=>r.id===ruleId);
 if(!rule?.annotations?.projectedRule||!acceptancePolicy(rule.condition)||rule.denyReasonCode!=='CUSTOMER_ACCEPTANCE_REQUIRED')fail('rule conflicts with the registered quotation acceptance protocol');
 const requirementId=rule.annotations.requirementId;
 const node=candidate.domain.nodes.find(n=>n.annotations?.requirementId===requirementId);
 if(!node)fail('projected requirement node must resolve');
 node.ruleIds=[...new Set([...node.ruleIds,rule.id])];
 node.annotations={...node.annotations,executable:true};
 const refs=['guard.sales','guard.owner',rule.id];
 candidate.domain.symbols.find(s=>s.id==='quote.convert').ruleIds=[...refs];
 candidate.domain.nodes.find(n=>n.id==='REQ.quote.convert').ruleIds=[...refs];
 candidate.bindings.interfaces.find(i=>i.commandId==='quote.convert').ruleIds=[...refs];
 const projection=candidate.domain.annotations.projection;
 projection.assembly={schema:'aisep-business-guard-assembly/1',guardMounts:[{slotId,ruleId,requirementId,semanticHash:objectSemanticHash(rule)}]};
 refreshCommitment(candidate,requirementId);
 validateQuotationGuardBoundary(candidate);
 return {slotId,ruleId,requirementId,policy:acceptancePolicy(rule.condition)};
}
export function refreshCommitment(candidate,requirementId=candidate.domain.annotations.projection.assembly?.guardMounts?.[0]?.requirementId){
 if(!requirementId)return;
 candidate.domain.annotations.projection.commitment={requirementIds:[requirementId],requiredSpecIds:candidate.acceptance.specs.filter(s=>s.automation==='automatic'&&['semantic','command'].includes(s.layer)).map(s=>s.id).sort(),requiredLayers:['semantic','command']};
}
