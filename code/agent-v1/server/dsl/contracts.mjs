import {hash,HASH_ALGORITHM,pin,computeVersionSet} from './hash.mjs';
import {validateAdoption,diagnostic,executionAdoptionDiagnostics} from './provenance.mjs';
import {resolveCommandProtocol,protocolPin,QUOTATION_PROTOCOL} from './protocols.mjs';

export const POSTCONDITIONS=[...QUOTATION_PROTOCOL.postconditionIds];
export function deriveContracts(domain,bindings,{scope,baseline,decisionStore,capabilities,versions,bundle,protocols}){
 const diagnostics=[...validateAdoption(domain,baseline,decisionStore),...executionAdoptionDiagnostics(domain,baseline,scope)];
 if(scope.mode==='controlled'&&baseline.mode!=='project')diagnostics.push(diagnostic('ADOPTION_REQUIRED',scope.id,'Fixture decisions cannot authorize controlled execution','unresolved'));
 const interfaces=bindings?.interfaces??[];const commandContracts=[];
 const versionSet=computeVersionSet({domain,acceptance:{},bindings,scope,baseline,decisionSnapshot:[...(decisionStore?.values?.()??[])]});
 for(const commandId of scope.commandIds??[]){
  const command=domain.symbols.find(x=>x.id===commandId&&x.kind==='command');
  const iface=interfaces.find(x=>x.commandId===commandId);
  if(!command||!iface){diagnostics.push(diagnostic('SYMBOL_UNKNOWN',commandId,'Command and interface binding required'));continue;}
  const protocol=resolveCommandProtocol(commandId,protocols);
  const sameSet=(a,b)=>hash([...a].sort())===hash([...b].sort());
  if(!protocol){diagnostics.push(diagnostic('UNSUPPORTED_CAPABILITY',commandId,'Complete trusted command protocol is required','unsupported'));continue;}
  const output=bindings.outputTypes?.find(x=>x.id===iface.outputTypeId);
  if(output?.schemaRef!==protocol.outputSchemaRef||!sameSet(command.requiredCapabilities,protocol.effectCapabilityIds)||!sameSet(iface.effectCapabilityIds,protocol.effectCapabilityIds))diagnostics.push(diagnostic('UNSUPPORTED_CAPABILITY',commandId,'Interface/effects disagree with the registered protocol','unsupported'));
  if(commandId==='quote.convert'&&!['reject-repeat','return-existing'].includes(command.repeatPolicy))diagnostics.push(diagnostic('UNSUPPORTED_CAPABILITY',commandId,'Quotation repeat policy must be explicit adopted command semantics','unsupported'));
  for(const id of [commandId,...command.ruleIds])if(!baseline.entries.some(x=>x.objectId===id&&['adopted','fixture_only'].includes(x.state)))diagnostics.push(diagnostic('ADOPTION_REQUIRED',id,'Executable command/rule must have independent adoption','unresolved'));
  for(const id of command.requiredCapabilities)if(!capabilities?.has(id))diagnostics.push(diagnostic('UNSUPPORTED_CAPABILITY',id,'Required effect is not registered','unsupported'));
  if(diagnostics.some(x=>x.severity==='error'))continue;
  const capabilityRefs=command.requiredCapabilities.map(id=>({id,version:capabilities.get(id)?.version??'1'}));
  const contract={manifest:{schema:'aisep-command-contract/1',semanticVersion:domain.semanticVersion,compilerVersion:versions.compilerVersion,hashAlgorithm:HASH_ALGORITHM,bundleHash:hash(bundle),scopeRef:pin(scope),mode:scope.mode==='controlled'?'controlled':'fixture',commandId,semanticClosureHash:versionSet.closureHashes[commandId],adoptionBaselineRef:pin(baseline),adoptionReviewHash:versionSet.reviewHash,handler:versions.handler,runtime:versions.runtime,capabilityRefs,...(commandId==='quote.convert'?{}:{protocolRef:protocolPin(protocol)})},inputSchemaRef:protocol.inputSchemaRef,guardRuleIds:[...command.ruleIds],effectCapabilityIds:[...command.requiredCapabilities],effectProtocolRef:protocol.effectProtocolRef,postconditionIds:[...protocol.postconditionIds]};
  contract.manifest.contractHash=hash(contract);commandContracts.push(contract);
 }
 return {commandContracts,interfaceContracts:structuredClone(interfaces),diagnostics};
}
