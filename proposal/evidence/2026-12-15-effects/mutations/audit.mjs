// Read-only. Rejudge captured observations and verify referenced files without launching Studio or a browser.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {assess,parseCsv} from './assertions.mjs';
import {predicted} from './faults.mjs';
const name=process.argv[2]||'pass-01';assert.match(name,/^[a-z0-9][a-z0-9-]*$/);
const folder=path.join(import.meta.dirname,name);
const read=(...p)=>fs.readFileSync(path.join(folder,...p));
const hash=b=>createHash('sha256').update(b).digest('hex');
const report=JSON.parse(read('results.json'));
assert.deepEqual(report.predicted,predicted);assert.equal(report.modelAttempts,0);
for(const [f,h] of Object.entries(report.fingerprints))assert.equal(hash(read('..',f)),h,f);
assert.deepEqual(report.pairs.map(p=>p.code).sort(),['B','D','M','Q']);
const summary={normal:0,detected:0,normalChecks:0,failedAsPlanned:0,screenshots:0,filesReceived:0,proof:[]};
for(const p of report.pairs){
  const {code,normal:a,mutant:b}=p;
  assert.equal(p.sourceBefore,p.sourceAfter);assert.equal(hash(read('..',p.origin)),p.originSha);
  for(const k of ['initial','final','actions','requests','detailResponses'])assert.deepEqual(a[k],b[k],`${code} ${k}`);
  assert.equal(new Set([...a.uiResponses,...b.uiResponses].map(r=>r.original)).size,1);
  for(const kind of ['normal','mutant']){
    const dir=code+'-'+kind,v=JSON.parse(read(dir,'observations.json'));
    assert.deepEqual(v,p[kind]);assert.equal(v.complete,true);assert.deepEqual(v.blocked,[]);assert.deepEqual(v.errors,[]);
    assert.equal(v.newBuilds,0);assert.equal(v.initial.working,v.final.working);
    assert.ok(v.uiResponses.length>=2&&v.uiResponses.every(r=>r.path.endsWith('/'+p.fault.filename)&&(r.delivered!==r.original)===(kind==='mutant')));
    const judged=assess(code,v.observation);assert.deepEqual(judged,v.verdict);
    assert.deepEqual(judged.failed,kind==='normal'?[]:predicted[code]);
    if(kind==='normal'){summary.normal++;summary.normalChecks+=judged.checks.length;}
    else{summary.detected++;summary.failedAsPlanned+=judged.failed.length;}
    for(const shot of v.screens){
      const png=read(dir,shot);assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
      assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[report.viewport.width,report.viewport.height]);summary.screenshots++;
    }
    if(code==='Q'){
      const downloads=v.observation.downloads;assert.ok(v.observation.observedAfterClickMs>=4000);
      assert.deepEqual(fs.readdirSync(path.join(folder,dir)).filter(f=>f.endsWith('.csv')),downloads.map(d=>d.file));
      for(const item of downloads){const data=read(dir,item.file);assert.equal(data.length,item.bytes);assert.equal(hash(data),item.sha256);
        assert.deepEqual(parseCsv(data),item.parsed);summary.filesReceived++;}
    }
  }
  if(code==='Q')summary.sameQScreenshot=hash(read('Q-normal','after-click.png'))===hash(read('Q-mutant','after-click.png'));
  if(code==='B')assert.ok([a,b].every(run=>run.observation.visits.every((x,i)=>x.url===x.networkUrl&&new URL(x.url).pathname===run.localHits[i].path)));
  if(code==='M'){
    const records=a.detailResponses.filter(d=>d.revision===a.final.revision&&d.key==='晚班');assert.ok(records.length>=2);
    for(const d of records)assert.deepEqual(d.rows.map(r=>[r.participant,r.status,r.waitOrder]),[['甲','withdrawn',0],['乙','enrolled',0],['丙','waitlisted',1]]);
    assert.ok(a.detailResponses.every(d=>d.rows.every(row=>row.classId===d.key)));
  }
  summary.proof.push({code,normalPassed:a.verdict.checks.length,detectedBy:b.verdict.checks.filter(c=>!c.pass),finalWorld:a.final.world});
}
assert.equal(report.detected,summary.detected);assert.equal(report.success,true);
console.log(JSON.stringify(summary,null,2));
