import {test} from 'node:test';import assert from 'node:assert/strict';
import {progressSnapshot} from '../agent-v1/ui/studio/build-progress.js';
import {engineeringMessage} from '../agent-v1/ui/shared/conversation-content.js';
const start='2026-12-17T01:00:00Z',end='2026-12-17T01:01:05Z';
const run={id:'r1',startedAt:start,endedAt:end,status:'completed',inputHash:'i1',executor:'local'};
const pub={status:'published',allowed:true,runId:'r1',revision:'rev_001',buildHash:'b1',source:{inputHash:'i1'},applicationCertified:true};
const life={projectId:'p1',development:{current:true,inputHash:'i1',plan:{current:true},application:{ok:true},publication:{latest:pub,published:pub},
 requirementEvidence:[{binding:{...pub,inputHash:'i1'},generated:{status:'passed'}},{binding:{...pub,inputHash:'old'},generated:{status:'passed'}}]},
 preview:{revision:'rev_001',buildHash:'b1'},execution:{latestRun:run},delivery:{confirmed:false},permittedActions:{deploy:true}};
test('real publication and distinct deployment status drive the primary action and verification counts',()=>{
 const ready=progressSnapshot({lifecycle:life,currentDeployment:{status:'ready'}});
 assert.equal(ready.phase,'ready');assert.equal(ready.completed,1);assert.equal(ready.elapsed,65000);assert.equal(ready.accepted,false);
 assert.equal(progressSnapshot({lifecycle:life}).phase,'published');
 assert.equal(progressSnapshot({lifecycle:{...life,permittedActions:{openSystem:true}},currentDeployment:{status:'running'},url:'http://127.0.0.1:4368/'}).phase,'running');
 assert.equal(progressSnapshot({lifecycle:{...life,execution:{...life.execution,busy:true,busyProjectId:'p2'},permittedActions:{}},currentDeployment:{status:'ready'}}).phase,'waiting');
 assert.equal(progressSnapshot({lifecycle:{...life,development:{...life.development,current:false}},currentDeployment:{status:'ready'}}).phase,'changed');
});
test('a failed new attempt cannot borrow the previous publication or claim delivery',()=>{
 const latestRun={...run,id:'r2',status:'failed'};
 const s=progressSnapshot({lifecycle:{...life,execution:{latestRun}},currentDeployment:{status:'ready'}});assert.equal(s.phase,'failed');assert.equal(s.completed,0);
 assert.equal(progressSnapshot({lifecycle:{...life,execution:{activeRun:{...run,id:'r2',status:'running',endedAt:null}}},events:[{type:'harness_checking',runId:'r2'}]}).phase,'checking');
});
test('compiled applications produce one localized summary and preserve raw event content',()=>{
 const e={type:'assistant_message',payload:{executor:'local',text:'Generation done'}};assert.equal(engineeringMessage(e,'zh-CN'),null);assert.equal(e.payload.text,'Generation done');
 const done=engineeringMessage({type:'run_finished',payload:{executor:'local',status:'completed'}},'zh-CN');assert.match(done.text,/生成/);
});
test('an unbuilt prototype can open release review before there is any publication or execution',()=>{
 for(const lifecycle of [null,{}, {projectId:'p1',development:{current:false},execution:{}}]){
  const s=progressSnapshot({lifecycle});assert.equal(s.phase,'empty');assert.equal(s.completed,0);assert.equal(s.error,undefined);
 }
 assert.equal(progressSnapshot({lifecycle:{development:{current:true,plan:{current:true}}}}).phase,'prepared');
});

test('live Studio timestamps drive the clock after a reload and pending publication has no false failure',()=>{
 const events=[{runId:'r1',type:'run_started',time:start},{runId:'r1',type:'harness_checking',time:start}];
 const observedRun={id:'r1',status:'running'};
 assert.equal(progressSnapshot({observedRun,events,now:Date.parse(end)}).elapsed,65000);
 events.push({runId:'r1',type:'run_finished',time:end,payload:{status:'completed'}});
 const last={id:'r1',status:'completed'};
 const s=progressSnapshot({observedRun:last,events,lifecycleStale:true});
 assert.equal(s.phase,'syncing');assert.equal(s.elapsed,65000);assert.equal(s.matching,false);
 assert.equal(progressSnapshot({observedRun:last,events,lifecycle:life,currentDeployment:{status:'ready'}}).phase,'ready');
 assert.equal(progressSnapshot({observedRun:last,events,lifecycle:{execution:{latestRun:last},development:{current:true}},lifecycleStale:false}).phase,'review');
});

