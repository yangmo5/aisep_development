import fs from 'node:fs';
import path from 'node:path';
import {startServer} from '../../index.mjs';
import {openBrowser} from '../../engine2/browser.mjs';
import {createProjectWorkspace} from '../project/workspace.mjs';
import {projectWorkspaceView} from '../project/bridge.mjs';
import {proposeSchemaMigration,saveSchemaMigrationProposal} from '../evaluation/index.mjs';
import {captureImplementationManifest,verifyImplementationManifest} from '../snapshot.mjs';
import {hash,hashBytes} from '../hash.mjs';
import {isDeepStrictEqual} from 'node:util';

const ORACLE=Object.freeze([
 ['initial.unadopted',true],['first.revision',6],['first.contracts',1],['first.templates',10],['first.runCompleted',true],['first.current',true],
 ['upgrade.proposed',true],['upgrade.changedPacks',10],['upgrade.keptCurrentLock',true],['upgrade.invalidatedAdoption',true],['upgrade.invalidatedCompilation',true],['upgrade.historicalRun',true],
 ['final.revision',12],['final.profileRevision',2],['final.lockRevision',2],['final.reviews',2],['final.adoptions',2],['final.compilations',2],['final.runs',2],['final.currentRun',true],
 ['trust.fixtureOnly',true],['reopen.sameState',true],['migration.exactOriginal',true],['migration.unadopted',true],['migration.impact',true],['ui.consoleClean',true],['ui.noOverflow',true],['model.calls',0],
].map(([id,expected])=>Object.freeze({id,expected})));
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});};
async function until(check,label,timeout=45000){const end=Date.now()+timeout;do{if(await check())return;await new Promise(resolve=>setTimeout(resolve,160));}while(Date.now()<end);throw new Error('WORKBENCH_UI_TIMEOUT: '+label);}

