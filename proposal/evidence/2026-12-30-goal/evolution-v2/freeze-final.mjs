// Freeze the current public source tree. Never open private configuration,
// user data, installed dependencies, or another task's temporary products.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const root='E:/AISEP_New',work=`${root}/tmp/goal-20261230/evolution-v2`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v2`;
const target=`${work}/snapshot-final`;
if(fs.existsSync(target)) throw Error('Final snapshot already exists');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});
const hash=b=>createHash('sha256').update(b).digest('hex');
const blocked=p=>/(?:^|[\\/])(?:\.env(?:\.|$)|node_modules|dist|coverage|\.vite|\.cache|tmp|data|private|credentials|secrets?|runtime-policy)(?:[\\/.]|$)/i.test(p)
  || /\.(?:pem|key|pfx|p12)$/i.test(p);
const paths=git('ls-files','-z','--cached','--others','--exclude-standard','--','code')
  .split('\0').filter(Boolean).filter(p=>!blocked(p)).sort();
const files=[];
for(const rel of paths) {
  const source=path.join(root,rel);
  if(!fs.existsSync(source)) continue;
  if(!fs.lstatSync(source).isFile()) throw Error(`Unexpected source item: ${rel}`);
  const bytes=fs.readFileSync(source),dest=path.join(target,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.writeFileSync(dest,bytes);
  files.push({path:rel,sha256:hash(bytes),bytes:bytes.length});
}
const drift=files.filter(item=>!fs.existsSync(path.join(root,item.path)) || hash(fs.readFileSync(path.join(root,item.path)))!==item.sha256)
  .map(item=>item.path);
const manifest={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').trim(),files,drift,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  snapshotHashDefinition:'SHA-256 of sorted UTF-8 path + NUL + lowercase SHA-256 + newline',
  dependencies:'not included; tests use workspace-installed packages via an explicitly created junction'};
fs.writeFileSync(`${evidence}/final-manifest.json`,JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({head:manifest.head,snapshotHash:manifest.snapshotHash,files:files.length,drift}));
if(drift.length) process.exitCode=1;
