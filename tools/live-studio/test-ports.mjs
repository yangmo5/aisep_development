import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer, connect } from 'node:net';
import path from 'node:path';
import { argument, isolatedEnv, PORTS, requireRuntime } from './common.mjs';

const dirs = requireRuntime(argument('root', path.resolve(import.meta.dirname, '..')));
const env = isolatedEnv(dirs.run);
for (const [name, port] of Object.entries(PORTS)) {
  const blocker = createServer((socket) => socket.end('occupied'));
  await new Promise((resolve, reject) => blocker.once('error', reject).listen(port, '127.0.0.1', resolve));
  try {
    const result = spawnSync(process.execPath, [path.join(dirs.tools, 'control.mjs'), 'start'], {
      cwd: dirs.run, env, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp('Port ' + port + ' is occupied'));
    const response = await new Promise((resolve, reject) => {
      const socket = connect(port, '127.0.0.1');
      let data = '';
      socket.on('data', (chunk) => { data += chunk.toString(); });
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    });
    assert.equal(blocker.listening, true);
    assert.equal(response, 'occupied');
    const check = spawnSync(process.execPath, [path.join(dirs.tools, 'control.mjs'), 'status'], {
      cwd: dirs.run, env, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.equal(check.status, 0);
    assert.match(check.stdout, new RegExp(name + ': port occupied by another or untracked process'));
    const stop = spawnSync(process.execPath, [path.join(dirs.tools, 'control.mjs'), 'stop'], {
      cwd: dirs.run, env, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.equal(stop.status, 0);
    assert.equal(blocker.listening, true);
    console.log(name + ': occupied port rejected; independent listener remains alive.');
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
}
console.log('Port collision checks: 3/3.');
