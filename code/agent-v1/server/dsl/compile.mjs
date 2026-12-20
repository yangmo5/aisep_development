import {diagnostic,validateCandidate,collectIdentities,LIMITS,inspectJSON,validateStructure,scopeSchema,baselineSchema} from './schema.mjs';
import {validateExpression} from './expressions.mjs';
import {validateGraphs} from './graphs.mjs';
import {validateAdoption} from './provenance.mjs';
const list=x=>Array.isArray(x)?x:[];
const exprDependencies=expression=>{const ids=[],stack=[expression];while(stack.length){const e=stack.pop();if(!e||typeof e!=='object')continue;if(e.op==='field')ids.push(e.id);if(e.op==='hasRole')ids.push(e.roleId);if(e.valueType?.enumId)ids.push(e.valueType.enumId);if(e.valueType?.entityId)ids.push(e.valueType.entityId);for(const k of ['arg','left','right'])if(e[k])stack.push(e[k]);stack.push(...list(e.args),...list(e.options));}return ids;};
const expressionCount=expression=>{let n=0;const stack=[expression];while(stack.length){const e=stack.pop();if(!e||typeof e!=='object')continue;n++;for(const k of ['arg','left','right'])if(e[k])stack.push(e[k]);stack.push(...list(e.args),...list(e.options));}return n;};

