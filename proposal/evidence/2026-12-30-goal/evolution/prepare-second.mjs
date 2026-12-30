// Freeze the first source snapshot plus the focused follow-up fixes; retain V1 data.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const root=path.resolve('E:/AISEP_New'),work=path.join(root,'tmp/goal-20261230/evolution');
const evidence=path.join(root,'proposal/evidence/2026-12-30-goal/evolution');
const original=path.join(work,'snapshot'),next=path.join(work,'snapshot-v2');
const source=path.join(work,'baseline/projects/p_20261229_77bed7');
const live=path.join(work,'studio-v2/projects/p_20261229_77bed7');
if (fs.existsSync(next)||fs.existsSync(live)) throw Error('Second snapshot already exists');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifest=JSON.parse(fs.readFileSync(path.join(evidence,'snapshot-manifest.json'),'utf8'));
const changed=['code/kernel/dsl/modular-compiler.mjs','code/kernel/gen/expectation.mjs',
  'code/server/core/kernel-preservation.mjs'];
const priorDrift=manifest.files.filter(item=>hash(fs.readFileSync(path.join(original,item.path)))!==item.sha256).map(item=>item.path);
if(priorDrift.length) throw Error(`First snapshot changed: ${priorDrift.join(',')}`);
fs.cpSync(original,next,{recursive:true});
for(const rel of changed) fs.copyFileSync(path.join(root,rel),path.join(next,rel));
const files=manifest.files.map(item=>({...item,sha256:hash(fs.readFileSync(path.join(next,item.path))),
  bytes:fs.statSync(path.join(next,item.path)).size}));
const version={createdAt:new Date().toISOString(),head:manifest.head,basedOn:manifest.snapshotHash,changed,files,
  snapshotHash:hash(files.map(item=>`${item.path}\0${item.sha256}\n`).join('')),
  snapshotHashDefinition:manifest.snapshotHashDefinition,dependencySource:manifest.dependencySource};
fs.writeFileSync(path.join(evidence,'snapshot-manifest-v2.json'),JSON.stringify(version,null,2)+'\n');
fs.mkdirSync(path.dirname(live),{recursive:true});fs.cpSync(source,live,{recursive:true});
function filesOf(dir,base=dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
  const p=path.join(dir,e.name);return e.isDirectory()?filesOf(p,base):[{path:path.relative(base,p).replaceAll('\\','/'),sha256:hash(fs.readFileSync(p))}];
}).sort((a,b)=>a.path.localeCompare(b.path));}
const baseline=filesOf(source),copy=filesOf(live);
if(JSON.stringify(baseline)!==JSON.stringify(copy)) throw Error('Second baseline copy differs');
for(const item of copy) fs.chmodSync(path.join(live,item.path),0o666);
console.log(JSON.stringify({head:version.head,snapshotHash:version.snapshotHash,changed,projectFiles:copy.length}));
