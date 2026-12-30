// Service wrapper for one isolated runtime. No credentials are written here.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const value = (key) => process.argv.find((arg) => arg.startsWith(`--${key}=`))?.slice(key.length + 3);
const root = value('root');
const service = value('service');
const port = Number(value('port'));
const pipe = process.env.AISEP_LIVE_PIPE;
const token = process.env.AISEP_LIVE_TOKEN;
if (!root || !pipe || !token) throw new Error('Invalid service configuration.');
const config = JSON.parse(readFileSync(path.join(root, 'runtime.json'), 'utf8'));
const studioPort = config.studioPort ?? 4338;
const nativePort = config.nativePort ?? 4398;
if (![4338, 4339].includes(studioPort) || nativePort !== 4398 ||
    !((service === 'studio' && port === studioPort) ||
      (service === 'native' && config.nativeEnabled && port === nativePort))) {
  throw new Error('Invalid service configuration.');
}

let app;
let closing = false;
const control = createServer((socket) => {
  let received = '';
  socket.setTimeout(3000, () => socket.destroy());
  socket.on('data', (chunk) => {
    received += chunk.toString('utf8');
    if (received.length > 256) return socket.destroy();
    if (!received.endsWith('\n')) return;
    if (received !== token + '\n' || closing) return socket.destroy();
    closing = true;
    socket.end('ok\n');
    control.close();
    const watchdog = setTimeout(() => process.exit(1), 10000);
    watchdog.unref();
    if (service === 'studio') process.emit('SIGTERM');
    else Promise.resolve(app?.close()).catch(() => { process.exitCode = 1; });
  });
  socket.on('error', () => {});
});

try {
  await new Promise((resolve, reject) => {
    control.once('error', reject);
    control.listen(pipe, resolve);
  });
  if (service === 'studio') {
    const code = path.join(root, 'source', 'code');
    const { loadEnvFile } = await import(pathToFileURL(path.join(code, 'server', 'model.mjs')).href);
    // The ordinary project loader supplies local configuration without copying it.
    loadEnvFile('E:/AISEP_New/code/.env', process.env);
    const entry = path.join(code, 'studio-prototype', 'local', 'start.mjs');
    process.argv = [process.execPath, entry, `--port=${port}`, `--data-dir=${path.join(root, 'data', 'studio')}`];
    await import(pathToFileURL(entry).href);
  } else {
    const directory = path.join(root, 'data', 'native-app');
    const { inspectRelease } = await import(pathToFileURL(path.join(root, 'source', 'code', 'kernel', 'export', 'release-record.mjs')).href);
    const inspected = inspectRelease(directory);
    if (inspected.integrity !== 'verified' || inspected.manifest.releaseHash !== config.nativeReleaseHash) {
      throw new Error('The installed release no longer matches its verified identity.');
    }
    if (!/^p_\d{8}_[a-f0-9]{6}$/.test(config.nativeProjectId || '')) throw new Error('The release project is missing.');
    const response = await fetch(`http://127.0.0.1:${studioPort}/api/projects/${config.nativeProjectId}/requirement-space/kernel?view=sources`,
      { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Cannot read Studio release identity.');
    const studio = await response.json();
    const m = inspected.manifest;
    if (studio.revision?.number !== m.number || studio.revision?.hash !== m.hash ||
        studio.revision?.pageHash !== m.pageHash || studio.manifest?.uiHash !== m.uiHash ||
        studio.manifest?.externHash !== m.externHash || studio.manifest?.releaseHash !== m.releaseHash) {
      throw new Error('The independent application does not match the current Studio release.');
    }
    const server = await import(pathToFileURL(path.join(directory, 'app', 'server.mjs')).href);
    app = await server.start({ port });
  }
} catch (error) {
  console.error(`Isolated ${service} failed to start: ${error.message}`);
  control.close();
  process.exitCode = 1;
}
