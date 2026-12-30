import { closeSync, existsSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createConnection } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { argument, isolatedEnv, PORTS, requireRuntime } from './common.mjs';

const command = process.argv[2];
const dirs = requireRuntime(argument('root', path.resolve(import.meta.dirname, '..')));
const env = isolatedEnv(dirs.run);
const helper = path.join(dirs.tools, 'process.ps1');
const serviceScript = path.join(dirs.tools, 'service.mjs');
const powershell = path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const stateVersion = 1;

function helperCall(mode, rec) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-Mode', mode];
  if (rec) args.push('-TargetPid', String(rec.pid), '-ExpectedImage', process.execPath,
    '-ExpectedScript', serviceScript, '-Service', rec.name, '-Port', String(rec.port));
  if (mode === 'terminate') args.push('-Creation', rec.creation, '-CommandHash', rec.commandHash);
  const out = spawnSync(powershell, args, { env, encoding: 'utf8', windowsHide: true, timeout: 20000 });
  if (out.error || out.status !== 0) throw new Error('Cannot safely inspect the process or ports.');
  try { return JSON.parse(out.stdout); } catch { throw new Error('Invalid process inspection result.'); }
}

function launch(rec) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper,
    '-Mode', 'launch', '-ExpectedImage', process.execPath, '-ExpectedScript', serviceScript,
    '-Service', rec.name, '-Port', String(rec.port), '-RuntimeRoot', dirs.run];
  const out = spawnSync(powershell, args, {
    env: { ...env, AISEP_LIVE_PIPE: rec.pipe, AISEP_LIVE_TOKEN: rec.token },
    encoding: 'utf8', windowsHide: true, timeout: 20000,
  });
  if (out.error || out.status !== 0) throw new Error('The service could not be launched safely.');
  try { return JSON.parse(out.stdout); } catch { throw new Error('Invalid launch result.'); }
}

function readState() {
  if (!existsSync(dirs.state)) return { version: stateVersion, root: dirs.run, services: [] };
  const state = JSON.parse(readFileSync(dirs.state, 'utf8'));
  if (state.version !== stateVersion || path.resolve(state.root).toLowerCase() !== dirs.run.toLowerCase() ||
      !Array.isArray(state.services)) throw new Error('The local ownership record is invalid.');
  return state;
}

function writeState(state) {
  const tmp = dirs.state + '.' + randomBytes(6).toString('hex') + '.tmp';
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
  renameSync(tmp, dirs.state);
}

function owns(info, rec) {
  return info.exists && info.matches && rec.creation && rec.commandHash &&
    info.creation === rec.creation && info.commandHash === rec.commandHash;
}

async function healthy(name, port) {
  try {
    const response = await fetch('http://127.0.0.1:' + port + (name === 'studio' ? '/api/health' : '/'),
      { redirect: 'manual', signal: AbortSignal.timeout(2500) });
    if (!response.ok) return false;
    return name === 'studio' ? (await response.json()).ok === true : true;
  } catch { return false; }
}

async function notifyStop(rec) {
  return await new Promise((resolve) => {
    const socket = createConnection(rec.pipe);
    let response = '';
    socket.setTimeout(3000, () => { socket.destroy(); resolve(false); });
    socket.on('connect', () => socket.write(rec.token + '\n'));
    socket.on('data', (chunk) => { response += chunk.toString('utf8'); });
    socket.on('end', () => resolve(response === 'ok\n'));
    socket.on('error', () => resolve(false));
  });
}

async function stop() {
  const state = readState();
  let failed = false;
  for (const rec of [...state.services].reverse()) {
    let info;
    try { info = helperCall('inspect', rec); } catch {
      console.error(rec.name + ': ownership could not be verified; left untouched.');
      failed = true; continue;
    }
    if (!info.exists) {
      state.services = state.services.filter((s) => s !== rec);
      writeState(state);
      console.log(rec.name + ': already stopped.');
      continue;
    }
    const provenLaunch = info.exists && info.matches && rec.creation === info.creation && !rec.commandHash;
    if (!owns(info, rec) && !provenLaunch) {
      console.error(rec.name + ': process identity differs; left untouched.');
      failed = true; continue;
    }
    if (provenLaunch) {
      rec.commandHash = info.commandHash;
      writeState(state);
    }
    const graceful = await notifyStop(rec);
    let gone = false;
    for (let i = 0; i < 10; i++) {
      await delay(500);
      const current = helperCall('inspect', rec);
      if (!current.exists) { gone = true; break; }
      if (!owns(current, rec)) break;
    }
    if (!gone) {
      try {
        helperCall('terminate', rec);
        gone = true;
        console.log(rec.name + ': stopped after verified fallback.');
      } catch {
        console.error(rec.name + ': could not stop the verified process safely.');
        failed = true; continue;
      }
    } else {
      console.log(rec.name + (graceful ? ': stopped cleanly.' : ': already exited.'));
    }
    state.services = state.services.filter((s) => s !== rec);
    writeState(state);
  }
  return !failed;
}

