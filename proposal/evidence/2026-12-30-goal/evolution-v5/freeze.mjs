// Freeze public code and only the named synthetic Q6 artifacts.
// Private configuration, data, dependencies and temporary products are excluded.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const root='E:/AISEP_New',work=`${root}/tmp/goal-20261230/evolution-v5`;
const run=process.argv[2] ?? '01';
if (!/^\d\d$/u.test(run)) throw Error('Invalid freeze number');
const snapshot=`${work}/snapshot-${run}`,archive=`${work}/archive-${run}`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v5`;
if (fs.existsSync(snapshot) || fs.existsSync(archive)) throw Error('Freeze already exists');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});
const blocked=p=>/(?:^|[\\/])(?:\.env(?:\.|$)|node_modules|dist|coverage|\.vite|\.cache|tmp|data|private|credentials|secrets?|runtime-policy)(?:[\\/.]|$)/i.test(p)
  || /\.(?:pem|key|pfx|p12)$/i.test(p);
const names=git('ls-files','-z','--cached','--others','--exclude-standard','--','code')
  .split('\0').filter(Boolean).filter(item=>!blocked(item)).sort();
const files=[];
for (const rel of names) {
  const src=path.join(root,rel); if (!fs.existsSync(src)) continue;
  if (!fs.lstatSync(src).isFile()) throw Error(`Unexpected source item: ${rel}`);
  const bytes=fs.readFileSync(src),dest=path.join(snapshot,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.writeFileSync(dest,bytes);
  files.push({path:rel,sha256:hash(bytes),bytes:bytes.length});
}
const drift=files.filter(item=>!fs.existsSync(path.join(root,item.path)) || hash(fs.readFileSync(path.join(root,item.path)))!==item.sha256)
  .map(item=>item.path);
const originals={baseline:`${root}/tmp/goal-20261230/evolution-v4/archive/working.sqlite`,
  candidate:`${root}/tmp/goal-20261230/evolution-v4/archive/candidate.json`,
  sources:`${root}/tmp/goal-20261230/evolution-v4/archive/sources.json`};
fs.mkdirSync(archive,{recursive:true}); const artifacts={};
for (const [name,src] of Object.entries(originals)) {
  const bytes=fs.readFileSync(src), dest=path.join(archive,name==='baseline'?'working.sqlite':`${name}.json`);
  fs.writeFileSync(dest,bytes);
  if (hash(fs.readFileSync(src))!==hash(bytes) || hash(fs.readFileSync(dest))!==hash(bytes)) throw Error(`Artifact drift: ${name}`);
  artifacts[name]={sha256:hash(bytes),bytes:bytes.length};
}
const manifest={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').trim(),files,drift,artifacts,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  definition:'SHA-256 of sorted UTF-8 path + NUL + lowercase SHA-256 + newline',
  exclusion:'private configuration, code/data, temporary products, dependency directories and secret material'};
fs.writeFileSync(`${evidence}/freeze-manifest-${run}.json`,JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({head:manifest.head,snapshotHash:manifest.snapshotHash,sourceFiles:files.length,artifacts,drift}));
if (drift.length) throw Error('Workspace changed during freeze');
