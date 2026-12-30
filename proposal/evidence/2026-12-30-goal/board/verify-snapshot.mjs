// Verify only the isolated snapshot, never the changing shared workspace.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const folder = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/board';
const manifestFile = `${folder}/snapshot-manifest-02.json`;
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const changes = [];
for (const item of manifest.files) {
  const p = path.join(manifest.destination, item.path);
  if (!fs.existsSync(p)) { changes.push({path:item.path, reason:'missing'}); continue; }
  const actual = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  if (actual !== item.sha256) changes.push({path:item.path, reason:'sha256 mismatch'});
}
const important = ['code/kernel/ladder/board/levels.json','code/kernel/gen/pipeline.mjs','code/kernel/gen/product-review.mjs',
  'code/kernel/gen/product-intake.mjs','code/kernel/gen/contract-helpers.mjs','code/kernel/gen/prompts.mjs',
  'code/kernel/gen/route-turn.mjs','code/kernel/runtime/expression.mjs','code/kernel/dsl/presentation.mjs',
  'code/kernel/render/native-runtime.js','code/kernel/render/native-app.css','code/server/index.mjs',
  'code/server/core/kernel-trial.mjs','code/studio-prototype/src/KernelWorkspace.jsx','code/studio-prototype/local/start.mjs',
  'code/package-lock.json','code/studio-prototype/package-lock.json'];
const selected = important.map(p => ({path:p,sha256:manifest.files.find(x => x.path === p)?.sha256 || null}));
const result = {at:new Date().toISOString(),destination:manifest.destination,
  manifestSha256:crypto.createHash('sha256').update(fs.readFileSync(manifestFile)).digest('hex'),
  files:manifest.files.length, sourceFiles:manifest.files.filter(x => !x.path.includes('/node_modules/')).length,
  dependencyFiles:manifest.files.filter(x => x.path.includes('/node_modules/')).length, changes, important:selected,
  note:'Generated caches created after freezing are outside the file manifest; this checks every frozen file.'};
fs.writeFileSync(`${folder}/snapshot-verification.json`, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({files:result.files,sourceFiles:result.sourceFiles,dependencyFiles:result.dependencyFiles,changes}));
if (changes.length) process.exitCode = 1;
