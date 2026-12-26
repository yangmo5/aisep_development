import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { materialize, parseHtml } from '../../../../code/kernel/gen/pipeline.mjs';
import { uiPrompt, viewBindings } from '../../../../code/kernel/gen/prompts.mjs';
import { viewDirection } from '../../../../code/kernel/gen/view-design.mjs';
import { replay } from '../../../../code/kernel/runtime/replay.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { resolveModelConfig } from '../../../../code/agent-v1/server/model.mjs';
import { readStudioConfig } from '../../../../code/studio-config.mjs';
import { evidence, hash, isWithin, readJson, repo, repoPath, writeJson } from '../visual.mjs';

const priorRun = join(evidence, 'live-X02Z7O');
const root = dirname(evidence);
const text = path => readFileSync(path, 'utf8');
const digest = path => hash(readFileSync(path));
const lines = file => text(file).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const only = entries => { assert.equal(entries.length, 1); return entries[0]; };
const initial = (folder, id, arm) => readJson(join(folder, id, arm, 'request-1.json'));
const sum = (values, fn) => values.reduce((total, value) => total + fn(value), 0);
const claimKey = (model, request) => hash(JSON.stringify([model,request.effort,request.prompt,request.data]));
const anchor = join(evidence, 'live-requests');
const testFrame = {
  title: '画框用料计算', actor: 'maker-1', query: 'latestResult',
  states: {
    empty: [],
    first: [{ as: 'first', values: {widthCm: 37, heightCm: 58, frameCount: 4, totalCm: 760, totalMeters: '7.60'}, visible: { totalMeters: '^7\\.60$' } }],
    next: [{ as: 'next', values: {widthCm: 46, heightCm: 73, frameCount: 3, totalCm: 714, totalMeters: '7.14'}, visible: { totalMeters: '^7\\.14$' } }],
  },
  steps: [
    { state: 'empty', shot: '01-empty' },
    { command: 'calculate', input: {widthCm: 37, heightCm: 58, frameCount: 4}, keyboard: true, save: 'first', state: 'first', shot: '02-computed' },
    { reload: true, state: 'first', shot: '03-refreshed' },
    { command: 'calculate', input: {widthCm: 46, heightCm: 73, frameCount: 3}, save: 'next', state: 'next', shot: '04-recomputed' },
    { reload: true, state: 'next', shot: '05-latest' },
  ],
};

// Resolve only the audited synthetic turn. No process, API or project store is opened.
function frameCase() {
  const base = join(root, 'studio', 'frame');
  const receipt = readJson(join(base, 'receipt.json'));
  assert.ok(receipt.trialOnly && receipt.caseId === 'frame' && receipt.status === 'prototype' && receipt.currentVersion === 1);
  assert.equal(receipt.projectId, readJson(join(base, 'project.json')).projectId);
  const request = only(receipt.requests);
  assert.match(request.requestId, /^[a-f0-9-]{36}$/u);
  const folder = join(base, 'requests', request.requestId);
  const turn = readJson(join(folder, 'turn.json'));
  const launch = lines(join(root, 'studio-launch.jsonl')).filter(row => row.event === 'spawned' && row.startedAt < turn.createdAt).at(-1);
  assert.ok(launch?.origin === 'http://127.0.0.1:4385' && turn.requestId === request.requestId && turn.status === 'prototype');
  const model = join(folder, 'model', only(readdirSync(join(folder, 'model'))));
  const ledger = lines(join(model, 'usage.jsonl')).filter(row => row.event === 'call').sort((a,b) => a.call - b.call);
  const final = ledger.filter(row => row.stage === 'contract').at(-1);
  const drawing = ledger.filter(row => row.stage === 'ui').at(-1);
  assert.ok([final,drawing].every(row => row.mode === 'live' && row.finish === 'stop' && row.level === turn.requestId && /^raw\/\d+\.txt$/u.test(row.output)));
  assert.ok(final.call < drawing.call && drawing.reasoningEffort === 'low');
  const raw = join(model, final.output);
  const revision = readJson(raw);
  const source = join(folder,'snapshot','contract.json'), designSource = join(folder,'snapshot','design.json');
  const labelSource = join(folder,'snapshot','labels.json'), archive = join(folder,'generation','ui','index.html');
  const contract = readJson(source), design = readJson(designSource), labels = readJson(labelSource);
  assert.ok(same(contract, revision.contract) && same(contract, readJson(join(folder,'generation','contract.json'))));
  assert.ok(same(design, revision.design) && same(design,readJson(join(folder,'generation','design.json'))) && same(labels, revision.labels));
  assert.ok(design.direction?.focus && design.direction.action && design.direction.result && design.direction.tone && Object.keys(labels.inputs).length === 3);
  assert.ok(revision.extern?.computeTotal && contract.commands.some(op => op.impl?.extern === 'computeTotal'));
  assert.equal(parseHtml(text(join(model,drawing.output))), text(archive));
  const historical = { launch: launch.startedAt, sourceDigest: launch.source.sha256, request: request.requestId,
    revision: repoPath(raw), revisionHash: digest(raw), ui: repoPath(archive), uiHash: digest(archive),
    originalUiCalls: ledger.filter(row=>row.stage === 'ui').map(row=>({ call:row.call, promptTokens:row.promptTokens, effort:row.reasoningEffort })),
    finalDrawingAt: turn.workSteps.filter(step=>step.key==='drawing').at(-1).at, hasBrief: Boolean(turn.result.brief) };
  return { id:'frame', source, designSource, labelSource, contract, design, labels, archive, extern:revision.extern, historical, check:testFrame };
}

