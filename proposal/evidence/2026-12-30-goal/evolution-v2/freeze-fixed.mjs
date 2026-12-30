// Derive the test snapshot from the frozen Q4 source plus the explicitly owned fix.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root='E:/AISEP_New',work=`${root}/tmp/goal-20261230/evolution-v2`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v2`;
const baseline=JSON.parse(fs.readFileSync(`${evidence}/freeze-manifest.json`,'utf8'));
const before=`${work}/snapshot`,after=`${work}/snapshot-fixed`;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
if(fs.existsSync(after)) throw Error('Fixed snapshot already exists');
const drift=baseline.files.filter(f=>hash(fs.readFileSync(path.join(before,f.path)))!==f.sha256).map(f=>f.path);
if(drift.length) throw Error(`Frozen snapshot drift: ${drift.join(', ')}`);
fs.cpSync(before,after,{recursive:true});
const changed=['code/kernel/gen/expectation.mjs'];
for(const rel of changed) fs.copyFileSync(path.join(root,rel),path.join(after,rel));
const files=baseline.files.map(f=>({...f,sha256:hash(fs.readFileSync(path.join(after,f.path))),bytes:fs.statSync(path.join(after,f.path)).size}));
const manifest={createdAt:new Date().toISOString(),head:baseline.head,basedOn:baseline.snapshotHash,changed,files,
  snapshotHash:hash(files.map(f=>`${f.path}\0${f.sha256}\n`).join('')),snapshotHashDefinition:baseline.snapshotHashDefinition};
fs.writeFileSync(`${evidence}/fixed-manifest.json`,JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({head:manifest.head,basedOn:manifest.basedOn,snapshotHash:manifest.snapshotHash,changed,
  fixedHash:files.find(f=>f.path===changed[0]).sha256}));
