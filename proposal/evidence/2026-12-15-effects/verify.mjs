// Read only. No Studio, browser, model client, generated app or mutable project is opened.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const root=import.meta.dirname,resolve=name=>path.resolve(root,name);
const digest=b=>createHash('sha256').update(b).digest('hex');
const bytes=name=>fs.readFileSync(resolve(name));
const text=name=>bytes(name).toString('utf8').replace(/^\uFEFF/,'');
const read=name=>JSON.parse(text(name));
const manifest=read('artifacts.json');
for(const [name,hash] of Object.entries(manifest))assert.equal(digest(bytes(name)),hash,name);
const baseline=read('baseline.json');
assert.equal(baseline.baseline,digest(bytes('baseline.zip')));
assert.equal(Object.keys(baseline.files).length,975);
execFileSync(process.env.PYTHON||'python',['-X','utf8','-c',`import hashlib,json,zipfile
with open('baseline.json',encoding='utf8') as fh: files=json.load(fh)['files']
with zipfile.ZipFile('baseline.zip') as z:
 if len(z.namelist())!=len(files) or set(z.namelist())!=set(files): raise ValueError('archive members changed')
 for key,expected in files.items():
  if hashlib.sha256(z.read(key)).hexdigest()!=expected: raise ValueError(key)`],{cwd:root,windowsHide:true});
