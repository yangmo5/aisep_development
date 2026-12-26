import childProcess from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const directory = process.env.AISEP_FINAL_TRACE;
const { spawnSync } = childProcess;
let sequence = 0;

function record(event) {
  try {
    appendFileSync(join(directory, `${process.pid}.jsonl`), `${JSON.stringify(event)}\n`);
  } catch (error) {
    process.stderr.write(`L4/L5 diagnostic output failed: ${error.code ?? error.name}\n`);
  }
}

if (directory) childProcess.spawnSync = function (command, args, options) {
  const entry = typeof args?.[0] === 'string' ? basename(args[0]) : '';
  const level = args?.includes('--to') ? args[args.indexOf('--to') + 1] : undefined;
  const traced = ['export-studio.mjs', 'acceptance.mjs'].includes(entry) || (entry === 'run.mjs' && ['L4', 'L5'].includes(level));
  if (!traced) return Reflect.apply(spawnSync, this, arguments);
  const id = `${process.pid}-${++sequence}`;
  record({ id, entry, level, cwd: options?.cwd ?? process.cwd(), event: 'started', at: new Date().toISOString() });
  let result;
  try {
    result = Reflect.apply(spawnSync, this, arguments);
  } catch (error) {
    record({ id, entry, event: 'exception', at: new Date().toISOString(), name: error.name, code: error.code });
    throw error;
  }
  const streams = {};
  try {
    for (const name of ['stdout', 'stderr']) {
      if (result[name] == null) continue;
      const filename = `${id}.${name}.log`;
      writeFileSync(join(directory, filename), result[name], { flag: 'wx' });
      streams[name] = filename;
    }
  } catch (error) {
    process.stderr.write(`L4/L5 diagnostic stream capture failed: ${error.code ?? error.name}\n`);
  }
  record({
    id, entry, event: 'closed', at: new Date().toISOString(), childPid: result.pid,
    status: result.status, statusHex: result.status == null ? null : `0x${(result.status >>> 0).toString(16).padStart(8, '0').toUpperCase()}`,
    signal: result.signal, error: result.error && { name: result.error.name, code: result.error.code, message: result.error.message }, streams,
  });
  return result;
};
