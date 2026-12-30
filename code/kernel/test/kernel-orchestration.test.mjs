import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../../server/index.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { tempFile } from './database.mjs';
import { exampleExpectations } from './expectation-simulation.mjs';

const fetchStudio = globalThis.fetch;
const conversation = project => `/${project}/requirement-space/conversation`;
const collaboration = project => `${conversation(project)}?orchestration=1`;
const kernel = project => `/${project}/requirement-space/kernel`;
const workbench = project => `/${project}/requirement-space/workbench`;
const sample = () => JSON.parse(readFileSync(new URL('fixtures/board/L0.json',import.meta.url)));
const html = '<html><head><title>业务试用</title></head><body>PRIVATE-page</body></html>';

function fixtureClient(initial) {
  const sent = [];
  return { model:'deepseek-flash', sent, async chat(turns, tools, options) {
    const input = JSON.parse(turns.at(-1).content);
    sent.push({ effort:options.reasoningEffort });
    const output = input.sources ? exampleExpectations(input) : input.direction ? html : initial;
    return { content:typeof output === 'string' ? output : JSON.stringify(output), usage:{ total_tokens:7 } };
  } };
}

function studio(t, options = {}) {
  let app;
  t.after(() => app?.close());
  const dataRoot = dirname(tempFile(t));
  return {
    async start(override) {
      await app?.close();
      app = createApp({ dataRoot, newTrialBackend:'kernel', engine:'v2', loadEnv:false, ...options, ...override });
      await app.listen();
      return app;
    },
    async request(path, { body, headers, method = body ? 'POST' : 'GET' } = {}) {
      const response = await fetchStudio(`${app.baseUrl}/api/projects${path}`, { method,
        headers: { ...(body && { 'content-type':'application/json' }), ...headers },
        ...(body && { body:JSON.stringify(body) }) });
      return { status:response.status, cache:response.headers.get('cache-control'), value:await response.json() };
    },
  };
}

function usage(projectDir) {
  const root = join(projectDir, 'kernel');
  return readdirSync(root, { recursive:true }).filter(name => name.endsWith('usage.jsonl'))
    .flatMap(name => readFileSync(join(root,name), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse))
    .filter(entry => entry.event === 'call');
}

