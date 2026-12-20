import {hash,objectSemanticHash} from './hash.mjs';
import {diagnostic,inspectJSON,validateStructure,acceptanceSchema} from './schema.mjs';
export const BUSINESS_STATE_PATHS=Object.freeze(['/revision','/quotes','/orders','/quoteOrderLinks','/sequence','/businessEvents','/requestLedger']);
const get=(store,id)=>typeof store?.get==='function'?store.get(id):Array.isArray(store)?store.find(x=>x.id===id):undefined;
const asList=value=>value instanceof Map?[...value.values()]:Array.isArray(value)?value:[];
/** Validates fixed expectations and observation bindings. It never executes or invents expected values. */
export function compileAcceptance(acceptance,contracts=[],observers=[]){
  const inputDiagnostics=inspectJSON(acceptance);if(inputDiagnostics.length)return{specs:[],diagnostics:inputDiagnostics};
  const context=Array.isArray(observers)||observers instanceof Map?{observers}:observers||{};
  const registry=asList(context.observers),sources=asList(context.sources),decisions=context.decisionStore;
  const commandContracts=Array.isArray(contracts)?contracts:contracts?.commandContracts||[];
  const diagnostics=[],specs=[];
  for(const spec of acceptance?.specs||[]){
    const out=structuredClone(spec),local=[];
    local.push(...validateStructure(spec,acceptanceSchema.properties.specs.items,`/specs/${(acceptance.specs||[]).indexOf(spec)}`,spec.id,acceptanceSchema));
    const issue=(code,message,category='invalid',suffix='')=>local.push(diagnostic(code,spec.id,`/specs/${(acceptance.specs||[]).indexOf(spec)}${suffix}`,message,category,spec.oracle?.sourceRefs||[]));
    const scenario=acceptance.scenarios?.find(s=>s.id===spec.scenarioId),step=scenario?.steps?.find(s=>s.id===spec.stepId);
    const targetContracts=commandContracts.filter(c=>(c.manifest?.commandId||c.commandId)===step?.action?.commandId);
    const contractScopeId=targetContracts.length===1?targetContracts[0].manifest?.scopeRef?.id:undefined;
    if(!scenario||!step)issue('SYMBOL_UNKNOWN','Acceptance scenario and step must resolve');
    const requiredSteps=[],pendingScenarios=[scenario],visitedScenarios=new Set();
    const cycleSeen=new Set(),active=new Set();
    const visit=required=>{
      if(!required||cycleSeen.has(required.id))return;
      if(active.has(required.id)){issue('SCENARIO_DEPENDENCY_CYCLE','Scenario prerequisites must be acyclic');return;}
      active.add(required.id);
      for(const id of asList(required.prerequisiteIds)){
        const prerequisite=acceptance.scenarios?.find(s=>s.id===id);
        if(prerequisite)visit(prerequisite);
      }
      active.delete(required.id);cycleSeen.add(required.id);
    };
    visit(scenario);
    while(pendingScenarios.length){
      const required=pendingScenarios.pop();if(!required||visitedScenarios.has(required.id))continue;visitedScenarios.add(required.id);requiredSteps.push(...asList(required.steps));
      for(const id of asList(required.prerequisiteIds)){const prerequisite=acceptance.scenarios?.find(s=>s.id===id);if(prerequisite)pendingScenarios.push(prerequisite);else issue('SYMBOL_UNKNOWN','Required prerequisite scenario must resolve');}
    }
    if(!spec.assertions?.length)issue('ASSERTION_INVALID','At least one independently authored assertion is required');
    if(!spec.oracle?.sourceRefs?.length||!spec.oracle?.decisionRefs?.length)issue('ORACLE_INVALID','Oracle requires independent source and adoption/fixture decision references');
    try{if(!spec.oracle?.expectedHash||spec.oracle.expectedHash!==hash(spec.assertions||[]))issue('ORACLE_INVALID','Expected assertion hash does not match fixed expectations');}catch{issue('ORACLE_INVALID','Assertions are not canonical JSON');}
    if(!context.sources||!decisions)issue('ORACLE_UNRESOLVED','Trusted oracle sources and decision store must be supplied separately from implementation output','unresolved');
    else{
      const oracleDecisions=(spec.oracle?.decisionRefs||[]).map(id=>get(decisions,id));
      if(oracleDecisions.some(d=>!d||d.status!=='recorded'||!['fixture_policy','user_event'].includes(d.authority)))issue('ORACLE_INVALID','Oracle decisions must resolve to current independent trusted records');
      let specHash;try{specHash=objectSemanticHash(spec);}catch{issue('ORACLE_INVALID','Oracle target must have canonical spec semantics');}
      if(!contractScopeId||oracleDecisions.some(d=>d?.scopeId!==contractScopeId||!d?.targets?.some(t=>t.objectId===spec.id&&t.semanticHash===specHash)))issue('ORACLE_INVALID','Oracle decisions must pin the exact spec semantics in the command contract scope');
      for(const id of spec.oracle?.sourceRefs||[]){const source=sources.find(s=>s.id===id);if(!source||source.kind==='implementation_observed')issue('ORACLE_INVALID','Implementation observations cannot supply business expectations');
        else if(!oracleDecisions.some(d=>d?.sourceRefs?.includes(id)))issue('ORACLE_INVALID','Oracle source is not bound to its independent decision');
      }
    }
    const matched=registry.filter(x=>x.id===spec.observerRef?.id),observer=matched[0];
    if(matched.length!==1||!observer||observer.version!==spec.observerRef?.version||observer.implementationHash!==spec.observerRef?.implementationHash||observer.outputSchemaRef!==`${spec.layer}-observation/1`)issue('OBSERVER_UNAVAILABLE','A unique registered observer with exact version/hash and layer protocol is required','unsupported');
    if(spec.automation==='automatic'&&requiredSteps.some(s=>s.action?.uncompiledText!==undefined))issue('UNCOMPILED_STEP','Scenario closure contains an uncompiled required action','unsupported');
    if(spec.automation==='automatic'&&requiredSteps.some(s=>s.action?.commandId&&!commandContracts.some(c=>(c.manifest?.commandId||c.commandId)===s.action.commandId)))issue('CONTRACT_MISSING','Every required scenario command action requires its compiled contract','unsupported');
    for(const [i,a]of(spec.assertions||[]).entries()){
      if(typeof a.actualPath!=='string'||!/^([/](?:[^~/]|~[01])*)*$/.test(a.actualPath)||!Object.hasOwn(a,'expected'))issue('ASSERTION_INVALID','Assertion needs an observable JSON pointer and an explicit expected value','invalid',`/assertions/${i}`);
      if(a.comparator==='unchanged'){
        if(!Array.isArray(a.statePaths)||a.statePaths.length!==BUSINESS_STATE_PATHS.length||!BUSINESS_STATE_PATHS.every(p=>a.statePaths.includes(p)))issue('ASSERTION_INVALID','unchanged must cover the entire fixed business state','invalid',`/assertions/${i}/statePaths`);
      }else if(!['eq','deepEqual'].includes(a.comparator)||!Array.isArray(a.statePaths)||a.statePaths.length)issue('ASSERTION_INVALID','eq/deepEqual require empty statePaths; comparator must be registered','invalid',`/assertions/${i}`);
    }
    if(local.length&&out.automation==='automatic')out.automation='unsupported';
    specs.push(out);diagnostics.push(...local);
  }
  return{specs,diagnostics};
}