// Keep the original sequence of outcomes and add a stable-ID control and a deuce transition.
function extendCheck({id,check}) {
  if (id === 'food') {
    const twin = {...structuredClone(check.states.registered[0]), as:'twin'};
    check.states.two = [...check.states.registered,twin];
    check.states.claimed.push(twin);
    check.steps.splice(2,0,{...check.steps[1],save:'twin',keyboard:false,state:'two',shot:'03-identical'});
    check.steps[3].state = 'two';
    check.steps[4].requireEnabled = {command:'claimFood',target:'twin'};
    check.steps[5].requireEnabled = {command:'claimFood',target:'twin'};
  }
  if (id === 'score') {
    const playing = (l,r) => [{as:'game',values:{leftScore:l,rightScore:r,status:'playing',winner:'none'},visible:{leftScore:`^${l}$`,rightScore:`^${r}$`}}];
    const point = check.steps[2];
    Object.assign(check.states,{ deuce:playing(10,10), lead:playing(11,10), early:playing(10,0) });
    check.states.finished[0].values.leftScore = 12;
    check.states.finished[0].values.rightScore = 10;
    check.states.finished[0].visible.leftScore = '^12$';
    check.states.finished[0].visible.rightScore = '^10$';
    check.steps.splice(2,1,{...point, repeat:9,state:'early',shot:undefined},
      {...point,input:{side:'right'},choice:{field:'side',name:'右|\\bright\\b'},repeat:10,state:'deuce',shot:'03-deuce'},
      {...point, repeat:1,state:'lead',shot:'04-lead'}, {...point,repeat:1,shot:'05-finished'});
    check.steps.at(-2).shot = '06-reset';
  }
}

function verifyFrame(run, original, externDir) {
  const scenarioReport = replay(original.contract,original.contract.scenarios,{externDir});
  assert.ok(scenarioReport.passed && scenarioReport.scenarios.length);
  const actor = {id:'maker-1',roles:['maker']};
  const filename = join(run,'frame.sqlite');
  const observations = [];
  for (const step of testFrame.steps.filter(step=>step.command)) {
    const expected = testFrame.states[step.state][0].values;
    const {widthCm:w,heightCm:h,frameCount:n} = step.input;
    const cm = (w + h + w + h) * n;
    assert.ok(cm === expected.totalCm && (cm/100).toFixed(2) === expected.totalMeters);
    let saved;
    {
      using kernel = openKernel(original.contract, {filename,externDir});
      saved = kernel.command(step.command,actor,step.input);
      assert.equal(saved.status,'ok');
    }
    using reopened = openKernel(original.contract, {filename,externDir});
    const current = reopened.query(testFrame.query,actor);
    assert.deepEqual(current.rows,[{_id:saved.id,...expected}]);
    const denial = reopened.command('calculate',actor,{...step.input,frameCount:0});
    assert.ok(denial.status==='denied' && denial.code==='GUARD');
    assert.deepEqual(reopened.query(testFrame.query,actor),current);
    observations.push({input:step.input,expected,afterReopen:current.rows,denial,unchanged:true});
  }
  return {scenariosPassed:scenarioReport.scenarios.length,observations};
}

