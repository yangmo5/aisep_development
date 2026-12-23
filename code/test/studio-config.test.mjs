import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildSystemPromptV2, loadPromptSections, PROMPT_PROFILES} from '../agent-v1/server/engine2/prompt.mjs';
import {buildV2SpecialistPrompt} from '../agent-v1/server/requirements/space/agents/workflow/v2/specialists.mjs';
import {ProjectTitleService} from '../agent-v1/server/core/project-title-service.mjs';
import {spawn,execFile} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {createInterface} from 'node:readline';
import {runHardChecks} from '../agent-v1/server/engine2/hard-checks.mjs';

const config=()=>import('../studio-config.mjs');
function fixture(t,body='') {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-config-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,'.env'),body);
  return dir;
}

test('Studio configuration applies .env then process and explicit launch options without exposing model credentials',async t=>{
  const {readStudioConfig}=await config();
  const root=fixture(t,`export AISEP_STUDIO_PORT="4319"
AISEP_STUDIO_DATA_DIR="data/本地 项目"
AISEP_REQUIREMENTS_WORKFLOW=coordinator-v2
AISEP_REQUIREMENTS_MAX_CALLS=14
AISEP_MAX_MODEL_CALLS=17
AISEP_MAX_TOOL_CALLS=39
AISEP_TOKEN_SOFT_LIMIT=52000
AISEP_PROMPT_PROFILE=full
AISEP_TITLE_MODE=first-prompt
DEEPSEEK_API_KEY=test-marker-not-a-real-key
`);
  const env={AISEP_STUDIO_PORT:'4320',AISEP_MAX_MODEL_CALLS:'21'};
  const {options,summary}=readStudioConfig({root,env,overrides:{port:'4321',workflow:'workflow-v3'}});
  assert.equal(options.port,4321);assert.equal(options.dataRoot,path.resolve(root,'data/本地 项目'));
  assert.equal(options.requirementsWorkflow.mode,'workflow-v3');assert.equal(options.requirementsWorkflow.limits.maxCalls,14);
  assert.equal(options.loopConfig.promptProfile,'full');assert.equal(options.loopConfig.maxModelCalls,21);
  assert.equal(options.loopConfig.maxToolCalls,39);assert.equal(options.loopConfig.tokenSoftLimit,52000);
  assert.equal(summary.titleMode,'first-prompt');assert.equal(summary.generation.maxModelCalls,21);
  assert.doesNotMatch(JSON.stringify(summary),/test-marker|API_KEY|BASE_URL|PROVIDERS/);
  assert.deepEqual(env,{AISEP_STUDIO_PORT:'4320',AISEP_MAX_MODEL_CALLS:'21'});
  assert.equal(readStudioConfig({root,env}).options.port,4320);
  assert.equal(readStudioConfig({root,env:{}}).options.port,4319);
});

test('Studio uses the real defaults and keeps workflow and engineering budgets separate',async t=>{
  const {readStudioConfig}=await config();const root=fixture(t);
  const {options,summary}=readStudioConfig({root,env:{}});
  assert.equal(options.engine,'v2');assert.equal(options.host,'127.0.0.1');assert.equal(options.port,4318);
  assert.equal(options.narrativeGate,'advisory');assert.equal(options.loadEnv,false);
  assert.equal(options.requirementsWorkflow.mode,'workflow-v3');assert.equal(options.requirementsWorkflow.limits.maxCalls,120);
  assert.equal(options.requirementsWorkflow.orchestrationLimits.softContextChars,64000);
  assert.equal(summary.titleMode,'local');assert.equal(options.env.AISEP_TITLE_MODE,'local');
  assert.equal(options.loopConfig.promptProfile,'concise');assert.ok(!fs.existsSync(options.dataRoot));
  for(const [mode,maxCalls] of [['classic',12],['coordinator-v2',24]]) {
    const alt=readStudioConfig({root,env:{AISEP_REQUIREMENTS_WORKFLOW:mode,AISEP_MAX_MODEL_CALLS:'7'}}).options;
    assert.equal(alt.requirementsWorkflow.limits.maxCalls,maxCalls);assert.equal(alt.loopConfig.maxModelCalls,7);
    assert.ok(!alt.requirementsWorkflow.orchestrationLimits);
  }
  assert.notEqual(options.studioInstanceId,readStudioConfig({root,env:{},overrides:{dataDir:'another'}}).options.studioInstanceId);
  assert.notEqual(options.studioInstanceId,readStudioConfig({root,env:{AISEP_V1_MODEL:'other-model'}}).options.studioInstanceId);
  assert.equal(options.studioInstanceId,readStudioConfig({root,env:{DEEPSEEK_API_KEY:'dummy'}}).options.studioInstanceId);
});

