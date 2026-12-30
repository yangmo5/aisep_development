// Snapshot the current source and the synthetic V1 project. No private config is read.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root=path.resolve('E:/AISEP_New');
const work=path.join(root,'tmp/goal-20261230/evolution');
const evidence=path.join(root,'proposal/evidence/2026-12-30-goal/evolution');
const snapshot=path.join(work,'snapshot');
const sourceProject=path.join(root,'tmp/goal-20261230/qa-round2/studio/projects/p_20261229_77bed7');
const baselineProject=path.join(work,'baseline/projects/p_20261229_77bed7');
const liveProject=path.join(work,'studio/projects/p_20261229_77bed7');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:30*1024*1024});
const blocked = name => /(?:^|[\\/])(?:\.env(?:\.|$)|node_modules|dist|coverage|\.vite|\.cache|tmp|data|private|credentials|secrets?|runtime-policy)(?:[\\/.]|$)/i.test(name)
  || /\.(?:pem|key|pfx|p12)$/i.test(name);
if ([snapshot,baselineProject,liveProject].some(p=>fs.existsSync(p))) throw Error('Snapshot or baseline already exists');
const paths=git('ls-files','-z','--cached','--others','--exclude-standard','--','code').split('\0')
  .filter(Boolean).filter(p=>!blocked(p)).sort();
const files=[],missing=[],unusual=[];
for (const rel of paths) {
  const src=path.join(root,rel),dest=path.join(snapshot,rel);
  if (!fs.existsSync(src)) {missing.push(rel);continue;}
  if (!fs.lstatSync(src).isFile()) {unusual.push(rel);continue;}
  const bytes=fs.readFileSync(src);
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes);
  files.push({path:rel,sha256:hash(bytes),bytes:bytes.length});
}
const drift=files.filter(item=>!fs.existsSync(path.join(root,item.path)) || hash(fs.readFileSync(path.join(root,item.path)))!==item.sha256).map(item=>item.path);
const manifest={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').trim(),files,missing,unusual,drift,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  snapshotHashDefinition:'SHA-256 of sorted UTF-8 path + NUL + lowercase file SHA-256 + newline',
  dependencySource:'Current installed workspace node_modules, copied separately without caches or private configuration.'};
fs.writeFileSync(path.join(evidence,'snapshot-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
if (drift.length || unusual.length) throw Error(`Source changed during snapshot: ${drift.length}; unusual files: ${unusual.length}`);
for (const rel of ['code/node_modules','code/studio-prototype/node_modules']) {
  const from=path.join(root,rel);
  fs.cpSync(from,path.join(snapshot,rel),{recursive:true,filter:p=>{
    const sub=path.relative(from,p);
    return !sub || !/(?:^|[\\/])(?:\.env(?:\.|$)|\.vite|\.cache|\.tmp|coverage|private|credentials|secrets?)(?:[\\/.]|$)/i.test(sub)
      && !/\.(?:pem|key|pfx|p12)$/i.test(sub);
  }});
}
function list(dir,base=dir) {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const full=path.join(dir,entry.name),rel=path.relative(base,full).replaceAll('\\','/');
    if (entry.isSymbolicLink()) throw Error(`Unexpected link in synthetic project: ${rel}`);
    if (entry.isDirectory()) return list(full,base);
    if (!entry.isFile() || blocked(rel) || /(?:-wal|-shm|-journal)$/i.test(rel)) throw Error(`Unexpected project file: ${rel}`);
    return [{path:rel,sha256:hash(fs.readFileSync(full))}];
  }).sort((a,b)=>a.path.localeCompare(b.path));
}
const before=list(sourceProject);
fs.mkdirSync(path.dirname(baselineProject),{recursive:true});
fs.cpSync(sourceProject,baselineProject,{recursive:true});
const after=list(sourceProject),copy=list(baselineProject);
if (JSON.stringify(before)!==JSON.stringify(after) || JSON.stringify(before)!==JSON.stringify(copy)) throw Error('Synthetic project changed during copy');
fs.mkdirSync(path.dirname(liveProject),{recursive:true});
fs.cpSync(baselineProject,liveProject,{recursive:true});
for (const {path:rel} of copy) fs.chmodSync(path.join(baselineProject,rel),0o444);
for (const {path:rel} of copy) fs.chmodSync(path.join(liveProject,rel),0o666);
for (const dir of ['tmp','browser-cache','chrome-profile']) fs.mkdirSync(path.join(work,dir),{recursive:true});
fs.writeFileSync(path.join(evidence,'baseline-manifest.json'),JSON.stringify({createdAt:new Date().toISOString(),
  source:'qa-round2 synthetic project',baseline:'tmp/goal-20261230/evolution/baseline',
  live:'tmp/goal-20261230/evolution/studio',files:before},null,2)+'\n');
console.log(JSON.stringify({head:manifest.head,snapshotHash:manifest.snapshotHash,files:files.length,missing,drift,projectFiles:before.length}));
