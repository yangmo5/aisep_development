import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {hash,hashBytes,computeVersionSet} from '../hash.mjs';
import {createQuotationFixture} from '../fixtures.mjs';
import {compileRequirements} from '../compile.mjs';
import {compileAcceptance} from '../acceptance.mjs';
import {recordEvidence,assessEvidenceCurrency} from '../evidence.mjs';
import {consumeCandidateTemplates} from '../template-projection.mjs';
import {saveDomainCandidate} from '../candidate-store.mjs';
import {createFixtureRuntime} from '../runtime/fixture-runtime.mjs';
import {startFixtureServer} from '../runtime/fixture-http.mjs';
import {fixtureUiHtml} from '../ui/quotation-ui.mjs';
import {openBrowser} from '../../engine2/browser.mjs';
import {observeCommand,observeSemantics,observeUi} from './observers.mjs';
import {captureImplementationManifest,verifyImplementationManifest} from '../snapshot.mjs';

const read=relative=>fs.readFileSync(new URL(relative,import.meta.url));
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');};
export function fixtureWithActualHashes(options={}){
 const observerHash=hashBytes(read('./observers.mjs'));
 return createQuotationFixture({handlerHash:hashBytes(read('../runtime/quotation-handler.mjs')),uiHash:hashBytes(fixtureUiHtml),observerHashes:{semantic:observerHash,command:observerHash,ui:observerHash,quality:hashBytes(read('./quality-validation.mjs'))},...options});
}
export function runVersions(fixture,snapshotManifest={}){
 const manifest=Object.keys(snapshotManifest).length?verifyImplementationManifest(snapshotManifest):captureImplementationManifest();
 return {...computeVersionSet({domain:fixture.candidate.domain,acceptance:fixture.candidate.acceptance,bindings:fixture.candidate.bindings,scope:fixture.scope,baseline:fixture.baseline,decisionSnapshot:[...fixture.decisionStore.values()]}),contractHash:fixture.contracts[0].manifest.contractHash,baselineHash:hash(fixture.baseline),scopeHash:hash(fixture.scope),bundleHash:hash(fixture.candidate.bundle),fixtureHash:hash(fixture.seed),actorPolicyHash:hash(fixture.actorPolicy),handlerHash:fixture.versions.handler.implementationHash,uiHash:hashBytes(fixtureUiHtml),observerHash:hashBytes(read('./observers.mjs')),runnerHash:hashBytes(read('./quotation-runner.mjs')),implementationHash:manifest.buildHash,implementationMode:manifest.mode,runtime:fixture.versions.runtime};
}
export function buildEvidence(fixture,observation,suffix,versions){
 const compiled=compileAcceptance(fixture.candidate.acceptance,fixture.contracts,{observers:fixture.candidate.bindings.observers,sources:fixture.candidate.domain.sources,decisionStore:fixture.decisionStore});
 return ['semantic','command','ui'].map(layer=>recordEvidence(compiled.specs.find(s=>s.id===`spec.${suffix}.${layer}`),observation,versions));
}
async function poll(session,expression,timeout=10000){const until=Date.now()+timeout;do{if(await session.eval(expression))return;await new Promise(r=>setTimeout(r,80));}while(Date.now()<until);throw new Error('UI observation timed out');}

export async function runUiScenario(fixture,{quoteId='QA',suffix='accepted',outputDir,snapshotManifest={},width=1440}={}){
 const runId='run.'+randomUUID();const runtime=createFixtureRuntime(fixture);const before=runtime.snapshot();let response=null;
 const observedRuntime={...runtime,async execute(...args){const result=await runtime.execute(...args);response=structuredClone(result);return result;}};
 const server=await startFixtureServer({runtime:observedRuntime,runId,uiHtml:fixtureUiHtml});
 let browser;
 try{
  const cookie=server.mintSession(fixture.actors.A);browser=await openBrowser();const session=browser.session;
  await session._cdp('Network.enable');await session._cdp('Network.setCookie',{name:cookie.name,value:cookie.value,url:server.url,path:'/',httpOnly:true,sameSite:'Strict'});
  await session.setViewport({width,height:900});await session.open(server.url);
  await poll(session,`Boolean(document.querySelector('[data-testid="convert-${quoteId}"]'))`);
  assert.equal((await session.click(`[data-testid="convert-${quoteId}"]`)).ok,true);
  await poll(session,`Boolean(document.querySelector('[data-testid="command-status"]')?.dataset.status)`);
  const ui=await observeUi(session);const after=runtime.snapshot();
  const observation=observeCommand(runId,before,response,after,{ui,decision:observeSemantics(fixture,quoteId,fixture.actors.A)});
  const versions=runVersions(fixture,snapshotManifest);const evidence=buildEvidence(fixture,observation,suffix,versions);
  const otherBefore=runtime.snapshot();const otherResponse=await runtime.execute({commandId:'quote.convert',input:{quoteId,requestId:'cross-owner.'+randomUUID(),expectedRevision:runtime.revision()}},fixture.actors.B);
  assert.equal(otherResponse.status,'denied');assert.deepEqual(runtime.snapshot(),otherBefore);
  let screenshot=null;if(outputDir){fs.mkdirSync(outputDir,{recursive:true});screenshot=path.join(outputDir,`${runId}.png`);await session.screenshot({path:screenshot});}
  const errors=await session.drainConsole();assert.deepEqual(errors,[]);assert.equal(ui.overflow,false);
  const browserVersion=await session._cdp('Browser.getVersion');
  const result={runId,url:server.url,quoteId,browser:{path:browser.browserPath,product:browserVersion.product,viewport:{width,height:900}},versions,observation,evidence,crossOwner:{response:otherResponse,unchanged:true},screenshot};
  if(outputDir)write(path.join(outputDir,`${runId}.json`),result);return result;
 }finally{if(browser)await browser.close();await server.close();}
}

