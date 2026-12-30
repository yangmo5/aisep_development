// Capture this shared-worktree endpoint without claiming an atomic snapshot.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
const sha = path => createHash('sha256').update(readFileSync(join(root, path))).digest('hex');
const startedAt = new Date().toISOString();
const branch = git('branch', '--show-current');
const head = git('rev-parse', 'HEAD');
const status = git('status', '--porcelain=v1');
const paths = [
  'proposal/2026-12-30-aisep-proposal-v03.md',
  'code/kernel/gen/contract-helpers.mjs',
  'code/kernel/gen/pipeline.mjs',
  'code/kernel/gen/usage.mjs',
  'code/server/index.mjs',
  'code/server/core/conversation-reference.mjs',
  'code/server/core/page-reference.mjs',
  'code/server/core/kernel-orchestration.mjs',
  'code/server/core/kernel-trial.mjs',
  'code/server/core/project-title-summarizer.mjs',
  'code/server/core/project-title-usage.mjs',
  'code/studio-prototype/src/KernelConversation.jsx',
  'code/studio-prototype/src/KernelWorkspace.jsx',
  'code/studio-prototype/src/kernel-client.mjs',
  'code/studio-prototype/src/kernel-collaboration.mjs',
  'code/studio-prototype/src/useKernelProject.js',
  'code/kernel/test/r6-retry-events.test.mjs',
  'code/studio-prototype/tests/r6-retry-mapping.test.mjs',
  'code/studio-prototype/tests/developer-execution-u5.test.mjs',
  'proposal/evidence/2026-12-30-goal/selection-final/isolated-code-sha256-3.txt',
  'proposal/evidence/2026-12-30-goal/accounting/receipt.md',
  'proposal/evidence/2026-12-30-goal/accounting/failures.md',
  'proposal/evidence/2026-12-30-goal/accounting/start-version.json',
  'proposal/evidence/2026-12-30-goal/accounting/summary.json',
  'proposal/evidence/2026-12-30-goal/accounting/per-request.jsonl',
  'proposal/evidence/2026-12-30-goal/accounting/source-manifest.json',
  'proposal/evidence/2026-12-30-goal/accounting/duplicates-excluded.json',
  'proposal/evidence/2026-12-30-goal/accounting/collect.mjs',
  'proposal/evidence/2026-12-30-goal/accounting/verify.mjs',
  'proposal/evidence/2026-12-30-goal/accounting/run-focused.mjs',
  'proposal/evidence/2026-12-30-goal/accounting/capture-end.mjs',
  'proposal/evidence/2026-12-30-goal/accounting/verify.log',
  'proposal/evidence/2026-12-30-goal/accounting/retry-http-full.log',
];
const hashes = Object.fromEntries(paths.map(path => [path, sha(path)]));
const changedDuringCapture = paths.filter(path => hashes[path] !== sha(path));
const endHead = git('rev-parse', 'HEAD');
const endedAt = new Date().toISOString();
writeFileSync(join(here, 'end-status.txt'), status + '\n', { flag: 'wx' });
const result = {
  startedAt, endedAt, branch, head, endHead,
  statusFile: 'end-status.txt', statusLineCount: status ? status.split(/\r?\n/).length : 0,
  sha256: hashes, changedDuringCapture,
  priorFullSnapshot: '../selection-final/isolated-code-sha256-3.txt',
  note: 'Shared uncommitted worktree; listed hashes were read twice but are not an atomic snapshot. HEAD and status do not identify uncommitted contents.',
};
writeFileSync(join(here, 'end-version.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ startedAt, endedAt, branch, head, endHead,
  statusLineCount: result.statusLineCount, changedDuringCapture }, null, 2));
if (head !== endHead || changedDuringCapture.length) process.exitCode = 1;
