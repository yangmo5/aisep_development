// Freeze only public workspace code and previously recorded synthetic artifacts.
// Never open, copy, or print private configuration, real projects, or secrets.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const root='E:/AISEP_New';
const work=`${root}/tmp/goal-20261230/evolution-v3`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v3`;
const snapshot=`${work}/snapshot-01`;
const archive=`${work}/archive`;
const project='p_20261229_77bed7';
const q4=`${root}/tmp/goal-20261230/evolution-v2`;
const candidates=`${q4}/browser-studio/projects/${project}/kernel`;
const candidate='10217fd1-f1cd-4607-8d94-752d8ad40a86';
const request='411893cd-8c8a-4292-93a8-248c94a4252f';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});
const blocked=p=>/(?:^|[\\/])(?:\.env(?:\.|$)|node_modules|dist|coverage|\.vite|\.cache|tmp|data|private|credentials|secrets?|runtime-policy)(?:[\\/.]|$)/i.test(p)
  || /\.(?:pem|key|pfx|p12)$/i.test(p);
if (fs.existsSync(snapshot)||fs.existsSync(archive)) throw Error('Q5 freeze already exists');
const files=[];
for (const rel of git('ls-files','-z','--cached','--others','--exclude-standard','--','code').split('\0').filter(Boolean).filter(p=>!blocked(p)).sort()) {
  const src=path.join(root,rel);
  if (!fs.existsSync(src)) continue;
  if (!fs.lstatSync(src).isFile()) throw Error(`Unexpected source item: ${rel}`);
  const bytes=fs.readFileSync(src), dest=path.join(snapshot,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.writeFileSync(dest,bytes);
  files.push({path:rel,sha256:hash(bytes),bytes:bytes.length});
}
const drift=files.filter(item=>!fs.existsSync(path.join(root,item.path)) || hash(fs.readFileSync(path.join(root,item.path)))!==item.sha256).map(item=>item.path);
function inventory(dir,base=dir) {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>{
    const full=path.join(dir,item.name), rel=path.relative(base,full).replaceAll('\\','/');
    if(item.isSymbolicLink()) throw Error(`Unexpected archive link: ${rel}`);
    if(item.isDirectory()) return inventory(full,base);
    if(!item.isFile() || blocked(rel) || /(?:-wal|-shm|-journal)$/i.test(rel)) throw Error(`Unexpected archive item: ${rel}`);
    return [{path:rel,sha256:hash(fs.readFileSync(full))}];
  }).sort((a,b)=>a.path.localeCompare(b.path));
}
function copyArchive(src,dest) {
  const before=inventory(src);
  fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.cpSync(src,dest,{recursive:true});
  const after=inventory(src), copied=inventory(dest);
  if(JSON.stringify(before)!==JSON.stringify(after)||JSON.stringify(before)!==JSON.stringify(copied)) throw Error(`Archive drift: ${src}`);
  return before;
}
const archives={
  baseline:copyArchive(`${q4}/baseline/projects/${project}`,`${archive}/baseline`),
  candidate:copyArchive(`${candidates}/${candidate}`,`${archive}/candidate`),
  request:copyArchive(`${candidates}/${request}`,`${archive}/request`),
};
const manifest={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').trim(),files,drift,archives,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  definition:'SHA-256 of sorted UTF-8 path + NUL + lowercase SHA-256 + newline',
  exclusion:'private configuration, code/data, temporary products, dependency directories and secret material',
  origin:'Q4 read-only synthetic V1 baseline, actual candidate and recorded request'};
fs.writeFileSync(`${evidence}/freeze-manifest.json`,JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({head:manifest.head,snapshotHash:manifest.snapshotHash,sourceFiles:files.length,
  baselineFiles:archives.baseline.length,candidateFiles:archives.candidate.length,requestFiles:archives.request.length,drift}));
if(drift.length) throw Error('Workspace changed during freeze; snapshot must not be presented as current');
