// Freeze only source and previously recorded synthetic data. Private configuration is excluded.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = 'E:/AISEP_New';
const work = path.join(root, 'tmp/goal-20261230/evolution-v2');
const evidence = path.join(root, 'proposal/evidence/2026-12-30-goal/evolution-v2');
const snapshot = path.join(work, 'snapshot');
const baselineSource = path.join(root, 'tmp/goal-20261230/evolution/baseline/projects/p_20261229_77bed7');
const candidateSource = path.join(root, 'tmp/goal-20261230/evolution/studio-v2/projects/p_20261229_77bed7/kernel/2cf1765e-97bf-4f59-a98c-78a0f7375fbc');
const baseline = path.join(work, 'baseline/projects/p_20261229_77bed7');
const candidate = path.join(work, 'candidate');
const git = (...args) => execFileSync('git', args, { cwd:root, encoding:'utf8', maxBuffer:32*1024*1024 });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const blocked = name => /(?:^|[\\/])(?:\.env(?:\.|$)|node_modules|dist|coverage|\.vite|\.cache|tmp|data|private|credentials|secrets?|runtime-policy)(?:[\\/.]|$)/i.test(name)
  || /\.(?:pem|key|pfx|p12)$/i.test(name);
if ([snapshot, baseline, candidate].some(fs.existsSync)) throw new Error('Q4 snapshot already exists');
const files = [];
const paths = git('ls-files','-z','--cached','--others','--exclude-standard','--','code').split('\0').filter(Boolean).filter(p=>!blocked(p)).sort();
for (const rel of paths) {
  const src=path.join(root,rel);
  if (!fs.existsSync(src)) continue;
  if (!fs.lstatSync(src).isFile()) throw new Error(`Unexpected source item: ${rel}`);
  const bytes=fs.readFileSync(src), dest=path.join(snapshot,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.writeFileSync(dest,bytes);
  files.push({path:rel,sha256:hash(bytes),bytes:bytes.length});
}
const drift=files.filter(item=>!fs.existsSync(path.join(root,item.path)) || hash(fs.readFileSync(path.join(root,item.path)))!==item.sha256).map(item=>item.path);
if (drift.length) throw new Error(`Source changed while freezing: ${drift.join(', ')}`);
function inventory(dir, base=dir) {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>{
    const full=path.join(dir,item.name), rel=path.relative(base,full).replaceAll('\\','/');
    if(item.isSymbolicLink()) throw new Error(`Unexpected link: ${rel}`);
    if(item.isDirectory()) return inventory(full,base);
    if(!item.isFile() || blocked(rel) || /(?:-wal|-shm|-journal)$/i.test(rel)) throw new Error(`Unexpected archive file: ${rel}`);
    return [{path:rel,sha256:hash(fs.readFileSync(full))}];
  }).sort((a,b)=>a.path.localeCompare(b.path));
}
function freezeArchive(src,dest) {
  const before=inventory(src); fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.cpSync(src,dest,{recursive:true});
  const after=inventory(src), copied=inventory(dest);
  if(JSON.stringify(before)!==JSON.stringify(after) || JSON.stringify(before)!==JSON.stringify(copied)) throw new Error(`Archive changed: ${src}`);
  for (const item of copied) fs.chmodSync(path.join(dest,item.path),0o444);
  return copied;
}
const projectFiles=freezeArchive(baselineSource,baseline),candidateFiles=freezeArchive(candidateSource,candidate);
const expected=JSON.parse(fs.readFileSync(path.join(root,'proposal/evidence/2026-12-30-goal/evolution/baseline-manifest.json'),'utf8')).files;
if (JSON.stringify(expected)!==JSON.stringify(projectFiles)) throw new Error('Q3 recorded V1 baseline does not match');
const manifest={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').trim(),files,drift,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  snapshotHashDefinition:'SHA-256 of sorted UTF-8 path + NUL + lowercase SHA-256 + newline',
  projectFiles,candidateFiles,dependencies:'not included; versions/installation must be recorded separately'};
fs.writeFileSync(path.join(evidence,'freeze-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({head:manifest.head,snapshotHash:manifest.snapshotHash,sourceFiles:files.length,projectFiles:projectFiles.length,candidateFiles:candidateFiles.length,drift}));
