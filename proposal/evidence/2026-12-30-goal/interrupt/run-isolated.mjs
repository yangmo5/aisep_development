// Re-run the documented slices with a fresh synthetic home and an allowlisted
// process environment. No model credentials or provider settings are inherited.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';

const cases = {
  'server-client': [
    'code/kernel/test/conversation-interrupt.test.mjs', 'code/kernel/test/studio-progress.test.mjs',
    'code/studio-prototype/tests/conversation-interrupt-client.test.mjs',
    'code/studio-prototype/tests/conversation-recovery.test.mjs',
  ],
  'studio-status': ['code/studio-prototype/tests/batch2-visuals.test.mjs'],
  routing: ['code/kernel/test/selected-routing.test.mjs'],
  'routing-quality': ['code/kernel/test/selected-routing.test.mjs', 'code/kernel/test/internal-quality-upgrades.test.mjs'],
  'quality-acceptance': ['--test-name-pattern=P0-3:', 'code/kernel/test/internal-quality-upgrades.test.mjs'],
  chrome: ['code/studio-prototype/tests/conversation-interrupt.browser.mjs'],
};
const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw new Error('Unknown test slice.');
const root = resolve(import.meta.dirname, '../../../..');
const home = mkdtempSync(join(tmpdir(), 'aisep-isolated-test-home-'));
const localApp = join(home, 'Local'), roaming = join(home, 'Roaming'), scratch = join(home, 'Temp');
mkdirSync(localApp); mkdirSync(roaming); mkdirSync(scratch);
const systemRoot = process.env.SystemRoot || 'C:\\Windows';
const env = {
  SystemRoot:systemRoot, WINDIR:systemRoot, SystemDrive:systemRoot.slice(0, 2),
  TEMP:scratch, TMP:scratch, USERPROFILE:name === 'chrome' ? (process.env.USERPROFILE || home) : home, HOME:home,
  LOCALAPPDATA:name === 'chrome' ? (process.env.LOCALAPPDATA || localApp) : localApp,
  APPDATA:name === 'chrome' ? (process.env.APPDATA || roaming) : roaming,
  USERNAME:'aisep-isolated', COMPUTERNAME:'AISep-Test', OS:'Windows_NT',
  PROCESSOR_ARCHITECTURE:'AMD64', NUMBER_OF_PROCESSORS:'4',
  ProgramFiles:process.env.ProgramFiles || 'C:\\Program Files',
  'ProgramFiles(x86)':process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
  PATH:[dirname(process.execPath), join(systemRoot, 'System32')].join(delimiter),
  ComSpec:join(systemRoot, 'System32', 'cmd.exe'), PATHEXT:'.COM;.EXE;.BAT;.CMD',
  ...(name === 'chrome' && { AISEP_INTERRUPT_EVIDENCE:import.meta.dirname, AISEP_TEST_LOCAL_APP:localApp, AISEP_TEST_HOME:home }),
};
const output = createWriteStream(join(import.meta.dirname, `${name}.log`));
const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', ...cases[name]],
  { cwd:root, env, stdio:['ignore', 'pipe', 'pipe'] });
for (const [stream, display] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
  stream.on('data', chunk => { output.write(chunk); display.write(chunk); });
}
const result = await new Promise((resolveResult, reject) => {
  child.once('error', reject);
  child.once('close', (code, signal) => resolveResult({ code, signal }));
});
await new Promise(resolveOutput => output.end(resolveOutput));
const resolvedHome = realpathSync(home), resolvedTemp = realpathSync(tmpdir());
if (dirname(resolvedHome).toLowerCase() !== resolvedTemp.toLowerCase() ||
    !basename(resolvedHome).startsWith('aisep-isolated-test-home-')) throw new Error('Unexpected temporary home.');
rmSync(resolvedHome, { recursive:true, force:true });
if (result.signal || result.code !== 0) process.exitCode = result.code || 1;