export async function runQuotationExperiment({outputDir,templateRoot,snapshotManifest={},withBrowser=true}={}){
 fs.mkdirSync(outputDir,{recursive:true});
 snapshotManifest=Object.keys(snapshotManifest).length?verifyImplementationManifest(snapshotManifest):captureImplementationManifest();
 const old=fixtureWithActualHashes();const next=fixtureWithActualHashes({policy:'accepted-or-pending'});
 assert.equal(hash(old.seed),hash(next.seed));
 const templates=consumeCandidateTemplates(old.candidate.domain,{root:templateRoot,baseline:old.baseline,runRef:path.join(outputDir,'report.json')});
 assert.equal(templates.selected.length,10);assert.deepEqual(templates.diagnostics,[]);
 const context={scope:old.scope,baseline:old.baseline,decisionStore:old.decisionStore,capabilities:old.registry.capabilities,versions:old.versions,templateRoot,templateConsumption:templates};
 const compilation=compileRequirements(old.candidate,context);
 const acceptance=compileAcceptance(old.candidate.acceptance,old.contracts,{observers:old.candidate.bindings.observers,sources:old.candidate.domain.sources,decisionStore:old.decisionStore});
 assert.deepEqual(acceptance.diagnostics,[]);assert.ok(acceptance.specs.every(spec=>spec.automation==='automatic'));
 assert.equal(compilation.slices[0].readiness,'ready');
 const saved=await saveDomainCandidate(path.join(outputDir,'project'),JSON.stringify(old.candidate,null,2),context);assert.equal(saved.readiness,'ready');
 write(path.join(outputDir,'inputs.json'),{candidate:old.candidate,scope:old.scope,baseline:old.baseline,decisions:[...old.decisionStore.values()],contracts:old.contracts,seed:old.seed,templateLock:templates.lock});
 write(path.join(outputDir,'compilation.json'),{compilation,acceptance,saved,templates});
 const direct=[];
 for(const [quoteId,suffix] of [['QA','accepted'],['QP','pending']]){
  const runtime=createFixtureRuntime(old);const before=runtime.snapshot();const response=await runtime.execute({commandId:'quote.convert',input:{quoteId,requestId:'direct.'+randomUUID(),expectedRevision:0}},old.actors.A);
  const observation=observeCommand('run.'+randomUUID(),before,response,runtime.snapshot(),{decision:observeSemantics(old,quoteId,old.actors.A)});
  const versions=runVersions(old,snapshotManifest);const evidence=buildEvidence(old,observation,suffix,versions).filter(e=>e.specRef.id.endsWith('semantic')||e.specRef.id.endsWith('command'));
  assert.ok(evidence.every(e=>e.outcome==='passed'));direct.push({quoteId,observation,evidence});
 }
 const uiRuns=[];
 if(withBrowser){
  uiRuns.push(await runUiScenario(old,{quoteId:'QA',suffix:'accepted',outputDir,snapshotManifest}));
  uiRuns.push(await runUiScenario(old,{quoteId:'QP',suffix:'pending',outputDir,snapshotManifest,width:1280}));
  uiRuns.push(await runUiScenario(next,{quoteId:'QP',suffix:'pending',outputDir,snapshotManifest}));
  assert.ok(uiRuns.flatMap(x=>x.evidence).every(x=>x.outcome==='passed'));
 }
 const oldVersions=runVersions(old,snapshotManifest),nextVersions=runVersions(next,snapshotManifest);
 const originalEvidence=(uiRuns[1]?.evidence??direct[1].evidence).map(e=>({...e,...assessEvidenceCurrency(e,nextVersions)}));
 assert.ok(originalEvidence.every(e=>e.freshness==='stale'&&e.outcome==='passed'));
 const q11={sameSeedHash:oldVersions.fixtureHash===nextVersions.fixtureHash,sameHandlerHash:oldVersions.handlerHash===nextVersions.handlerHash,sameUiHash:oldVersions.uiHash===nextVersions.uiHash,oldStatus:uiRuns[1]?.observation.response.status??'not_run',newStatus:uiRuns[2]?.observation.response.status??'not_run',oldVersions,nextVersions,oldEvidenceAfterChange:originalEvidence,formalPolicyAdopted:false};
 const report={schema:'aisep-prototype-run/1',mode:'fixture_only',recordedAt:new Date().toISOString(),snapshotManifest,templateSummary:{registered:59,selected:templates.selected.length,bindings:templates.bindings.length,gaps:templates.gaps.length},compilation:{readiness:compilation.slices[0].readiness,diagnostics:compilation.documentDiagnostics},direct,uiRuns,q11,limitations:['This quotation-only catalog uses private single-process memory; durability is measured separately by the extension commerce and project runners.','Synthetic policies do not adopt D01/D02/D03/D08 or authorize production sales/inventory.','Sales/inventory and Process IR evidence are recorded separately in the extension report.']};
 write(path.join(outputDir,'report.json'),report);return report;
}