/** UI clicks call the actual project APIs; the model backend must never be invoked. */
export async function runWorkbenchScenario({outputDir,snapshotManifest}={}){
 if(typeof outputDir!=='string'||!outputDir)throw new TypeError('Fresh workbench outputDir required');outputDir=path.resolve(outputDir);fs.mkdirSync(outputDir,{recursive:true});if(fs.readdirSync(outputDir).length)throw new Error('OUTPUT_NOT_EMPTY');
 const implementationManifest=snapshotManifest?verifyImplementationManifest(snapshotManifest):captureImplementationManifest(),dataRoot=path.join(outputDir,'data'),facts={},steps=[],uiRuns=[];
 let app,browser,projectId,projectDir,error=null,execution='completed',modelCalls=0,migration;
 const model={name:'local-fixture-no-model',model:'local-fixture-no-model',chat:async()=>{modelCalls++;throw new Error('MODEL_BACKEND_NOT_REGISTERED');}};
 async function json(route,body){const response=await fetch(app.baseUrl+route,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),value=await response.json();if(!response.ok)throw new Error(JSON.stringify(value));return value;}
 const read=()=>json('/api/projects/'+projectId+'/dsl-workspace');
 async function capture(label){const session=browser.session,observation=await session.eval('({text:document.querySelector("[data-guide=dsl-workspace]").innerText,overflow:document.documentElement.scrollWidth>innerWidth})'),screenshot=path.join(outputDir,label+'.png');await session.screenshot({path:screenshot});uiRuns.push({label,screenshot,observation,console:await session.drainConsole()});}
 async function action(name,profile){
  const before=await read(),session=browser.session;
  if(profile){await session.click('[data-dsl-settings="profile"] > summary');await session.fill('[data-dsl-profile="editor"]',JSON.stringify(profile,null,2));}
  const clicked=await session.click('[data-dsl-action="'+name+'"]');if(!clicked.ok)throw new Error('WORKBENCH_BUTTON_MISSING: '+name);
  await until(async()=>{const failed=await session.eval('window.__dslRequests.find(r=>r.method==="POST"&&r.status>=400)');if(failed)throw new Error('WORKBENCH_ACTION_FAILED: '+JSON.stringify(failed));const state=await read();return state.revision===before.revision+1;},name);
  await until(()=>session.eval('document.querySelector("[data-guide=dsl-workspace]")?.innerText.includes('+JSON.stringify('项目版本 '+(before.revision+1))+')'),name+' UI rendering');
  const after=await read(),requests=await session.eval('window.__dslRequests.splice(0)');steps.push({action:name,before,requests,after});write(path.join(outputDir,'steps',String(steps.length).padStart(2,'0')+'-'+name+'.json'),steps.at(-1));return after;
 }
 try{
  app=await startServer({dataRoot,modelClient:model,env:{},loadEnv:false,enableTitleGeneration:false});
  const created=await json('/api/projects',{title:'新架构：可持久保存的报价工程'});projectId=created.project.id;projectDir=path.join(dataRoot,'projects',projectId);
  browser=await openBrowser();await browser.session.open(app.baseUrl+'/?project='+projectId);await until(()=>browser.session.eval('Boolean(document.querySelector("[data-tab=requirements]"))'),'workbench shell');await browser.session.click('[data-tab="requirements"]');await until(()=>browser.session.eval('Boolean(document.querySelector("[data-dsl-action=init-quotation]"))'),'workspace panel');
  await browser.session.eval(`window.__dslRequests=[];const originalFetch=window.fetch.bind(window);window.fetch=async function(input,options){const url=typeof input==='string'?input:input.url;if(!url.includes('/dsl-'))return originalFetch(input,options);const item={url,method:options?.method??'GET',body:options?.body??null};window.__dslRequests.push(item);const response=await originalFetch(input,options);item.status=response.status;item.response=await response.clone().json();return response;}`);
  let state=await action('init-quotation');facts['initial.unadopted']=state.trust.authority==='unadopted';
  await action('load-quotation-candidate');await action('review');await action('adopt-fixture');await action('compile');state=await action('run');
  const first=state,firstRun=await json('/api/projects/'+projectId+'/dsl-run?runId='+first.runs[0].runId);Object.assign(facts,{'first.revision':first.revision,'first.contracts':first.compilations[0].commandContractCount,'first.templates':first.compilations[0].selectedTemplateCount,'first.runCompleted':firstRun.process.execution==='completed','first.current':firstRun.run.current});await capture('01-compiled-and-verified');
  const next=structuredClone(state.profileConfig);next.lock=JSON.parse(fs.readFileSync(new URL('./sources/template-lock-v2.json',import.meta.url),'utf8'));state=await action('propose-upgrade',next);
  Object.assign(facts,{'upgrade.proposed':state.upgrades[0].state==='proposed'&&state.upgrades[0].adopted===false,'upgrade.changedPacks':state.upgrades[0].changes.packs.length,'upgrade.keptCurrentLock':hash(state.profileConfig.lock)===hash(first.profileConfig.lock)});
  state=await action('update-profile',next);Object.assign(facts,{'upgrade.invalidatedAdoption':state.adoptedCandidateRevision===null&&state.trust.authority==='unadopted','upgrade.invalidatedCompilation':state.currentCompilationId===null&&state.compilations.every(c=>!c.current),'upgrade.historicalRun':state.runs.length===1&&!state.runs[0].current});await capture('02-configuration-invalidated');
  await action('review');await action('adopt-fixture');await action('compile');state=await action('run');await capture('03-new-version-verified');
  Object.assign(facts,{'final.revision':state.revision,'final.profileRevision':state.profileRevision,'final.lockRevision':state.lockRevision,'final.reviews':state.reviews.length,'final.adoptions':state.adoptions.length,'final.compilations':state.compilations.length,'final.runs':state.runs.length,'final.currentRun':state.runs.at(-1).current&&state.runs.at(-1).execution==='completed','trust.fixtureOnly':state.trust.authority==='fixture_policy'&&!state.trust.formalPolicyAdopted&&state.runs.every(r=>!r.verifiedAcceptance)});
  const reopened=projectWorkspaceView(projectDir);facts['reopen.sameState']=hash(reopened)===hash(state);write(path.join(outputDir,'workspace-final.json'),reopened);write(path.join(outputDir,'workspace-history.json'),createProjectWorkspace({projectDir}).history());
  const original=fs.readFileSync(new URL('./sources/legacy-engine2.json',import.meta.url)),proposal=proposeSchemaMigration(original,{sourceRef:'source.fixture.legacy-engine2',baseSnapshot:{version:'base.1',objects:{guard:{value:'old'}},files:{source:'old'},evidence:[{id:'evidence.old'}]},nextSnapshot:{baseVersion:'base.1',version:'next.1',objects:{guard:{value:'new'}},files:{source:'new'}},bindings:{files:{source:['guard']},dependencies:{guard:[]},evidence:{'evidence.old':['guard']}}});
  migration=saveSchemaMigrationProposal(projectDir,proposal);Object.assign(facts,{'migration.exactOriginal':hashBytes(fs.readFileSync(migration.originalFile))===hashBytes(original),'migration.unadopted':!proposal.adopted&&proposal.execution==='not_run'&&proposal.baseline===null&&proposal.decisions.length===0,'migration.impact':proposal.impact.status==='evaluated'&&proposal.impact.staleEvidence.includes('evidence.old')&&proposal.candidate.domain.uncompiled.length>0});
 }catch(e){execution='failed';error={name:e.name,message:e.message,stack:e.stack};}
 finally{if(browser)await browser.close();if(app)await app.close();}
 Object.assign(facts,{'ui.consoleClean':uiRuns.length===3&&uiRuns.every(r=>r.console.length===0),'ui.noOverflow':uiRuns.length===3&&uiRuns.every(r=>!r.observation.overflow),'model.calls':modelCalls});
 const ending=captureImplementationManifest(),unchanged=ending.buildHash===implementationManifest.buildHash,assertions=ORACLE.map(a=>({...a,actual:facts[a.id]??null,passed:isDeepStrictEqual(facts[a.id],a.expected)})),summary={total:assertions.length,passed:assertions.filter(a=>a.passed).length,failed:assertions.filter(a=>!a.passed).length};
 if(!unchanged){execution='failed';error={name:'Error',message:'IMPLEMENTATION_CHANGED_DURING_RUN'};}
 const report={schema:'aisep-workbench-ui-run/1',execution,outcome:execution==='completed'&&summary.failed===0&&unchanged?'passed':'failed',mode:'fixture_only',formalPolicyAdopted:false,implementationManifest,sourceIntegrity:{unchanged,ending},projectId,projectDir,oracle:{assertions:ORACLE,hash:hash(ORACLE)},steps,uiRuns,migration,assertions,summary,error,limitations:['Actual project operations use local fixture policies; no model generation backend is registered.','Migration impact uses an explicit example change map; the legacy text stays uncompiled and unadopted.','This persisted workspace is evidence; interactive demos should use a separate copy.']};
 write(path.join(outputDir,'report.json'),report);return report;
}
