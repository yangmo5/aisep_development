import assert from 'node:assert/strict';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { startTrial, version } from '../../../../../code/kernel/gen/change.mjs';
import { openKernel } from '../../../../../code/kernel/runtime/runtime.mjs';
import { digest } from '../../../../../code/kernel/runtime/storage.mjs';
import { json, loadSnapshot, sha } from '../cases.mjs';

export const expenseSnapshot = join(import.meta.dirname, 'recovery/model-paper-release/snapshot');

export function installExpenseSnapshot(projectDir) {
  const item = loadSnapshot(expenseSnapshot);
  const basis = json(join(expenseSnapshot, '../result.json'));
  assert.equal(digest(item.contract), basis.contract);
  assert.equal(sha(item.html), basis.html);
  const kernelDir = join(projectDir, 'kernel');
  mkdirSync(kernelDir, { recursive:true });
  const filename = join(kernelDir, 'working.sqlite');
  // Reserve a new path. The handoff never replaces an existing working trial.
  closeSync(openSync(filename, 'wx'));
  openKernel(item.contract, { filename }).close();
  startTrial(filename, item);
  const installed = version(filename, 1);
  assert.equal(digest(installed.contract), basis.contract);
  assert.equal(sha(installed.html), basis.html);
  return { filename, item, contract:basis.contract, html:basis.html };
}
