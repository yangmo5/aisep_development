import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runLadder } from '../ladder/run.mjs';
import { tempFile } from './database.mjs';
import { simulation } from './ladder-simulation.mjs';

test('synthetic generation exercises the real four-level Chrome runner and screenshots', {timeout:90000}, async t => {
  try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH.'); }
  if (process.platform === 'win32' && !existsSync(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe')) {
    return t.skip('Set CHROME_PATH to a local desktop Chrome.');
  }
  const out = join(dirname(tempFile(t)), 'desktop');
  const result = await runLadder({out, to: 'L3', client: simulation((v, stage, level) => {
    if (['L2','L3'].includes(level) && stage === 'contract') {
      v.queries.push({ ...v.queries[0], id: 'restricted', roles: ['teacher'] });
    }
    if (['L2','L3'].includes(level) && stage === 'binding') {
      v.queries = [{ ...v.query, id: 'restricted' }, v.query];
      delete v.query;
    }
    return v;
  })});
  assert.equal(result.mode, 'simulated');
  assert.equal(result.highest, 'L3', JSON.stringify(result));
  for (const level of result.levels) {
    assert.equal(level.browser.passed, true);
    assert.ok(statSync(join(out, level.id, 'desktop.png')).size > 1000);
  }
});
