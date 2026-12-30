// Reuses live-studio's Windows process identity helper; only owns this runtime.
import { closeSync, existsSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createConnection } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const rootArg = process.argv.find((arg) => arg.startsWith('--root='));
const root = path.resolve(rootArg ? rootArg.slice(7) : path.join(import.meta.dirname, '..'));
const command = process.argv[2];
const tools = path.join(root, 'tools');
const helper = path.join(tools, 'process.ps1');
const script = path.join(tools, 'service.mjs');
const statePath = path.join(root, 'state.json');
const lockPath = path.join(root, 'control.lock');
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const config = JSON.parse(readFileSync(path.join(root, 'runtime.json'), 'utf8'));
const studioPort = config.studioPort ?? 4338;
const nativePort = config.nativePort ?? 4398;
const services = { studio: studioPort, ...(config.nativeEnabled ? { native: nativePort } : {}) };
if (![4338, 4339].includes(studioPort) || nativePort !== 4398 ||
    !/^[0-9a-f]{40}$/.test(config.codeSha || '') || !existsSync(helper) || !existsSync(script)) {
  throw new Error('The isolated runtime is incomplete.');
}

function helperCall(mode, rec) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-Mode', mode];
  if (rec) args.push('-TargetPid', String(rec.pid), '-ExpectedImage', process.execPath,
    '-ExpectedScript', script, '-Service', rec.name, '-Port', String(rec.port));
  if (mode === 'terminate') args.push('-Creation', rec.creation, '-CommandHash', rec.commandHash);
  const out = spawnSync(powershell, args, { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  if (out.error || out.status !== 0) throw new Error('Cannot safely inspect or stop the process.');
  try { return JSON.parse(out.stdout); } catch { throw new Error('Invalid process inspection result.'); }
}

function launch(rec) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper,
    '-Mode', 'launch', '-ExpectedImage', process.execPath, '-ExpectedScript', script,
    '-Service', rec.name, '-Port', String(rec.port), '-RuntimeRoot', root];
  const out = spawnSync(powershell, args, { env: { ...process.env, AISEP_LIVE_PIPE: rec.pipe,
    AISEP_LIVE_TOKEN: rec.token }, encoding: 'utf8', windowsHide: true, timeout: 20000 });
  if (out.error || out.status !== 0) throw new Error('The isolated service could not be launched.');
  try { return JSON.parse(out.stdout); } catch { throw new Error('Invalid service launch result.'); }
}

