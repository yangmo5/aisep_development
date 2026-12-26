import { Socket, Server } from 'node:net';
import { syncBuiltinESMExports } from 'node:module';

// Node tests use local fixture servers or mock fetch. Keep it writable so the
// same tests can install the same mocks. Browser launches use pristine profiles.
const loopback = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const protectedPorts = new Set([4327, 4383, 4385, ...(process.env.AISEP_REGRESSION_PROTECTED_PORTS ?? '')
  .split(',').filter(Boolean).map(Number)]);

function hostAndPort(address, port) {
  if (protectedPorts.has(Number(port))) throw new Error(`Final regression excludes local port ${port}`);
  if (address && !loopback.has(String(address).toLowerCase())) throw new Error('Final regression permits only loopback networking');
}

const fetch = globalThis.fetch;
globalThis.fetch = function (input, init) {
  try {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      hostAndPort(url.hostname, url.port || (url.protocol === 'https:' ? 443 : 80));
    }
    return fetch(input, init);
  } catch (error) {
    return Promise.reject(error);
  }
};

function endpoint(first, second) {
  if (Array.isArray(first)) return endpoint(...first);
  if (typeof first === 'object' && first !== null) return first;
  if (typeof first === 'number' || /^\d+$/u.test(first)) return { port: first, host: typeof second === 'string' ? second : undefined };
  return {};
}

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const { host, port } = endpoint(...args);
  hostAndPort(host, port);
  return Reflect.apply(connect, this, args);
};

const listen = Server.prototype.listen;
Server.prototype.listen = function (...args) {
  const { port } = endpoint(...args);
  if (protectedPorts.has(Number(port))) throw new Error(`Final regression excludes binding port ${port}`);
  return Reflect.apply(listen, this, args);
};

// Keep the production child arguments, environment, stdio and exit untouched.
// The outer L4/L5 CLI can otherwise discard the stdout of a crashed child.
const entry = process.argv[1]?.replaceAll('\\', '/') ?? '';
if (/\/kernel\/(?:ladder\/run|test\/(?:export|upgrade)\.browser)\.mjs$/u.test(entry)) {
  await import('./ladder-trace.mjs');
}
syncBuiltinESMExports();
