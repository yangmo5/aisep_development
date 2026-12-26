import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const { limit, args } = JSON.parse(readFileSync(process.env.AISEP_REGRESSION_JOB, 'utf8'));
assert.equal(availableParallelism(), limit);
const child = spawn(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
const [code, signal] = await once(child, 'close');
if (signal) process.kill(process.pid, signal);
else process.exitCode = code;