import {previousApplicationUrl} from '../agent-v1/ui/studio/lifecycle.js';
test('only the separate running predecessor of the same project has an old-version link',()=>{
 const url='http://127.0.0.1:43201';
 const previous={schema:'aisep-running-predecessor/1',status:'running',projectId:'p1',current:false,revision:'rev_001',buildHash:'a'.repeat(64),inputHash:'b'.repeat(64),url};
 const view={projectId:'p1',deployment:{schema:'aisep-project-deployment/1',projectId:'p1',scope:'source_generated_application',status:'stale',previous}};
 assert.equal(previousApplicationUrl(view,'p1'),url+'/');assert.equal(previousApplicationUrl(view,'other'),'');
 for(const changed of [{current:true},{projectId:'p2'},{revision:'x'},{buildHash:null},{status:'stopped'},{url:'https://example.invalid/'},{url:'http://127.0.0.1:65536'}]){
   assert.equal(previousApplicationUrl({...view,deployment:{...view.deployment,previous:{...previous,...changed}}},'p1'),'');
 }
});
import {desktopActions} from '../agent-v1/ui/studio/desktop.js';
test('the app panel offers setup and empty-copy export only for its own live deployment',()=>{
 const revision='rev_001',buildHash='b'.repeat(64),inputHash='a'.repeat(64),projectId='p_1';
 const d={revision,buildHash,inputHash,current:true,status:'running',projectId,desktop:{revision,buildHash,program:"E:\\Cam's team\\application\\manage.mjs",dataDirectory:"E:\\Cam's team\\data",database:"E:\\Cam's team\\data\\application.sqlite"}};
 const s=desktopActions(d,projectId,'zh-CN');assert.ok(s.download.endsWith('input='+inputHash));
 assert.match(s.setup,/Cam''s team/);assert.match(s.setup,/setup --data-dir/);assert.match(s.setup,/--lang zh-CN$/);assert.doesNotMatch(s.setup,/password/);
 assert.equal(desktopActions(d,'wrong'),null);
 for(const changes of [{current:false},{status:'stale'},{buildHash:'c'.repeat(64)},{desktop:null}])assert.equal(desktopActions({...d,...changes},projectId),null);
});

import {mountLocalApplicationView} from '../agent-v1/ui/studio/local-application.js';
test('a checked deployment takes precedence over an earlier local connection check and can switch projects',async t=>{
 const prior=globalThis.document;
 const el=()=>({dataset:{},children:[],setAttribute(){},addEventListener(){},append(...a){this.children.push(...a)},replaceChildren(...a){this.children=a}});
 globalThis.document={createElement:el};t.after(()=>{if(prior)globalThis.document=prior;else delete globalThis.document;});
 const root=el(),loads=[],native=[];
 const app=mountLocalApplicationView({root,locale:'zh-CN',requestTimeoutMs:100,
   api:(url,{signal})=>new Promise((resolve,reject)=>loads.push({url,signal,resolve,reject})),
   onFallback:({reset})=>{native.push(reset);root.replaceChildren({textContent:'running'});}});
 t.after(()=>app.destroy());
 const pending=app.update({projectId:'one',sourceIdentity:'oneA'});assert.equal(loads.length,1);
 app.update({projectId:'one',sourceIdentity:'oneA',preferDeployment:true});
 assert.equal(loads[0].signal.aborted,true);assert.equal(loads.length,1);assert.deepEqual(native,[true]);
 loads[0].reject(Error('old connection timed out'));await pending;assert.equal(root.children[0].textContent,'running');
 await app.update({projectId:'one',sourceIdentity:'oneB',preferDeployment:true});await app.refresh();assert.equal(loads.length,1);
 const newer=app.update({projectId:'two',sourceIdentity:'twoA'});assert.equal(loads.length,2);assert.match(root.children[0].textContent,/连接/);
 loads[1].reject(Error('timeout'));await newer;assert.match(root.children[0].children[1].textContent,/不可用/);
 const next=app.update({projectId:'one',sourceIdentity:'oneB',preferDeployment:true});await next;assert.equal(root.children[0].textContent,'running');assert.equal(loads.length,2);
});

test('a failed rehearsal keeps its translated reason after refresh without borrowing the build failure',()=>{
 const reasons=[{code:'DEPLOYMENT_UPGRADE_PRECHECK_FAILED',message:'Could not start'}];
 const lifecycle={...life,deployment:{previous:{revision:'rev_000'}}};
 const failed=progressSnapshot({lifecycle,currentDeployment:{status:'failed',reasons}});
 assert.equal(failed.phase,'deployFailed');assert.equal(failed.errorCode,reasons[0].code);assert.ok(failed.verified);
 assert.equal(progressSnapshot({lifecycle,currentDeployment:{status:'ready'}}).errorCode,undefined);
});