test('copying the Studio sample keeps built-in defaults and workflow-specific limits',async t=>{
  const {readStudioConfig}=await config();
  const root=fixture(t);
  const defaults=readStudioConfig({root,env:{}});
  fs.copyFileSync(new URL('../.env.example',import.meta.url),path.join(root,'.env'));
  const sample=readStudioConfig({root,env:{}});
  assert.deepEqual(sample.summary,defaults.summary);
  assert.equal(sample.studioInstanceId,defaults.studioInstanceId);
  assert.equal(readStudioConfig({root,env:{},overrides:{workflow:'classic'}}).summary.requirementsMaxCalls,12);
});

test('mistyped budget, workflow, title and prompt options are rejected before launch',async t=>{
  const {readStudioConfig}=await config();const root=fixture(t);
  for(const [key,value] of Object.entries({AISEP_MAX_MODEL_CALLS:'0',AISEP_MAX_TOOL_CALLS:'1.5',AISEP_TOKEN_SOFT_LIMIT:'x',AISEP_REQUIREMENTS_MAX_CALLS:'-1',AISEP_STUDIO_PORT:'65536',AISEP_REQUIREMENTS_WORKFLOW:'workflow-v4',AISEP_TITLE_MODE:'expensive',AISEP_PROMPT_PROFILE:'ful',AISEP_GENERATION_EXECUTOR:'wrong'})){
    assert.throws(()=>readStudioConfig({root,env:{[key]:value}}),new RegExp(key));
  }
  assert.throws(()=>readStudioConfig({root,env:{AISEP_NARRATIVE_GATE:'none'}}),{code:'WORKFLOW_CONFIG_INVALID'});
  assert.throws(()=>readStudioConfig({root,env:{AISEP_ORCHESTRATION_HARD_CONTEXT_CHARS:'4000'}}),{code:'WORKFLOW_LIMITS_INVALID'});
});

test('a local project title costs no model call and a manual title stays pinned',async()=>{
  let calls=0,project={id:'p',title:'Untitled project',titleSource:'fallback'};
  const store={readProject:()=>project,updateProject:(_,update)=>project=update(project)};
  const service=new ProjectTitleService({store,events:{read:()=>[]},config:{mode:'local'},modelClient:{async chat(){calls++;return {content:'from provider'};}}});
  await service.onUserMessage('p','花店订单看板');assert.equal(calls,0);assert.equal(project.title,'花店订单看板');
  await service.onUserMessage('p','把字数上限改成十个');assert.equal(project.title,'花店订单看板');assert.equal(calls,0);
  project={...project,title:'手工命名',titleSource:'user'};
  await service.onUserMessage('p','新消息');assert.equal(project.title,'手工命名');assert.equal(calls,0);
});

test('active extraction and both v2 profiles reserve questions for unresolved business decisions',()=>{
  const [extractor]=buildV2SpecialistPrompt('extractor',{evidence:{sources:[]}});
  assert.match(extractor.content,/desktop browser/i);assert.match(extractor.content,/already answered/i);
  const dir=fileURLToPath(new URL('../agent-v1/prompts/v2/',import.meta.url));
  for(const profile of PROMPT_PROFILES){
    const sections=loadPromptSections(dir,{profile});
    const prompt=buildSystemPromptV2({sections,profile,phase:'clarify',visibleTools:['ask_user']});
    assert.match(prompt,/zero questions/i);assert.match(prompt,/user.s language/i);
    assert.doesNotMatch(Object.values(sections).join('\n'),/8–16REQ|eight to sixteen|three improvements|≥3 improvements|at least three AI assumptions|≥3 AI assumptions/i);
    assert.match(sections.workflow,/review_plan/);assert.match(sections.delivery,/record_acceptance/);
  }
});

