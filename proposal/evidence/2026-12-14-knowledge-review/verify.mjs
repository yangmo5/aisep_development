// Independent audit. No writes to Studio, installed packs, shared sources or project data.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createTemplateStore,validateTemplateRegistry,generateTemplateCatalog} from '../../../code/agent-v1/server/dsl/template-store.mjs';
import {createTemplateMaintenance,readPublishedTemplateOverlay} from '../../../code/agent-v1/server/template-maintenance.mjs';
import {createProjectKnowledgeStore} from '../../../code/agent-v1/server/knowledge/project-knowledge.mjs';
import {createSpaceKnowledgeMaintenance} from '../../../code/agent-v1/server/requirements/space/knowledge-maintenance.mjs';
import {createKnowledgeCatalog} from '../../../code/agent-v1/server/requirements/knowledge/catalog.mjs';
import {createKnowledgeRetriever} from '../../../code/agent-v1/server/requirements/space/agents/workflow/knowledge.mjs';
import {createTemplateRagIndex,buildRagMaterial} from '../../../code/agent-v1/server/requirements/space/hci/rag.mjs';
const src=path.resolve(import.meta.dirname,'../../../code');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const save=(name,obj)=>fs.writeFileSync(path.join(import.meta.dirname,name+'.json'),JSON.stringify(obj,null,2)+'\n');
const digest=s=>createHash('sha256').update(s).digest('hex');
const count=a=>Object.fromEntries([...new Set(a)].map(s=>[s,a.filter(t=>t===s).length]));
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-knowledge-audit-'));
const dataRoot=path.join(tmp,'data');
try{
const templateStore=createTemplateStore();
const registry=templateStore.readRegistry();
const entries=registry.templates;
const regReport={count:entries.length,consumption:count(entries.map(e=>e.consumption)),licenseStatus:count(entries.map(e=>e.licenseStatus)),sourceStatus:count(entries.map(e=>e.sourceStatus)),
  catalogMatchesProjection:JSON.stringify(generateTemplateCatalog(registry))===JSON.stringify(read(path.join(templateStore.root,'catalog.json'))),
  withExplicitClauseIds:entries.filter(e=>e.clauseIds?.length).map(e=>({id:e.id,count:e.clauseIds.length})),diagnostics:validateTemplateRegistry(registry,{root:templateStore.root})};
const versions=[];
const base=path.join(templateStore.root,'releases');
for(const f of fs.readdirSync(base,{recursive:true}).filter(f=>path.basename(f)==='manifest.json')){
 const m=read(path.join(base,f)),p=read(path.join(base,path.dirname(f),'pack.json'));
 const {release,diagnostics}=templateStore.resolve({id:m.id,version:m.version,bundleHash:m.bundleHash});
 versions.push({id:m.id,version:m.version,status:m.status,packStatus:p.status,source:p.sourceStatus,license:p.licenseStatus,reviewRecords:p.reviewRecords?.length,
  sameSourceAsRegistry:entries.find(e=>e.id===m.id)?.sourceHash===m.sourceHash,profiles:p.applicability?.profiles,checkers:m.checkerRefs.map(c=>c.id),resolved:!!release,diagnostics:diagnostics.map(d=>d.code)});
}
const bundles={versions:versions.length,unique:new Set(versions.map(v=>v.id)).size,manifestStatus:count(versions.map(v=>v.status)),packStatus:count(versions.map(v=>v.packStatus)),
  reviewRecords:count(versions.map(v=>v.reviewRecords)),checkers:count(versions.flatMap(v=>v.checkers)),profiles:count(versions.flatMap(v=>v.profiles)),resolved:versions.filter(v=>v.resolved).length,
  sameSourceAsRegistry:versions.filter(v=>v.sameSourceAsRegistry).length};
const cat=createKnowledgeCatalog({dataRoot,templateStore});
const provider=createSpaceKnowledgeMaintenance({dataRoot,templateStore,projectKnowledgeStore:{searchSources:()=>[]}});
const view=provider.read(new URLSearchParams());
const all=view.sources.flatMap(s=>cat.sourceDetail(s.id).clauses.map(c=>({...c,templateId:s.id})));
const sectionCounts=count(all.map(c=>c.title));
const repeats=count(all.map(c=>c.text));
const shape={sections:all.length,sharedSectionNames:Object.entries(sectionCounts).filter(([,n])=>n>=50),
  exactlyRepeatedTexts:Object.entries(repeats).filter(([,n])=>n>1).map(([t,n])=>({section:t.split('\n')[0],n,chars:t.length})).sort((a,b)=>b.n-a.n).slice(0,12),
  totalSectionChars:all.reduce((a,c)=>a+c.text.length,0),extraDuplicateChars:Object.entries(repeats).reduce((a,[k,n])=>a+k.length*(n-1),0),
  use:count(all.map(c=>c.use)),byStatus:count(view.sources.map(s=>s.mappingStatus)),mapped:view.sources.filter(s=>s.mappedClauses).map(s=>[s.id,s.mappedClauses]),
  modules:view.existingModules.map(m=>m.id),interpretations:view.releases.map(m=>[m.id,m.version])};
const index=createTemplateRagIndex({templateStore,dataRoot});
// All indexed sections include a title or body word. Exhaustively enumerate with the union of ASCII words in the sources.
const vocabulary=[...new Set(entries.flatMap(e=>fs.readFileSync(path.join(templateStore.root,e.path),'utf8').toLowerCase().match(/[a-z0-9][a-z0-9._-]*/g)??[]))];
const indexed=index.search(vocabulary.join(' '),{limit:index.documentCount+1,hybrid:false});
const byContent=indexed.map(i=>({rag:i.clauseId,catalog:all.filter(c=>c.templateId===i.templateId&&c.hash===i.excerptHash).map(c=>c.id)}));
const joint={indexed:index.documentCount,enumerated:indexed.length,uniquelyMatchedBySourceAndExcerpt:byContent.filter(r=>r.catalog.length===1).length,
 sameId:byContent.filter(r=>r.catalog.includes(r.rag)).length,example:byContent.find(r=>r.rag.startsWith('inventory_management:required-inputs'))};
const inputs=read(path.join(import.meta.dirname,'cases.json'));
const searches=inputs.map(c=>{
 const probe=hybrid=>{
  const hits=index.search(c.query,{limit:4,hybrid}),material=buildRagMaterial(hits,c.query);
  return {top:hits.map(h=>({id:h.templateId,title:h.title,score:Number(h.score.toFixed(3)),clause:h.clauseId,excerptHash:h.excerptHash})),
   templateIds:[...new Set(hits.map(h=>h.templateId))],selected:material?.results.map(h=>h.clauseId)??[],omitted:material?.omitted.length??0,materialChars:material?.text.length??0,
   ...(c.target&&{hit:hits.some(h=>h.templateId===c.target)}),...(c.trap&&{triggered:hits.some(h=>c.trap.includes(h.templateId))})};
 };
 return {...c,hybrid:probe(true),pure:probe(false)};
});
const pairs=[...new Set(inputs.map(c=>c.group).filter(Boolean))];
const summary=Object.fromEntries(['hybrid','pure'].map(mode=>[mode,{
 empty:searches.filter(c=>!c[mode].top.length).map(c=>c.id),oneTemplateFourSlots:searches.filter(c=>c[mode].top.length===4&&c[mode].templateIds.length===1).map(c=>c.id),
 targetHits:searches.filter(c=>c[mode].hit).map(c=>c.id),trapHits:searches.filter(c=>c[mode].triggered).map(c=>c.id),
 bilingualWithSharedTemplate:pairs.filter(g=>{const [a,b]=searches.filter(s=>s.group===g);return a[mode].templateIds.some(t=>b[mode].templateIds.includes(t))}),
 omitted:searches.reduce((a,c)=>a+c[mode].omitted,0)}]));
save('searches',{casesDigest:digest(fs.readFileSync(path.join(import.meta.dirname,'cases.json'))),summary,searches});
console.log(JSON.stringify({regReport,bundles,shape,joint}));
console.table(searches.map(s=>({id:s.id,hybrid:s.hybrid.templateIds.join(','),pure:s.pure.templateIds.join(',')})));
// Recreate the failure, then add only the two referenced files to an isolated copy, one at a time.
const root=path.join(tmp,'replica');fs.mkdirSync(root);
const projectCatalog=read(path.join(src,'project_knowledge/catalog.json'));
const project=read(path.join(src,projectCatalog.projects.find(s=>s.id==='galaxy-phone-inspection').path));
const old=process.argv[2]?path.resolve(process.argv[2]):null;
function stagedCopy(from,rel){
 const dest=path.resolve(root,rel);
 if(!dest.startsWith(root+path.sep)||!path.resolve(from,rel).startsWith(from+path.sep))throw new Error('Unexpected path');
 fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(from,rel),dest);
}
fs.cpSync(path.join(src,'project_knowledge'),path.join(root,'project_knowledge'),{recursive:true});
for(const s of project.standardSources)if(s.ledgerPath)stagedCopy(src,s.ledgerPath);
function listAt(place){const service=createSpaceKnowledgeMaintenance({dataRoot,templateStore,projectKnowledgeStore:createProjectKnowledgeStore({root:place})});
 return ['','库存','inventory'].map(q=>{try{const r=service.read(new URLSearchParams({q}));return {q,count:r.sources.length,total:r.totalSources};}
   catch(e){return {q,error:e.code??e.name,file:e.path?path.relative(place,e.path).split(path.sep).join('/'):null};}});}