function proofOfArchive(item, arm, request, dir) {
  const from = join(priorRun,item.id,arm);
  const result = readJson(join(from,'result.json'));
  assert.ok(same(initial(priorRun,item.id,arm),request));
  if (result.status !== 'generated') {
    assert.ok(item.id === 'food' && arm === 'B' && result.code === 'UI_INVALID');
    return {status:'archive-unavailable',code:result.code,calls:0,archive:repoPath(from),originalAttempts:result.calls};
  }
  const original = join(from,'ui','index.html');
  assert.equal(digest(original),result.htmlHash);
  mkdirSync(join(dir,'ui'));
  writeFileSync(join(dir,'ui','index.html'),readFileSync(original),{flag:'wx'});
  return {status:'generated',calls:0,archive:repoPath(from),originalAttempts:result.attempts,htmlHash:result.htmlHash,uiFile:'ui/index.html'};
}

// The immutable claim is created before transport. Match by the very same wire input used in round one.
function priorCall(model, request) {
  const key = claimKey(model,request);
  const path = join(anchor,key+'.json');
  if (!existsSync(path)) return;
  const claim = readJson(path), where = resolve(repo,claim.run);
  assert.ok(isWithin(where,evidence) && claim.attempt === request.retry + 1);
  const file = join(where,`request-${claim.attempt}.json`);
  assert.ok(same(readJson(file),request));
  const call = only(lines(join(where,'usage.jsonl')).filter(row=>row.event==='call' && row.retry===request.retry));
  assert.ok(call.mode==='live' && call.stage==='ui' && call.model===model && call.reasoningEffort===request.effort && !call.error && /^raw\/\d+\.txt$/u.test(call.output));
  const output = join(where,call.output);
  return { content:text(output),record:{digest:key,source:repoPath(file),retry:request.retry,finish:call.finish,output:repoPath(output),outputHash:digest(output),actualCalls:0} };
}

// Lock the actual author turn that passed the first offline preflight. The product
// continues to supply view bindings, data, validation, CSS and metering.
const pinnedDir = join(evidence, 'dry-second-ZjXckY');
const pinnedManifest = join(pinnedDir, 'manifest.json');
const pinnedSection = join(pinnedDir,'layout-JBWlQu','ui-section.txt');
function sourceProof(sources) {
  const previous = readJson(join(priorRun,'manifest.json')).sources;
  const compared = ['code/kernel/gen/prompts.mjs','code/kernel/gen/view-design.mjs','code/kernel/client/aisep-base.css'].map(file => {
    const changed = previous[file] !== sources[file];
    assert.ok(changed,file);
    return {file,before:previous[file],current:sources[file],changed,modifiedAt:statSync(join(repo,file)).mtime.toISOString()};
  });
  const before = initial(priorRun,'food','C').prompt.split('\n先 const caps = await aisep.caps()')[0];
  assert.ok(before.length && before !== uiPrompt && before.length < initial(priorRun,'food','C').prompt.length);
  const actual = { compared, previousUiText:hash(before),currentUiText:hash(uiPrompt),
    previousUiOrigin:repoPath(join(priorRun,'food','C','request-1.json')),currentUiSection:hash(text(join(repo,'code/kernel/gen/prompts.mjs')).split('export const uiVisualGuidance = ')[1]),
    currentDirectionFunction:hash(viewDirection.toString()) };
  assert.ok(digest(pinnedManifest)==='caa7012e495df1d4ae4cec4eb6f14bfe6bd294fed3e153d7451b4dad0e8cde4a');
  const verified=readJson(pinnedManifest);
  const frozen=verified.sourceProof;
  assert.ok(hash(text(pinnedSection).split('export const uiVisualGuidance = ')[1])===frozen.currentUiSection);
  assert.ok(frozen.currentDirectionFunction===actual.currentDirectionFunction && frozen.previousUiText===actual.previousUiText);
  assert.ok(['code/kernel/gen/view-design.mjs','code/kernel/client/aisep-base.css','code/kernel/ui-check.mjs','code/kernel/ui-display.mjs']
    .every(file=>verified.sources[file]===sources[file]));
  return {...frozen, authorInputs:repoPath(pinnedDir), authorManifestHash:digest(pinnedManifest),
    authorSection:repoPath(pinnedSection), execution:actual};
}

