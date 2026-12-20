// Run from the repository root. All responses are local fixtures. Never open a saved user project.
import {startServer,client,archive,launch} from '../2026-12-16-task-prototypes/fixtures.mjs';
import {manifest,sha} from '../2026-12-16-task-prototypes/lock.mjs';
import {registerDraft} from '../../../code/agent-v1/server/core/register-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {suggestProcessReview,compileDirectReleaseContract} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {tmpdir} from 'node:os';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const hash=obj=>sha(JSON.stringify(obj));
const report={scope:'Isolated desktop Studio with archived clarification, replies and paired one-key changes. No real generation, no build, no user approval. After checking cancellation, a second local repair is simulated only on synthetic disposable trials. Each pair uses the same first request, questions and replies.',lock:manifest().sha,started:new Date().toISOString(),runs:[],errors:[],blocked:[]};
const codes={shared:'blind-retest-shared',numeric:'blind-retest-numeric',personal:'blind-retest-personal',volume:'targeted-volume'};
function design(k){const first=archive(codes[k]),second=archive(k==='volume'?'targeted-volume-continued':codes[k]+'-answers');return {text:first.text,questions:first.questions,answers:Object.values(second.answers),card:first.requests[0].answer,result:JSON.parse(second.requests[0].answer)}}
const scenarios=[['shared'],['shared','share.value','反对'],['numeric'],['numeric','calculation.op','add'],['numeric','signals.0.comparison','gt'],['personal'],['personal','elapsed.comparison','gte'],['volume'],['volume','calculation.formula','length * width * thickness / 100']];
const browser=await launch();
async function test([k,path,value]){
 const start=performance.now();
 const {text,questions,answers,card,result}=design(k),p=result.tool;
 const rec={case:k,source:codes[k],original:text,questions:questions.map(q=>q.text),answers,change:null,prompts:[]};
 if(path){const keys=path.split('.'),last=keys.pop(),parent=keys.reduce((o,n)=>o[n],p);rec.change={path,from:parent[last],to:value};parent[last]=value;}
 const replies=[card,JSON.stringify(result)];
 const modelClient={defaultSelection:{model:'offline'},async chat(messages){
  const s=messages[0].content,u=messages.at(-1).content;
  rec.prompts.push({systemLength:s.length,systemHash:sha(s),userHash:sha(u),practiceBlock:s.includes('Engineering defaults, subordinate to the request.'),distinctKindTokens:[...new Set([...s.matchAll(/"kind"\s*:\s*"(\w+)"/g)].map(m=>m[1]))].length});
  assert.equal(u,replies.length===2?text:[text,...answers].join('\n'));
  assert.ok(replies.length>0);return {content:replies.shift()};}};
 const dataRoot=mkdtempSync(join(tmpdir(),'aisep-logic-'));
 const app=await startServer({port:0,dataRoot,env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
 const send=client(app),page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(16000);
 page.on('pageerror',e=>report.errors.push(e.message));await page.route('**/*',route=>{const url=route.request().url();if(url.startsWith(app.baseUrl+'/')&&!/\/(build|generate|execute|run)(\?|$)/.test(url))return route.continue();report.blocked.push(new URL(url).pathname);return route.abort()});
 try{
  const id=(await send('/api/projects',{title:'业务读回对照'})).project.id;
  const prefix=`/api/projects/${id}/requirement-space/`,read=()=>send(prefix+'trials');
  const {turn:first}=await send(prefix+'conversation',{requestId:'turn.first',intent:'requirements',quickPrototype:true,text});
  assert.equal(first.status,'intake-clarification');const {intake}=first.result;assert.deepEqual(intake.questions.map(q=>q.text),rec.questions);
  const {turn}=await send(prefix+'conversation',{requestId:'turn.second',intent:'confirm-intake',intakeRequestId:first.requestId,intakeHash:intake.hash,answers:intake.questions.map((q,i)=>({questionId:q.id,text:answers[i]}))});
  assert.equal(turn.status,'prototype');rec.readiness=turn.result.readiness.status;rec.working=turn.result.readiness.working.hash;
  const t=await read(),plan=t.surface.plan;assert.equal(plan.kind,'register');
  if(path)assert.equal(path.split('.').reduce((a,b)=>a[b],plan),value);
  rec.business=t.flowCheck.business??[];rec.flowCheck=t.flowCheck.status;rec.independent=t.flowCheck.scenarios.filter(s=>s.independent).map(s=>({status:s.status,name:s.name,projections:s.steps.filter(v=>v.kind==='projection').map(v=>v.stage)}));
  rec.checkDigest=hash(t.flowCheck);
  // Separate direct compilation to compare the declarative portions without a new project ID.
  const {draft}=registerDraft([text,...answers].join('\n'),structuredClone(p));
  const {space}=compileDraft(draft);rec.draftDigests=Object.fromEntries(['actions','queries','scenarios','presentation'].map(key=>[key,hash(draft[key])]));
  rec.compiledTrajectories=hash(space.trajectories);rec.planMatches=hash(plan)===hash(space.presentation.surface);
  const get=k=>page.getByTestId('reg-'+k),idle=()=>page.locator('.studio-bp[aria-busy=false] [data-testid=reg-view]').waitFor();
  await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();
  async function form(values){if(!await get('save').count())await get('new').click();for(const [key,v] of Object.entries(values)){const control=get('view').locator(`.sv-grid [name="${key}"]`);if(await control.evaluate(e=>e.tagName==='SELECT'))await control.selectOption({label:v});else await control.fill(String(v))}
   const saved=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/trials'));await get('save').click();await saved;await idle();}
  const reload=async()=>{await page.reload();await idle()};
  const today=new Date(),date=n=>new Date(+today-today.getTimezoneOffset()*60000-n*86400000).toISOString().slice(0,10);
  if(k==='shared'){
   await form({unit:'1',door:'101',status:'同意'});await form({unit:'1',door:'102',status:'待定'});await reload();
   const atStart=await read(),scope=[];rec.saved=atStart.surface.rows.length;
   for(const door of ['', '101','102','']){
    await get('facet').selectOption(door?{label:'门牌 · '+door}:{index:0});await idle();
    const snap=await read();scope.push({door:door||'all',shown:await get('list').getByRole('button').count(),metric:await get('share').locator('strong').innerText(),worldUnchanged:atStart.worldHash===snap.worldHash,check:snap.flowCheck.status});
    if(!path&&(!door&&scope.length===1||door==='101'||door==='102')&&process.argv.includes('--record'))await get('view').screenshot({path:join(import.meta.dirname,`scope-${door||'all'}.png`)});
   }
   rec.expected='1 / 2 · 50% for all registered households';rec.display=scope;rec.originalQuestionSatisfied=scope[0].metric==='1 / 2 · 50%';rec.globalMetricPreserved=scope.every(r=>r.metric==='1 / 2 · 50%');
   await page.locator('[data-tab=understanding]').click();rec.rules=await page.getByTestId('doc-trial-rules').innerText();
  }else if(k==='numeric'){
   await form({hiveNo:'A',inspectDate:date(1),qualifiedQty:3,unitWeightKg:2});await reload();rec.display=await get('latest').innerText();rec.expected='3 × 2 = 6 千克, 3 ≥ 3 triggers the cue';rec.originalQuestionSatisfied=rec.display.includes('6 千克')&&rec.display.includes('该加继箱');
  }else if(k==='personal'){
   await form({name:'王澄',company:'柏木',industry:'出版',lastContact:date(90)});await reload();rec.display=await get('list').innerText();rec.expected='Exactly 90 days does not exceed 90';rec.originalQuestionSatisfied=!rec.display.includes('超过90天未联系');
  }else{
   await form({cageNo:'A',length:40,width:25,thickness:3,lastChanged:date(7)});await reload();rec.display=await get('list').innerText();rec.expected='40 × 25 × 3 cm³ = 3 L. 7 days triggers replacement';rec.originalQuestionSatisfied=rec.display.includes('3 升')&&rec.display.includes('该更换垫料');
  }
  rec.firstResultMs=Math.round(performance.now()-start);
  if(path){
   const before=await read(),issue=before.flowCheck.business.find(c=>c.status==='conflict');assert.ok(issue);
   await page.getByTestId('studio-review-open').click();
   const wait=page.waitForResponse(r=>r.url().endsWith('/releases')&&r.request().method()==='POST');
   await page.getByRole('button',{name:'按原型整理验收条件',exact:true}).click();const response=await wait;
   assert.equal(response.status(),409);const body=await response.json();assert.equal(body.error,'DIRECT_RELEASE_BUSINESS_CONFLICT');
   const status=page.locator('#studio-release-host .requirements-release > [role=status]');
   await status.getByRole('button',{name:'写入对话草稿'}).click({timeout:3500});
   const composer=page.locator('textarea[name="message"]');await composer.waitFor();
   const msg=await composer.inputValue();assert.equal(msg,`按原需求修正「${issue.label}」`);
   const preview=page.waitForResponse(r=>r.url().endsWith('/surface-change')&&r.request().method()==='POST');
   await page.locator('form:has(textarea[name="message"]) button[type=submit]').click();
   const change=await (await preview).json();assert.equal(change.rule?.restore?.path,path,JSON.stringify(change));
   await page.getByTestId('surface-apply').waitFor();
   rec.repair={http:response.status(),message:msg,rule:change.rule.restore,usage:change.usage,preview:true,adopted:false};
   if(path==='calculation.op'&&process.argv.includes('--record'))await page.screenshot({path:join(import.meta.dirname,'repair.png')});
   await page.getByRole('button',{name:'取消',exact:true}).last().click();
   const after=await read();assert.equal(after.worldHash,before.worldHash);assert.deepEqual(after.working,before.working);assert.equal(after.flowCheck.status,'failed');
   rec.repair.cancelledUnchanged=true;
  }
  const last=await read();rec.after=last.flowCheck.status;assert.equal(rec.prompts.length,2);assert.equal(replies.length,0);// Ask for a zero-model local suggestion on this temporary project. No confirmation is invoked.
  const dir=join(dataRoot,'projects',id),before=readReleaseReview(dir);
  try{
   assert.ok(before.processPrototype);
   const suggested=suggestProcessReview(dir,{workingRevision:before.working.revision,workingHash:before.working.hash});assert.ok(suggested.ok);
   const after=readReleaseReview(dir);assert.equal(after.contract,null);assert.deepEqual(after.versions,[]);
   const {suggestion,contract,presentationEffects}=compileDirectReleaseContract(dir);
   rec.review={approved:false,modelCalls:after.suggestion.model.calls,effects:presentationEffects?.length??0,acceptance:suggestion.acceptance.map(a=>a.text),acceptanceHash:hash(suggestion.acceptance),scenarioHash:hash(suggestion.specification.scenarios),scenarios:suggestion.specification.scenarios.length,bindingsHash:hash(suggestion.specification.presentationBindings),semanticPlansHash:hash(suggestion.specification.semanticPlans),contractKeys:Object.keys(contract)};
  }catch(e){rec.review={error:e.code??e.message,diagnostics:e.diagnostics?.slice(0,1)};console.log('suggestion not produced',rec.review.error)}
  if(path){
   // Regression simulation only. This trial was created by this script on a temporary server.
   // First preview has already been cancelled and the unchanged state checked above.
   assert.equal(rec.review.error,'DIRECT_RELEASE_BUSINESS_CONFLICT');
   const begin=performance.now();const initial=await read(),{hash:pin,revision}=initial.working;
   const params={working:{hash:pin,revision},text:rec.repair.message};
   const preview=await send(prefix+'surface-change',{mode:'preview',...params});
   assert.deepEqual(preview.rule.restore,rec.repair.rule);assert.equal(preview.usage,null);
   await send(prefix+'surface-change',{mode:'adopt',...params,requestId:'simulation.repair',receipt:preview.receipt});
   const now=await read();assert.equal(now.flowCheck.status,'passed');assert.equal(now.worldHash,initial.worldHash);assert.notEqual(now.working.hash,initial.working.hash);
   assert.ok(now.flowCheck.business.some(c=>c.label===rec.repair.rule.label&&c.status==='matched'));
   await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();
   const display=await (k==='shared'?get('share').locator('strong'):get(k==='numeric'?'latest':'list')).innerText();
   if(k==='shared')assert.equal(display,'1 / 2 · 50%');
   else if(k==='numeric')assert.ok(display.includes('6 千克')&&display.includes('该加继箱'));
   else if(k==='personal')assert.ok(display.includes('王澄')&&!display.includes('超过90天未联系'));
   else assert.ok(display.includes('3 升')&&display.includes('该更换垫料'));
   await page.getByTestId('studio-review-open').click();
   const next=page.waitForResponse(r=>r.url().endsWith('/releases')&&r.request().method()==='POST');
   await page.getByRole('button',{name:'按原型整理验收条件',exact:true}).click();assert.equal((await next).status(),200);
   const editor=page.locator('#studio-release-host .review-proposal textarea');await editor.first().waitFor();
   const acceptance=await editor.evaluateAll(els=>els.map(e=>e.value));
   const check=readReleaseReview(dir);assert.equal(check.contract,null);assert.deepEqual(check.versions,[]);assert.equal(check.suggestion.model.calls,0);
   assert.equal(initial.worldHash,(await read()).worldHash);assert.equal(rec.prompts.length,2);
   rec.simulation={testOnly:true,approval:false,unchangedData:true,flowCheck:now.flowCheck.status,display,acceptance,acceptanceMatchesBase:hash(acceptance)===hash(report.runs.find(r=>r.case===k&&!r.change).review.acceptance),addedModelCalls:rec.prompts.length-2,repairToDraftMs:Math.round(performance.now()-begin)};
   assert.ok(rec.simulation.acceptanceMatchesBase,JSON.stringify(acceptance));
  }
  rec.totalMs=Math.round(performance.now()-start);
  report.runs.push(rec);console.log(k,path||'base',rec.readiness,rec.flowCheck,rec.originalQuestionSatisfied,rec.planMatches);
 }finally{await page.close();await app.close()}
}
try{for(const s of scenarios)await test(s)}finally{await browser.close()}
// Same question and free-text answer. Only the question's tool family changes.
// The answer supplied to the model stays constant, as does the proposed final design within a pair.
async function resume(kind,proposal){
 const first=archive('blind-fresh-volume'),text=first.text,question=first.questions[0];
 const answer=Object.values(archive('blind-fresh-volume-answers').answers)[0];
 const registerCard={registerQuestions:[{text:question.text,options:question.options.map(o=>o.label)}]};
 const replies=[kind==='worksheet'?first.requests[0].answer:JSON.stringify(registerCard),proposal==='worksheet'?archive('blind-fresh-volume-answers').requests[0].answer:JSON.stringify(design('volume').result)];
 const prompts=[],result={kind,proposal,text,answer,question:question.text,finalHash:sha(replies[1]),prompts};
 const api=withUnifiedIntake({modelClient:{async chat(messages){const s=messages[0].content,u=messages.at(-1).content;assert.ok(replies.length);prompts.push({hash:sha(s),length:s.length,userHash:sha(u),mentionsElapsed:s.includes('elapsed:'),mentionsJournal:s.includes('journal:')});return {content:replies.shift()}}},prepareIntake:async()=>{throw Error('unexpected fallback')},draft:async p=>({fallback:true,reason:p.shortcut?.reason,missingOperations:p.shortcut?.missingOperations,originalAndAnswerPreserved:p.text===[text,answer].join('\n')})},{});
 const initial=await api.prepareIntake({text}),q=initial.questions[0];assert.equal(q.text,question.text);assert.deepEqual(q.options.map(o=>o.label),question.options.map(o=>o.label));
 const entries=[{questionId:q.id,questionStart:0,questionEnd:q.text.length,answerStart:0,answerEnd:answer.length}];
 const sourceBundle={userMessages:[{id:'source.user.1',text},{id:'source.user.intakeAnswers',text:answer}],knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:'source.user.intakeAnswers',entries}}]};
 const d=await api.draft({text:[text,answer].join('\n'),sourceBundle});assert.equal(replies.length,0);
 result.outcome=d.fallback?d:{accepted:d.meta.surface.kind,checked:d.validation.ok,review:await api.reviewCandidate({draft:d.draft})};return result;
}
report.route=[];for(const proposal of ['register','worksheet'])for(const kind of ['register','worksheet'])report.route.push(await resume(kind,proposal));
for(const r of report.runs.filter(c=>c.change)){
 const b=report.runs.find(t=>t.case===r.case&&!t.change);
 r.sameAsBase={prompt:hash(b.prompts)===hash(r.prompts),workingHash:r.working===b.working,checks:b.checkDigest===r.checkDigest,trajectories:b.compiledTrajectories===r.compiledTrajectories,...Object.fromEntries(Object.keys(b.draftDigests).map(k=>[k,b.draftDigests[k]===r.draftDigests[k]]))};
 if(b.review.acceptanceHash&&r.review.acceptanceHash)for(const k of ['acceptanceHash','scenarioHash','bindingsHash','semanticPlansHash'])r.sameAsBase[k]=b.review[k]===r.review[k];
}
report.finished=new Date().toISOString();report.lockAfter=manifest().sha;
assert.deepEqual(report.errors,[]);assert.deepEqual(report.blocked,[]);
assert.equal(report.lock,report.lockAfter);
for(const r of report.runs){
 const conflicts=r.business.filter(b=>b.status==='conflict');
 if(!r.change){assert.equal(r.flowCheck,'passed');assert.ok(r.originalQuestionSatisfied);assert.ok(r.review.acceptanceHash);if(r.case==='shared')assert.ok(r.globalMetricPreserved);}
 else {assert.ok(!r.originalQuestionSatisfied);assert.equal(r.flowCheck,'failed');assert.ok(conflicts.some(b=>b.path===r.change.path),r.change.path);assert.ok(!r.sameAsBase.checks);assert.ok(r.review.error||!r.sameAsBase.acceptanceHash);}
}
for(const r of report.route){if(r.proposal==='register')assert.equal(r.outcome.accepted,'register');else {assert.ok(r.outcome.fallback&&r.outcome.originalAndAnswerPreserved);assert.ok(r.outcome.missingOperations?.includes('elapsed'));}}
if(process.argv.includes('--record'))writeFileSync(join(import.meta.dirname,'results.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});else console.log(JSON.stringify(report,null,2));
console.log(report.runs.filter(r=>r.change).map(r=>[r.change.path,r.sameAsBase]));console.log(report.route.map(t=>[t.kind,t.proposal,t.outcome.accepted??t.outcome.reason]));
