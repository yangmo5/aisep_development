import {readDomainCandidate} from './candidate-store.mjs';

/** Read projection: saved/frozen/ready/adopted/executed remain separate facts. */
export function domainCandidateView(projectDir){
 const record=readDomainCandidate(projectDir);if(!record)return {schema:'aisep-domain-candidate-view/1',candidate:null};
 let candidate;try{candidate=JSON.parse(record.raw);}catch{candidate={};}
 const list=value=>Array.isArray(value)?value.filter(row=>row&&typeof row==='object'&&!Array.isArray(row)):[];
 const domain=candidate?.domain;
 const sources=list(domain?.sources).map((source,index)=>({id:typeof source.id==='string'?source.id:`invalid-source.${index}`,artifactRef:typeof source.artifactRef==='string'?source.artifactRef:'未提供',span:{startByte:Number.isSafeInteger(source.span?.startByte)?source.span.startByte:null,endByte:Number.isSafeInteger(source.span?.endByte)?source.span.endByte:null}}));
 return {schema:'aisep-domain-candidate-view/1',candidate:{revision:record.revision,rawHash:record.rawHash,saved:record.saved,frozen:record.frozen,readiness:record.readiness,execution:record.execution,mode:record.compilation?.slices?.[0]?.mode??'shadow',adoption:'separate_trusted_decision_required',sources,nodes:list(domain?.nodes),rules:list(domain?.rules),uncompiled:list(domain?.uncompiled),diagnostics:record.diagnostics,templateConsumption:record.templateConsumption??null}};
}
