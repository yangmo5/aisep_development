import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../app/server.mjs';
import { contract } from '../app/local.mjs';
import plan from './expectations.json' with { type:'json' };
import { addAccount } from '../app/accounts.mjs';
import { recordReleaseCheck, releaseCheckBasis } from '../app/release-record.mjs';

const directory = fileURLToPath(new URL('..', import.meta.url));
const basis = releaseCheckBasis(directory);
using scratch = mkdtempDisposableSync(join(tmpdir(),'local-accept-'));
let count = 0, steps = 0, independent = 0;
let position = {};
async function check(scenario, expectation) {
  position = { scenario:scenario?.id ?? null, step:null, ...(expectation && {group:'expectation'}) };
  const file = join(scratch.path,`${++count}.sqlite`);
  const app = await start({port:0,file,scenarioId:scenario?.id,expectation});
  const request = (path,cookie,body) => fetch(app.url+'/api/'+path,{
    method:body===undefined?'GET':'POST',
    headers:{'content-type':'application/json',...(cookie && {cookie})},
    body:JSON.stringify(body),
  });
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
  try {
    if (!scenario) {
      // Independent of the expected values in the authored scenarios.
      for (const path of ['me','caps', ...contract.queries.map(q=>`q/${q.id}`)]) {
        assert.equal((await request(path)).status,401); independent++;
      }
      for (const role of contract.roles) {
        const actor = {id:`local-${role}`,roles:[role]};
        const cookie = await session(actor);
        assert.deepEqual(await (await request('me',cookie)).json(),actor); independent++;
        const caps = await (await request('caps',cookie)).json();
        for (const key of ['commands','queries']) {
          const ids = contract[key].filter(op=>op.roles.includes(role)).map(op=>op.id);
          assert.deepEqual(caps[key].map(op=>op.id),ids); independent++;
        }
        for (const q of contract.queries.filter(q=>!q.input?.some(f=>f.required && !('default' in f)))) {
          const response = await request(`q/${q.id}`,cookie);
          const result = await response.json();
          if (q.roles.includes(role)) assert.deepEqual(result,{status:'ok',rows:[]});
          else assert.equal(result.code,'ROLE');
          independent++;
        }
        assert.equal((await request('logout',cookie,{})).status,200);
        assert.equal((await request('me',cookie)).status,401); independent++;
      }
      return;
    }
    for (const [index,step] of scenario.steps.entries()) {
      position.step = index + 1;
      const cookie = await session(step.actor);
      const params = new URLSearchParams(step.input ?? {});
      if (step.id !== undefined) params.set('_id',String(step.id));
      const reply = step.command ? await request('cmd/'+step.command,cookie,step.input ?? {}) :
        await request(`q/${step.query}?${params}`,cookie);
      const label = `${scenario.id} #${index+1}`;
      assert.equal(reply.status,{ok:200,invalid:400,denied:403,error:500}[step.expect.status],label);
      assert.deepEqual(await reply.json(),step.expect,label);
      steps++;
    }
  } finally { await app.close(); }
}
try {
  await check();
  for (const scenario of contract.scenarios) await check(scenario);
  const authored = steps;
  for (const scenario of plan.scenarios) await check(scenario, {now:plan.now, sources:plan.sources, scenarios:[scenario]});
  const report = {scenarios:contract.scenarios.length, steps:authored, independent,
    independentScenarios:plan.scenarios.length, independentSteps:steps-authored, independentTransport:'HTTP', unresolved:plan.unresolved,
    ...(plan.strictAligned===false && {strictAligned:false}),
    ...(plan.unresolvedScenarios && {unresolvedScenarios:plan.unresolvedScenarios}),
    ...(plan.denialDifferences && {denialDifferences:plan.denialDifferences})};
  if (plan.unresolved) {
    const failure = {...report,passed:false,code:'UNRESOLVED_RULES'};
    recordReleaseCheck(directory, basis, 'acceptance', failure);
    console.error(JSON.stringify(failure));
    process.exitCode = 1;
  } else {
    recordReleaseCheck(directory, basis, 'acceptance', {...report,passed:true});
    console.log(JSON.stringify({...report,passed:true}));
  }
} catch (error) {
  // Assertion diffs can contain full records. Emit only the failing location and category.
  const code = error.code === 'ERR_ASSERTION' ? error.code : 'ACCEPTANCE_ERROR';
  recordReleaseCheck(directory, basis, 'acceptance', {passed:false,code});
  console.error(JSON.stringify({passed:false, ...position, code}));
  process.exitCode = 1;
}
