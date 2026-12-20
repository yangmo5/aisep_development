// Offline corpus, identity and missing-source regressions. Optionally check the running local Studio.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createTemplateRagIndex} from '../../../code/agent-v1/server/requirements/space/hci/rag.mjs';
import {createProjectKnowledgeStore} from '../../../code/agent-v1/server/knowledge/project-knowledge.mjs';
import {createSpaceKnowledgeMaintenance} from '../../../code/agent-v1/server/requirements/space/knowledge-maintenance.mjs';
import {createKnowledgeRetriever} from '../../../code/agent-v1/server/requirements/space/agents/workflow/knowledge.mjs';
import {practiceEntries,resolvePractice,currentPractices} from '../../../code/agent-v1/server/knowledge/practices.mjs';
import {loadModelProviders,resolveSelection} from '../../../code/agent-v1/server/model-providers.mjs';
import {roleEffort} from '../../../code/agent-v1/server/requirements/space/agents/workflow/v2/specialists.mjs';
const code=path.resolve(import.meta.dirname,'../../../code');
const old=path.resolve(import.meta.dirname,'../2026-12-14-knowledge-review');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const inputs=read(path.join(old,'cases.json')),before=read(path.join(old,'searches.json')).summary.hybrid;
const corpus=read(path.join(old,'corpus.json'));
const index=createTemplateRagIndex();
const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-practice-check-'));
try {
 const library=createSpaceKnowledgeMaintenance({dataRoot:root});
 const cases=inputs.map(({id,query,target,trap})=>{
   const top=index.search(query,{limit:4});
   const entries=practiceEntries(query);
   for(const entry of entries)assert.ok(resolvePractice(entry));
   const available=top.map(r=>r.templateId);
   return {id,query,clauses:top.map(r=>r.clauseId),practices:entries.map(r=>r.id),...(target&&{hit:available.includes(target)}),...(trap&&{triggered:available.some(t=>trap.includes(t))})};
 });
 const summary={targets:cases.filter(c=>c.hit!==undefined).length,hits:cases.filter(c=>c.hit).length,negatives:cases.filter(c=>c.triggered!==undefined).length,traps:cases.filter(c=>c.triggered).length};
 assert.deepEqual(summary,{targets:6,hits:6,negatives:5,traps:0});
 const probes=corpus.probes.map(({q,default:baseline})=>{
   const rank=index.search(q,{limit:1000}).findIndex(x=>x.title===corpus.target&&x.templateId==='inventory_management')+1;
   assert.equal(rank,1);return {q,prior:baseline.targetRank,rank};
 });
 const librarySources=library.list();
 const hits=index.search('inventory stock warehouse required id 审批 register workflow procurement finance',{limit:index.documentCount});
 let aligned=0;
 const detail=new Map();
 for(const hit of hits){
   if(!detail.has(hit.templateId))detail.set(hit.templateId,library.sourceDetail(hit.templateId).existingSource);
   const clause=detail.get(hit.templateId).clauses.find(c=>c.id===hit.clauseId);
   assert.equal(clause?.text,hit.text);assert.equal(clause.hash,hit.excerptHash);aligned++;
 }
 const metadata=read(path.join(code,'project_knowledge/galaxy-phone-inspection/knowledge.json'));
 const originals=metadata.standardSources.map(r=>({id:r.id,path:r.path,sha256:createHash('sha256').update(fs.readFileSync(path.join(code,r.path))).digest('hex')}));
 const variants=[];
 for(const missing of [[],['ctia'],['ecoatm'],['ecoatm','ctia']]) {
   const dir=path.join(root,missing.join('-')||'all');
   fs.cpSync(path.join(code,'project_knowledge'),path.join(dir,'project_knowledge'),{recursive:true});
   for(const ref of metadata.standardSources)for(const p of [ref.path,ref.ledgerPath].filter(Boolean)) {
     if(missing.includes(ref.id)&&p===ref.path)continue;
     fs.mkdirSync(path.dirname(path.join(dir,p)),{recursive:true});fs.copyFileSync(path.join(code,p),path.join(dir,p));
   }
   const local=createSpaceKnowledgeMaintenance({dataRoot:dir,projectKnowledgeStore:createProjectKnowledgeStore({root:dir})});
   const {sources,unavailable}=local.list();
   const templates=sources.filter(s=>s.kind!=='project-background').length;
   const row={missing,templates,sources:sources.length,unavailable};
   assert.equal(templates,59);assert.equal(sources.length,missing.length?59:60);
   if(missing.length){assert.deepEqual(unavailable[0].missing,missing);assert.throws(()=>local.sourceDetail(unavailable[0].id),{code:'KNOWLEDGE_SOURCE_UNAVAILABLE'});}
   variants.push(row);
 }
 const explicit=await createKnowledgeRetriever().retrieve({projectKnowledgeIds:['galaxy-phone-inspection'],questions:['zzznomatch4859']});
 assert.equal(explicit.records.length,0);
 const registry=loadModelProviders({DEEPSEEK_API_KEY:'offline'}),selection=resolveSelection(undefined,registry);
 const roles=Object.fromEntries(['coordinator','knowledge','extractor','domain.schema','domain.unit','property.unit','semantic.auditor'].map(role=>[role,roleEffort(role,selection,registry,3)]));
 assert.ok(Object.values(roles).every(level=>level==='high'));
 const http=[];
 if(process.argv.includes('--local')){
  for(const route of ['models','requirements-space/knowledge','requirements-space/knowledge?q=库存','requirements-space/knowledge?q=inventory','requirements-space/knowledge?source=inventory_management','requirements-space/knowledge?source=project-background:galaxy-phone-inspection','template-rag?mode=hybrid&limit=6&q=库存']){
    const r=await fetch('http://127.0.0.1:4335/api/'+route);const j=await r.json();assert.equal(r.status,200);
    http.push({route,status:r.status,items:j.sources?.length??j.results?.length??j.excerpts?.length??j.existingSource?.clauses?.length,practices:j.practices?.length,model:j.defaultSelection});
  }
 }
 const receipt={selection,roles,templateCount:index.templateCount,documentCount:index.documentCount,aligned,available:librarySources.sources.length,
  practices:currentPractices.map(({id,version,hash})=>({id,version,hash})),originals,variants,previous:{hits:before.targetHits.length,traps:before.trapHits.length},summary,probes,cases,unrelatedProjectHits:explicit.records.length,http};
 console.log({summary,aligned,variants:variants.map(v=>v.sources),http:http.length});
 fs.writeFileSync(new URL('./verification.json',import.meta.url),JSON.stringify(receipt,null,2)+'\n');
}finally{
 const dir=fs.realpathSync(root);if(path.dirname(dir)===fs.realpathSync(os.tmpdir())&&path.basename(dir).startsWith('aisep-practice-check-'))fs.rmSync(dir,{recursive:true,force:true});
}