function listeners() {
  const query = '$x=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in @(4338,4339,4398) } | Select-Object LocalPort,OwningProcess); ConvertTo-Json -InputObject $x -Compress';
  const out = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', query],
    { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  if (out.error || out.status !== 0) throw new Error('Cannot safely inspect listeners.');
  try { const parsed = JSON.parse(out.stdout); return Array.isArray(parsed) ? parsed : []; }
  catch { throw new Error('Invalid listener inspection result.'); }
}

function readState() {
  if (!existsSync(statePath)) return { version: 1, root, services: [] };
  const value = JSON.parse(readFileSync(statePath, 'utf8'));
  if (value.version !== 1 || path.resolve(value.root).toLowerCase() !== root.toLowerCase() ||
      !Array.isArray(value.services) || value.services.some((r) =>
        !((r.name === 'studio' && r.port === studioPort) || (r.name === 'native' && r.port === nativePort)))) {
    throw new Error('The ownership record is invalid.');
  }
  return value;
}

function writeState(state) {
  const tmp = statePath + '.' + randomBytes(6).toString('hex') + '.tmp';
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
  renameSync(tmp, statePath);
}

function owns(info, rec) {
  return info.exists && info.matches && rec.creation && rec.commandHash &&
    info.creation === rec.creation && info.commandHash === rec.commandHash;
}

async function healthy(name, port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${name === 'studio' ? '/api/health' : '/'}`,
      { redirect: 'manual', signal: AbortSignal.timeout(2500) });
    return response.ok && (name !== 'studio' || (await response.json()).ok === true);
  } catch { return false; }
}

async function notifyStop(rec) {
  return await new Promise((resolve) => {
    const socket = createConnection(rec.pipe);
    let answer = '';
    socket.setTimeout(3000, () => { socket.destroy(); resolve(false); });
    socket.on('connect', () => socket.write(rec.token + '\n'));
    socket.on('data', (part) => { answer += part.toString('utf8'); });
    socket.on('end', () => resolve(answer === 'ok\n'));
    socket.on('error', () => resolve(false));
  });
}

async function stop() {
  const state = readState();
  let failed = false;
  for (const rec of [...state.services].reverse()) {
    let info;
    try { info = helperCall('inspect', rec); } catch {
      console.error(`${rec.name}: ownership unavailable; left untouched.`); failed = true; continue;
    }
    if (!info.exists) {
      state.services = state.services.filter((item) => item !== rec);
      writeState(state);
      console.log(`${rec.name}: already stopped.`);
      continue;
    }
    if (info.matches && rec.creation === info.creation && !rec.commandHash) {
      rec.commandHash = info.commandHash; writeState(state);
    }
    if (!owns(info, rec)) {
      console.error(`${rec.name}: process identity changed; left untouched.`); failed = true; continue;
    }
    const graceful = await notifyStop(rec);
    let gone = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      await delay(500);
      const current = helperCall('inspect', rec);
      if (!current.exists) { gone = true; break; }
      if (!owns(current, rec)) break;
    }
    if (!gone) {
      try { helperCall('terminate', rec); console.log(`${rec.name}: stopped with verified fallback.`); }
      catch { console.error(`${rec.name}: safe stop failed.`); failed = true; continue; }
    } else console.log(`${rec.name}: ${graceful ? 'stopped cleanly' : 'already exited'}.`);
    state.services = state.services.filter((item) => item !== rec);
    writeState(state);
  }
  return !failed;
}

async function start() {
  const state = readState();
  if (state.services.length) throw new Error('Ownership record exists; run stop or status first.');
  const busy = listeners().filter((item) => Object.values(services).includes(item.LocalPort));
  if (busy.length) throw new Error('A requested port is occupied; no service was started.');
  try {
    for (const [name, port] of Object.entries(services)) {
      const id = randomBytes(16).toString('hex');
      const rec = { name, port, pipe: `\\\\.\\pipe\\aisep-current-${id}`, token: randomBytes(32).toString('hex') };
      const child = launch(rec);
      if (!child.pid || !child.creation) throw new Error(`${name}: invalid launch identity.`);
      Object.assign(rec, { pid: child.pid, creation: child.creation });
      state.services.push(rec); writeState(state);
      let info;
      for (let attempt = 0; attempt < 4; attempt++) {
        await delay(250); info = helperCall('inspect', rec);
        if (info.exists && info.matches) break;
      }
      if (!info?.exists || !info.matches || info.creation !== rec.creation) throw new Error(`${name}: identity unavailable.`);
      rec.commandHash = info.commandHash; writeState(state);
      let ready = false;
      for (let attempt = 0; attempt < 60; attempt++) {
        if (await healthy(name, port)) { ready = true; break; }
        await delay(400);
      }
      const portOwners = listeners().filter((item) => item.LocalPort === port);
      if (!ready || !owns(helperCall('inspect', rec), rec) || portOwners.length !== 1 || portOwners[0].OwningProcess !== rec.pid) {
        throw new Error(`${name}: health or listener ownership check failed.`);
      }
      console.log(`${name}: running at http://127.0.0.1:${port}/`);
    }
  } catch (error) {
    console.error(`Startup failed: ${error.message}`);
    await stop();
    throw new Error('Startup was not completed.');
  }
}

async function status() {
  const state = readState();
  const busy = listeners();
  for (const [name, port] of Object.entries(services)) {
    const rec = state.services.find((item) => item.name === name);
    const occupied = busy.filter((item) => item.LocalPort === port);
    if (!rec) { console.log(`${name}: ${occupied.length ? 'occupied by an untracked process' : 'stopped'}.`); continue; }
    const info = helperCall('inspect', rec);
    if (!owns(info, rec)) { console.log(`${name}: ownership changed or unavailable; untouched.`); continue; }
    const ownedPort = occupied.length === 1 && occupied[0].OwningProcess === rec.pid;
    console.log(`${name}: ${ownedPort && await healthy(name, port) ? 'running and healthy' : 'owned, not healthy'} (port ${port}).`);
  }
  if (!config.nativeEnabled) console.log('native: waiting for a matching validated release.');
}

let lock;
try {
  if (!['start', 'stop', 'restart', 'status'].includes(command)) throw new Error('Use start, stop, restart, or status.');
  try { lock = openSync(lockPath, 'wx'); } catch { throw new Error('Another control command or stale lock exists.'); }
  if (command === 'start') await start();
  if (command === 'stop' && !(await stop())) process.exitCode = 1;
  if (command === 'restart') {
    if (await stop()) await start();
    else process.exitCode = 1;
  }
  if (command === 'status') await status();
} catch (error) {
  console.error(error.message); process.exitCode = 1;
} finally {
  if (lock !== undefined) { closeSync(lock); unlinkSync(lockPath); }
}
