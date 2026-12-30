// Read only previously inventoried public sources and synthetic project files.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root='E:/AISEP_New',work=`${root}/tmp/goal-20261230/evolution-v2`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v2`;
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const archived=read(`${evidence}/freeze-manifest.json`), snapshot=read(`${evidence}/browser-manifest.json`);
function compare(dir,items) {
  const changed=[];
  for(const item of items) {
    try { const actual=hash(path.join(dir,item.path));if(actual!==item.sha256) changed.push({path:item.path,actual}); }
    catch(error) { changed.push({path:item.path,error:error.code??'READ_ERROR'}); }
  }
  return {files:items.length,unchanged:changed.length===0,changed};
}
const projects={
  originalQa:`${root}/tmp/goal-20261230/qa-round2/studio/projects/p_20261229_77bed7`,
  q3Baseline:`${root}/tmp/goal-20261230/evolution/baseline/projects/p_20261229_77bed7`,
  q4Baseline:`${work}/baseline/projects/p_20261229_77bed7`,
};
const candidates={q3:`${root}/tmp/goal-20261230/evolution/studio-v2/projects/p_20261229_77bed7/kernel/2cf1765e-97bf-4f59-a98c-78a0f7375fbc`,
  q4:`${work}/candidate`};
const sqlite=`${work}/browser-studio/projects/p_20261229_77bed7/kernel/working.sqlite`;
const result={checkedAt:new Date().toISOString(),head:snapshot.head,snapshotHash:snapshot.snapshotHash,
  projects:Object.fromEntries(Object.entries(projects).map(([label,dir])=>[label,compare(dir,archived.projectFiles)])),
  candidates:Object.fromEntries(Object.entries(candidates).map(([label,dir])=>[label,compare(dir,archived.candidateFiles)])),
  frozenSource:compare(`${work}/snapshot-browser`,snapshot.files),workspaceDrift:compare(root,snapshot.files),
  liveSqliteSha256:hash(sqlite),baselineSqliteSha256:hash(`${projects.q4Baseline}/kernel/working.sqlite`),
  keyFiles:Object.fromEntries(['code/kernel/gen/expectation.mjs','code/kernel/gen/plan-and-revise.mjs',
    'code/server/core/kernel-preservation.mjs','code/kernel/gen/route-coordinated.mjs',
    'code/kernel/gen/pipeline.mjs','code/server/core/kernel-trial.mjs'].map(p=>[p,snapshot.files.find(item=>item.path===p)?.sha256])),
  runtime:{node:process.version,playwright:read(`${work}/snapshot-browser/code/node_modules/playwright/package.json`).version}};
fs.writeFileSync(`${evidence}/browser-provenance.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({head:result.head,snapshotHash:result.snapshotHash,
  projects:Object.fromEntries(Object.entries(result.projects).map(([k,v])=>[k,v.unchanged])),
  candidates:Object.fromEntries(Object.entries(result.candidates).map(([k,v])=>[k,v.unchanged])),
  frozenSource:result.frozenSource.unchanged,workspaceDrift:result.workspaceDrift.changed.length,
  liveSqliteSha256:result.liveSqliteSha256,baselineSqliteSha256:result.baselineSqliteSha256,runtime:result.runtime}));
if(!Object.values(result.projects).every(x=>x.unchanged)||!Object.values(result.candidates).every(x=>x.unchanged)||
  !result.frozenSource.unchanged||result.liveSqliteSha256!==result.baselineSqliteSha256) process.exitCode=1;
