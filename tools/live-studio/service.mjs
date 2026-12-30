import { createServer } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { layout, PORTS } from './common.mjs';

const value = (name) => process.argv.find((arg) => arg.startsWith('--' + name + '='))?.slice(name.length + 3);
const service = value('service');
const root = value('root');
const port = Number(value('port'));
const pipe = process.env.AISEP_LIVE_PIPE;
const token = process.env.AISEP_LIVE_TOKEN;
if (!root || !pipe || !token || !Object.hasOwn(PORTS, service) || PORTS[service] !== port) process.exit(1);
const dirs = layout(root);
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
    if (service === 'studio') {
      process.emit('SIGINT');
    } else {
      Promise.resolve(app?.close()).catch(() => { process.exitCode = 1; });
    }
  });
  socket.on('error', () => {});
});

try {
  await new Promise((resolve, reject) => {
    control.once('error', reject);
    control.listen(pipe, resolve);
  });
  if (service === 'studio') {
    const entry = path.join(dirs.code, 'studio-prototype', 'local', 'start.mjs');
    process.argv = [process.execPath, entry, '--port=' + port, '--data-dir=' + dirs.studio];
    await import(pathToFileURL(entry).href);
  } else {
    const directory = dirs[service];
    const record = await import(pathToFileURL(path.join(directory, 'app', 'release-record.mjs')).href);
    const server = await import(pathToFileURL(path.join(directory, 'app', 'server.mjs')).href);
    const basis = record.releaseCheckBasis(directory);
    try {
      app = await server.start({ port });
      record.recordReleaseCheck(directory, basis, 'startup', { passed: true });
    } catch (error) {
      record.recordReleaseCheck(directory, basis, 'startup', { passed: false, code: 'START_FAILED' });
      throw error;
    }
  }
} catch {
  control.close();
  process.exitCode = 1;
}
