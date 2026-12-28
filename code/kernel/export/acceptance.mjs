import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { start } from '../app/server.mjs';
import { contract } from '../app/local.mjs';
import { deriveBaselineQualityContracts, evaluateQualityContracts } from '../runtime/quality.mjs';
import plan from './expectations.json' with { type:'json' };
import { addAccount } from '../app/accounts.mjs';
import { recordReleaseCheck, releaseCheckBasis } from '../app/release-record.mjs';

const directory = fileURLToPath(new URL('..', import.meta.url));
const basis = releaseCheckBasis(directory);
using scratch = mkdtempDisposableSync(join(tmpdir(),'local-accept-'));
let count = 0, steps = 0, independent = 0, unmeasuredQueries = 0;
let position = {};
const telemetry = {
  startupMs: null,
  allLatenciesMs: [],
  queryLatenciesMs: [],
  commandLatenciesMs: [],
  totalRequests: 0,
  unexpected5xxCount: 0,
  authChecksTotal: 0,
  authChecksPassed: 0,
  scenarioStepsTotal: 0,
  scenarioStepsPassed: 0,
};
const zeroCapabilityRoles = new Set(contract.roles.filter(role =>
  !contract.commands.some(op => op.roles.includes(role)) && !contract.queries.some(op => op.roles.includes(role))));
