import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer as createListener } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '../../../..');
const slot = join(repo, 'tmp/workspace-final');
const dataRoot = join(slot, 'studio');
const studio = join(repo, 'code/studio-prototype');
const lock = join(slot, 'studio-instance.json');
const marker = join(dataRoot, 'workspace-final.json');
const stopFile = join(slot, 'studio-stop.json');
const operationGate = join(slot, 'launcher-operation.json');
const readyFile = join(slot, 'studio-ready.json');
const logFile = join(slot, 'studio-launch.jsonl');
const route = '/__workspace_final_instance';
const schema = 'aisep-workspace-final/1';
const host = '127.0.0.1';
const mode = 'product';
const now = () => new Date().toISOString();

function checked(path) {
  let parent = path;
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
  if (realpathSync.native(parent).toLowerCase() !== parent.toLowerCase()) throw new Error('PATH_REDIRECTED');
  return path;
}

function read(path) {
  try { return JSON.parse(readFileSync(checked(path), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function save(path, data) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(checked(temporary), JSON.stringify(data, null, 2) + '\n', { flag:'wx' });
  renameSync(temporary, checked(path));
}

function event(record) {
  writeFileSync(checked(logFile), JSON.stringify({ at:now(), ...record }) + '\n', { flag:'a' });
}

function prepare() {
  mkdirSync(checked(dataRoot), { recursive:true });
  if (!existsSync(checked(marker))) {
    if (readdirSync(dataRoot).length) throw new Error('UNOWNED_DATA');
    writeFileSync(marker, JSON.stringify({ schema, dataRoot }) + '\n', { flag:'wx' });
  }
  const record = read(marker);
  if (record.schema !== schema || record.dataRoot !== dataRoot) throw new Error('UNOWNED_DATA');
  for (const path of ['projects', 'releases', 'vite-cache']) checked(join(dataRoot, path));
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code !== 'ESRCH') throw error; return false; }
}

async function exclusive(operation) {
  mkdirSync(checked(slot), { recursive:true });
  writeFileSync(checked(operationGate), JSON.stringify({ pid:process.pid, at:now() }), { flag:'wx' });
  try { return await operation(); }
  finally { unlinkSync(checked(operationGate)); }
}

function matching(a, b) {
  return a?.schema === schema && b?.schema === schema && a.mode === b.mode && a.id === b.id && a.pid === b.pid && a.origin === b.origin;
}

async function instance() {
  const record = read(lock);
  if (record?.schema !== schema || record.port !== 4387 || record.origin !== 'http://127.0.0.1:4387' || record.dataRoot !== dataRoot || !alive(record.pid) || !matching(record, read(readyFile))) return;
  const response = await fetch(record.origin + route, { redirect:'error', signal:AbortSignal.timeout(2000) });
  if (!response.ok) throw new Error('INSTANCE_MISMATCH');
  const current = await response.json();
  if (!matching(record, current)) throw new Error('INSTANCE_MISMATCH');
  return { ...record, ...current };
}

function fingerprint() {
  const git = (...args) => execFileSync('git', args, { cwd:repo, encoding:'utf8', windowsHide:true });
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    'code/studio-config.mjs', 'code/studio-prototype/src', 'code/studio-prototype/local', 'code/studio-prototype/vite.config.mjs',
    'code/agent-v1/server', 'code/agent-v1/ui', 'code/kernel', 'code/lib', 'code/software_engineering_templates');
  const hash = createHash('sha256');
  let fileCount = 0;
  for (const file of [...new Set(files.split('\0'))].sort()) {
    if (!file || /(?:^|\/)(?:\.[^/]+|node_modules|tests?)(?:\/|$)/u.test(file) || !existsSync(join(repo, file))) continue;
    const contentHash = createHash('sha256').update(readFileSync(checked(join(repo,file)))).digest('hex');
    hash.update(`${file}\0${contentHash}\n`);
    fileCount++;
  }
  return { head:git('rev-parse', 'HEAD').trim(), sha256:hash.digest('hex'), fileCount, node:process.version };
}

async function openPort(port) {
  const probe = createListener();
  return new Promise((done, reject) => {
    probe.once('error', error => ['EADDRINUSE','EACCES'].includes(error.code) ? done(false) : reject(error));
    probe.listen(port, host, () => probe.close(error => error ? reject(error) : done(true)));
  });
}

function releaseInFlight() {
  const directory = checked(join(dataRoot,'releases'));
  if (!existsSync(directory)) return false;
  return readdirSync(directory,{ withFileTypes:true }).filter(entry => entry.isDirectory() &&
    /^[a-f0-9-]{36}$/u.test(entry.name)).some(entry => {
    try {
      const job = read(join(directory,entry.name,'status.json'));
      return !['ready','failed'].includes(job?.stage);
    } catch (error) {
      if (error instanceof SyntaxError) return true;
      throw error;
    }
  });
}

async function start() {
  const previous = read(lock);
  if (alive(previous?.pid)) {
    const running = await instance();
    if (running?.mode === mode) return running;
    if (running) throw new Error('STUDIO_RESTART_REQUIRED');
    throw new Error('EXISTING_INSTANCE_NOT_READY');
  }
  prepare();
  const port = 4387;
  if (!await openPort(port)) throw new Error('WORKSPACE_FINAL_PORT_OCCUPIED');
  const record = {
    schema, mode, id:randomUUID(), port, origin:`http://${host}:${port}`, dataRoot, startedAt:now(), source:fingerprint(),
  };
  const child = spawn(process.execPath, [import.meta.filename, 'serve', record.id], {
    cwd:studio, windowsHide:true, detached:true, stdio:'ignore',
    env:{ ...process.env, AISEP_STUDIO_DATA_DIR:dataRoot, AISEP_STUDIO_TRIAL_BACKEND:'kernel', AISEP_STUDIO_PORT:String(port) },
  });
  let spawnError;
  child.once('error',error=>{ spawnError=error; });
  if (!child.pid) {
    await delay(100);
    throw spawnError ?? new Error('STUDIO_SPAWN_FAILED');
  }
  save(lock, { ...record, pid:child.pid });
  child.unref();
  for (let i=0; i<120; i++) {
    if (spawnError) throw spawnError;
    if (!alive(child.pid)) throw new Error('STUDIO_START_EXITED');
    const running = await instance();
    if (running) return running;
    await delay(250);
  }
  throw new Error('STUDIO_START_TIMEOUT');
}

