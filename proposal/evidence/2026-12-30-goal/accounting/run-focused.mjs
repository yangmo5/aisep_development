// Run only the R6/U5 tests with an empty user profile and explicit test inputs.
import { mkdtempSync, mkdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const parent = join(root, 'tmp', 'goal-20261230');
mkdirSync(parent, { recursive: true });
const scratch = mkdtempSync(join(parent, 'r6-focused-'));
const systemRoot = process.env.SystemRoot || 'C:\\Windows';
const child = spawnSync(process.execPath, [
  '--test', '--test-concurrency=1', '--test-reporter=spec',
  'code/kernel/test/r6-retry-events.test.mjs',
  'code/studio-prototype/tests/r6-retry-mapping.test.mjs',
  'code/studio-prototype/tests/developer-execution-u5.test.mjs',
], { cwd: root, encoding: 'utf8', timeout: 30000, env: {
  SystemRoot: systemRoot, WINDIR: systemRoot, PATH: dirname(process.execPath),
  TEMP: scratch, TMP: scratch, HOME: scratch, USERPROFILE: scratch,
  APPDATA: scratch, LOCALAPPDATA: scratch,
} });
const output = `${child.stdout ?? ''}${child.stderr ?? ''}${child.error ? `\nRunner error: ${child.error.message}\n` : ''}`;
writeFileSync(join(here, 'retry-http-full.log'), output);
process.stdout.write(output);
try { rmdirSync(scratch); } catch { /* retain a nonempty test directory for diagnosis */ }
process.exitCode = child.status === 0 ? 0 : 1;