const writeWithoutReadback = [];
for (const command of contract.commands) {
  const written = new Set([
    ...(command.effects ?? []).filter(e => e.op !== 'delete').map(e => e.entity),
    ...command.modifies.map(ref => ref.split('.')[0]),
  ]);
  for (const entity of written) {
    for (const role of command.roles) {
      if (!contract.queries.some(q => q.entity === entity && q.roles.includes(role))) {
        writeWithoutReadback.push({ command: command.id, role, entity });
      }
    }
  }
}
const roleDeniedAll = new Set();
function isParameterless(q) {
  return !q.input?.some(f => f.required && !('default' in f));
}
async function check(scenario, expectation) {
  position = { scenario:scenario?.id ?? null, step:null, ...(expectation && {group:'expectation'}) };
  const file = join(scratch.path,`${++count}.sqlite`);
  const bootStart = performance.now();
  const app = await start({port:0,file,scenarioId:scenario?.id,expectation});
  const bootElapsed = performance.now() - bootStart;
  if (telemetry.startupMs === null) telemetry.startupMs = bootElapsed;
  const request = async (path,cookie,body) => {
    const t0 = performance.now();
    const res = await fetch(app.url+'/api/'+path,{
      method:body===undefined?'GET':'POST',
      headers:{'content-type':'application/json',...(cookie && {cookie})},
      body:JSON.stringify(body),
    });
    const elapsed = performance.now() - t0;
    telemetry.totalRequests++;
    // Exclude scrypt password KDF on /api/login from API P95 latency so CPU-bound auth hashing
    // does not skew business endpoint latency measurements under concurrent workloads.
    if (path !== 'login') telemetry.allLatenciesMs.push(elapsed);
    if (path.startsWith('q/')) telemetry.queryLatenciesMs.push(elapsed);
    else if (path.startsWith('cmd/')) telemetry.commandLatenciesMs.push(elapsed);
    if (res.status >= 500) telemetry.unexpected5xxCount++;
    return res;
  };
  const accounts = new Map();
  async function session(actor) {
    const key = JSON.stringify(actor);
    if (accounts.has(key)) return accounts.get(key);
    const login = `local-${accounts.size}`, password = randomBytes(24).toString('hex');
    await addAccount(file,login,password,actor);
    const response = await request('login',null,{login,password});
    assert.equal(response.status,200);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    accounts.set(key,cookie);
    return cookie;
  }
  async function readSnapshot(observers) {
    const snapshot = [];
    for (const observer of observers) {
      const allowed = contract.queries.filter(q => q.roles.some(r => observer.roles.includes(r)) && isParameterless(q));
      if (!allowed.length) continue;
      const cookie = await session(observer);
      for (const q of allowed) {
        const response = await request(`q/${q.id}`, cookie);
        snapshot.push([observer.id, q.id, response.status, await response.json()]);
      }
    }
    return snapshot;
  }
  try {
    if (!scenario) {
      // Independent of the expected values in the authored scenarios.
      for (const path of ['me','caps', ...contract.queries.map(q=>`q/${q.id}`)]) {
        telemetry.authChecksTotal++;
        assert.equal((await request(path)).status,401); independent++; telemetry.authChecksPassed++;
      }
      for (const op of contract.commands) {
        telemetry.authChecksTotal++;
        assert.equal((await request(`cmd/${op.id}`, null, {})).status, 401); independent++; telemetry.authChecksPassed++;
      }
      for (const role of contract.roles) {
        const actor = {id:`local-${role}`,roles:[role]};
        const cookie = await session(actor);
        telemetry.authChecksTotal++;
        assert.deepEqual(await (await request('me',cookie)).json(),actor); independent++; telemetry.authChecksPassed++;
        const caps = await (await request('caps',cookie)).json();
        for (const key of ['commands','queries']) {
          const ids = contract[key].filter(op=>op.roles.includes(role)).map(op=>op.id);
          telemetry.authChecksTotal++;
          assert.deepEqual(caps[key].map(op=>op.id),ids); independent++; telemetry.authChecksPassed++;
        }
        let deniedEveryQuery = contract.queries.length > 0;
        for (const q of contract.queries) {
          if (!isParameterless(q)) { unmeasuredQueries++; deniedEveryQuery = false; continue; }
          const response = await request(`q/${q.id}`,cookie);
          const result = await response.json();
          telemetry.authChecksTotal++;
          if (q.roles.includes(role)) {
            assert.deepEqual(result,{status:'ok',rows:[]});
            deniedEveryQuery = false;
          } else assert.equal(result.code,'ROLE');
          independent++; telemetry.authChecksPassed++;
        }
        if (deniedEveryQuery && zeroCapabilityRoles.has(role)) roleDeniedAll.add(role);
        telemetry.authChecksTotal++;
        assert.equal((await request('logout',cookie,{})).status,200);
        assert.equal((await request('me',cookie)).status,401); independent++; telemetry.authChecksPassed++;
      }
      return;
    }
    const observers = [...new Map(scenario.steps.map(s => [JSON.stringify(s.actor), s.actor])).values()];
    const coveredRoles = new Set(observers.flatMap(actor => actor.roles));
    for (const role of contract.roles) {
      if (coveredRoles.has(role)) continue;
      if (contract.queries.some(q => q.roles.includes(role) && isParameterless(q))) {
        observers.push({ id: `observer-${role}`, roles: [role] });
      }
    }
    for (const [index,step] of scenario.steps.entries()) {
      position.step = index + 1;
      const cookie = await session(step.actor);
      const params = new URLSearchParams(step.input ?? {});
      if (step.id !== undefined) params.set('_id',String(step.id));
      const checkUnchanged = step.command && step.expect.status !== 'ok';
      const beforeRejection = checkUnchanged ? await readSnapshot(observers) : undefined;
      const reply = step.command ? await request('cmd/'+step.command,cookie,step.input ?? {}) :
        await request(`q/${step.query}?${params}`,cookie);
      const label = `${scenario.id} #${index+1}`;
      telemetry.scenarioStepsTotal++;
      if (step.expect.status === 'error') telemetry.unexpected5xxCount = Math.max(0, telemetry.unexpected5xxCount - 1);
      assert.equal(reply.status,{ok:200,invalid:400,denied:403,error:500}[step.expect.status],label);
      assert.deepEqual(await reply.json(),step.expect,label);
      if (checkUnchanged) assert.deepEqual(await readSnapshot(observers), beforeRejection, `${label} unchanged`);
      steps++; telemetry.scenarioStepsPassed++;
    }
  } finally { await app.close(); }
}
try {
  await check();
  for (const scenario of contract.scenarios) await check(scenario);
  const authored = steps;
  for (const scenario of plan.scenarios) await check(scenario, {now:plan.now, sources:plan.sources, scenarios:[scenario]});
  const independentCoverage = plan.scenarios.length > 0 ? 'verified' : 'untested';
  const outOfGroup = roleDeniedAll.size > 0 ? 'verified' : 'untested';
  const explicitQuality = Array.isArray(contract.qualityContracts) ? contract.qualityContracts : [];
  const effectiveQuality = explicitQuality.length ? explicitQuality : deriveBaselineQualityContracts(contract);
  const qualityReport = {
    ...evaluateQualityContracts(effectiveQuality, telemetry, contract.scenarios),
    source: explicitQuality.length ? 'authored' : 'baseline-default',
  };
  const report = {scenarios:contract.scenarios.length, steps:authored, independent,
    independentScenarios:plan.scenarios.length, independentSteps:steps-authored, independentTransport:'HTTP',
    independentCoverage, outOfGroup, unresolved:plan.unresolved,
    qualityContracts: qualityReport,
    ...(unmeasuredQueries && {unmeasuredQueries}),
    ...(writeWithoutReadback.length && {writeWithoutReadback}),
    ...(plan.strictAligned===false && {strictAligned:false}),
    ...(plan.unresolvedScenarios && {unresolvedScenarios:plan.unresolvedScenarios}),
    ...(plan.denialDifferences && {denialDifferences:plan.denialDifferences})};
  const checkRecord = { ...report, writeWithoutReadback: writeWithoutReadback.length,
    qualityTotal: qualityReport.total, qualityMeasured: qualityReport.measured, qualityFailed: qualityReport.failedCount };
  if (plan.unresolved) {
    const failure = {...report,passed:false,code:'UNRESOLVED_RULES'};
    recordReleaseCheck(directory, basis, 'acceptance', {...checkRecord,passed:false,code:'UNRESOLVED_RULES'});
    console.error(JSON.stringify(failure));
    process.exitCode = 1;
  } else if (!qualityReport.passed) {
    const failure = {...report,passed:false,code:'QUALITY_CONTRACT_FAILED'};
    recordReleaseCheck(directory, basis, 'acceptance', {...checkRecord,passed:false,code:'QUALITY_CONTRACT_FAILED'});
    console.error(JSON.stringify(failure));
    process.exitCode = 1;
  } else {
    recordReleaseCheck(directory, basis, 'acceptance', {...checkRecord,passed:true});
    console.log(JSON.stringify({...report,passed:true}));
  }
} catch (error) {
  // Assertion diffs can contain full records. Emit only the failing location and category.
  const code = error.code === 'ERR_ASSERTION' ? error.code : 'ACCEPTANCE_ERROR';
  recordReleaseCheck(directory, basis, 'acceptance', {passed:false,code});
  console.error(JSON.stringify({passed:false, ...position, code}));
  process.exitCode = 1;
}
