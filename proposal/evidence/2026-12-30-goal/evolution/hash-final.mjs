// Hash only explicitly selected non-private source files and the two manifests.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
const root=resolve('E:/AISEP_New');
const out=resolve(root,'proposal/evidence/2026-12-30-goal/evolution');
const manifests=['snapshot-manifest.json','snapshot-manifest-v2.json'].map(name=>
  JSON.parse(readFileSync(resolve(out,name),'utf8')));
const paths=['code/kernel/dsl/modular-compiler.mjs','code/kernel/gen/contract-helpers.mjs',
  'code/kernel/gen/prompts.mjs','code/kernel/gen/expectation.mjs','code/kernel/gen/plan-and-revise.mjs',
  'code/server/core/kernel-preservation.mjs','code/kernel/test/evolution-scope.test.mjs'];
const sha=path=>existsSync(resolve(root,path))?createHash('sha256').update(readFileSync(resolve(root,path))).digest('hex'):null;
const result={checkedAt:new Date().toISOString(),snapshotHead:manifests[1].head,
  snapshots:manifests.map(({createdAt,snapshotHash})=>({createdAt,snapshotHash})),
  files:paths.map(path=>({path,current:sha(path),first:manifests[0].files.find(f=>f.path===path)?.sha256??null,
    second:manifests[1].files.find(f=>f.path===path)?.sha256??null}))};
writeFileSync(resolve(out,'final-hashes.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({head:result.snapshotHead,snapshots:result.snapshots,files:result.files.length}));