const health={backgroundEntries:projectCatalog.projects.length,requirements:project.standardSources.map(s=>({id:s.id,role:s.role,path:s.path,found:fs.existsSync(path.join(src,s.path))})),
   current:listAt(src),isolatedNoPdfs:listAt(root),copies:[],isolatedTemplatesOnly:view.sources.length};
if(old)for(const s of project.standardSources){
 if(!fs.existsSync(path.join(old,s.path)))continue;
 stagedCopy(old,s.path);const hash=digest(fs.readFileSync(path.join(root,s.path)));
 health.copies.push({added:s.id,hash,matchesLedger:s.ledgerPath?read(path.join(root,s.ledgerPath)).standard.fileSha256===hash:null,observed:listAt(root)});
}
if(health.copies.length===2){
 const store=createProjectKnowledgeStore({root}),retriever=createKnowledgeRetriever({templateIndex:index,projectKnowledgeStore:store});
 const source=store.sourceDetail('project-background:'+project.id);
 health.explicitProject={excerpts:source.excerpts.length,probes:['ecoATM','zzzxqvtest882'].map(q=>{
  try{const selected=retriever.retrieve({questions:[q],projectKnowledgeIds:[project.id]});
    return {q,total:selected.records.length,kind:count(selected.provenance.map(p=>p.kind)),status:count(selected.provenance.map(p=>p.sourceStatus)),
     allUnadopted:selected.provenance.every(p=>p.adopted===false),literalHits:selected.records.filter(r=>r.text.toLowerCase().includes(q.toLowerCase())).length,omitted:selected.omitted.length};
  }catch(e){return {q,error:e.code??e.name};}
 })};
}
// Independent clone, two 'publish' operations on the editor working copy only, no 'adopt'.
const replica=path.join(tmp,'editor-templates');fs.cpSync(templateStore.root,replica,{recursive:true});
const editorStore=createTemplateStore({root:replica}),editor=createTemplateMaintenance({templateStore:editorStore,dataRoot});
const id='inventory_management',source=editor.detail(id).working;
const state=()=>{const d=editor.detail(id),ov=readPublishedTemplateOverlay(dataRoot,id);return {version:d.version,history:d.history.map(t=>t.contentHash),ragSourceHash:createTemplateRagIndex({templateStore:editorStore,dataRoot}).search('库存').find(t=>t.templateId===id)?.sourceHash,overlayHash:ov?.contentHash};};
editor.save(id,{version:'7.0.0',content:source+'\nReview A\n'});editor.publish(id);const first=state();
editor.save(id,{version:'7.0.0',content:source+'\nReview B\n'});const pending=state();
let second;try{editor.publish(id);second=state();}catch(e){second={error:e.code??e.message};}
const overlayTest={first,pending,second,baseUnchanged:source===editor.detail(id).working};
const audit={node:process.version,registrySha256:digest(fs.readFileSync(path.join(templateStore.root,'registry.json'))),regReport,bundles,shape,joint,health,overlayTest,versions};
save('inventory',audit);
console.log(JSON.stringify({health,overlayTest,summary}));
}finally{
 const target=fs.realpathSync(tmp);
 if(path.dirname(target)===fs.realpathSync(os.tmpdir())&&path.basename(target).startsWith('aisep-knowledge-audit-'))fs.rmSync(target,{recursive:true,force:true});
}
