// Read-only consistency check. No browser, model, Studio settings or project data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
const bytes=file=>readFileSync(path.resolve(import.meta.dirname,file));
const read=file=>JSON.parse(bytes(file));
const hash=data=>createHash('sha256').update(data).digest('hex');
const digest=file=>hash(bytes(file));
const before=read('before/report.json'),after=read('after/report.json');
const final=read('final/report.json');
const synthetic=read('synthetic/receipt.json'),truncated=read('truncated/receipt.json');
const archive='../../2026-12-15-model-length/';
const agent='../../../../code/agent-v1/';
const scripts={hostHash:digest(agent+'ui/studio/prototype-view-host.js'),
  workflowHash:digest(agent+'server/requirements/space/agents/workflow/view-fragment.mjs')};
const intermediate=read('../state-first2.json').changed;
const archived={hostHash:intermediate['code/agent-v1/ui/studio/prototype-view-host.js'],
  workflowHash:intermediate['code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs']};
for(const report of [before,after,synthetic,truncated,final]) {
  const folder=report===before?'before':report===final?'final':'after';
  assert.equal(report.modelCalls,0);assert.equal(report.builds,0);assert.equal(report.humanApprovals,0);
  assert.equal(report.hearing,'untested');
  if(report.items){
    assert.equal(report.scriptHash,digest('replay.mjs'));
    assert.equal(report.fixtureHash,digest(archive+'fixture.mjs'));
    assert.equal(report.transportRequests,0);
    assert.equal(report.items.length,3);
    for(const item of report.items){
      const file=archive+item.archive+'/';
      const generation=read(file+'generation.json');
      assert.equal(item.contentHash,digest(file+'response.txt'));assert.equal(item.contentHash,generation.contentHash);
      assert.equal(item.bodyHash,digest(file+'request.json'));assert.equal(item.bodyHash,generation.bodyHash);
      assert.equal(item.previousHostHash,before.hostHash);assert.equal(item.previousWorkflowHash,before.workflowHash);
      assert.equal(item.previousHostHash,generation.hostHash);assert.equal(item.previousWorkflowHash,generation.workflowHash);
      assert.equal(item.promptHash,hash(JSON.stringify(read(folder+'/prompt-preview.json'))));
      if(item.validation.ok)assert.equal(item.validation.sourceHash,item.contentHash);
      for(const run of item.runs){
        assert.deepEqual(run.errors,[]);assert.deepEqual(run.externalRequests,[]);
        assert.ok(run.draftRetained);
        for(const image of [run.initialImage,run.endedImage,run.fallback].filter(Boolean)){
          const png=bytes(folder+'/'+image);
          assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[run.width,run.height]);
        }
      }
    }
  }else{
    assert.equal(report.scriptHash,digest(agent+'scripts/check-prototype-view-host.mjs'));
    assert.deepEqual(report.externalRequests,[]);assert.deepEqual(report.pageErrors,[]);
  }
  if(report!==before)for(const [name,sha] of Object.entries(report===final?scripts:archived))assert.equal(report[name],sha,name);
}
assert.ok(before.items[0].runs.every(r=>r.initial.scrollHeight===316));
assert.ok(before.items[1].runs.every(r=>r.mount.error.code==='runtime'&&r.nativeWorking&&!r.effects.writes.length&&!r.effects.plays.length));
assert.equal(before.items[2].validation.error.code,'js');
for(const group of [after,final])for(const item of group.items.slice(0,2)){
  assert.deepEqual(item.runs.map(r=>[r.width,r.height]),[[1440,900],[1280,800]]);
  assert.equal(item.validation.declarationHash,item.previousValidation.declarationHash);
  for(const r of item.runs){
    assert.equal(r.sandbox,'allow-scripts');assert.ok(r.interactionPassed&&r.fits&&r.reloaded);
    assert.deepEqual(r.positions.map(p=>p.center),[0.25,0.625]);assert.equal(r.moved.center,0.4375);
    assert.equal(r.mouse.sourceHash,group.media.a);assert.equal(r.keyboard.sourceHash,group.media.b);
    assert.ok(r.mouse.playing&&r.mouse.time>0.61&&r.keyboard.playing&&r.keyboard.time>1.32);
    assert.ok(r.end.ended&&!r.end.playing&&r.end.time===2);
    assert.ok(r.feedback.unchanged&&r.feedback.stillSaysPlaying);
    assert.equal(r.feedback.objectText,item.id==='semantics-s2');
    assert.deepEqual(r.cleanup,{live:false,active:0,revoked:2,cleared:true,writes:[]});
    assert.equal(r.empty.buttons,0);
  }
}
assert.ok(final.localTopCompatible);assert.equal(final.items[2].runs[0].positionOK,false);
assert.ok(after.localTopCompatible);assert.equal(after.items[2].runs[0].positionOK,false);
assert.ok(synthetic.ok&&synthetic.runs.every(r=>r.nativeSurvived&&r.workerClosed&&r.feedback.declined==='未记下，请重试'));
const old='../../2026-12-15-effects/fragments/flash-high/';
assert.equal(truncated.archive.bodyHash,digest(old+'request.json'));
assert.equal(truncated.archive.contentHash,digest(old+'response.txt'));
assert.ok(!truncated.ok&&truncated.fallbackOk&&truncated.archive.finishReason==='length');
assert.ok(truncated.runs.every(r=>r.draftRetained&&r.nativeSurvived&&r.effects.queries===0&&!r.effects.writes.length&&!r.effects.plays.length));
console.log('Verified 3 unchanged replies, 4 + 4 s1/s2 desktop interactions on recorded and final validators, feedback limitations, synthetic checks and truncated fallback.');
