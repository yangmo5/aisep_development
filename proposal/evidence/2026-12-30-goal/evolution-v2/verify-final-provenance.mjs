// Compare only already inventoried, synthetic archive files and frozen source.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const root='E:/AISEP_New',work=`${root}/tmp/goal-20261230/evolution-v2`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v2`;
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const original=read(`${evidence}/freeze-manifest.json`),final=read(`${evidence}/final-manifest.json`);
function compare(dir,items) {
  const changed=[];
  for(const item of items) {
    try { const actual=hash(path.join(dir,item.path)); if(actual!==item.sha256) changed.push({path:item.path,actual}); }
    catch(error) { changed.push({path:item.path,error:error.code??'READ_ERROR'}); }
  }
  return {files:items.length,unchanged:changed.length===0,changed};
}
const projects={
  originalQa:`${root}/tmp/goal-20261230/qa-round2/studio/projects/p_20261229_77bed7`,
  q3Baseline:`${root}/tmp/goal-20261230/evolution/baseline/projects/p_20261229_77bed7`,
  q4Baseline:`${work}/baseline/projects/p_20261229_77bed7`,
};
const candidates={
  q3:`${root}/tmp/goal-20261230/evolution/studio-v2/projects/p_20261229_77bed7/kernel/2cf1765e-97bf-4f59-a98c-78a0f7375fbc`,
  q4:`${work}/candidate`,
};
const keyPaths=['code/kernel/gen/expectation.mjs','code/kernel/gen/plan-and-revise.mjs',
  'code/server/core/kernel-preservation.mjs','code/kernel/test/expectation-action-mapping.test.mjs',
  'code/kernel/test/preservation-outcome-evidence.test.mjs'];
const result={checkedAt:new Date().toISOString(),head:final.head,snapshotHash:final.snapshotHash,
  projects:Object.fromEntries(Object.entries(projects).map(([label,dir])=>[label,compare(dir,original.projectFiles)])),
  candidates:Object.fromEntries(Object.entries(candidates).map(([label,dir])=>[label,compare(dir,original.candidateFiles)])),
  frozenSource:compare(`${work}/snapshot-final`,final.files),workspaceDrift:compare(root,final.files),
  keyFiles:Object.fromEntries(keyPaths.map(p=>[p,final.files.find(item=>item.path===p)?.sha256])),
  runtime:{node:process.version,packageLockSha256:hash(`${root}/code/package-lock.json`),
    playwright:read(`${root}/code/node_modules/playwright/package.json`).version},
  q4OriginalWorkingSqlite:hash(`${projects.q4Baseline}/kernel/working.sqlite`)};
fs.writeFileSync(`${evidence}/final-provenance.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({head:result.head,snapshotHash:result.snapshotHash,
  projects:Object.fromEntries(Object.entries(result.projects).map(([k,v])=>[k,v.unchanged])),
  candidates:Object.fromEntries(Object.entries(result.candidates).map(([k,v])=>[k,v.unchanged])),
  frozenSource:result.frozenSource.unchanged,workspaceDrift:result.workspaceDrift.changed.length,
  runtime:result.runtime,q4OriginalWorkingSqlite:result.q4OriginalWorkingSqlite}));
if(!Object.values(result.projects).every(item=>item.unchanged) ||
   !Object.values(result.candidates).every(item=>item.unchanged) || !result.frozenSource.unchanged) process.exitCode=1;
