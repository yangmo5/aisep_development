import {diagnostic,collectIdentities} from './schema.mjs';
const list=x=>Array.isArray(x)?x:[];
/** Only the explicitly named relations are DAGs. Trace links never become reverse edges. */
export function validateGraphs(domain={},acceptance={}){
  const diagnostics=[],identities=new Map();
  for(const {object,path}of collectIdentities({domain,acceptance})){
    if(!object?.id)continue;if(identities.has(object.id))diagnostics.push(diagnostic('SCHEMA_INVALID',object.id,path,'Duplicate identity'));else identities.set(object.id,object);
  }
  function checkDAG(items,key,path){
    const map=new Map(items.map(x=>[x.id,x])),incoming=new Map(items.map(x=>[x.id,0]));
    for(const [i,item]of items.entries())for(const target of list(item[key]))if(!map.has(target))diagnostics.push(diagnostic('SYMBOL_UNKNOWN',item.id,`${path}/${i}/${key}`,'Graph reference does not resolve','invalid',[],[target]));else incoming.set(target,incoming.get(target)+1);
    const queue=[...incoming].filter(([,n])=>n===0).map(([id])=>id);let cursor=0;
    while(cursor<queue.length){const id=queue[cursor++];for(const target of list(map.get(id)[key]))if(incoming.has(target)){incoming.set(target,incoming.get(target)-1);if(incoming.get(target)===0)queue.push(target);}}
    if(cursor!==items.length){const ids=[...incoming].filter(([,n])=>n>0).map(([id])=>id).sort();for(const id of ids)diagnostics.push(diagnostic('GRAPH_CYCLE',id,`${path}/${items.findIndex(x=>x.id===id)}/${key}`,`Cycle in ${key}`,'invalid',[],ids));}
  }
  checkDAG(list(domain.nodes),'childIds','/nodes');checkDAG(list(domain.nodes),'dependencyIds','/nodes');checkDAG(list(acceptance.scenarios),'prerequisiteIds','/scenarios');
  for(const [i,scenario]of list(acceptance.scenarios).entries()){
    const earlier=new Set();for(const [j,step]of list(scenario.steps).entries()){
      for(const id of list(step.dependsOn))if(!earlier.has(id))diagnostics.push(diagnostic('SYMBOL_UNKNOWN',step.id,`/scenarios/${i}/steps/${j}/dependsOn`,'Step dependency must reference an earlier step in the same scenario','invalid',[],[id]));earlier.add(step.id);
    }
  }
  const nodes=new Set(list(domain.nodes).map(x=>x.id)),rules=new Set(list(domain.rules).map(x=>x.id)),quality=new Set(list(domain.qualityRequirements).map(x=>x.id)),scenarios=new Set(list(acceptance.scenarios).map(x=>x.id));
  const check=(items,key,set,path)=>items.forEach((item,i)=>list(item[key]).forEach(id=>{if(!set.has(id))diagnostics.push(diagnostic('SYMBOL_UNKNOWN',item.id,`${path}/${i}/${key}`,'Reference does not resolve','invalid',[],[id]));}));
  check(list(domain.nodes),'ruleIds',rules,'/nodes');check(list(domain.nodes),'qualityRequirementIds',quality,'/nodes');check(list(domain.nodes),'scenarioIds',scenarios,'/nodes');check(list(acceptance.scenarios),'nodeIds',nodes,'/scenarios');check(list(acceptance.scenarios),'ruleIds',rules,'/scenarios');
  return diagnostics;
}
