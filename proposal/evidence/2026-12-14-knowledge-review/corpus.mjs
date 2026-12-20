// Corpus comparison and targeted known-item ranking probes. These probes are separate from cases.json.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createTemplateRagIndex} from '../../../code/agent-v1/server/requirements/space/hci/rag.mjs';
const src=path.resolve(import.meta.dirname,'../../../code');
const old=process.argv[2]?path.resolve(process.argv[2]):null;
const digest=s=>createHash('sha256').update(s).digest('hex');
const slurp=(s)=>fs.readFileSync(path.join(src,s),'utf8');
const match=rel=>fs.existsSync(path.join(old,rel))&&digest(fs.readFileSync(path.join(old,rel)))===digest(fs.readFileSync(path.join(src,rel)));
const compare=rel=>{const dir=path.join(src,rel),files=fs.readdirSync(dir,{recursive:true}).filter(f=>fs.statSync(path.join(dir,f)).isFile());
 return {compared:files.length,identical:files.filter(f=>match(path.join(rel,f))).length,changedOrMissing:files.filter(f=>!match(path.join(rel,f)))};};
const oldComparison=old?{
 byFolder:Object.fromEntries(['software_engineering_templates','project_knowledge','agent-v1/server/requirements/space/knowledge-bridge'].map(d=>[d,compare(d)])),
 unchangedFile:Object.fromEntries(['server/template-maintenance.mjs','server/knowledge/project-knowledge.mjs','server/requirements/space/hci/rag.mjs','server/requirements/space/knowledge-maintenance.mjs','ui/space/knowledge-panel.js','ui/studio/rag-search.js'].map(f=>[f,match('agent-v1/'+f)]))}:null;
const index=createTemplateRagIndex(),body=slurp('software_engineering_templates/inventory_management_template.md');
const target='库存对账与批次追溯',sentence=body.split('## '+target)[1].trim().split('\n')[0].replace(/^- /,'').trim();
const probes=[target,sentence,'发货重复提交不能重复扣库存，用请求 ID 追溯批次。'].map(q=>{
 function ranking(hybrid){const rows=index.search(q,{limit:index.documentCount,hybrid}); const n=rows.findIndex(r=>r.templateId==='inventory_management'&&r.title===target);
 return {targetRank:n<0?null:n+1,topFour:rows.slice(0,4).map(r=>r.clauseId)};}
 return {q,default:ranking(true),pure:ranking(false)};
});
const stockSources=[1,2,3].map(n=>{const v=`1.0.0-fixture.${n}`,text=slurp(`software_engineering_templates/releases/inventory_management/${v}/source.md`);return {v,containsTarget:text.includes(target),equalsPrefixOfCurrent:body.startsWith(text),sha256:digest(text)};});
const ledger=JSON.parse(slurp('agent-v1/server/cases/phone-inspection-v2/ecoatm-source-ledger.json'));
const ledgerClauses=ledger.sources.flatMap(s=>s.clauses.map(c=>({pdfPage:s.pdfPage,status:c.status})));
const foundReferencedExperiment=fs.existsSync(path.join(src,'experiments/requirements-completion-2026-11-18/knowledge-bridge/INTERFACE.md'));
const report={oldComparison,target,probes,stockSources,ledgerClauses,foundReferencedExperiment};
console.log(JSON.stringify({oldComparison,probes:probes.map(p=>[p.default.targetRank,p.pure.targetRank]),stockSources,ledgerClauses}));
fs.writeFileSync(new URL('./corpus.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
