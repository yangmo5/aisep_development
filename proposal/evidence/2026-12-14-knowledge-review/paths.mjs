// Isolated component probes. These calls do not imply that a model normally asks the same question twice.
import fs from 'node:fs';
import {createKnowledgeRetriever,prepareWorkflowKnowledgeInput} from '../../../code/agent-v1/server/requirements/space/agents/workflow/knowledge.mjs';
import {createTemplateRagIndex,buildRagMaterial} from '../../../code/agent-v1/server/requirements/space/hci/rag.mjs';
import {buildConversationSourceBundle,bundleSourceCandidates,assembleDraftSources} from '../../../code/agent-v1/server/requirements/space/hci/conversation-sources.mjs';
const ix=createTemplateRagIndex();
const cases=JSON.parse(fs.readFileSync(new URL('./cases.json',import.meta.url)));
const retriever=createKnowledgeRetriever({templateIndex:ix});
function probe(q){
 const hits=ix.search(q,{limit:6}),mat=buildRagMaterial(hits,q);if(!mat?.results.length)return {q,shown:hits.length,attached:0};
 const entry={id:'knowledge.template.1',version:'template-rag/2',text:mat.text,title:mat.name,applicability:{source:'template-rag',templatePins:mat.results.map(({templateId, templateVersion, sourceHash, sourceState, clauseId, excerptHash})=>({templateId, templateVersion, sourceHash, sourceState, clauseId, excerptHash}))}};
 const repeat=retriever.retrieve({questions:[q],...prepareWorkflowKnowledgeInput({suppliedEntries:[entry]})});
 const bundle=buildConversationSourceBundle({requestId:'audit',userMessages:[{id:'source.user.1',text:q}],userMaterials:[{id:'audit.material.1',name:mat.name,text:mat.text}],knowledge:[entry]});
 let assembly='accepted'; try{assembleDraftSources({bundle,inputText:q})}catch(e){assembly=e.code;}
 return {q,shown:hits.length,attached:mat.results.length,budgetOmissions:mat.omitted.length,candidateKinds:bundleSourceCandidates(bundle).map(s=>s.kind),assembly,
  total:repeat.records.length,overlap:repeat.records.slice(1).filter(r=>mat.text.includes(r.text)).length,overlapChars:repeat.records.slice(1).filter(r=>mat.text.includes(r.text)).reduce((a,r)=>a+r.text.length,0),
  returned:repeat.provenance.map((p,i)=>({clause:p.clauseId??p.kind,adopted:p.adopted,inBundle:i>0&&mat.text.includes(repeat.records[i].text)}))};
}
const q=cases.find(c=>c.id==='stock-zh').query;
const original=retriever.retrieve({questions:[q]}).records[0];
const pinned={id:original.id,text:'Earlier project-specific reference',version:'0.1.0'};
const conflict=retriever.retrieve({questions:[q],...prepareWorkflowKnowledgeInput({pinnedEntries:[pinned]})});
const controls={pinnedKept:conflict.records[0].text===pinned.text,conflict:conflict.conflicts.map(c=>c.reason),allUnadopted:conflict.provenance.every(p=>p.adopted===false)};
const report={controls,stock:probe(q),queries:cases.map(c=>({id:c.id,...probe(c.query)}))};
console.log(controls,report.stock);fs.writeFileSync(new URL('./paths.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
