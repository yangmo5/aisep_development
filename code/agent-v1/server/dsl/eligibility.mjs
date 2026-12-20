import {hash,pin,HASH_ALGORITHM,computeVersionSet} from './hash.mjs';
import {validateAdoption,diagnostic,executionAdoptionDiagnostics} from './provenance.mjs';
import {resolveCommandProtocol,protocolPin} from './protocols.mjs';
import {compileRequirements} from './compile.mjs';

const same=(a,b)=>hash(a)===hash(b);
const keys=(object,allowed)=>object&&Object.keys(object).every(k=>allowed.includes(k));
export function checkExecutionEligibility(contract,{baseline,currentScope,decisionStore,registry}={}){
 const diagnostics=[];const add=(code,message)=>diagnostics.push(diagnostic(code,contract?.manifest?.commandId??'',message,code==='UNSUPPORTED_CAPABILITY'?'unsupported':'invalid'));
 try{
  if(!contract?.manifest){add('CONTRACT_MISSING','No complete command contract');return {eligible:false,diagnostics};}
  const m=contract.manifest;
  if(!keys(contract,['manifest','inputSchemaRef','guardRuleIds','effectCapabilityIds','effectProtocolRef','postconditionIds'])||!keys(m,['schema','semanticVersion','compilerVersion','hashAlgorithm','bundleHash','scopeRef','mode','commandId','contractHash','semanticClosureHash','adoptionBaselineRef','adoptionReviewHash','handler','runtime','capabilityRefs','protocolRef']))add('SCHEMA_INVALID','Unknown execution field');
  const copy=structuredClone(contract);delete copy.manifest.contractHash;
  if(hash(copy)!==m.contractHash)add('CONTRACT_STALE','Complete contract content hash differs');
  const protocol=resolveCommandProtocol(m.commandId,registry?.protocols);
  if(m.schema!=='aisep-command-contract/1'||m.semanticVersion!=='aisep-finite-strict/1'||m.compilerVersion!=='dsl-compiler/1'||m.hashAlgorithm!==HASH_ALGORITHM||!protocol||contract.inputSchemaRef!==protocol.inputSchemaRef||contract.effectProtocolRef!==protocol.effectProtocolRef||m.commandId!=='quote.convert'&&!same(m.protocolRef,protocolPin(protocol)))add('UNSUPPORTED_CAPABILITY','Unknown or stale schema, compiler, semantics, hash or trusted protocol');
  if(!currentScope||!same(m.scopeRef,pin(currentScope))||!baseline||!same(m.adoptionBaselineRef,pin(baseline)))add('CONTRACT_STALE','Current scope or adoption baseline differs');
  if(!['fixture','controlled'].includes(m.mode)||m.mode==='controlled'&&(baseline?.mode!=='project'||currentScope?.mode!=='controlled')||m.mode==='fixture'&&(baseline?.mode!=='fixture'||currentScope?.mode!=='fixture'))add('ADOPTION_REQUIRED','Execution mode lacks current authority');
  const bundle=registry?.bundles?.get(m.bundleHash);
  if(!bundle||hash(bundle.bundle)!==m.bundleHash)add('CONTRACT_STALE','Pinned compilation bundle missing or changed');
  if(bundle){
   const compiled=compileRequirements(bundle,{scope:currentScope,baseline,decisionStore,capabilities:registry.capabilities});
   diagnostics.push(...compiled.slices.flatMap(s=>s.diagnostics).filter(d=>d.severity==='error'));
   for(const [kind,doc] of [['domain',bundle.domain],['acceptance',bundle.acceptance],['bindings',bundle.bindings]]){const input=bundle.bundle.documents.find(x=>x.kind===kind);if(!input||!same(input,{...pin(doc),kind}))add('CONTRACT_STALE','Pinned input document differs');}
   const cmd=bundle.domain.symbols.find(x=>x.kind==='command'&&x.id===m.commandId);
   const iface=bundle.bindings.interfaces.find(x=>x.commandId===m.commandId);const output=bundle.bindings.outputTypes.find(x=>x.id===iface?.outputTypeId);
   if(protocol&&output?.schemaRef!==protocol.outputSchemaRef)add('UNSUPPORTED_CAPABILITY','Output schema disagrees with trusted protocol');
   if(!cmd||!same(cmd.ruleIds,contract.guardRuleIds)||!same(cmd.requiredCapabilities,contract.effectCapabilityIds))add('CONTRACT_STALE','Contract disagrees with pinned domain');
   diagnostics.push(...validateAdoption(bundle.domain,baseline,decisionStore));
   diagnostics.push(...executionAdoptionDiagnostics(bundle.domain,baseline,currentScope));
   for(const id of [m.commandId,...(contract.guardRuleIds??[])])if(!baseline?.entries?.some(x=>x.objectId===id&&['adopted','fixture_only'].includes(x.state)))add('ADOPTION_REQUIRED','Rule/command missing independent adoption');
   const versions=computeVersionSet({domain:bundle.domain,acceptance:{},bindings:bundle.bindings,scope:currentScope,baseline,decisionSnapshot:[...(decisionStore?.values?.()??[])]});
   if(versions.closureHashes[m.commandId]!==m.semanticClosureHash||versions.reviewHash!==m.adoptionReviewHash)add('CONTRACT_STALE','Semantic closure or current decision snapshot differs');
  }
  const handler=registry?.handlers?.get(m.handler?.id);
  if(!handler||!same(handler,{version:m.handler.version,implementationHash:m.handler.implementationHash}))add('HANDLER_MISMATCH','Handler content/version differs');
  if(!registry?.runtime||!same(m.runtime,registry.runtime))add('HANDLER_MISMATCH','Runtime version differs');
  for(const cap of m.capabilityRefs??[])if(registry?.capabilities?.get(cap.id)?.version!==cap.version)add('UNSUPPORTED_CAPABILITY','Effect version is not registered: '+cap.id);
  if(!protocol||!same([...(contract.effectCapabilityIds??[])].sort(),(m.capabilityRefs??[]).map(x=>x.id).sort())||!same([...(contract.effectCapabilityIds??[])].sort(),[...protocol.effectCapabilityIds].sort())||!same([...(contract.postconditionIds??[])].sort(),[...protocol.postconditionIds].sort()))add('UNSUPPORTED_CAPABILITY','Complete registered effects and postconditions required');
 }catch(error){add('SCHEMA_INVALID',error.message);}
 return {eligible:diagnostics.length===0,diagnostics};
}
