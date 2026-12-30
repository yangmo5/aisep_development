// Opt-in npm test in a private source/dependency snapshot; never copies local .env or data.
import { cpSync, existsSync, mkdtempSync, mkdirSync, openSync, closeSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

const runArg = process.argv.find(arg => /^--run(?:=[2-9])?$/u.test(arg));
if (!runArg) throw new Error('Explicit --run or --run=2..9 is required.');
const suffix = runArg.includes('=') ? `-${runArg.slice(-1)}` : '';
const repo = resolve(import.meta.dirname, '../../..');
const output = join(repo, 'proposal/evidence/2026-12-30-goal/intake');
const log = join(output, `npm-test${suffix}.log`), resultFile = join(output, `npm-test-result${suffix}.json`);
if (existsSync(log) || existsSync(resultFile)) throw new Error('Existing isolated test output is never overwritten.');
const root = mkdtempSync(join(tmpdir(), 'aisep-g2-npm-'));
const testCode = join(root, 'code');
const source = join(repo, 'code');
const skip = new Set([join(source, 'data'), join(source, 'studio-prototype', 'dist')]);
const filter = path => !skip.has(resolve(path)) && (!/^\.env(?:\.|$)/iu.test(basename(path)) || basename(path) === '.env.example');
try {
  cpSync(source, testCode, { recursive: true, filter, errorOnExist: true });
  const evidence = join(root, 'proposal/evidence');
  mkdirSync(evidence, { recursive: true });
  for (const name of ['2026-12-21-G2', '2026-12-21-K5', '2026-12-21-K5-check', '2026-12-21-K6', '2026-12-21-K8', '2026-12-21-K9', '2026-12-21-U1']) {
    cpSync(join(repo, 'proposal/evidence', name), join(evidence, name), { recursive: true, filter, errorOnExist: true });
  }
  const hash = file => createHash('sha256').update(readFileSync(join(testCode, file))).digest('hex');
  const hashes = Object.fromEntries(['kernel/gen/product-review.mjs', 'kernel/gen/product-intake.mjs', 'kernel/gen/prompts.mjs', 'kernel/test/intake-outcomes.test.mjs',
    'kernel/gen/pipeline.mjs', 'kernel/gen/contract-helpers.mjs'].map(file => [file, hash(file)]));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(?:AISEP_|DEEPSEEK_)/iu.test(key)) delete env[key];
  const fd = openSync(log, 'wx');
  let child;
  try {
    child = spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'npm test'], {
      cwd: testCode, env, windowsHide: true, stdio: ['ignore', fd, fd], timeout: 300000,
    });
  } finally { closeSync(fd); }
  const result = { mode: 'isolated-snapshot', status: child.status, signal: child.signal,
    error: child.error?.code ?? null, node: process.version, hashes,
    note: 'Source and selected archived fixtures copied to an isolated temporary directory; real .env and code/data excluded. Tests used sanitized configuration and no real model calls.' };
  writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(`Isolated npm test exit=${result.status ?? 'unknown'} error=${result.error ?? 'none'}`);
} finally {
  const target = resolve(root), parent = resolve(tmpdir());
  if (!target.startsWith(parent + sep) || !basename(target).startsWith('aisep-g2-npm-')) throw new Error('Unsafe temporary cleanup target.');
  rmSync(target, { recursive: true, force: true });
}
