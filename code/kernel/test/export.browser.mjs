import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tempFile } from './database.mjs';

test('L4 closes Studio, runs an exported V4 outside the repository and verifies all four accounts and recovery', t => {
  try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const out=tempFile(t);
  const cli=fileURLToPath(new URL('../ladder/run.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[cli,'--suite','board','--to','L4','--out',out],{encoding:'utf8',timeout:180000});
  assert.equal(result.status,0,result.stderr);
  const summary=JSON.parse(readFileSync(join(out,'summary.json')));
  assert.equal(summary.highest,'L4');
  assert.equal(summary.studioExited,true);
  assert.equal(summary.studio.exportCalls,0);
  assert.equal(summary.studio.archivedExpectations,5);
  const mappings=summary.studio.archiveSourceAdaptations;
  assert.deepEqual(mappings.map(m=>m.level),['L0','L1','L2','L2','L3']);
  for (const {mapping} of mappings) {
    assert.deepEqual(mapping.s3,['s4']);
    assert.deepEqual(mapping.s4,['s3','s5']);
  }
  assert.deepEqual(mappings.at(-1).mapping.s7,['s8']);
  assert.equal(summary.acceptance.independentScenarios,12);
  assert.equal(summary.acceptance.independentTransport,'HTTP');
  assert.equal(summary.initialRows,0);
  assert.equal(summary.checks.length,22);
  assert.ok(summary.checks.every(c=>c.passed));
  assert.equal(summary.browser.passed,true);
  assert.equal(summary.acceptance.passed,true);
  assert.deepEqual(summary.restored,summary.backup);
});
