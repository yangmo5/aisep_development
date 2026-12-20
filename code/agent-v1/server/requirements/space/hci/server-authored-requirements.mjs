// Server-injected authors propose data; owning native services retain authority.
import {canonicalHash} from '../../identity.mjs';
import {assertEvolution as assert,closed} from './evolution-candidate-store.mjs';

export function freezeRequirementsJson(value) {
 if(value&&typeof value==='object'){for(const child of Object.values(value))freezeRequirementsJson(child);Object.freeze(value);}
 return value;
}

export function validateRequirementsAuthor(author) {
 const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,99}$/u.test(value);
 assert(closed(author,['provider','model'],['artifactHash'])&&identifier(author.provider)&&identifier(author.model)
  &&(!Object.hasOwn(author,'artifactHash')||typeof author.artifactHash==='string'&&/^[a-f0-9]{64}$/u.test(author.artifactHash)),
 'EVOLUTION_MODEL_PROPOSAL_INVALID','Use bounded provider and model identifiers and an optional exact SHA-256 artifactHash for author attribution.');
 return structuredClone(author);
}

function validateRouteShape(raw,phase,payload) {
 let valid=false;
 if(phase==='feedback') {
  if(raw.route==='clarify')valid=closed(raw,['route','questions']);
  else if(raw.route==='decision')valid=closed(raw,['route','holeId','value','rationale','confidence'],['origin']);
  else if(raw.route==='defer')valid=closed(raw,['route','holeId','targetStageId','rationale','confidence']);
  else if(raw.route==='presentation')valid=closed(raw,['route','presentation','rationale','confidence'])&&closed(raw.presentation,['historyColumns']);
  else if(raw.route==='unsupported')valid=closed(raw,['route','rationale','confidence']);
 }else if(phase==='recorded-text') {
  if(raw.operation==='unsupported')valid=closed(raw,['operation']);
  else if(raw.operation==='record-text')valid=closed(raw,['operation','actionId','historyFieldId','queryId','columnId','label',...(payload.sourceClauses?['interpretations']:[])],payload.sourceClauses?['presentationTranslations']:[]);
 }else if(phase==='structural') {
  if(raw.route==='structural')valid=closed(raw,['route']);
  else if(raw.route==='request-scope')valid=closed(raw,['route','targets']);
  else if(raw.route==='clarify')valid=closed(raw,['route','questions']);
  else if(raw.route==='unsupported')valid=closed(raw,['route','rationale']);
 }
 assert(valid,'EVOLUTION_MODEL_PROPOSAL_INVALID','Use only a closed outcome declared by this requirements routing phase.');
}

export async function authorRequirementsRoute({routeAuthor,phase,payload,expectedWorking,checkWorking=()=>{},timeoutMs=120000}) {
 const frozen=freezeRequirementsJson(JSON.parse(JSON.stringify(payload))),bindingHash=canonicalHash(frozen),deadline=Date.now()+timeoutMs,signal=AbortSignal.timeout(timeoutMs);
 const meta={mode:'authored',source:'server-injected-artifact',calls:0,attempts:[],phase,bindingHash};
 try {
  checkWorking();
  const result=await routeAuthor(Object.freeze({phase,payload:frozen,expectedWorking:freezeRequirementsJson(structuredClone(expectedWorking)),bindingHash,deadline,signal}));
  checkWorking();assert(!signal.aborted&&deadline>Date.now(),'MODEL_TIMEOUT','The server-injected requirements router exceeded its deadline.');
  assert(closed(result,['raw','author']),'EVOLUTION_MODEL_PROPOSAL_INVALID','A server-injected requirements router returns only raw and author.');
  meta.author=validateRequirementsAuthor(result.author);
  assert(result.raw&&typeof result.raw==='object'&&!Array.isArray(result.raw)&&Buffer.byteLength(JSON.stringify(result.raw))<=120000,
   'EVOLUTION_MODEL_PROPOSAL_INVALID','Use one bounded closed requirements route response.');
  validateRouteShape(result.raw,phase,frozen);
  return {raw:structuredClone(result.raw),meta};
 }catch(error) {
  if(!error?.code)error=Object.assign(new Error('The server-injected requirements router returned malformed output.'),{code:'EVOLUTION_MODEL_PROPOSAL_INVALID'});
  error.structuralInferenceMeta=structuredClone(meta);throw error;
 }
}
