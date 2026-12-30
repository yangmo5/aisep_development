import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { tempFile } from './database.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { validateUi } from '../ui-check.mjs';

const dir = new URL('../../../proposal/evidence/2026-12-21-K8/live/',import.meta.url);
const contract = JSON.parse(readFileSync(new URL('contract.json',dir)));
test('when there is one enabled creation capability, the form must allow submission after typing', async t => {
  try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const source = readFileSync(new URL('raw/02.txt',dir),'utf8');
  await assert.rejects(validateUi(contract,source,{checkCreate:true}),/needs-input/);
  const fixed = readFileSync(new URL('../ui-revision/ui/index.html',dir),'utf8');
  await validateUi(contract,fixed,{checkCreate:true});
});

test('archived L5 replies upgrade the verified K7 package and run the same 200-row HTTP and Chrome acceptance',async t=>{
  try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const out=tempFile(t);
  const runner=fileURLToPath(new URL('../ladder/run.mjs',import.meta.url));
  const child=spawnSync(process.execPath,[runner,'--suite','board','--to','L5','--archive',fileURLToPath(new URL('../',dir)),'--out',out],
    {windowsHide:true,encoding:'utf8',timeout:180000});
  assert.equal(child.status,0,child.stderr);
  const summary=JSON.parse(readFileSync(join(out,'summary.json')));
  assert.equal(summary.mode,'archive');
  assert.equal(summary.modelCalls,0);
  assert.equal(summary.highest,'L5');
  assert.equal(summary.checks.filter(c=>c.passed).length,9);
  assert.equal(summary.compared.length,200);
  assert.equal(summary.http.publicDetails,180);
  assert.equal(summary.http.afterApproval,181);
  assert.deepEqual(summary.http.newIds,[201,202]);
  assert.deepEqual(summary.browser.logins,['a','b','t','b']);
  assert.equal(summary.acceptance.passed,true);
});
