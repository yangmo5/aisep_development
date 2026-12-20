// Trusted preload for the isolated, self-contained generated fullcase CLI.
// This boundary complements the invocation's Node file/process permissions and
// timeout. It does not replace code review or an operating-system sandbox.
import {registerHooks, syncBuiltinESMExports} from 'node:module';

const allowed = new Set([
  'fs', 'fs/promises', 'path', 'path/posix', 'path/win32', 'url', 'crypto',
  'util', 'util/types', 'assert', 'assert/strict', 'buffer', 'process', 'string_decoder',
]);
// Capture the policy operations before generated code can mutate prototypes.
const hasAllowed = Set.prototype.has.bind(allowed);
const slice = Function.prototype.call.bind(String.prototype.slice);
const getBuiltinModule = process.getBuiltinModule.bind(process);
const GuardError = Error;
const entry = process.env.AISEP_GENERATED_ENTRY_URL;
const builtinAllowed = id => typeof id === 'string' && hasAllowed(
  id[0] === 'n' && id[1] === 'o' && id[2] === 'd' && id[3] === 'e' && id[4] === ':' ? slice(id, 5) : id,
);
function reject(code, message) {
  const error = new GuardError(message);
  error.code = code;
  throw error;
}
const rejectImport = () => reject('GENERATED_IMPORT_REJECTED',
  'The generated fullcase CLI must be self-contained and use only approved Node builtins.');
const rejectCapability = () => reject('GENERATED_CAPABILITY_REJECTED',
  'The generated fullcase CLI cannot access network or native process capabilities.');
const lock = (target, name, value) => Object.defineProperty(target, name,
  {value, enumerable: Object.prototype.propertyIsEnumerable.call(target, name), writable: false, configurable: false});

lock(process, 'getBuiltinModule', function guardedGetBuiltinModule(id) {
  if (!builtinAllowed(id)) rejectImport();
  return getBuiltinModule(id);
});
// Public native bindings bypass module resolution; none is needed by the CLI.
for (const name of ['binding', '_linkedBinding', 'dlopen', '_debugProcess', '_debugEnd', 'execve', 'kill', '_getActiveHandles', '_getActiveRequests']) {
  if (typeof process[name] === 'function') lock(process, name, rejectCapability);
}
// Piped stdio is a net.Socket in Node. Expose only the CLI's output capability,
// without its constructor, native handle, prototype or stream-returning methods.
// Resolve Console's lazy stdio references before replacing the public streams.
void console._stdout; void console._stderr;
for (const name of ['stdout', 'stderr']) {
  const stream = process[name], write = stream.write.bind(stream);
  const facade = Object.create(null);
  facade.write = function writeOutput(...args) {return write(...args);};
  facade.isTTY = stream.isTTY === true;
  lock(process, name, Object.freeze(facade));
}
lock(process, 'stdin', Object.freeze(Object.create(null)));
// Console retains its own references to the original stdio sockets.
const consoleFacade = Object.create(null);
for (const name of ['log', 'info', 'warn', 'error', 'debug', 'assert', 'dir', 'dirxml', 'table',
  'trace', 'time', 'timeEnd', 'timeLog', 'count', 'countReset', 'group', 'groupCollapsed', 'groupEnd', 'clear']) {
  if (typeof console[name] === 'function') consoleFacade[name] = console[name].bind(console);
}
lock(globalThis, 'console', Object.freeze(consoleFacade));
// These globals can open sockets without importing an application module.
for (const name of ['fetch', 'WebSocket', 'EventSource']) {
  if (name in globalThis) lock(globalThis, name, function deniedNetworkCapability() {rejectCapability();});
}
// Keep named node:process exports consistent with the guarded default export.
syncBuiltinESMExports();

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (builtinAllowed(specifier) || specifier === entry) return nextResolve(specifier, context);
    return rejectImport();
  },
});
