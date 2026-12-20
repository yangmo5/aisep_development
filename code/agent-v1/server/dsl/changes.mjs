import {isDeepStrictEqual} from 'node:util';
import {diagnostic} from './provenance.mjs';
import {semanticObject} from './hash.mjs';
export function analyzeChange(base,next,bindings={}){
 const result={added:[],updated:[],deleted:[],affected:[],staleEvidence:[],diagnostics:[]};
 if(next.baseVersion!==base.version){result.diagnostics.push(diagnostic('REVISION_CONFLICT','','Change base is stale'));return result;}
 const changed=new Set();let unknown=false;
 for(const family of ['files','objects']){
  const before=base[family]??{},after=next[family]??{};
  for(const id of new Set([...Object.keys(before),...Object.keys(after)])){
   const equivalent=family==='objects'?isDeepStrictEqual(semanticObject(before[id]),semanticObject(after[id])):isDeepStrictEqual(before[id],after[id]);
   const type=!Object.hasOwn(before,id)?'added':!Object.hasOwn(after,id)?'deleted':!equivalent?'updated':null;
   if(!type)continue;result[type].push(id);
   if(family==='objects'){
    changed.add(id);
    const known=Object.hasOwn(bindings.dependencies??{},id)||Object.values(bindings.dependencies??{}).some(deps=>deps.includes(id))||Object.values(bindings.evidence??{}).some(deps=>deps.includes(id));
    if(!known)unknown=true;
   }
   else {const owners=bindings.files?.[id];if(!owners?.length)unknown=true;else owners.forEach(x=>changed.add(x));}
  }
 }
 let expanded=true;while(expanded){expanded=false;for(const [id,deps] of Object.entries(bindings.dependencies??{}))if(deps.some(x=>changed.has(x))&&!changed.has(id)){changed.add(id);expanded=true;}}
 result.affected=[...changed].sort();
 for(const evidence of base.evidence??[]){const deps=bindings.evidence?.[evidence.id];if(unknown||!deps?.length||deps.some(x=>changed.has(x)))result.staleEvidence.push(evidence.id);}
 for(const key of ['added','updated','deleted','staleEvidence'])result[key].sort();return result;
}
