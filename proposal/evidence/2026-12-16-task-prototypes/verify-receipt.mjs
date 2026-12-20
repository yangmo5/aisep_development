// Verify evidence without generating anything. Optional --online performs only
// read-only requests to the two local Studio services. It expects the as-delivered state.
import {readFileSync,readdirSync} from 'node:fs';
import {resolve,join,relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {archive,file} from './fixtures.mjs';
import {sha,verify} from './lock.mjs';
execFileSync(process.execPath,[file('accounting.mjs')],{stdio:'pipe'});
const ledger=archive('accounting');assert.deepEqual(ledger.totals,{calls:32,input:115203,output:79191,tokens:194394});
assert.deepEqual(Object.values(ledger.byGroup).map(g=>g.calls),[9,2,6,6,5,4]);assert.equal(ledger.byStage.review.tokens,8136);
console.log('Ledger verified, including first failure, interrupted run, draws, answer submissions, review and continuation.');
const delivery=verify('delivery-lock');
for(const suffix of ['', '-fresh']){
 const pre=archive(`preflight${suffix}`),draw=archive(`draw${suffix}`),lock=archive(suffix?'fresh-lock':'lock');
 assert.equal(pre.drawHash,sha(JSON.stringify(draw.cases)));assert.equal(pre.runtime,lock.sha);assert.equal(draw.lock,lock.sha);
 assert.deepEqual(pre.results.map(r=>r.firstMessage),draw.cases.map(r=>r.firstMessage));assert.ok(Date.parse(draw.finished)<=Date.parse(pre.timestamp));
 for(const c of pre.results){
  const name=`blind-${suffix?'fresh':'first'}-${c.id}`,orig=archive(name);
  assert.equal(orig.text,c.firstMessage);assert.equal(orig.lock,pre.runtime);assert.ok(Date.parse(pre.timestamp)<=Date.parse(orig.started));
  if(!suffix)assert.equal(archive(`blind-retest-${c.id}`).text,c.firstMessage);
 }
}
const first=archive('first-results'),retest=archive('retest-results'),fresh=archive('fresh-observations');
assert.equal(first.lock,archive('lock').sha);assert.equal(first.results.filter(r=>r.passed).length,1);assert.equal(first.results.filter(r=>r.allRequirements).length,0);
assert.equal(first.results[0].score,'core-only');assert.equal(first.results[2].score,'censored');assert.equal(first.target,2);
for(const [group,report,expected] of [['retest',retest,2],['fresh',fresh,1]]){
 assert.equal(report.lock,report.lockAfter);assert.equal(report.lock,archive(group+'-lock').sha);
 assert.equal(Object.values(report.results).filter(r=>r.core).length,expected);assert.equal(report.errors.length,0);
 for(const [id,r] of Object.entries(report.results)){assert.equal(ledger.byTask[group+'/'+id].tokens,r.known??r.tokens);assert.equal(ledger.byTask[group+'/'+id].calls,r.calls);}
}
for(const key of ['events','volume']){
 const d=archive('targeted-'+key),answers=archive('targeted-responses')[key];assert.equal(d.questions.length,answers.length);
 answers.forEach((a,i)=>assert.ok(d.questions[i].options.find(x=>x.label===a)));
 assert.deepEqual(answers,archive('targeted-'+key+'-answers').answers);
}
for(const name of ['talk-first','talk-retest','talk-scope','dispatch-first','reserve-first']){
 const t=archive(name),row=ledger.records.find(d=>d.file===name);assert.equal(row.conversationRoundTripMs,t.serverRoundTripMs);assert.equal(row.usableFromCurrentSubmitMs,t.usableMs??null);
}
assert.equal(archive('targeted-volume-answers').requests.length,0);assert.equal(archive('targeted-volume-continued').turn.status,'blocked');assert.equal(archive('targeted-events-answers').turn.status,'prototype');assert.equal(archive('targeted-check').checks.length,3);
assert.equal(archive('talk-first').turn.status,'blocked');assert.equal(archive('talk-retest').usableMs,2920);assert.ok(archive('talk-retest').failure);assert.equal(archive('talk-scope').twoWayMs,8972);
for(const id of ['dispatch-first','reserve-first','talk-scope']){const r=archive(id);assert.equal(r.turn.status,'prototype');assert.ok(r.checks.length>=2);assert.deepEqual(r.errors,[]);assert.equal(r.failure,undefined)}
console.log('Pre-registration, input identity, batch versions, score separation and both sets of targeted choices verified.');
for(const name of ['release-suite-2','archived-routes-delivery','release-replay-delivery']){
 const d=archive(name);assert.equal(d.lock,delivery);assert.equal(d.lockAfter,delivery);for(const k of ['errors','remote','builds'])assert.deepEqual(d[k]??[],[]);
}
const local=archive('release-suite-2');assert.equal(local.tests.length,12);assert.equal(local.passed,12);
for(const test of local.tests){assert.ok(test.passed);assert.equal(sha(readFileSync(file(test.id+'.mjs'))),test.scriptSHA256)}
assert.equal(local.tests.flatMap(t=>t.checks).length,37);
const routes=archive('archived-routes-delivery').cases;assert.equal(routes.length,11);assert.equal(routes.filter(r=>r.automaticCheckCount).length,5);assert.equal(routes.filter(r=>r.guide?.english).length,4);
for(const r of routes){assert.equal(r.blockedAdditional,0);assert.equal(r.flowStatus,'passed');assert.ok(r.available&&r.reopened&&!r.scriptIssue);assert.equal(r.designs,r.files.length)}
const repeat=archive('dwell-repeat');assert.ok(archive('dwell').error);assert.ok(repeat.passed);assert.ok(Date.parse(repeat.ended)-Date.parse(repeat.started)>=96*60000);assert.equal(repeat.checks.length,13);assert.equal(repeat.checks.at(-1).rows,26);assert.equal(repeat.checks.filter(r=>r.restart).length,3);assert.deepEqual(repeat.errors,[]);assert.deepEqual(repeat.requests,['design','review']);assert.equal(repeat.builds,0);
const suite=archive('regression/totals');for(const run of suite){const bytes=readFileSync(file(`regression/${run.run}.log`));assert.equal(sha(bytes),run.originalSHA256);const txt=bytes.toString('utf8');for(const [k,n]of Object.entries(run.metrics))assert.equal(+txt.match(new RegExp('ℹ '+k+' ([0-9.]+)'))[1],n);}
const regression=suite.find(r=>r.run==='delivery');assert.deepEqual(['tests','pass','fail','skipped'].map(k=>regression.metrics[k]),[1389,1388,0,1]);assert.match(regression.skipped[0],/symlink/);
console.log('Runtime manifest, 12 browser scripts, 37 checks, 11 archived outputs, long session and regression logs verified.');
const desktops=archive('delivery-desktops');assert.equal(desktops.lock,delivery);assert.equal(desktops.lockAfter,delivery);assert.equal(desktops.probes.length,16);assert.equal(desktops.matches.length,8);
for (const key of ['posts','remote','errors'])assert.deepEqual(desktops[key],[]);
const known=archive('studio-projects').projects,browse=archive('studio-browser-delivery');assert.equal(known.length,8);assert.equal(browse.projects.length,8);assert.deepEqual(browse.errors,[]);assert.deepEqual(browse.posts,[]);
const orig=archive('original-hashes').map(o=>o.Hash).sort();assert.deepEqual(browse.originalsVerified,orig);
const hashFiles=dir=>{
 const entries=readdirSync(dir,{recursive:true,withFileTypes:true}),paths=entries.filter(e=>e.isFile()).map(e=>relative(dir,join(e.parentPath,e.name))).sort();
 return sha(JSON.stringify(paths.map(f=>[f,sha(readFileSync(join(dir,f)))])));
};
const online=process.argv.includes('--online');
const get=async(port,path)=>{assert.ok([4348,4349].includes(port));const r=await fetch('http://127.0.0.1:'+port+path,{redirect:'error',signal:AbortSignal.timeout(5000)});assert.equal(r.status,200,path);return r};
if(online){
 for(const port of [4348,4349]){assert.equal((await (await get(port,'/api/health')).json()).ok,true);assert.match(await (await get(port,'/?lang=zh-CN')).text(),/AISEP/);assert.match(await (await get(port,'/ui/shared/worksheet.mjs')).text(),/rowExpression/);}
 for(const path of desktops.matches){const payload=await get(4349,'/ui/'+path);assert.equal(sha(Buffer.from(await payload.arrayBuffer())),sha(readFileSync(resolve('code/agent-v1/ui',path))),path)}
 const base=resolve('code/data/studio-workspace-1216/projects/p_20261216_d25016/dsl/requirement-space');assert.deepEqual(['space.json','conversation.json'].map(f=>sha(readFileSync(join(base,f))).toUpperCase()).sort(),orig);
}
for(const [i,p] of known.entries()){
 const sizes=desktops.probes.filter(r=>r.id===p.id&&r.visible&&r.guide&&r.snapshot);assert.deepEqual(sizes.map(r=>[r.width,r.height]),[[1280,800],[1440,900]]);if(p.layout==='thread')assert.ok(sizes.every(r=>r.composerInViewport));
 const b=browse.projects[i];assert.equal(b.id,p.id);assert.equal(archive(p.source).project,p.id);assert.equal(p.worldHash,b.worldHash);assert.ok(b.playable&&b.isolated>0);assert.equal(b.flowCheck,'passed');
 if(online){assert.equal(hashFiles(resolve(p.origin,'projects',p.id)),p.originalFiles,p.source);const response=await get(4349,`/api/projects/${p.id}/requirement-space/trials`),t=await response.json();assert.equal(t.worldHash,p.worldHash,p.source);assert.equal(t.working.hash,p.working.hash,p.source);assert.equal(t.working.revision,p.working.revision);assert.equal(t.flowCheck.status,'passed');}
}
console.log(online?'Both local services, original files, eight live project versions and trial snapshots verified.':'Eight recorded Studio copies and their live sources verified from receipts.');