function verifyDry(path, manifest, matrix) {
  const dir = resolve(path);
  assert.ok(dirname(dir) === evidence && /^dry-second-/u.test(basename(dir)));
  const dry = readJson(join(dir,'manifest.json'));
  const summary = readJson(join(dir,'summary.json'));
  assert.ok(dry.mode === 'dry-run' && summary.actualCalls === 0 && summary.complete);
  const saved=JSON.parse(JSON.stringify(manifest));
  for (const key of ['cases','arms','effort','sources','plan','sourceProof','frameChecks','configConsistent']) {
    if (!same(dry[key],saved[key])) throw Object.assign(new Error('preflight'),{code:'CHANGED_'+key.toUpperCase()});
  }
  for (const {item,arm,request} of matrix) assert.ok(same(initial(dir,item.id,arm),request));
  const validated = readdirSync(dir).filter(name=>/^check-/u.test(name) && existsSync(join(dir,name,'summary.json'))).filter(name=>{
    const report=readJson(join(dir,name,'summary.json'));
    return report.generation === basename(dir) && report.mode === 'dry-run' && manifest.plan.every(cell=>{
      if (cell.case==='food' && cell.arm==='B') return report.cells.some(row=>row.case==='food' && row.arm==='B' && !row.checked);
      return ['studio','standalone'].every(surface=>report.cells.some(row=>row.case===cell.case && row.arm===cell.arm && row.surface===surface && row.checked && row.passed));
    });
  });
  assert.ok(validated.length,'A full offline browser pass is required');
  return repoPath(join(dir,validated.at(-1),'summary.json'));
}