async function serve(id) {
  let record;
  for (let i=0; i<30 && record?.id !== id; i++) {
    record = read(lock);
    if (record?.id !== id) await delay(100);
  }
  if (record?.id !== id || record.mode !== mode || record.pid !== process.pid || record.dataRoot !== dataRoot ||
      process.env.AISEP_STUDIO_DATA_DIR !== dataRoot) throw new Error('LAUNCH_CONTEXT');
  prepare();
  const [{ createServer }, { default:config }, { studioKernel }, { releaseService }] = await Promise.all([
    import(pathToFileURL(join(studio, 'node_modules/vite/dist/node/index.js')).href),
    import(pathToFileURL(join(studio, 'vite.config.mjs')).href),
    import(pathToFileURL(join(studio, 'local/kernel-service.mjs')).href),
    import(pathToFileURL(join(studio, 'local/service.mjs')).href),
  ]);
  const plugins = config.plugins.filter(plugin => plugin?.name !== 'local-studio');
  if (plugins.length !== config.plugins.length - 1) throw new Error('LOCAL_STUDIO_PLUGIN_CHANGED');
  // Same entry point and default options as npm run start:studio.
  // Keep the launcher-owned release directory separate from other Studios.
  const kernel = studioKernel();
  const release = releaseService(join(dataRoot, 'releases'));
  let server, timer, active = 0, abandoned = 0, draining = false;
  function checkDraining() {
    if (!draining && read(stopFile)?.id === id) draining = true;
    return draining;
  }
  plugins.push({
    name:'workspace-final-isolated-studio',
    configureServer(vite) {
      vite.middlewares.use((req, res, next) => {
        if (req.method === 'GET' && req.url === route && req.headers.host === `${host}:${record.port}`) {
          res.writeHead(200, { 'content-type':'application/json', 'cache-control':'no-store' });
          return res.end(JSON.stringify({ schema, mode, id, pid:process.pid, origin:record.origin, active, abandoned, draining:checkDraining() }));
        }
        if (/^\/(?:api\/|__build(?:\/|\?|$))/u.test(req.url)) {
          if (checkDraining()) return res.writeHead(503).end();
          active++;
          let closed = false, settled = false;
          function settle() {
            if (settled) return;
            settled = true;
            active--;
            if (closed) abandoned--;
          }
          const end = res.end;
          res.end = function (...args) {
            try { return end.apply(this,args); }
            finally { settle(); }
          };
          res.once('finish',settle);
          res.once('close', () => {
            if (!settled && !res.writableFinished) { closed = true; abandoned++; }
          });
        }
        next();
      });
      vite.middlewares.use(kernel.handler);
      vite.middlewares.use('/__build', release.handler);
    },
  });
  try {
    server = await createServer({ ...config, root:studio, configFile:false, cacheDir:join(dataRoot,'vite-cache'), plugins,
      server:{ ...config.server, host, port:record.port, strictPort:true, watch:null, hmr:false } });
    await server.listen();
    const address = server.httpServer.address();
    if (address.address !== host || address.port !== record.port) throw new Error('LISTENER_MISMATCH');
    const ready = { ...record, readyAt:now() };
    save(readyFile, ready);
    event({ event:'ready', ...ready });
    await new Promise(done => {
      timer = setInterval(() => {
        if (checkDraining() && active === 0 && abandoned === 0 && !releaseInFlight()) done();
      }, 250);
    });
  } finally {
    clearInterval(timer);
    await server?.close();
    await kernel.close();
    await release.close();
  }
  event({ event:'stopped', id, pid:process.pid });
}

async function stop() {
  const running = await instance();
  if (!running) {
    if (alive(read(lock)?.pid)) throw new Error('INSTANCE_MISMATCH');
    return;
  }
  if (running.active || running.abandoned || releaseInFlight()) throw new Error('STUDIO_WRITES_IN_PROGRESS');
  save(stopFile, { id:running.id, at:now() });
  for (let i=0; i<100; i++) {
    if (!alive(running.pid)) return;
    await delay(250);
  }
  throw new Error('STUDIO_STOP_TIMEOUT');
}

const [command = 'status', id] = process.argv.slice(2);
try {
  if (command === 'serve') await serve(id);
  else if (command === 'start') console.log(JSON.stringify(await exclusive(start), null, 2));
  else if (command === 'status') console.log(JSON.stringify(await instance() ?? { running:false }, null, 2));
  else if (command === 'restart') console.log(JSON.stringify(await exclusive(async()=>{ await stop(); return start(); }), null, 2));

  else if (command === 'fingerprint') console.log(JSON.stringify(fingerprint(), null, 2));
  else throw new Error('UNKNOWN_COMMAND');
} catch (error) {
  const code = [error.code, error.message].find(value => /^[A-Z][A-Z_0-9]{1,60}$/u.test(value ?? '')) ?? 'STUDIO_LAUNCH_ERROR';
  if (command === 'serve') event({ event:'launch-error', id, pid:process.pid, code });
  else console.error(code);
  process.exitCode = 1;
}
