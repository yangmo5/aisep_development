// Re-execute the existing maintenance contracts in memory. Does not publish or adopt anything.
import fs from 'node:fs';
import {createSpaceKnowledgeCatalog,SPACE_KNOWLEDGE_PINS} from '../../../code/agent-v1/server/requirements/space/knowledge-bridge.mjs';
import {runSpaceKnowledgeMaintenanceChecks} from '../../../code/agent-v1/server/requirements/space/knowledge-bridge/maintenance-runner.mjs';
const catalog=createSpaceKnowledgeCatalog(),out=[];
for(const pin of Object.values(SPACE_KNOWLEDGE_PINS)){
  const resolved=catalog.resolve(pin);
  const {checker,results}=runSpaceKnowledgeMaintenanceChecks(resolved);
  const summary={pin,status:resolved.status,sources:resolved.sources.map(s=>[s.template.id,s.template.version,s.templateStatus]),rules:resolved.rules.length,
    checker,results:results.map(({id,passed,code,observations})=>({id,passed,code,observations:observations.map(({id,passed})=>({id,passed}))}))};
  out.push(summary);console.log(pin.version,summary.rules,summary.results.map(r=>[r.id,r.passed,r.observations.length]));
}
fs.writeFileSync(new URL('./bridge.json',import.meta.url),JSON.stringify(out,null,2)+'\n');
