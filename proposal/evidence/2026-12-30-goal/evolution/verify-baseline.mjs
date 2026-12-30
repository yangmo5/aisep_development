// Rehash only the explicitly listed synthetic project files. No private config.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const root = resolve('E:/AISEP_New');
const evidence = resolve(root,'proposal/evidence/2026-12-30-goal/evolution');
const manifest = JSON.parse(readFileSync(resolve(evidence,'baseline-manifest.json'),'utf8'));
const roots = {
  original:resolve(root,'tmp/goal-20261230/qa-round2/studio/projects/p_20261229_77bed7'),
  baseline:resolve(root,'tmp/goal-20261230/evolution/baseline/projects/p_20261229_77bed7'),
};
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const result = {checkedAt:new Date().toISOString(),files:manifest.files.length,roots:{}};
for (const [label,dir] of Object.entries(roots)) {
  const changed = [];
  for (const {path,sha256} of manifest.files) {
    try { const actual=sha(resolve(dir,path)); if (actual!==sha256) changed.push({path,expected:sha256,actual}); }
    catch (error) { changed.push({path,error:error.code ?? 'READ_ERROR'}); }
  }
  result.roots[label]={unchanged:changed.length===0,changed};
}
writeFileSync(resolve(evidence,'baseline-verification.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
if (Object.values(result.roots).some(item=>!item.unchanged)) process.exitCode=1;
