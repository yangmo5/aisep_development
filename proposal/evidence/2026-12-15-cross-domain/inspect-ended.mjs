// Independent local review of the two failed synthetic attempts. Only a receipt
// is appended. Never change run.json, the historical receipt, workspace or DB.
import {file,read,sha,put} from './shared.mjs';import fs from 'node:fs';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import path from 'node:path';import {setTimeout as delay} from 'node:timers/promises';
const jobs=fs.readFileSync(file('jobs.tsv'),'utf8').trim().split(/\r?\n/).map(l=>l.split('\t'));
const attempts=['build-price2','build-expense3'].map(n=>{
 const b=read(n+'.json');assert.equal(b.stats.failure,'DEEPSEEK_TERMINATION_UNCONFIRMED');assert.equal(b.status,'failed');assert.match(b.dataDir,/^cross-hand\d-R-[a-zA-Z]+$/);
 const owned=jobs.filter(([,,,cmd])=>cmd.includes(` ${n} --live`));assert.equal(owned.length,1);const [when,,id]=owned[0];
 const dir=file(`../../../code/data/${b.dataDir}/projects/${b.project}/runs/${b.runId}`),json=path.join(dir,'run.json');const r=read(json);assert.equal(r.terminationConfirmed,false);assert.equal(r.executor,'deepseek');assert.equal(r.id,b.runId);assert.equal(r.status,'failed');assert.ok(Date.parse(when)<Date.parse(r.startedAt));
 return {name:n,dir,json,projectId:b.project,runId:b.runId,runSha256:sha(fs.readFileSync(json)),parent:+id,from:Date.parse(when)-1000,until:b.started+b.elapsedMs+5000};
});
const evidence=[];
for(let i=0;i<2;i++){
 const script=`$ErrorActionPreference='Stop'; $items=@(Get-CimInstance -ClassName Win32_Process -Property Name,ProcessId,ParentProcessId,CreationDate | ForEach-Object { [pscustomobject]@{id=[int]$_.ProcessId; parent=[int]$_.ParentProcessId; at=$_.CreationDate.ToUniversalTime().ToString('o'); dsh=($_.Name -match 'deepseek|^dsh(\\.|$)')} }); ConvertTo-Json -InputObject $items -Compress`;
 const rows=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,encoding:'utf8',timeout:18000}));
 assert.ok(rows.some(r=>r.id===process.pid));assert.ok(rows.every(r=>Number.isFinite(Date.parse(r.at))));
 for(const a of attempts){const residual=rows.filter(r=>r.id===a.parent||r.parent===a.parent||r.dsh||(Date.parse(r.at)>=a.from&&Date.parse(r.at)<=a.until));assert.equal(residual.length,0);}
 evidence.push({observedAt:new Date().toISOString(),total:rows.length,inventoryHash:sha(JSON.stringify(rows)),remaining:0});if(!i)await delay(950);
}
for(const a of attempts){assert.equal(a.runSha256,sha(fs.readFileSync(a.json)));const {projectId,runId,runSha256,from,until,parent}=a;
 const proof={schema:'aisep-external-exit-inspection/1',projectId,runId,runSha256,observedAt:evidence.at(-1).observedAt,method:'windows-process-inventory',samples:evidence.length,remaining:0,inventorySha256:sha(JSON.stringify(evidence)),evidence,from,until,parent,originalTerminationConfirmed:false};
 put(a.name+'-exit.json',proof);put(path.join(a.dir,'external-exit-inspection.json'),proof);console.log(a.name,proof.remaining);}
