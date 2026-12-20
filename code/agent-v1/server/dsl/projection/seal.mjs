// Deterministic sealing for requirement-projected DSL candidates.
//
// A projected candidate is assembled from a registered, trusted quotation fixture (engine
// execution slice) plus requirement-derived provenance objects. Every hash/pin in the
// candidate is derived material and must be recomputed by this module, never authored by a
// model or a caller:
//   - bundle.documents[].contentHash = hash(document)
//   - bundle.scopeRef = pin(scope) / bundle.baselineRef = pin(baseline)
//   - domain.decisions[].targets = object semantic hashes of every semantic object
//   - baseline.entries[].semanticHash = object semantic hash of the exact object
//   - acceptance.oracle.expectedHash = hash(spec.assertions)
//   - acceptance/bindings.domainRef point at the sealed domain identity
//
// The function is pure (no I/O) and idempotent: sealing an already sealed candidate with
// the same trust objects returns an identical value.
import {hash, objectSemanticHash, pin} from '../hash.mjs';

export const BUNDLE_SCHEMA='aisep-compilation-bundle/1';

const asList=value=>Array.isArray(value)?value:[];
const fail=(code,message)=>{const error=new TypeError(`${code}: ${message}`);error.code=code;throw error;};

/** Domain objects whose exact semantics can be adopted (symbols/nodes/rules/quality). */
export function domainSemanticObjects(domain={}){
 return [...asList(domain?.symbols),...asList(domain?.nodes),...asList(domain?.rules),...asList(domain?.qualityRequirements)];
}

/**
 * Deterministic adoption targets: every domain semantic object plus every acceptance spec.
 * `objectSemanticHash` strips annotations/sources/decisions but keeps oracle.decisionRefs,
 * so callers must fix acceptance oracle decision references before deriving targets.
 */
export function semanticTargets(candidate){
 const specs=asList(candidate?.acceptance?.specs);
 return [...domainSemanticObjects(candidate?.domain),...specs].map(object=>({objectId:object.id,semanticHash:objectSemanticHash(object)}));
}

/** Content pin for one bundle document: identity + revision + canonical content hash. */
export function documentPin(document){return {id:document.id,revision:document.revision,contentHash:hash(document)};}

/**
 * Recompute every derived hash/pin of a projected candidate.
 * Trust objects are inputs; they are never accepted from an untrusted caller by the
 * workspace layer. `decisions` must be the exact decision records derived for this
 * candidate (authority is verified later by validateAdoption/workspace).
 */
export function sealProjection(candidate,{scope,baseline,decisions}={}){
 if(!candidate||typeof candidate!=='object'||Array.isArray(candidate))fail('PROJECTION_CANDIDATE_INVALID','a JSON candidate object is required');
 if(!scope||typeof scope!=='object'||Array.isArray(scope))fail('PROJECTION_SCOPE_REQUIRED','the exact execution scope is required for sealing');
 if(!baseline||typeof baseline!=='object'||Array.isArray(baseline))fail('PROJECTION_BASELINE_REQUIRED','the exact adoption baseline is required for sealing');
 if(!Array.isArray(decisions)||decisions.length===0)fail('PROJECTION_DECISIONS_REQUIRED','at least one derived decision record is required for sealing');
 const sealed=structuredClone(candidate);
 const {domain,acceptance,bindings}=sealed;
 if(!domain||!acceptance||!bindings)fail('PROJECTION_CANDIDATE_INVALID','domain, acceptance and bindings documents are required');
 const domainRef={documentId:domain.id};
 acceptance.domainRef=structuredClone(domainRef);
 bindings.domainRef=structuredClone(domainRef);
 // Decision targets are pinned after requirement acceptance references are final.
 const trustDecisions=decisions.map(decision=>({...structuredClone(decision),targets:semanticTargets(sealed)}));
 domain.decisions=trustDecisions;
 const decisionIds=trustDecisions.map(decision=>decision.id);
 for(const spec of asList(acceptance.specs)){
  if(!spec.oracle)continue;
  spec.oracle.decisionRefs=[...decisionIds];
  spec.oracle.expectedHash=hash(asList(spec.assertions));
 }
 const sealedBaseline=structuredClone(baseline);
 const objects=new Map(domainSemanticObjects(domain).map(object=>[object.id,object]));
 for(const entry of asList(sealedBaseline.entries)){
  const object=objects.get(entry.objectId);
  if(object)entry.semanticHash=objectSemanticHash(object);
  entry.decisionRefs=[...decisionIds];
 }
 sealedBaseline.domainRef=structuredClone(domainRef);
 sealed.bundle={
  schema:BUNDLE_SCHEMA,
  id:sealed.bundle?.id??`bundle.${domain.id}`,
  documents:[['domain',domain],['acceptance',acceptance],['bindings',bindings]].map(([kind,document])=>({...documentPin(document),kind})),
  scopeRef:pin(scope),
  baselineRef:pin(sealedBaseline),
  templateLockRef:sealed.bundle?.templateLockRef??null,
 };
 return sealed;
}
