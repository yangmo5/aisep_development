// A new numbered freeze records the current shared public code without touching
// the prior synthetic project, archive, or any private configuration.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const root='E:/AISEP_New', tag=process.argv[2];
if(!/^snapshot-\d\d$/.test(tag ?? '')) throw Error('Pass a new numbered snapshot name');
const dest=`${root}/tmp/goal-20261230/evolution-v3/${tag}`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v3`;
if(fs.existsSync(dest)) throw Error('Snapshot already exists');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});
const blocked=p=>/(?:^|[\\/])(?:\.env(?:\.|$)|node_modules|dist|coverage|\.vite|\.cache|tmp|data|private|credentials|secrets?|runtime-policy)(?:[\\/.]|$)/i.test(p)
  || /\.(?:pem|key|pfx|p12)$/i.test(p);
const files=[];
for(const rel of git('ls-files','-z','--cached','--others','--exclude-standard','--','code').split('\0').filter(Boolean).filter(p=>!blocked(p)).sort()) {
  const src=path.join(root,rel);
  if(!fs.existsSync(src)) continue;
  if(!fs.lstatSync(src).isFile()) throw Error(`Unexpected source item: ${rel}`);
  const bytes=fs.readFileSync(src), out=path.join(dest,rel);
  fs.mkdirSync(path.dirname(out),{recursive:true}); fs.writeFileSync(out,bytes);
  files.push({path:rel,sha256:hash(bytes),bytes:bytes.length});
}
const drift=files.filter(item=>!fs.existsSync(path.join(root,item.path)) || hash(fs.readFileSync(path.join(root,item.path)))!==item.sha256).map(item=>item.path);
const manifest={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').trim(),files,drift,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  definition:'SHA-256 of sorted UTF-8 path + NUL + lowercase SHA-256 + newline'};
fs.writeFileSync(`${evidence}/${tag}-manifest.json`,JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({tag,head:manifest.head,snapshotHash:manifest.snapshotHash,sourceFiles:files.length,drift}));
if(drift.length) throw Error('Workspace changed during freeze; this snapshot is not a clean baseline');