export function compileRequirements(candidate,{scope,baseline,decisionStore,capabilities=new Map(),versions}={}){
  const scopes=Array.isArray(scope)?scope:[scope||{id:'scope.missing',mode:'shadow',rootNodeIds:[],commandIds:[]}];
  const documentDiagnostics=validateCandidate(candidate);
  const blockedRecord=s=>({scopeId:s.id,readiness:'blocked',diagnostics:[...documentDiagnostics],draftArtifactRefs:[],loadableArtifactRefs:[]});
  if(documentDiagnostics.length)return{documentDiagnostics,slices:scopes.map(blockedRecord)};
  const {domain,acceptance,bindings}=candidate;
  const map=new Map(collectIdentities(candidate).map(({object})=>[object.id,object]));
  const sourceIds=new Set(domain.sources.map(x=>x.id));
  const add=(code,id,path,message,category='invalid',relatedIds=[])=>documentDiagnostics.push(diagnostic(code,id,path,message,category,map.get(id)?.sourceRefs||[],relatedIds));
  const requireRef=(id,owner,path,kind)=>{const object=map.get(id);if(!object||kind&&object.kind!==kind)add('SYMBOL_UNKNOWN',owner,path,'Reference must resolve uniquely to its declared kind','invalid',[id]);};
  const requireCollection=(id,owner,path,collection)=>{if(!collection.some(x=>x.id===id))add('SYMBOL_UNKNOWN',owner,path,'Reference resolves outside its declared collection','invalid',[id]);};
  documentDiagnostics.push(...validateGraphs(domain,acceptance));
  for(const {object,path}of collectIdentities(candidate)){
    for(const key of ['sourceRefs','designSourceRefs'])for(const id of object[key]||[])if(!sourceIds.has(id))add('SOURCE_UNRESOLVED',object.id,`${path}/${key}`,'Source reference does not resolve','invalid',[id]);
  }
  for(const [i,s]of domain.symbols.entries()){
    if(s.kind==='field'){
      requireRef(s.entityId,s.id,`/symbols/${i}/entityId`,'entity');
      if(s.valueType.enumId)requireRef(s.valueType.enumId,s.id,`/symbols/${i}/valueType`,'enum');if(s.valueType.entityId)requireRef(s.valueType.entityId,s.id,`/symbols/${i}/valueType`,'entity');
    }
    if(s.kind==='command'){
      for(const [key,origin]of [['inputFields','input'],['readFields','record']])for(const id of s[key]){requireRef(id,s.id,`/symbols/${i}/${key}`,'field');const f=map.get(id);if(f?.kind==='field'&&(key==='inputFields'?f.origin!=='input':!['record','actor'].includes(f.origin)))add('TYPE_MISMATCH',s.id,`/symbols/${i}/${key}`,`Field origin does not match ${key}`);}
      for(const id of s.ruleIds){requireCollection(id,s.id,`/symbols/${i}/ruleIds`,domain.rules);if(map.get(id)?.commandId!==s.id)add('TYPE_MISMATCH',s.id,`/symbols/${i}/ruleIds`,'Guard belongs to another command');}
    }
  }
  for(const [i,r]of domain.rules.entries()){
    requireRef(r.commandId,r.id,`/rules/${i}/commandId`,'command');const checked=validateExpression(r.condition,{symbols:domain.symbols});documentDiagnostics.push(...checked.diagnostics.map(d=>({...d,objectId:r.id,path:`/rules/${i}/condition${d.path}`,sourceRefs:r.sourceRefs})));
    if(checked.type?.baseType?.kind!=='bool')add('TYPE_MISMATCH',r.id,`/rules/${i}/condition`,'Guard must have boolean type');
    const command=map.get(r.commandId);for(const id of exprDependencies(r.condition)){const s=map.get(id);if(s?.kind==='field'&&!list(command?.inputFields).includes(id)&&!list(command?.readFields).includes(id))add('TYPE_MISMATCH',r.id,`/rules/${i}/condition`,'Guard reads field outside declared command input/read set','invalid',[id]);}
  }
  for(const [i,q]of domain.qualityRequirements.entries())if(q.assertionRef)requireCollection(q.assertionRef,q.id,`/qualityRequirements/${i}/assertionRef`,acceptance.specs.flatMap(s=>s.assertions));
  for(const [i,u]of domain.uncompiled.entries()){requireRef(u.ownerId,u.id,`/uncompiled/${i}/ownerId`);add(u.reasonCode==='UNRESOLVED'||u.reasonCode==='ADOPTION_REQUIRED'?'ADOPTION_REQUIRED':u.reasonCode==='UNSUPPORTED_CAPABILITY'?'UNSUPPORTED_CAPABILITY':'UNCOMPILED',u.ownerId,`/uncompiled/${i}`,u.rawText,u.reasonCode==='UNRESOLVED'||u.reasonCode==='ADOPTION_REQUIRED'?'unresolved':'unsupported',[u.id]);}
  for(const [i,iface]of bindings.interfaces.entries()){
    requireRef(iface.commandId,iface.id,`/interfaces/${i}/commandId`,'command');for(const id of iface.nodeIds)requireCollection(id,iface.id,`/interfaces/${i}/nodeIds`,domain.nodes);for(const id of iface.ruleIds)requireCollection(id,iface.id,`/interfaces/${i}/ruleIds`,domain.rules);for(const id of iface.inputFields)requireRef(id,iface.id,`/interfaces/${i}/inputFields`,'field');requireCollection(iface.outputTypeId,iface.id,`/interfaces/${i}/outputTypeId`,bindings.outputTypes);
  }
  for(const [i,impl]of bindings.implementations.entries())for(const id of impl.interfaceIds)requireCollection(id,impl.id,`/implementations/${i}/interfaceIds`,bindings.interfaces);
  for(const [i,scenario]of acceptance.scenarios.entries())for(const [j,step]of scenario.steps.entries()){
    if(step.action.commandId)requireRef(step.action.commandId,step.id,`/scenarios/${i}/steps/${j}/action/commandId`,'command');for(const id of step.expectationIds)requireCollection(id,step.id,`/scenarios/${i}/steps/${j}/expectationIds`,acceptance.specs);
  }
  for(const [i,spec]of acceptance.specs.entries()){
    requireRef(spec.scenarioId,spec.id,`/specs/${i}/scenarioId`);const scenario=map.get(spec.scenarioId);if(!scenario?.steps?.some(s=>s.id===spec.stepId))add('SYMBOL_UNKNOWN',spec.id,`/specs/${i}/stepId`,'Step must belong to the selected scenario');for(const id of spec.coverageRefs)requireRef(id,spec.id,`/specs/${i}/coverageRefs`);
  }
  const baselineDiagnostics=baseline?[...inspectJSON(baseline),...validateStructure(baseline,baselineSchema)]:[];documentDiagnostics.push(...baselineDiagnostics);
  const adoption=baseline&&!baselineDiagnostics.length?validateAdoption(domain,baseline,decisionStore):[];documentDiagnostics.push(...adoption);
  const global=()=>documentDiagnostics.filter(d=>['SCHEMA_INVALID','SYMBOL_UNKNOWN','SOURCE_UNRESOLVED'].includes(d.code));
  function dependencies(object){const result=[];for(const key of ['childIds','dependencyIds','ruleIds','scenarioIds','qualityRequirementIds','inputFields','readFields','requiredCapabilities','nodeIds','prerequisiteIds','expectationIds','coverageRefs','interfaceIds','effectCapabilityIds'])result.push(...list(object[key]));
    for(const key of ['entityId','commandId','scenarioId','stepId','assertionRef','outputTypeId'])if(object[key])result.push(object[key]);if(object.valueType?.enumId)result.push(object.valueType.enumId);if(object.valueType?.entityId)result.push(object.valueType.entityId);if(object.condition)result.push(...exprDependencies(object.condition));if(object.action?.commandId)result.push(object.action.commandId);for(const step of object.steps||[])result.push(step.id);for(const assertion of object.assertions||[])result.push(assertion.id);return result;}
  const slices=scopes.map(s=>{
    const diagnostics=[...global()],closure=new Set(),pending=[...list(s.rootNodeIds),...list(s.commandIds),...list(s.claims).flatMap(c=>list(c.acceptanceSpecIds))];
    const scopeJSON=inspectJSON(s);diagnostics.push(...scopeJSON,...validateStructure(s,scopeSchema,'/scope'));
    if(!['shadow','fixture','controlled'].includes(s.mode)||!list(s.rootNodeIds).length&&!list(s.commandIds).length)diagnostics.push(diagnostic('SCHEMA_INVALID',s.id,'/scope','A valid mode and at least one root or command is required'));
    while(pending.length){const id=pending.pop();if(closure.has(id))continue;closure.add(id);const object=map.get(id);if(object)pending.push(...dependencies(object));else if([...list(s.rootNodeIds),...list(s.commandIds)].includes(id))diagnostics.push(diagnostic('SYMBOL_UNKNOWN',s.id,'/scope','Scope root or command does not resolve','invalid',[],[id]));}
    for(const id of list(s.commandIds))if(map.get(id)?.kind!=='command')diagnostics.push(diagnostic('SYMBOL_UNKNOWN',s.id,'/scope/commandIds','Scope command must resolve to a command symbol','invalid',[],[id]));
    for(const id of list(s.rootNodeIds))if(!domain.nodes.some(n=>n.id===id))diagnostics.push(diagnostic('SYMBOL_UNKNOWN',s.id,'/scope/rootNodeIds','Scope root must resolve to a requirement node','invalid',[],[id]));
    for(const claim of list(s.claims))for(const id of list(claim.acceptanceSpecIds))if(!acceptance.specs.some(x=>x.id===id))diagnostics.push(diagnostic('SYMBOL_UNKNOWN',s.id,'/scope/claims','Claim acceptance spec must resolve','invalid',[],[id]));
    for(const iface of bindings.interfaces)if(closure.has(iface.commandId)){closure.add(iface.id);for(const id of dependencies(iface))closure.add(id);}
    for(const d of documentDiagnostics)if(!diagnostics.includes(d)&&(closure.has(d.objectId)||d.relatedIds.some(id=>closure.has(id))))diagnostics.push(d);
    const commands=[...closure].map(id=>map.get(id)).filter(object=>object?.kind==='command');
    for(const command of commands)for(const id of command.requiredCapabilities||[])if(!capabilities?.has(id))diagnostics.push(diagnostic('UNSUPPORTED_CAPABILITY',command.id,'/requiredCapabilities',`Required capability ${id} is not registered`,'unsupported',[],[id]));
    for(const iface of bindings.interfaces)if(closure.has(iface.id))for(const id of iface.effectCapabilityIds)if(!capabilities?.has(id))diagnostics.push(diagnostic('UNSUPPORTED_CAPABILITY',iface.id,'/effectCapabilityIds',`Promised effect capability ${id} is not registered`,'unsupported',[],[id]));
    const expressionNodes=[...closure].map(id=>map.get(id)).filter(x=>x?.condition).reduce((n,r)=>n+expressionCount(r.condition),0);if(expressionNodes>LIMITS.expressionNodes)diagnostics.push(diagnostic('RESOURCE_LIMIT',s.id,'/scope','Slice expression node total exceeds 4096','resource'));
    for(const exclusion of s.exclusions||[])if(closure.has(exclusion.objectId))diagnostics.push(diagnostic('SCOPE_EXCLUSION_INVALID',exclusion.objectId,'/scope/exclusions','Cannot exclude a root, required guard, or promised effect'));
    if(s.mode!=='shadow'){
      if(!baseline||baselineDiagnostics.length||baseline.scopeId!==s.id||(s.mode==='fixture'?baseline.mode!=='fixture':baseline.mode!=='project'))diagnostics.push(diagnostic('ADOPTION_REQUIRED',s.id,'/scope','Execution scope requires its current matching adoption baseline','unresolved'));
      for(const id of closure){const object=map.get(id);if(!object||!['symbols','nodes','rules','qualityRequirements'].some(k=>domain[k].some(x=>x.id===id)))continue;const entry=list(baseline?.entries).find(e=>e.objectId===id);if(!entry||!['adopted','fixture_only'].includes(entry.state))diagnostics.push(diagnostic('ADOPTION_REQUIRED',id,'/baseline/entries','Required semantic object lacks adoption','unresolved'));}
    }
    const unique=[...new Map(diagnostics.map(d=>[JSON.stringify(d),d])).values()];const readiness=unique.some(d=>d.severity==='error')?'blocked':'ready';
    // Semantic artifacts are reviewable; executable contracts are derived by the owning integration layer.
    return{scopeId:s.id,readiness,diagnostics:unique,draftArtifactRefs:[{documentId:domain.id}],loadableArtifactRefs:[]};
  });
  return{documentDiagnostics,slices,canonicalIR:structuredClone(candidate)};
}
