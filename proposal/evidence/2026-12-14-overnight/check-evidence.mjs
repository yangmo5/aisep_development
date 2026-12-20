// Offline evidence consistency check, no provider access or project writes.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const dir=import.meta.dirname,read=n=>JSON.parse(fs.readFileSync(path.join(dir,n+'.json'),'utf8').replace(/^\ufeff/,''));
const digest=b=>createHash('sha256').update(b).digest('hex');
const subjects=read('showcase'),check=read('showcase-check'),ui=read('ui-all'),usage=read('usage-summary');
const appRuns=['build-expense-clean','build-receiving','build-edited'];
const report={archiveChecksOnly:true,realConfirmations:0,liveSelected:[],studio:[],localHandoffs:[],published:[]};
assert.ok(check.ok&&check.views.length===24&&check.posts.every(p=>p.kind==='query'));
assert.equal(ui.length,13);assert.ok(ui.every(g=>g.status===0));
assert.equal(usage.total.reportedTokens,901075);assert.equal(usage.total.calls,68);
for(const s of subjects){
 const live=s.key==='proof'?'proof-first':s.run,meta=read(live),home=read(`home-${live}-browser`);
 assert.equal(meta.status,'prototype');assert.equal(meta.request,s.request);assert.equal(meta.engineeringRuns,0);
 assert.equal(meta.calls,1);assert.equal(meta.selection.reasoningEffort,'high');assert.ok(home.ok&&home.calls===1);
 if(s.run==='proof-replay')assert.equal(read(s.run).sourceHash,digest(JSON.parse(fs.readFileSync(path.join(dir,live+'-answers.jsonl'),'utf8').trim()).text));
 const prototype=read((s.key==='proof'?'proof-replay':s.key)+'-browser');
 assert.ok(prototype.ok&&prototype.calls===0);assert.equal(prototype.run,s.run);
 report.liveSelected.push({run:live,ms:meta.elapsedMs,tokens:meta.spent,archivedHomeReplay:home.ok});
 report.studio.push({run:s.run,initialSamples:s.samples,modelCallsDuringChecks:prototype.calls,checks:prototype.checks});
 if(!s.samples)continue;
 const review=read(`handoff-${s.run}-browser`),release=read('handoff-release-'+s.run),scaffold=read('handoff-scaffold-'+s.run),validation=read('handoff-independent-'+s.run),application=read('handoff-app-'+s.run);
 assert.ok(review.ok&&review.calls===0&&review.syntheticReview&&review.actions.at(-1)==='confirm'&&!review.actions.includes('fast-confirm'));
 assert.ok(release.ok&&release.synthetic&&release.submittedBuildIntercepted&&release.modelCalls===0);
 assert.equal(scaffold.local,validation.workspace);assert.equal(scaffold.status,0);assert.ok(scaffold.prefill&&validation.ok&&application.ok);
 assert.equal(application.application,digest(fs.readFileSync(path.resolve(dir,'../../../code/data',scaffold.local,'application/public/app.js'))));
 const dev=JSON.parse(fs.readFileSync(path.resolve(dir,'../../../code/data',release.dataDir,'projects',s.id,'development/development-input.json'),'utf8'));
 assert.equal(dev.packageIdentity.baselineId,release.baselineId);
 report.localHandoffs.push({run:s.run,synthetic:true,attemptIntercepted:true,developmentInputHash:release.developmentInputHash,baseline:release.baselineId,reviewApiActions:review.actions,generatedChecks:scaffold.report.split('\n').at(-1),rdl:validation.ok,checks:application.checks});
}
for(const run of appRuns){
 const build=read(run),deployment=read('deployment-'+run),browser=read('app-'+run);
 assert.ok(build.receipt.published&&build.receipt.applicationCertified&&deployment.browser&&!deployment.humanAcceptance&&browser.ok);
 assert.equal(build.receipt.revision,deployment.revision);assert.equal(build.inputHash,deployment.inputHash);
 report.published.push({run,synthetic:true,appChecks:browser.checks,revision:deployment.revision,buildHash:deployment.buildHash,developmentInputHash:build.inputHash});
}
const direct=read('compare-direct'),studio=read('compare-studio');
assert.deepEqual(direct.checks,studio.checks);assert.equal(direct.input,studio.input);assert.ok(direct.ok&&studio.ok&&direct.checks.length===5);
assert.equal(report.localHandoffs.length,9);assert.equal(report.studio.length,12);assert.equal(report.published.length,3);
fs.writeFileSync(path.join(dir,'evidence-index.json'),JSON.stringify(report,null,2)+'\n');
console.log('Verified',report.liveSelected.length,'selected runs,',report.localHandoffs.length,'local handoffs,',report.published.length,'published app experiments,',ui.length,'browser groups.');
