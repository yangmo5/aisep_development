// Offline verification of saved evidence. Does not launch Chrome, the service, or any trial commands.
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { root, readJson, bodies } from './trial-scope.mjs';
const base=join(root,'trials');
const runs=[];
const checked={rawScreens:0,links:0,documents:0,commands:0,blockedRuns:0,observedHostQueries:0,observedMemberReads:0};
for(const name of await readdir(base,{recursive:true})) {
  const path=join(base,name);
  if(name.endsWith('.md')&&!name.endsWith('original.md')) {
    const md=await readFile(path,'utf8');
    if(name.endsWith('acceptance.md') || name==='README.md') {
      assert.ok(md.includes('## 计划核对') && md.includes('## 已实际执行'),name);
      checked.documents++;
    }
    for(const [,href] of md.matchAll(/\]\(([^)]+)\)/g)) {
      assert.ok((await stat(resolve(dirname(path),href))).isFile(),name+' -> '+href);
      checked.links++;
    }
  }
  if (!name.endsWith('browser.json')) continue;
  const d=JSON.parse(await readFile(path,'utf8'));
  assert.equal(d.source,'isolated-studio-chrome');
  assert.equal(d.projectId, (await readJson('studio',d.caseId,'receipt.json')).projectId);
  assert.deepEqual(d.viewport,{width:1440,height:900});
  assert.equal(d.pageErrors,0);
  assert.ok(!d.scratchCleanup);
  for(const reason of Object.keys(d.blockedRequests)) assert.equal(reason,'project-read-blocked');
  if(d.outcome==='blocked') {
    assert.ok(d.stop);
    assert.ok((await stat(join(dirname(path),'acceptance.original.md'))).isFile());
    checked.blockedRuns++;
  }
  for(const file of d.captures){
    const png=await readFile(join(dirname(path),file));
    assert.equal(png.subarray(1,4).toString(),'PNG');
    assert.ok(png.readUInt32BE(16)>640 && png.readUInt32BE(20)===900);
    checked.rawScreens++;
  }
  for(const req of d.requests) {
    assert.ok(['caps','query','command'].includes(req.method));
    assert.ok(req.responseOrder>req.startOrder && req.http===200);
    if(req.method==='command') checked.commands++;
  }
  runs.push(d);
}
assert.equal(runs.length,8);assert.equal(checked.rawScreens,41);assert.equal(checked.blockedRuns,4);assert.equal(checked.commands,5);
const byId=id=>runs.find(d=>d.runId===id);
const frames=byId('live-1797963291206');
for(const [index,inputs] of [[1,[23,41,3]],[2,[100,25,2]]]) {
  const [widthCm,heightCm,frameCount]=inputs;
  const totalCm=2*(widthCm+heightCm)*frameCount;
  const totalMeters=(totalCm/100).toFixed(2);
  const a=frames.steps.find(x=>x.observation===(index===1?'first-success':'second-success')).actual;
  assert.equal(a.command.status,'ok'); assert.equal(a.command.recordId,index);
  assert.ok(a.reads[0].startOrder>a.command.responseOrder);
  assert.deepEqual(a.reads[0].observed[0].values,{_id:index,widthCm,heightCm,frameCount,totalCm,totalMeters});
  assert.ok(a.text.includes(`\n${totalMeters}\n米\n`));
}
const frame=byId('identities-1797964293002');
const invalid=frame.steps.find(x=>x.observation==='empty-count');
assert.equal(invalid.from,invalid.to);assert.deepEqual(invalid.start,{sent:0,blocked:0});assert.deepEqual(invalid.end,invalid.start);
assert.ok(invalid.message && invalid.focusReturned && invalid.preserved);
assert.equal(frame.requests.filter(req=>req.method==='command').length,0);
const frameResults=frame.steps.filter(x=>x.observation==='last-result');
assert.deepEqual(frameResults.map(x=>x.actor),['maker-1','maker-1','maker-2','maker-2','maker-1']);
for(const s of frameResults){
  assert.ok(s.meter && s.exactRead && s.exactDisplay);
  assert.deepEqual(s.shown,{widthCm:'100',heightCm:'25',frameCount:'2',totalCm:'500',totalMeters:'5.00'});
  assert.equal(s.reads[0].observed[0].id,2);assert.equal(s.actor,s.reads[0].actor);
}
const first=byId('live-1797963068126');
assert.deepEqual(first.steps.filter(x=>x.command).map(x=>x.command.status),['denied','ok']);
assert.equal(first.steps.at(-1).command.recordId,1);assert.equal(first.steps.at(-1).body,bodies[0]);
const advice=byId('identities-1797964293000');
const cmd=advice.steps.find(x=>x.observation==='command-reply').result;
assert.equal(cmd.actor,'member-2');assert.equal(cmd.status,'ok');assert.equal(cmd.recordId,2);
assert.equal(advice.requests.filter(x=>x.method==='command').length,1);
for(const d of [advice,frame]) {
  assert.ok(d.steps.every(s=>s.passed!==false));
  for(const s of d.steps.filter(x=>x.observation==='active-identity')) {
    assert.equal(s.actor,s.caps.actor); assert.ok(s.afterOrder<s.caps.startOrder);
    const recorded=d.requests.find(r=>r.startOrder===s.caps.startOrder);
    assert.equal(recorded.actor,s.actor); assert.equal(recorded.method,'caps');
    for(const item of d.steps.filter(x=>x.step===s.step).flatMap(x=>x.reads??[])) {
      assert.ok(item.startOrder>s.caps.responseOrder);assert.equal(item.actor,s.actor);
      assert.ok(d.requests.some(req=>req.method==='query' && req.actor===s.actor && req.operation===item.operation && req.startOrder===item.startOrder));
    }
  }
}
for(const s of advice.steps.filter(x=>x.observation==='host-read')) {
  const read=s.reads[0];
  assert.deepEqual(read.envelopeFields,['rows','status']);assert.equal(read.operation,'readFeedback');
  assert.ok(!s.addedIdentityClues && !s.submitVisible && s.matches && s.projected);
  const cnt=read.startOrder>cmd.responseOrder?2:1;
  assert.equal(read.rowCount,cnt);assert.equal(s.records.length,cnt);
  for(let i=0;i<cnt;i++) {
    const row=read.observed[i];
    assert.deepEqual(row.fields,['_id','body']); assert.equal(row.id,i+1); assert.equal(row.body,bodies[i]);
    assert.deepEqual(s.records[i],{id:i+1,body:bodies[i],bodyVisible:true,onlyBody:true,details:0});
  }
  checked.observedHostQueries++;
}
assert.equal(checked.observedHostQueries,7);
for(const id of ['member-1','member-2']) {
  checked.observedMemberReads+=advice.requests.filter(r=>r.actor===id && r.method==='query').length;
  const member=advice.steps.filter(s=>s.actor===id && s.observation==='member-surface');
  assert.equal(member.length,3);
  assert.ok(member.every(s=>s.samples.length===3 && s.samples.every(i=>!i.knownBodiesShown.some(Boolean) && i.blankDraft && i.visibleRecordCount===0 && !i.readHeading && i.noStorageClaim)));
}
assert.equal(checked.observedMemberReads,0);
const after=await readJson('trials','advice','storage-after-1797964324832.json');
assert.ok(after.records.every((r,i)=>r.creatorMatches && r.creatorStored && r.bodyMatches && r.syntheticActor===`member-${i+1}`));
const offline=await readJson('trials','advice','contract-only-1797964376741.json');
assert.equal(offline.http,false);assert.equal(offline.observations.length,12);
assert.ok(offline.observations.every(x=>x.actor.startsWith('host-')?x.status==='ok' && x.rows.every(r=>r.matches && r.fields.join(',')==='_id,body'):x.status==='denied' && x.code==='ROLE'));
assert.deepEqual((await readJson('studio','points','receipt.json')).requests.at(-1).failure,{code:'UI_INVALID',status:409});
assert.ok(!runs.some(d=>d.caseId==='points'));
console.log(JSON.stringify({offlineEvidenceVerification:'ok',runs:runs.length,...checked}));
