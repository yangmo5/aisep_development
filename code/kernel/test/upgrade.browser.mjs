import assert from 'node:assert/strict';
import test from 'node:test';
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
