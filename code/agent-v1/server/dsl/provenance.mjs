import {objectSemanticHash} from './hash.mjs';
export function diagnostic(code,objectId='',message=code,category='invalid',path=''){return {code,severity:'error',category,objectId,path,sourceRefs:[],relatedIds:[],message};}
export function domainObjects(domain){return ['symbols','nodes','rules','qualityRequirements'].flatMap(key=>domain?.[key]??[]);}
export function readDecision(store,id){return typeof store?.get==='function'?store.get(id):undefined;}
export function executionAdoptionDiagnostics(domain,baseline,scope){
 const errors=[];
 if(!baseline||baseline.scopeId!==scope?.id||baseline.domainRef?.documentId!==domain.id){errors.push(diagnostic('ADOPTION_REQUIRED',scope?.id??'','Baseline must name the exact execution scope and domain','unresolved'));return errors;}
 const objects=new Map(domainObjects(domain).map(x=>[x.id,x]));const pending=[...(scope.commandIds??[]),...(scope.rootNodeIds??[])],seen=new Set();
 const expressionRefs=expr=>{if(!expr||typeof expr!=='object')return;if(expr.op==='field')pending.push(expr.id);if(expr.op==='hasRole')pending.push(expr.roleId);if(expr.valueType?.enumId)pending.push(expr.valueType.enumId);if(expr.valueType?.entityId)pending.push(expr.valueType.entityId);for(const key of ['arg','left','right'])expressionRefs(expr[key]);for(const child of [...(expr.args??[]),...(expr.options??[])])expressionRefs(child);};
 while(pending.length){const id=pending.pop();if(seen.has(id))continue;seen.add(id);const object=objects.get(id);if(!object)continue;
  const entry=baseline.entries?.find(x=>x.objectId===id);if(!entry||entry.state!==(baseline.mode==='fixture'?'fixture_only':'adopted'))errors.push(diagnostic('ADOPTION_REQUIRED',id,'Required semantic dependency lacks adoption','unresolved'));
  for(const key of ['ruleIds','childIds','dependencyIds','qualityRequirementIds','inputFields','readFields'])pending.push(...(object[key]??[]));
  if(object.entityId)pending.push(object.entityId);if(object.valueType?.enumId)pending.push(object.valueType.enumId);if(object.valueType?.entityId)pending.push(object.valueType.entityId);if(object.condition)expressionRefs(object.condition);
 }
 return errors;
}
export function validateAdoption(domain,baseline,decisionStore){
 const diagnostics=[];const objects=new Map(domainObjects(domain).map(x=>[x.id,x]));
 if(!baseline||!['fixture','project'].includes(baseline.mode))return [diagnostic('ADOPTION_REQUIRED',domain?.id,'A trusted adoption baseline is required','unresolved')];
 const seen=new Set();
 for(const entry of baseline.entries??[]){
  if(seen.has(entry.objectId)){diagnostics.push(diagnostic('SCHEMA_INVALID',entry.objectId,'Duplicate adoption entry'));continue;}seen.add(entry.objectId);
  const object=objects.get(entry.objectId);
  if(!object||entry.semanticHash!==objectSemanticHash(object)){diagnostics.push(diagnostic('ADOPTION_STALE',entry.objectId,'Adoption no longer matches exact semantics','unresolved'));continue;}
  if(['deferred','rejected'].includes(entry.state))continue;
  const stateAllowed=baseline.mode==='fixture'?entry.state==='fixture_only':entry.state==='adopted';
  if(!stateAllowed){diagnostics.push(diagnostic('ADOPTION_REQUIRED',entry.objectId,'Source provenance does not confer adoption','unresolved'));continue;}
  const decisions=(entry.decisionRefs??[]).map(id=>readDecision(decisionStore,id));
  const valid=decisions.length>0&&decisions.every(d=>d&&d.status==='recorded'&&d.scopeId===baseline.scopeId&&(baseline.mode==='fixture'?d.authority==='fixture_policy'||d.authority==='user_event':d.authority==='user_event')&&d.targets?.some(t=>t.objectId===entry.objectId&&t.semanticHash===entry.semanticHash));
  if(!valid)diagnostics.push(diagnostic('ADOPTION_REQUIRED',entry.objectId,'Current trusted decision is absent, withdrawn, out of scope, or targets other semantics','unresolved'));
 }
 return diagnostics.sort((a,b)=>a.objectId.localeCompare(b.objectId)||a.code.localeCompare(b.code));
}