async function start() {
  const state = readState();
  if (state.services.length) throw new Error('A previous ownership record exists; run stop or status first.');
  const busy = helperCall('ports');
  if (busy.length) {
    for (const item of busy) console.error('Port ' + item.LocalPort + ' is occupied by PID ' + item.OwningProcess + '.');
    throw new Error('No service was started. Occupied ports were not reused.');
  }
  const started = [];
  try {
    for (const [name, port] of Object.entries(PORTS)) {
      const id = randomBytes(16).toString('hex');
      const rec = { name, port, pipe: '\\\\.\\pipe\\aisep-live-' + id, token: randomBytes(32).toString('hex') };
      const child = launch(rec);
      if (!child.pid || !child.creation) throw new Error(name + ' could not be launched.');
      rec.pid = child.pid;
      rec.creation = child.creation;
      state.services.push(rec);
      writeState(state);
      let info;
      for (let attempt = 0; attempt < 4; attempt++) {
        await delay(250);
        info = helperCall('inspect', rec);
        if (info.exists && info.matches) break;
      }
      if (!info?.exists || !info.matches || info.creation !== rec.creation) throw new Error(name + ' ownership could not be established.');
      rec.commandHash = info.commandHash;
      writeState(state);
      started.push(rec);
      let ready = false;
      for (let attempt = 0; attempt < 50; attempt++) {
        if (await healthy(name, port)) { ready = true; break; }
        await delay(400);
      }
      if (!ready) throw new Error(name + ' did not become healthy.');
      const current = helperCall('inspect', rec);
      const listeners = helperCall('ports').filter((item) => item.LocalPort === port);
      if (!owns(current, rec) || !listeners.some((item) => item.OwningProcess === rec.pid) ||
          listeners.some((item) => item.OwningProcess !== rec.pid)) {
        throw new Error(name + ' listener ownership does not match the launched process.');
      }
      console.log(name + ': running at http://127.0.0.1:' + port + '/');
    }
  } catch (error) {
    console.error('Startup failed: ' + error.message);
    await stop();
    throw new Error('Startup was not completed; see the ownership status above.');
  }
}

async function status() {
  const state = readState();
  const busy = helperCall('ports');
  for (const [name, port] of Object.entries(PORTS)) {
    const rec = state.services.find((s) => s.name === name);
    const listeners = busy.filter((item) => item.LocalPort === port);
    if (!rec) {
      console.log(name + ': ' + (listeners.length ? 'port occupied by another or untracked process' : 'stopped'));
      continue;
    }
    const info = helperCall('inspect', rec);
    if (!owns(info, rec)) {
      console.log(name + ': ownership unavailable or changed; no action taken');
      continue;
    }
    const listening = listeners.some((item) => item.OwningProcess === rec.pid);
    const ok = listening && await healthy(name, port);
    console.log(name + ': ' + (ok ? 'running and healthy' : 'owned process, not healthy') + ' (port ' + port + ')');
  }
}

let lock;
try {
  if (!['start', 'stop', 'restart', 'status'].includes(command)) throw new Error('Use start, stop, restart, or status.');
  try { lock = openSync(dirs.lock, 'wx'); }
  catch { throw new Error('Another control operation is running, or its lock needs inspection.'); }
  if (command === 'start') await start();
  if (command === 'stop' && !(await stop())) process.exitCode = 1;
  if (command === 'restart' && await stop()) await start();
  if (command === 'status') await status();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (lock !== undefined) { closeSync(lock); unlinkSync(dirs.lock); }
}
