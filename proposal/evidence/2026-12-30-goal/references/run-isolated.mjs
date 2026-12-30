// Run only the R3 slices with a fresh synthetic application home. No model
// credentials or provider settings are inherited by these tests.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';

const cases = {
  http:['code/kernel/test/conversation-reference.test.mjs'],
  chrome:['code/studio-prototype/tests/conversation-reference.browser.mjs'],
  interruptChrome:['code/studio-prototype/tests/conversation-interrupt.browser.mjs'],
  client:['code/studio-prototype/tests/conversation-reference-client.test.mjs', 'code/studio-prototype/tests/kernel-resume.test.mjs'],
  regression:['code/kernel/test/selected-routing.test.mjs', 'code/kernel/test/conversation-interrupt.test.mjs',
    'code/studio-prototype/tests/conversation-interrupt-client.test.mjs'],
};
const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw new Error('Unknown test slice');
const root = resolve(import.meta.dirname, '../../../..');
const home = mkdtempSync(join(tmpdir(), 'aisep-reference-home-'));
const local = join(home, 'Local'), roaming = join(home, 'Roaming'), scratch = join(home, 'Temp');
mkdirSync(local); mkdirSync(roaming); mkdirSync(scratch);
const system = process.env.SystemRoot || 'C:\\Windows';
const browserCase = name === 'chrome' || name === 'interruptChrome';
const env = {
  SystemRoot:system, WINDIR:system, SystemDrive:system.slice(0, 2), TEMP:scratch, TMP:scratch,
  HOME:home, USERPROFILE:browserCase ? (process.env.USERPROFILE || home) : home,
  LOCALAPPDATA:browserCase ? (process.env.LOCALAPPDATA || local) : local,
  APPDATA:browserCase ? (process.env.APPDATA || roaming) : roaming,
  USERNAME:'aisep-isolated', COMPUTERNAME:'AISep-Test', OS:'Windows_NT',
  PROCESSOR_ARCHITECTURE:'AMD64', NUMBER_OF_PROCESSORS:'4',
  ProgramFiles:process.env.ProgramFiles || 'C:\\Program Files',
  'ProgramFiles(x86)':process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
  PATH:[dirname(process.execPath), join(system, 'System32')].join(delimiter),
  ComSpec:join(system, 'System32', 'cmd.exe'), PATHEXT:'.COM;.EXE;.BAT;.CMD',
  ...(browserCase && { AISEP_REFERENCE_EVIDENCE:import.meta.dirname, AISEP_INTERRUPT_EVIDENCE:import.meta.dirname,
    AISEP_TEST_LOCAL_APP:local, AISEP_TEST_HOME:home }),
};
const output = createWriteStream(join(import.meta.dirname, `${name}.log`));
const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', ...cases[name]],
  { cwd:root, env, stdio:['ignore', 'pipe', 'pipe'] });
for (const [stream, display] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
  stream.on('data', chunk => { output.write(chunk); display.write(chunk); });
}
const result = await new Promise((done, reject) => {
  child.once('error', reject); child.once('close', (code, signal) => done({ code, signal }));
});
await new Promise(done => output.end(done));
const target = realpathSync(home), parent = realpathSync(tmpdir());
if (dirname(target).toLowerCase() !== parent.toLowerCase() || !basename(target).startsWith('aisep-reference-home-')) {
  throw new Error('Unexpected temporary home');
}
rmSync(target, { recursive:true, force:true });
if (result.signal || result.code !== 0) process.exitCode = result.code || 1;