const execute=promisify(execFile);
test('Studio can reuse an identical instance but refuses a different store or workflow on its port',{timeout:45000},async t=>{
  const root=fixture(t),dataDir=path.join(root,'本地 项目');
  const entry=fileURLToPath(new URL('../studio.mjs',import.meta.url));
  const args=[entry,'--workflow=classic',`--data-dir=${dataDir}`];
  const opts={windowsHide:true,timeout:15000,env:{...process.env,DEEPSEEK_API_KEY:'',AISEP_GENERATION_EXECUTOR:'internal'}};
  const {stdout}=await execute(process.execPath,[...args,'--check-config'],opts);
  assert.equal(JSON.parse(stdout).dataRoot,dataDir);assert.ok(!fs.existsSync(dataDir));
  const child=spawn(process.execPath,[...args,'--port=0'],{...opts,timeout:40000});
  const done=once(child,'exit');
  let error='';child.stderr.on('data',chunk=>{error+=chunk;});
  const lines=createInterface({input:child.stdout});
  try {
    let url;
    for await(const line of lines){
      url=line.match(/^AISEP Studio (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if(url)break;
    }
    assert.ok(url,error||'Studio exited before listening');
    const port=new URL(url).port;
    const health=await (await fetch(`${url}/api/health`)).json();
    assert.ok(health.ok);assert.match(health.studioInstanceId,/^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(health).includes('本地 项目'));
    const reuse=await execute(process.execPath,[...args,`--port=${port}`,'--reuse'],opts);
    assert.match(reuse.stdout,/already running/);
    if(process.platform==='win32'){
      const script=fileURLToPath(new URL('../../start-aisep.ps1',import.meta.url));
      const result=await execute('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',script,'-Legacy','-NoBrowser','-DataDir',dataDir,'-Port',port,'-Workflow','classic'],opts);
      assert.match(result.stdout,/already running/);
    }
    for(const change of ['--workflow=workflow-v3',`--data-dir=${path.join(root,'other')}`]) {
      await assert.rejects(execute(process.execPath,[...args,`--port=${port}`,'--reuse',change],opts),/busy or runs a different configuration/);
    }
    assert.ok(!fs.existsSync(path.join(root,'other')));
    assert.equal((await fetch(url)).status,200);
  } finally {
    lines.close();if(child.exitCode===null)child.kill();await done;
  }
});

test('a small well-sourced task needs no invented assumptions or unrelated REQs',async t=>{
  const dir=fixture(t);fs.mkdirSync(path.join(dir,'workspace'));
  const file=path.join(dir,'workspace','requirements.md');
  const check=async markdown=>{
    fs.writeFileSync(file,markdown);
    const report=await runHardChecks({pid:'p',store:{projectDir:()=>dir},previewBaseUrl:'http://127.0.0.1:4318',browser:{open(){throw new Error('Document-only test');}}});
    return {check:report.checks.find(item=>item.id==='requirement-quality'),metrics:report.metrics.requirementQuality};
  };
  const doc='# 版本 v1.0\n## 用户原话\n1. 记录任务\n## REQ-1 新建\n来源 1\n规则 输入名称，空白拒绝\n验收 展示名称\n## AI 假设\n- 暂无\n## 不做范围\n- 不共享\n- 不导出\n## 备注\n- 仅用于测试';
  const good=await check(doc);
  assert.equal(good.check.level,'info',good.check.evidence);
  assert.deepEqual(good.metrics,{reqCount:1,issues:0,assumptionCount:0,outOfScopeCount:2});
  assert.equal((await check(doc.replace('- 不导出',''))).check.level,'warn');
  assert.equal((await check(doc.replace('来源 1',''))).check.level,'warn');
  assert.equal((await check('')).check.level,'fail');
});

test('Studio names a new project once from its installed draft and leaves explicit and older names alone',async()=>{
  const names=await import('../agent-v1/ui/shared/project-title.js');
  const fallback=names.projectOpening('我们是个小组，想记录制作进度。按截止日提醒。');
  assert.deepEqual(fallback,{title:'我们是个小组，想记录制作进度',titleSource:'opening'});
  assert.deepEqual(names.projectOpening('**项目名称：夏日专辑**\n记录制作进度。'),{title:'夏日专辑'});
  assert.deepEqual(names.projectOpening('Project name: Sunday Mix\nTake notes.'),{title:'Sunday Mix'});
  let project={id:'p',...fallback};const store={readProject:()=>project,updateProject:(_,update)=>project=update(project)};
  const service=new ProjectTitleService({store,events:{read:()=>[]}});
  service.onPrototype('p','   ');assert.equal(project.title,fallback.title);
  service.onPrototype('p',' 制作进度\n 看板 ');assert.equal(project.title,'制作进度 看板');assert.equal(project.titleSource,'prototype');
  service.onPrototype('p','另一个建议');assert.equal(project.title,'制作进度 看板');
  for(const titleSource of ['user','provider',undefined]){
    project={...project,title:'用户决定',titleSource};service.onPrototype('p','自动标题');assert.equal(project.title,'用户决定');
  }
});

test('the experimental intent gate is an exclusive opt-in on both Studio launchers',async t=>{
  const {readStudioConfig}=await config(),root=fixture(t);
  const ids=new Set();
  for(const [key,unified,open,intent] of [['unified',true,false,false],['open',true,true,false],['intent',true,false,true],['classic',false,false,false]]){
    const {options,summary}=readStudioConfig({root,env:{AISEP_STUDIO_INTAKE:key}});
    assert.equal(summary.intake,key);ids.add(options.studioInstanceId);
    assert.deepEqual([options.unifiedIntake,options.openDecisions,options.intentFirst],[unified,open,intent]);
  }
  assert.equal(ids.size,4);assert.equal(readStudioConfig({root,env:{}}).summary.intake,'unified');
  assert.throws(()=>readStudioConfig({root,env:{AISEP_STUDIO_INTAKE:'intend'}}),/AISEP_STUDIO_INTAKE/);
});

test('new-project backend is opt-in, checked and part of Studio instance identity',async t=>{
  const {readStudioConfig}=await config(),root=fixture(t);
  const normal=readStudioConfig({root,env:{}});
  const pilot=readStudioConfig({root,env:{AISEP_STUDIO_TRIAL_BACKEND:'rdl-v2'}});
  assert.equal(normal.options.newTrialBackend,'legacy');
  assert.equal(pilot.options.newTrialBackend,'rdl-v2');
  assert.equal(readStudioConfig({root,env:{AISEP_STUDIO_TRIAL_BACKEND:'kernel'}}).options.newTrialBackend,'kernel');
  assert.notEqual(normal.options.studioInstanceId,pilot.options.studioInstanceId);
  assert.throws(()=>readStudioConfig({root,env:{AISEP_STUDIO_TRIAL_BACKEND:'unknown'}}),/AISEP_STUDIO_TRIAL_BACKEND/);
});

test('React Studio resolves the Kernel and its frontend-specific identity without Vite',async t=>{
  const root=fixture(t,'AISEP_STUDIO_PORT=4322\nAISEP_STUDIO_TRIAL_BACKEND=rdl-v2\n');
  const {readStudioConfig}=await config();
  const env={AISEP_STUDIO_PORT:'4320',AISEP_REQUIREMENTS_WORKFLOW:'workflow-v3',AISEP_STUDIO_TRIAL_BACKEND:'legacy'};
  const overrides={port:'0',workflow:'classic',dataDir:'data/本地 项目'};
  const {options,summary}=readStudioConfig({root,env,overrides,frontend:'react'});
  assert.equal(summary.frontend,'react');
  assert.equal(summary.newTrialBackend,'kernel');
  assert.equal(options.env.AISEP_STUDIO_TRIAL_BACKEND,'kernel');
  assert.equal(summary.port,0);
  assert.equal(options.requirementsWorkflow.mode,'classic');
  assert.equal(summary.dataRoot,path.resolve(root,overrides.dataDir));
  assert.ok(!fs.existsSync(summary.dataRoot));
  assert.equal(readStudioConfig({root,env,frontend:'react'}).summary.port,4320);
  const fromFile=readStudioConfig({root,env:{},frontend:'react'}).summary;
  assert.equal(fromFile.port,4322);
  assert.equal(fromFile.newTrialBackend,'kernel');
  assert.equal(readStudioConfig({root,env:{}}).summary.newTrialBackend,'rdl-v2');

  const traditional=readStudioConfig({root,env:{...env,AISEP_STUDIO_TRIAL_BACKEND:'kernel'},overrides});
  assert.equal(traditional.summary.newTrialBackend,'kernel');
  assert.notEqual(traditional.options.studioInstanceId,options.studioInstanceId);
  assert.equal(env.AISEP_STUDIO_TRIAL_BACKEND,'legacy');
});
