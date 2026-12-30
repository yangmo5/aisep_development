// Optional isolated public dependency for the synthetic PDF fixture.
// No inherited HOME, Python paths, pip config or package indexes are used.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const python = resolve(process.argv[2] ?? '');
const label = process.argv[3];
if (!process.argv[2]) throw new Error('Supply an explicit Python executable');
if (label && !/^[a-z0-9-]+$/u.test(label)) throw new Error('Use a lowercase unused label');
const resultFile = join(import.meta.dirname, label ? `${label}-python-environment.json` : 'python-environment.json');
if (existsSync(resultFile)) throw new Error('Result already exists; provide an unused label');
const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'aisep-r7-python-'));
const home = join(root, 'home'), temp = join(root, 'tmp'), venv = join(root, 'venv');
mkdirSync(home); mkdirSync(temp);
const env = Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
Object.assign(env, { HOME:home, USERPROFILE:home, APPDATA:home, LOCALAPPDATA:home, TEMP:temp, TMP:temp,
  PYTHONNOUSERSITE:'1', PIP_CONFIG_FILE:process.platform === 'win32' ? 'NUL' : '/dev/null' });
const steps = [
  [python, ['-I','-m','venv',venv]],
  [join(venv, 'Scripts', 'python.exe'), ['-I','-m','pip','--isolated','install','--no-input','--no-cache-dir',
    '--disable-pip-version-check','--index-url','https://pypi.org/simple','PyMuPDF==1.26.7']],
  [join(venv, 'Scripts', 'python.exe'), ['-I','-c','import fitz; print(fitz.VersionBind)']],
];
const outcomes = [];
for (const [exe, args] of steps) {
  const result = spawnSync(exe, args, { env, encoding:'utf8', timeout:120000, windowsHide:true });
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  outcomes.push({ executable:exe, args, status:result.status, error:result.error?.code ?? null });
  if (result.status !== 0) break;
}
const complete = outcomes.length === steps.length && outcomes.every(item => item.status === 0);
writeFileSync(resultFile, JSON.stringify({ complete, root, python:join(venv,'Scripts','python.exe'),
  package:'PyMuPDF==1.26.7', source:'https://pypi.org/simple', outcomes }, null, 2) + '\n', {flag:'wx'});
process.exitCode = complete ? 0 : 1;
