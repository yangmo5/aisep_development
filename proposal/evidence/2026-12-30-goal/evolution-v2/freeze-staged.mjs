// Freeze the second, staged-verification fix without altering the earlier snapshot.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root='E:/AISEP_New',work=`${root}/tmp/goal-20261230/evolution-v2`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v2`;
const base=JSON.parse(fs.readFileSync(`${evidence}/freeze-manifest.json`,'utf8'));
const from=`${work}/snapshot`,to=`${work}/snapshot-staged`;
const hash=b=>createHash('sha256').update(b).digest('hex');
if(fs.existsSync(to)) throw Error('Staged snapshot already exists');
if(base.files.some(f=>hash(fs.readFileSync(path.join(from,f.path)))!==f.sha256)) throw Error('Frozen source drift');
fs.cpSync(from,to,{recursive:true});
const changed=['code/kernel/gen/expectation.mjs'];
for(const rel of changed) fs.copyFileSync(path.join(root,rel),path.join(to,rel));
const files=base.files.map(f=>({...f,sha256:hash(fs.readFileSync(path.join(to,f.path))),bytes:fs.statSync(path.join(to,f.path)).size}));
const manifest={createdAt:new Date().toISOString(),head:base.head,basedOn:base.snapshotHash,changed,files,
  snapshotHash:hash(files.map(f=>`${f.path}\0${f.sha256}\n`).join('')),snapshotHashDefinition:base.snapshotHashDefinition};
fs.writeFileSync(`${evidence}/staged-manifest.json`,JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({head:manifest.head,snapshotHash:manifest.snapshotHash,changed,
  fixedHash:files.find(f=>f.path===changed[0]).sha256}));
