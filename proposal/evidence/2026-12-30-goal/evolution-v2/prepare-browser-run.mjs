// Freeze public workspace code and copy the synthetic V1 baseline. Never read
// or copy private configuration, production data, caches or secret material.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const root='E:/AISEP_New', work=`${root}/tmp/goal-20261230/evolution-v2`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v2`;
const snapshot=`${work}/snapshot-browser`, project='p_20261229_77bed7';
const baseline=`${work}/baseline/projects/${project}`;
const live=`${work}/browser-studio/projects/${project}`;
if (fs.existsSync(snapshot)||fs.existsSync(live)) throw Error('Browser snapshot or project already exists');
const hash=value=>createHash('sha256').update(value).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});
const blocked=p=>/(?:^|[\\/])(?:\.env(?:\.|$)|node_modules|dist|coverage|\.vite|\.cache|tmp|data|private|credentials|secrets?|runtime-policy)(?:[\\/.]|$)/i.test(p)
  || /\.(?:pem|key|pfx|p12)$/i.test(p);
const paths=git('ls-files','-z','--cached','--others','--exclude-standard','--','code').split('\0')
  .filter(Boolean).filter(p=>!blocked(p)).sort();
const files=[];
for (const rel of paths) {
  const src=path.join(root,rel);
  if (!fs.existsSync(src)) continue;
  if (!fs.lstatSync(src).isFile()) throw Error(`Unexpected source item: ${rel}`);
  const bytes=fs.readFileSync(src), dest=path.join(snapshot,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.writeFileSync(dest,bytes);
  files.push({path:rel,sha256:hash(bytes),bytes:bytes.length});
}
const drift=files.filter(item=>!fs.existsSync(path.join(root,item.path)) || hash(fs.readFileSync(path.join(root,item.path)))!==item.sha256)
  .map(item=>item.path);
const manifest={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').trim(),files,drift,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  snapshotHashDefinition:'SHA-256 of sorted UTF-8 path + NUL + lowercase file SHA-256 + newline',
  dependencies:'copied from Q3 isolated snapshot; caches and private files excluded'};
fs.writeFileSync(`${evidence}/browser-manifest.json`,JSON.stringify(manifest,null,2)+'\n');
if(drift.length) throw Error(`Workspace changed during snapshot: ${drift.join(', ')}`);

// Copy the already installed isolated dependencies so Vite cannot write a
// cache into shared workspace node_modules. Their source is Q3, not user data.
for (const rel of ['code/node_modules','code/studio-prototype/node_modules']) {
  const from=`${root}/tmp/goal-20261230/evolution/snapshot-v2/${rel}`;
  fs.cpSync(from,path.join(snapshot,rel),{recursive:true,filter:p=>{
    const sub=path.relative(from,p);
    return !sub || !/(?:^|[\\/])(?:\.env(?:\.|$)|\.vite|\.cache|\.tmp|coverage|private|credentials|secrets?)(?:[\\/.]|$)/i.test(sub)
      && !/\.(?:pem|key|pfx|p12)$/i.test(sub);
  }});
}
function filesOf(dir,base=dir) {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const full=path.join(dir,entry.name),rel=path.relative(base,full).replaceAll('\\','/');
    if (entry.isSymbolicLink()) throw Error(`Unexpected project link: ${rel}`);
    if (entry.isDirectory()) return filesOf(full,base);
    if (!entry.isFile() || blocked(rel) || /(?:-wal|-shm|-journal)$/i.test(rel)) throw Error(`Unexpected project file: ${rel}`);
    return [{path:rel,sha256:hash(fs.readFileSync(full))}];
  }).sort((a,b)=>a.path.localeCompare(b.path));
}
const before=filesOf(baseline);
fs.mkdirSync(path.dirname(live),{recursive:true}); fs.cpSync(baseline,live,{recursive:true});
const after=filesOf(baseline), copied=filesOf(live);
if (JSON.stringify(before)!==JSON.stringify(after)||JSON.stringify(before)!==JSON.stringify(copied))
  throw Error('Synthetic baseline changed during copy');
for (const item of copied) fs.chmodSync(path.join(live,item.path),0o666);
for (const sub of ['browser-tmp','browser-cache','browser-profile']) fs.mkdirSync(`${work}/${sub}`,{recursive:true});
fs.writeFileSync(`${evidence}/browser-baseline-manifest.json`,JSON.stringify({createdAt:new Date().toISOString(),
  source:'Q4 read-only copy of the synthetic qa-round2 V1 project',project,files:before},null,2)+'\n');
console.log(JSON.stringify({head:manifest.head,snapshotHash:manifest.snapshotHash,files:files.length,projectFiles:before.length,drift}));
