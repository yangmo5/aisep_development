// Prepare only the new runtime's explicitly listed test accounts while stopped.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createConnection } from 'node:net';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const config = JSON.parse(readFileSync(path.join(root, 'runtime.json'), 'utf8'));
const app = path.join(root, 'data', 'native-app');
const contract = JSON.parse(readFileSync(path.join(app, 'contract.json'), 'utf8'));
const specs = config.demoAccounts;
if (!config.nativeEnabled || !Array.isArray(specs) || !specs.length || specs.some(item =>
    !/^[a-z][a-z0-9-]{0,30}$/.test(item.label ?? '') || !contract.roles.includes(item.role))) {
  throw new Error('The test account list is invalid.');
}
const busy = await new Promise(resolve => {
  const socket = createConnection({host:'127.0.0.1',port:config.nativePort ?? 4398});
  socket.setTimeout(1500, () => { socket.destroy(); resolve(true); });
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', error => resolve(error.code !== 'ECONNREFUSED'));
});
if (busy) throw new Error('Stop the test application before preparing accounts.');
const environment = Object.fromEntries(['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA',
  'APPDATA','PATH','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
const powershell = path.join(environment.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const store = path.join(root, 'credentials');
mkdirSync(store, {recursive:true});
for (const {label,role} of specs) {
  const file = path.join(store, `${label}.dpapi`);
  if (existsSync(file)) { console.log(`${label}: protected account already exists.`); continue; }
  const login = `qa_${label.replaceAll('-', '_')}_${randomBytes(4).toString('hex')}`;
  const password = randomBytes(24).toString('base64url');
  const made = spawnSync(process.execPath, [path.join(app,'app','cli.mjs'),'add',login,role], {
    cwd:app, env:environment, encoding:'utf8', input:password+'\n', windowsHide:true, timeout:30000,
  });
  if (made.status !== 0) throw new Error(`${label}: account creation failed.`);
  const saved = spawnSync(powershell, ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
    path.join(root,'tools','credentials.ps1'),'-Mode','protect','-Path',file], {
    cwd:root, env:environment, encoding:'utf8', input:JSON.stringify({login,password}),
    windowsHide:true, timeout:30000,
  });
  if (saved.status !== 0) throw new Error(`${label}: account created, but protected credential storage failed.`);
  console.log(`${label}: test account created; credential protected for this Windows user.`);
}
