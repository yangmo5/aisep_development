// Freeze public source and three named, synthetic Q5 artifacts only.
// Never read or copy private configuration, dependencies, or code/data.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const root='E:/AISEP_New';
const work=`${root}/tmp/goal-20261230/evolution-v4`;
const snapshot=`${work}/snapshot-01`;
const archive=`${work}/archive`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v4`;
if (fs.existsSync(snapshot) || fs.existsSync(archive)) throw Error('Q6 freeze already exists');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});
const blocked=p=>/(?:^|[\\/])(?:\.env(?:\.|$)|node_modules|dist|coverage|\.vite|\.cache|tmp|data|private|credentials|secrets?|runtime-policy)(?:[\\/.]|$)/i.test(p)
  || /\.(?:pem|key|pfx|p12)$/i.test(p);
const files=[];
const names=git('ls-files','-z','--cached','--others','--exclude-standard','--','code')
  .split('\0').filter(Boolean).filter(item=>!blocked(item)).sort();
for (const rel of names) {
  const src=path.join(root,rel);
  if (!fs.existsSync(src)) continue;
  if (!fs.lstatSync(src).isFile()) throw Error(`Unexpected source item: ${rel}`);
  const bytes=fs.readFileSync(src),dest=path.join(snapshot,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.writeFileSync(dest,bytes);
  files.push({path:rel,sha256:hash(bytes),bytes:bytes.length});
}
const drift=files.filter(item=>!fs.existsSync(path.join(root,item.path)) || hash(fs.readFileSync(path.join(root,item.path)))!==item.sha256)
  .map(item=>item.path);
const originals={
  baseline:`${root}/tmp/goal-20261230/evolution-v3/archive/baseline/kernel/working.sqlite`,
  candidate:`${root}/tmp/goal-20261230/evolution-v3/live-independent-01/result.json`,
  sources:`${root}/tmp/goal-20261230/evolution-v3/archive/candidate/expectation-input.json`,
};
fs.mkdirSync(archive,{recursive:true});
const artifacts={};
for(const [name,src] of Object.entries(originals)) {
  const dest=path.join(archive,name==='baseline'?'working.sqlite':`${name}.json`);
  const original=fs.readFileSync(src); fs.writeFileSync(dest,original);
  if(hash(fs.readFileSync(src))!==hash(original) || hash(fs.readFileSync(dest))!==hash(original)) throw Error(`Artifact drift: ${name}`);
  artifacts[name]={sha256:hash(original),bytes:original.length};
}
const manifest={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').trim(),files,drift,artifacts,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  definition:'SHA-256 of sorted UTF-8 path + NUL + lowercase SHA-256 + newline',
  exclusion:'private configuration, code/data, temporary products, dependency directories and secret material'};
fs.writeFileSync(`${evidence}/freeze-manifest.json`,JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({head:manifest.head,snapshotHash:manifest.snapshotHash,sourceFiles:files.length,artifacts,drift}));
if(drift.length) throw Error('Workspace changed during freeze');