const probes='../2026-12-15-probes/',cases=read(probes+'cases.json'),keys=Object.keys(cases).join('');
assert.equal(keys,'ABCDEFGHIJKLMNOPQR');
const previous={G:'first-G.json',H:'first-H.json',J:'next-J.json',L:'next-L.json'};
const finish=log=>log.events.filter(e=>e.type==='model_call_end');
const files=Object.keys(manifest).filter(s=>/^[a-z]+-[A-RTX]\.json$/u.test(s));
const sum=(rows,key='total')=>rows.reduce((n,x)=>n+x[key],0);
const used=files.flatMap(name=>finish(read(name))),ar=files.filter(name=>/-[A-R]\.json$/u.test(name)).flatMap(name=>finish(read(name)));
for(const u of used){assert.equal(u.model,'deepseek-flash');assert.equal(u.reasoningEffort,'high');assert.equal(u.input+u.output,u.total);}
assert.deepEqual([ar.length,sum(ar,'input'),sum(ar,'output'),sum(ar),sum(ar,'cached')],[28,91822,62091,153913,61440]);
assert.deepEqual([used.length,sum(used)],[30,155383]);
assert.equal(sum(finish(read('trial-M.json'))),140037);
assert.ok(read('trial-T.json').events.some(e=>e.code==='http-error'));
assert.ok(read('fixed-T.json').events.some(e=>e.type==='budget_cutoff'));
const fresh=[],results={};
function checked(folder,key){
  const result=read(`${folder}/check-${key}.json`);
  assert.deepEqual([result.key,result.ok,result.flow,result.calls,result.builds,result.errors],[key,true,'passed',0,0,[]],key);
  assert.ok(bytes(`${folder}/check-${key}.png`).length>1000);
  return result;
}
for(const key of keys+'TX'){
  const r=results[key]=checked(key==='X'?'expo':'desktop',key);
  const archive=key in previous;
  assert.equal(r.historic,archive);
  assert.equal(r.origin,previous[key]??({E:'fixed-E.json',M:'fast-M.json',T:'timer-T.json'}[key]??`trial-${key}.json`));
  const log=read((archive?probes:'')+r.origin);
  assert.deepEqual([log.key,log.status,log.id],[key,'prototype',r.id]);
  if(cases[key])assert.equal(log.input,cases[key]);
  if(!archive){
    assert.equal(finish(log).length,1);assert.equal(log.http,200);
    if(cases[key]){assert.equal(log.locked,digest(bytes(probes+'checks.md')));fresh.push(log);}
    if(key==='X'){assert.equal(log.input,read('compound.json').input);assert.equal(log.locked,digest(bytes('compound.json')));}
  }
}
const elapsed=fresh.map(x=>x.responseMs).sort((a,b)=>a-b),median=(elapsed[6]+elapsed[7])/2;
assert.deepEqual([fresh.length,sum(fresh.flatMap(finish)),median],[14,13010,2261]);
const n=read('trial-N.json');assert.equal(n.initialCard.length,1);assert.equal(n.simulatedAnswer,n.initialCard[0].options.find(o=>o.id==='manual').text);
assert.deepEqual(results.B.events.slice(-2),['arrived-1','arrived-2']);
assert.deepEqual([results.C.total,results.D.total,results.O.total],['42','20 · 22','15']);
assert.deepEqual(results.E.events,['rgb(34, 85, 204)','rgb(241, 182, 64)']);
assert.ok(Math.abs(results.F.positions[1]-results.F.positions[0])>35);
assert.deepEqual(results.G.events,['allowed','denied','denied','denied','allowed']);
assert.equal(results.H.events.at(-1),'denied');assert.match(results.I.text,/一号答案/);assert.doesNotMatch(results.I.text,/二号答案/);
assert.equal(results.J.events.filter(e=>e[0]==='playbackSeconds'&&e[1]>0).length,2);assert.ok(results.J.reselect);
assert.match(results.M.text,/乙\s+已录取/u);assert.equal(results.T.notifications,1);assert.ok(results.T.pausedAt>0);
for(const k of 'BENPQR')assert.ok(results[k].rejected);assert.ok(results.Q.filtered);
assert.equal(text('desktop/Q.csv'),'作品名,价格\r\n青釉杯,36.50\r\n"碗,""春""",0.05\r\n');
assert.equal(text('desktop/N.srt'),'1\r\n00:00:01,200 --> 00:00:02,000\r\n不改\r\n\r\n2\r\n00:00:03,050 --> 00:00:04,100\r\n第一行\r\n第二行\r\n\r\n');
for(const folder of ['change','rate-copy']){
  const change=checked(folder,'Q');assert.ok(change.testOnly && change.offlineAlsoPassed);
  assert.equal(change.beforeHash,results.Q.hash);assert.notEqual(change.hash,change.beforeHash);
  assert.equal(text(folder+'/changed.csv'),'作品名,价格,会员价\r\n青釉杯,36.50,32.85\r\n'+(folder==='change'?'':'杯垫,1.05,0.95\r\n'));
}
assert.deepEqual(checked('language','Q').events,['en','en review return','zh-CN','zh-CN review return']);
const rate=read('rate-receipt.json'),follow=read('rate-followup.json');
assert.deepEqual([rate.worldUnchanged,rate.hasHumanApproval,rate.unresolved,rate.after[1].computed],[true,false,1,95]);
assert.deepEqual(follow.versions,[2,3,4]);assert.deepEqual(follow.values,rate.after);assert.ok(follow.worldUnchanged && !follow.humanApprovals);
assert.equal(results.X.events.filter(e=>e==='title-opened').length,2);
assert.match(text('expo/X.csv'),/^展商名称,官网网址,价格,早鸟价\r\n青湾设计,http:\/\/127\.0\.0\.1:\d+\/test-page-expo,225\.50,180\.40\r\n$/u);
const mutations=read('mutations/pass-01/audit.json');assert.deepEqual([mutations.normal,mutations.detected],[4,4]);
assert.equal(mutations.proof.map(p=>p.code).sort().join(''),'BDMQ');
for(const p of mutations.proof)assert.ok(p.normalPassed>0 && p.detectedBy.some(d=>d.pass===false));
for(const width of [1280,1440]){
  const w=read(`waitlist/desktop-${width}/checks.json`);
  assert.deepEqual([w.passed,w.modelAttempts,w.newBuilds,w.errors,w.guestHasNoLinkedRows,w.source.id],[true,0,0,[],true,results.M.id]);
}
const frag=read('fragments/flash-high/generation.json'),fallback=read('fragments/flash-high/desktop/receipt.json');
assert.ok(read('fragments/desktop/receipt.json').ok);
assert.deepEqual([frag.calls,frag.finishReason,frag.usage.total_tokens,frag.validation.ok,bytes('fragments/flash-high/response.txt').length,fallback.ok,fallback.fallbackOk],[1,'length',12713,false,0,false,true]);
const showcase=read('showcase.json'),screens=read('studio1/checks.json');
assert.equal(showcase.length,19);assert.equal(screens.length,19);assert.equal(new Set(showcase.map(p=>p.key)).size,19);
for(const item of showcase){const screen=screens.find(s=>s.key===item.key);assert.deepEqual([item.id,screen.url,screen.ok,screen.errors],[results[item.key].id,item.url,true,[]]);}
let observed=0;
const required={B:['navigate.url'],E:['preview.color'],F:['plot.location'],I:['reveal.card'],K:['preview.markdown'],N:['download.srt'],Q:['download.csv'],X:['download.csv','navigate.url']};
for(const [folder,subset] of [['formal1','BEFIKNQX'],['formal-change','QX']])for(const key of subset){
  const r=read(`${folder}/${key}.json`),d=r.dispatch;
  assert.deepEqual([r.ok,r.project,r.input,r.humanApprovals,r.publications,r.modelCalls,d.allowed,d.reasons],[true,results[key].id,cases[key]??read('compound.json').input,0,0,0,true,[]]);
  const kinds=[...required[key]];
  if(folder==='formal-change'){
    kinds.push('derive.rate');assert.ok(r.simulatedChange.before<r.simulatedChange.after);
    const actual=d.effectChecks.find(e=>e.effectId==='effect.download.csv').observation.actual;
    assert.ok(actual.includes(key==='Q'?'37.00,33.30':'37.00,29.60'));
    assert.ok(actual.includes(key==='Q'?'会员价':'早鸟价'));
  }
  assert.deepEqual(r.effects.toSorted(),kinds.toSorted());
  assert.deepEqual(d.effectChecks.map(e=>e.effectId).sort(),kinds.map(s=>'effect.'+s).sort());
  assert.ok(d.files.length>0&&d.files.every(f=>f.accepted&&f.sha256===f.currentSha256));
  for(const row of d.effectChecks){
    assert.equal(row.status,'passed');assert.equal(row.selected.id,'aisep.desktop.collection');
    assert.equal(row.expectedHash,row.observedHash);assert.deepEqual(row.observation.actual,row.observation.expected);
    assert.equal(row.observation.binding.planHash,d.planHash);observed++;
  }
}
assert.equal(observed,14);
const log=text('regression-r5.log'),count=key=>Number(log.match(new RegExp('ℹ '+key+' (\\d+)'))?.[1]);
assert.deepEqual(['tests','pass','fail','skipped','cancelled'].map(count),[1003,1002,0,1,0]);
assert.match(log,/denied creating a synthetic file symlink/u);
assert.match(log,/✔ registered host checks actual URL/u);assert.match(log,/✔ desktop trials preserve rejected inputs/u);
console.log(JSON.stringify({ok:true,artifacts:Object.keys(manifest).length,baseline:975,publicTasks:18,fresh:fresh.length,replayed:4,simulatedClarifications:1,medianResponseMs:median,extra:['T','X'],mutations:4,showcase:showcase.length,modelCallsWithUsage:used.length+frag.calls,knownTokens:sum(used)+frag.usage.total_tokens,fragmentGenerated:false,formalProjects:8,formalChanges:2,formalChecks:observed,pass:count('pass'),skipped:count('skipped')},null,2));
