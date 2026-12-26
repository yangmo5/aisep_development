// Preload with node --import for development-only checks of experiment tools.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { syncBuiltinESMExports } from 'node:module';

const denied = /(?:^|[\\/])(?:hold(?:\.json)?|\.env(?:\.[^\\/]+)?)(?:$|[\\/])/iu;
function guardFile(fn) {
  return (path, ...args) => {
    if (denied.test(String(path))) throw new Error('Offline check attempted to access a sealed input');
    return fn(path, ...args);
  };
}
for (const key of ['openSync', 'readFileSync', 'readdirSync', 'opendirSync', 'existsSync']) fs[key] = guardFile(fs[key]);
for (const key of ['open', 'readFile', 'readdir', 'opendir']) {
  fs[key] = guardFile(fs[key]);
  fs.promises[key] = guardFile(fs.promises[key]);
}
function offline() {
  throw new Error('Network is disabled for offline experiment checks');
}
globalThis.fetch = offline;
http.request = http.get = https.request = https.get = offline;
net.createConnection = net.connect = net.Socket.prototype.connect = tls.connect = offline;
syncBuiltinESMExports();