export async function runSecond(api) {
  const { live,temp,preflight,componentFiles,frozen,arms,effort,archivedCases,snapshot,previewInput,requestFor,configuredModel,execute,guidance } = api;
  const start = new Date().toISOString();
  const run = mkdtempSync(join(evidence,live?'live-second-':'dry-second-'));
  process.stdout.write(repoPath(run)+'\n');
  const old = await import(pathToFileURL(frozen).href);
  const protectedFiles = [...componentFiles,repoPath(frozen),repoPath(import.meta.filename),repoPath(join(root,'visual-check.mjs')),
    'code/kernel/gen/design.mjs','code/kernel/client/aisep-client.js','code/kernel/client/page.mjs',
    'code/agent-v1/ui/studio/studio.css','code/agent-v1/ui/studio/kernel-trial.css'];
  const sources = Object.fromEntries(protectedFiles.map(file=>[file,digest(join(repo,file))]));
  const sourceReview = sourceProof(sources);
  const frame = frameCase();
  frame.externDir = materialize(temp,frame.contract,frame.extern);
  const frameChecks = verifyFrame(temp,frame,frame.externDir);
  const settings = configuredModel();
  let configConsistent = false;
  try {
    const vars = readStudioConfig().options.env;
    const {apiKey,baseUrl,model,timeoutMs} = resolveModelConfig(vars);
    configConsistent = same(settings,{apiKey,baseUrl,model,timeoutMs,deadline:vars.AISEP_V1_MODEL_TIMEOUT_MS});
  } catch { /* No private configuration in errors or assertions. */ }
  assert.ok(configConsistent,'MODEL_CONFIG_CHANGED');
  const cases = [], matrix = [], plan = [];
  for (const original of [...archivedCases(),frame]) {
    extendCheck(original);
    const item = snapshot(run,original);
    const {id} = item;
    if (item.extern) {
      writeJson(join(item.dir,'extern.json'),item.extern);
      item.externDir = materialize(item.dir,item.contract,item.extern);
    }
    item.frozenPrompt = old.uiPrompt + '\n' + old.viewBindings(item.contract);
    const input = await previewInput(item);
    const binding = '\n'+viewBindings(item.contract);
    const pinned = initial(pinnedDir,id,'C');
    assert.ok(input.prompt === uiPrompt+binding && pinned.prompt.endsWith(binding));
    assert.ok(hash(pinned.prompt.slice(0,-binding.length))===sourceReview.currentUiText);
    item.pinned = {production:input.prompt,instruction:pinned.prompt,direction:pinned.data.direction};
    const requests = arms.map(arm=>requestFor(item,arm,input.stage,input.prompt,input.data,0));
    const [a,b,c] = requests;
    const {direction,...shared} = c.data;
    assert.ok(same(a.data,b.data) && same(a.data,shared) && same(shared,{contract:item.business,design:item.design,...(item.labels && {labels:item.labels})}));
    assert.ok(!Object.hasOwn(a.data.contract,'scenarios') && a.prompt===item.frozenPrompt && b.prompt===a.prompt+'\n'+guidance);
    assert.ok(c.prompt === pinned.prompt && same(direction,viewDirection(item)) && direction.checks.length);
    assert.ok(requests.every(request=>request.effort==='low' && request.retry===0 && request.stage==='ui'));
    let delta;
    if (id === 'frame') {
      assert.ok(same(direction.business,item.design.direction) && item.historical.hasBrief && !Object.hasOwn(c.data,'brief'));
      assert.ok(sourceReview.compared.slice(0,2).every(entry=>entry.modifiedAt > item.historical.finalDrawingAt));
      // The archived Studio run contains a provisional drawing on a different contract and a
      // pre-change final drawing with a brief. The controlled requests omit the brief in every arm.
      delta = { historical:item.historical, suppliedBusinessDirection:direction.business, archivedSameRequest:false,
        reason:'Earlier Studio drawings predate this UI instruction and use a separate brief. Actual wire matches are checked against the live request ledger.' };
    } else {
      const before=initial(priorRun,id,'C');
      const {direction:oldDirection,...originalCommon} = before.data;
      assert.ok(same(originalCommon,shared) && before.prompt!==c.prompt && !same(oldDirection,direction));
      delta={oldPrompt:hash(before.prompt),currentPrompt:hash(c.prompt),oldDirection, direction, changedPrompt:true,changedDirection:true};
    }
    cases.push({id,source:repoPath(item.source),sourceHash:item.sourceHash,design:repoPath(item.designSource),designHash:digest(item.designSource),
      ...(item.labels && {labels:repoPath(item.labelSource),labelsHash:digest(item.labelSource)}),
      ...(item.extern && {externHash:digest(join(item.dir,'extern.json')),externSourceHash:hash(item.extern.computeTotal)}),
      contractHash:digest(join(item.dir,'contract.json')),checkHash:digest(join(item.dir,'check.json')),productionReady:true,
      sameBusiness:true,withoutScenarios:true,delta});
    for (const [index,arm] of arms.entries()) {
      const dir = join(item.dir,arm), request = requests[index];
      mkdirSync(dir);
      writeJson(join(dir,'request-1.json'),request);
      const archived = id!=='frame' && arm!=='C';
      const key = claimKey(settings.model,request);
      const verified=only(readJson(pinnedManifest).plan.filter(cell=>cell.case===id && cell.arm===arm));
      assert.ok(key===verified.requestHash && same(request,initial(pinnedDir,id,arm)));
      const cache = archived ? null : priorCall(settings.model,request);
      const cell = {case:id,arm,variant:arm==='C' && id!=='frame'?'C′':arm,
        mode:archived?'round-one-archive':'candidate',requestHash:key, exactReuse:cache?.record?.source ?? null};
      if (archived) assert.ok(same(initial(priorRun,id,arm),request));
      plan.push(cell);
      matrix.push({item,arm,request,dir,archived,cell});
    }
  }
  const candidates = plan.filter(cell=>cell.mode==='candidate');
  assert.ok(candidates.length===6 && new Set(candidates.map(cell=>cell.requestHash)).size===6);
  const manifest = {round:2,mode:live?'live':'dry-run',startedAt:start,previous:repoPath(priorRun),effort,arms,cases,plan,
    configConsistent,maxParallel:2,callsPerCell:2,sources,sourceProof:sourceReview,frameChecks};
  if (live) manifest.preflight=verifyDry(preflight,manifest,matrix);
  writeJson(join(run,'manifest.json'),manifest);
  const allowed = new Set(candidates.map(cell=>`${cell.case}/${cell.arm}`));
  const admitted = new Set();
  function admit({id,arm,request,model}) {
    const key=`${id}/${arm}`;
    const slot=`${key}/${request.retry}`;
    assert.ok(allowed.has(key) && [0,1].includes(request.retry) && !admitted.has(slot));
    assert.ok(!request.retry || admitted.has(`${key}/0`));
    admitted.add(slot);
    return priorCall(model,request);
  }
  const results = [];
  async function work({item,arm,request,dir,archived,cell}) {
    const startedAt = new Date().toISOString();
    const result = archived ? proofOfArchive(item,arm,request,dir) : await execute(item,arm,request,dir,live?settings:undefined,{admit});
    const finishedAt = new Date().toISOString();
    writeJson(join(dir,'result.json'),{...result,startedAt,finishedAt,variant:cell.variant,
      origin:archived?'round-one-archive':live?'meter':'offline-source-html'});
    results.push({...cell,status:result.status,code:result.code,calls:result.calls});
    process.stdout.write(`${item.id}/${cell.variant} ${result.status} ${live ? result.calls : 0} live\n`);
  }
  for (const cell of matrix.filter(entry=>entry.archived)) await work(cell);
  const queue = matrix.filter(entry=>!entry.archived);
  async function worker() { while(queue.length) await work(queue.shift()); }
  await Promise.all([worker(),worker()]);
  const calls = sum(results,row=>row.calls);
  const complete=results.every(row=>row.status==='generated' || row.status==='archive-unavailable');
  writeJson(join(run,'summary.json'),{complete,actualCalls:live?calls:0,simulatedCalls:live?0:calls,startedAt:start,finishedAt:new Date().toISOString(),cells:results});
  if (!complete) process.exitCode=1;
}