test('Studio enables collaboration without model injection and preserves actual call facts across failure and restart',
  { timeout:15000 }, async t => {
    const testEnv = { DEEPSEEK_API_KEY:'disposable-model-key', DEEPSEEK_BASE_URL:'http://127.0.0.1:1/v1',
      AISEP_V1_MODEL:'deepseek-flash', AISEP_V1_MODEL_TIMEOUT_MS:'4000' };
    const original = Object.fromEntries(Object.keys(testEnv).map(key => [key,process.env[key]]));
    Object.assign(process.env, testEnv);
    t.after(() => {
      for (const [key,value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    const submitted = Promise.withResolvers(), release = Promise.withResolvers(), observed = [];
    t.mock.method(globalThis,'fetch',async (url, options) => {
      assert.equal(String(url), testEnv.DEEPSEEK_BASE_URL + '/chat/completions');
      const payload = JSON.parse(options.body);
      observed.push({ model:payload.model, effort:payload.reasoning_effort });
      if (observed.length === 1) {
        submitted.resolve();
        await release.promise;
      }
      if (observed.length === 2) return new Response('PRIVATE-transport-body',{ status:503 });
      return Response.json({ choices:[{ message:{ content:JSON.stringify({turn:{reply:'PRIVATE-model-reply'}}),
        reasoning_content:'PRIVATE-reasoning' }, finish_reason:'stop' }], usage:{ prompt_tokens:13,completion_tokens:18,total_tokens:31 } });
    });
    const { start, request } = studio(t);
    const app = await start();
    const { value:{ project } } = await request('',{ body:{ title:'协作记录' } });
    const projectDir = app.store.projectDir(project.id), root = join(projectDir, 'kernel');
    const list = () => request(collaboration(project.id));
    assert.equal(existsSync(root), false);
    assert.deepEqual(await list(), { status:200,cache:'no-store',value:{ runs:[] } });
    assert.equal(existsSync(root), false);
    assert.equal((await request(collaboration(project.id),{ body:{ requestId:'write-query',text:'不得发送' } })).status,405);
    assert.equal((await request(collaboration(project.id),{ headers:{ origin:'http://localhost:1' } })).status,403);
    assert.equal((await request(collaboration('p_20000101_abcdef'))).status,404);
    assert.equal(observed.length,0);

    const submit = id => request(conversation(project.id),{ body:{ requestId:id,intent:'question',text:'PRIVATE-user-input' } });
    const inFlight = submit('first');
    let active;
    try {
      await Promise.race([submitted.promise,inFlight.then(() => assert.fail('the turn finished before its model request'))]);
      const {value:{runs}} = await list();
      [active] = runs;
      assert.equal(active.requestId,'first');
      assert.equal(active.status,'running');
      assert.equal(active.mode,'live');
      assert.equal(active.finishedAt,undefined);
      // Flash first-pass effort policy uses 'low' on initial call (escalating to 'high' on retry)
      assert.deepEqual(active.nodes.map(node => [node.executor,node.status,node.model,node.effort,node.tokens,node.ms]),
        [['model','running','deepseek-flash','low',undefined,undefined]]);
      assert.equal((await request(`${conversation(project.id)}?progress=first`)).value.running,true);
    } finally { release.resolve(); }
    const accepted = await inFlight;
    assert.equal(accepted.status,200);
    assert.equal(accepted.value.turn.status,'answered');
    assert.ok(accepted.value.turn.workSteps.length > 1);
    const {value:{runs:[first]}} = await list();
    assert.equal(first.id,active.id);
    assert.equal(first.status,'completed');
    assert.equal(first.route,'direct');
    assert.equal(first.source,'model');
    assert.equal(first.nodes.length,1);
    const [bill] = usage(projectDir);
    assert.deepEqual([first.nodes[0].tokens,first.nodes[0].ms,first.nodes[0].model,first.nodes[0].effort],
      [bill.tokens,bill.ms,bill.model,bill.reasoningEffort]);
    assert.deepEqual(observed[0],{ model:'deepseek-flash',effort:'low' });

    const journal = join(root,'conversation.json'), beforeFailure = readFileSync(journal,'utf8');
    const rejected = await submit('retry');
    assert.equal(rejected.status,409);
    assert.equal(rejected.value.error,'MODEL_ERROR');
    assert.equal(readFileSync(journal,'utf8'),beforeFailure);
    const {value:{runs:beforeRestart}} = await list();
    const failed = beforeRestart.find(run => run.requestId === 'retry');
    assert.equal(failed.status,'failed');
    assert.equal(failed.nodes[0].code,'MODEL_ERROR');
    assert.equal(failed.nodes[0].tokens,null);
    assert.equal(failed.nodes[0].ms,usage(projectDir).at(-1).ms);
    assert.doesNotMatch(JSON.stringify(beforeRestart),/PRIVATE|disposable-model-key|127\.0\.0\.1/);

    const restarted = await start({ newTrialBackend:'legacy' });
    assert.deepEqual((await list()).value.runs,beforeRestart);
    const legacy = (await request('',{ body:{ title:'其他项目' } })).value.project;
    assert.deepEqual((await request(collaboration(legacy.id))).value,{ runs:[] });
    assert.equal(restarted.store.projectDir(project.id),projectDir);
    assert.equal(observed.length,2);
    const retry = await submit('retry');
    assert.equal(retry.status,200);
    assert.deepEqual(await submit('retry'),retry);
    const {value:{runs:all}} = await list();
    assert.equal(all.length,3);
    assert.deepEqual(all.filter(run => run.requestId === 'retry').map(run => run.status),['failed','completed']);
    assert.equal(new Set(all.map(run => run.id)).size,3);
    assert.equal((await request(conversation(project.id))).value.turns.length,2);
    assert.equal(observed.length,3);
  });

test('the confirmed export graph uses the adopted version and keeps old conversation clients and trial data intact',
  { timeout:15000 }, async t => {
    let calls = 0;
    const modelClient = { model:'deepseek-flash', async chat() {
      calls++;
      return { content:JSON.stringify({turn:{reply:'PRIVATE-existing-answer'}}), usage:{ total_tokens:9 } };
    } };
    const { start, request } = studio(t,{ modelClient,orchestration:true });
    const app = await start();
    async function existingProject() {
      const {value:{project}} = await request('',{ body:{ title:'旧工作版' } });
      const projectDir = app.store.projectDir(project.id), contract = sample();
      const old = createKernelTrial(projectDir,{ modelClient:fixtureClient(contract),inspect:async () => ({ controls:[] }) });
      try { await old.submit({ requestId:'before-collaboration',text:contract.sources.at(-1).text }); }
      finally { old.close(); }
      return { project,projectDir };
    }
    const {project,projectDir} = await existingProject();
    const list = () => request(collaboration(project.id));
    assert.deepEqual((await list()).value,{ runs:[] });
    const oldTurns = (await request(conversation(project.id))).value.turns;
    assert.ok(oldTurns[0].workSteps.length > 1);
    const {value:{kernel:{session},workingDraft}} = await request(workbench(project.id));
    const body = { method:'export',session,number:workingDraft.revision,hash:workingDraft.hash };
    const exported = change => request(kernel(project.id),{ body:{ ...body,...change } });
    assert.equal((await exported()).value.error,'EXPORT_CONFIRMATION');
    assert.equal((await exported({ confirmed:true,hash:'old' })).value.error,'STALE_BASE');
    assert.equal((await exported({ confirmed:true,session:'old' })).value.error,'STALE_BASE');
    assert.equal(existsSync(join(projectDir,'exports')),false);
    assert.deepEqual((await list()).value,{ runs:[] });
    assert.equal(calls,0);

    const written = await request(kernel(project.id),{ body:{ method:'command',session,actor:'guest-1',id:'post',
      input:{ body:'PRIVATE-trial-row' } } });
    assert.equal(written.value.status,'ok');
    const journal = join(projectDir,'kernel','conversation.json'), before = readFileSync(journal,'utf8');
    const { status,value:receipt } = await exported({ confirmed:true,requestId:'export-v1' });
    assert.equal(status,200);
    assert.equal(receipt.number,workingDraft.revision);
    assert.equal(receipt.hash,workingDraft.hash);
    assert.equal(receipt.start,'node app/server.mjs');
    assert.ok(existsSync(join(receipt.directory,'release-manifest.json')));
    assert.equal(existsSync(join(receipt.directory,'data')),false);
    assert.equal(readFileSync(journal,'utf8'),before);

    const {value:{runs:[delivery]}} = await list();
    assert.equal(delivery.requestId,'export-v1');
    assert.equal(delivery.kind,'delivery');
    assert.equal(delivery.mode,'local');
    assert.equal(delivery.status,'completed');
    assert.equal(delivery.reason,'DELIVERY_TARGET_UNKNOWN');
    assert.equal(delivery.source,'kernel');
    assert.equal(delivery.events.find(event => event.type === 'decision').source,'kernel');
    assert.deepEqual(delivery.nodes.map(node => node.taskId),
      ['assemble','package','checkPackage','handoff','acceptance.native','checkFinal','authorization','deliver']);
    const byTask = Object.fromEntries(delivery.nodes.map(node => [node.taskId,node]));
    const { assemble,package:pkg,checkPackage:check,handoff,'acceptance.native':acceptance,checkFinal,authorization,deliver } = byTask;
    assert.deepEqual(pkg.dependsOn,[assemble.id]);
    assert.deepEqual(new Set(check.dependsOn),new Set([assemble.id,pkg.id]));
    assert.ok(handoff.dependsOn.includes(pkg.id));
    assert.ok(acceptance.dependsOn.includes(check.id) && acceptance.dependsOn.includes(handoff.id));
    assert.ok(checkFinal.dependsOn.includes(acceptance.id));
    assert.ok(authorization.dependsOn.includes(checkFinal.id));
    assert.ok(deliver.dependsOn.includes(authorization.id) && deliver.dependsOn.includes(pkg.id));
    assert.equal(delivery.deliveryEvidence.acceptance.status,'passed');
    assert.equal(delivery.deliveryEvidence.acceptance.executions,1);
    assert.ok(delivery.nodes.every(node => node.executor === 'kernel' && node.tokens === undefined));
    assert.doesNotMatch(JSON.stringify(delivery),/PRIVATE|[A-Za-z]:[\\/]/);
    assert.equal(calls,0);

    const followUp = await request(conversation(project.id),{ body:{ requestId:'existing',text:'PRIVATE-existing-input' } });
    assert.equal(followUp.value.turn.status,'answered');
    const {value:{runs}} = await list();
    const recent = runs.find(run => run.requestId === 'existing');
    assert.equal(recent.mode,'simulated');
    assert.equal(recent.nodes[0].tokens,9);
    assert.equal(calls,1);
    assert.deepEqual((await request(conversation(project.id))).value.turns[0],oldTurns[0]);

    const broken = await existingProject();
    writeFileSync(join(broken.projectDir,'exports'),'test obstruction',{ flag:'wx' });
    const {value:review} = await request(workbench(broken.project.id));
    const failed = await request(kernel(broken.project.id),{ body:{ method:'export',session:review.kernel.session,
      number:review.workingDraft.revision,hash:review.workingDraft.hash,confirmed:true } });
    assert.equal(failed.status,409);
    const {value:{runs:[aborted]}} = await request(collaboration(broken.project.id));
    assert.equal(aborted.status,'failed');
    assert.ok(aborted.nodes.some(node => node.status === 'failed'));
    const withheld = aborted.nodes.find(node => node.stage === 'deliver');
    assert.equal(withheld.status,'failed');
    assert.ok(withheld.startedAt);
    assert.equal(aborted.deliveryEvidence.acceptance.status,'passed');
    assert.equal(calls,1);
  });

test('A and B attach per-call effort and time to actual model children, without billing their graph parents',
  { timeout:15000 }, async t => {
    let trial;
    t.after(() => trial?.close());
    const {start,request} = studio(t,{ modelClient:null });
    const app = await start();
    const {value:{project}} = await request('',{ body:{ title:'依赖' } });
    const projectDir = app.store.projectDir(project.id), contract = sample();
    const modelClient = fixtureClient({ ...contract,turn:{plan:{ method:'contract',tasks:[
      { use:'verify',effort:'high' }, { use:'render',after:['verify'],effort:'low' },
    ] } } });
    trial = createKernelTrial(projectDir,{ modelClient,orchestration:true,inspect:async () => ({controls:[]}) });
    const result = await trial.submit({ requestId:'serial',text:contract.sources.at(-1).text });
    assert.equal(result.status,'prototype');
    const {value:{runs:[run]}} = await request(collaboration(project.id));
    assert.ok(['VERIFY_THEN_VIEW','AFTER_CHECK'].includes(run.reason),run.reason);
    const verify = run.nodes.find(node => node.stage === 'verify');
    const render = run.nodes.find(node => node.stage === 'render');
    const install = run.nodes.find(node => node.stage === 'install');
    assert.deepEqual(render.dependsOn,[verify.id]);
    assert.deepEqual(install.dependsOn,[verify.id,render.id]);
    const models = run.nodes.filter(node => node.executor === 'model');
    assert.deepEqual(models.map(node => node.parentId),[undefined,verify.id,render.id]);
    // Flash first-pass defaults initial contract authoring to 'low'; explicit verify='high' and render='low' stay intact
    assert.deepEqual(models.map(node => node.effort),['low','high','low']);
    assert.deepEqual(modelClient.sent.map(call => call.effort),['low','high','low']);
    assert.deepEqual(models.map(node => [node.ms,node.tokens]),usage(projectDir).map(call => [call.ms,call.tokens]));
    assert.ok(run.nodes.filter(node => node.executor !== 'model').every(node => node.tokens === undefined));
    const inspection = run.nodes.find(node => node.stage === 'inspectView');
    assert.equal(inspection.parentId,render.id);
    assert.ok(run.events.every(event => event.code !== 'NODE_REFERENCE_UNKNOWN'));
  });

test('independent verification and rendering consume the accepted contract, and installation waits for both',
  { timeout:15000 }, async t => {
    let trial;
    t.after(() => trial?.close());
    const {start,request} = studio(t,{ modelClient:null });
    const app = await start();
    const {value:{project}} = await request('',{ body:{ title:'并行核验' } });
    const contract = sample();
    const initial = { ...contract, turn:{plan:{ method:'explore', tasks:[
      { use:'verify' }, { use:'render',after:[] },
    ] } } };
    const bothStarted = Promise.withResolvers(), finishWork = Promise.withResolvers();
    const lanes = new Set();
    let authoring = 0;
    const modelClient = { model:'deepseek-flash', async chat(turns) {
      const data = JSON.parse(turns.at(-1).content);
      let output;
      if (data.sources || data.direction) {
        lanes.add(data.sources ? 'verify' : 'render');
        if (lanes.size === 2) bothStarted.resolve();
        await finishWork.promise;
        output = data.sources ? exampleExpectations(data) : html;
      } else {
        authoring++;
        output = authoring === 1 ? { ...initial,scenarios:[] } : initial;
      }
      return { content:typeof output === 'string' ? output : JSON.stringify(output), usage:{ total_tokens:7 } };
    } };
    trial = createKernelTrial(app.store.projectDir(project.id),{ modelClient,orchestration:true,designReview:true,
      inspect:async () => ({controls:[]}) });
    const submitted = trial.submit({ requestId:'parallel',text:contract.sources.at(-1).text });
    const readRun = async () => (await request(collaboration(project.id))).value.runs[0];
    let verify, render;
    try {
      await Promise.race([bothStarted.promise,submitted.then(() => assert.fail('turn completed before both calls started')),
        wait(5000, null, {ref:false}).then(() => assert.fail('the two branches did not start together'))]);
      const {nodes} = await readRun();
      const drafts = nodes.filter(node => ['productDraft','contract'].includes(node.stage) && node.executor === 'model');
      assert.deepEqual(drafts.map(node => node.stage),['productDraft','contract']);
      const accepted = nodes.find(node => node.stage === 'contract' && node.executor === 'kernel');
      assert.ok(accepted,'A did not publish an accepted contract artifact');
      assert.equal(accepted.artifact,'contract.json');
      assert.equal(accepted.status,'completed');
      assert.deepEqual(accepted.dependsOn,[drafts[1].id]);
      verify = nodes.find(node => node.stage === 'verify');
      render = nodes.find(node => node.stage === 'render');
      for (const branch of [verify,render]) {
        assert.equal(branch.status,'running');
        assert.deepEqual(branch.dependsOn,[accepted.id]);
      }
      assert.equal(nodes.some(node => node.stage === 'install'),false);
    } finally { finishWork.resolve(); }
    assert.equal((await submitted).status,'prototype');
    const done = await readRun();
    const install = done.nodes.find(node => node.stage === 'install');
    assert.deepEqual(install.dependsOn,[verify.id,render.id]);
    assert.equal(install.status,'completed');
    assert.equal(done.status,'completed');
    assert.ok(done.events.every(event => event.code !== 'NODE_REFERENCE_UNKNOWN'));
  });
