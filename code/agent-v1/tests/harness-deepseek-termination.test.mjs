// Windows termination accounting: a task that settled cleanly must never be reported as
// an unconfirmed termination, while an abnormal exit must keep the fail-closed lease.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {resolveDeepSeekConfig, createDeepSeekAdapter, resolveInspectTimeout, taskkillTreeByPid}
  from '../server/harness/deepseek-adapter.mjs';

const baseEnv = extra => ({AISEP_GENERATION_EXECUTOR: 'deepseek', DEEPSEEK_API_KEY: 'unit-test-key', ...extra});

function tempRoot(t, prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const workspaceDir = path.join(root, 'workspace');
  const homeDir = path.join(root, 'home');
  fs.mkdirSync(workspaceDir, {recursive: true});
  fs.mkdirSync(homeDir, {recursive: true});
  return {root, workspaceDir, homeDir};
}

/** A bounded runtime stand-in that speaks the minimal settled-turn protocol. */
function standInRuntime(root, {exitCode = 0} = {}) {
  const entry = path.join(root, 'runtime-standin.mjs');
  fs.writeFileSync(entry, [
    "import fs from 'node:fs';",
    'let buffer = "";',
    "process.stdin.setEncoding('utf8');",
    "const emit = frame => process.stdout.write(JSON.stringify({jsonrpc: '2.0', ...frame}) + '\\n');",
    "const SESSION = process.argv[process.argv.indexOf('--session') + 1];",
    "process.stdin.on('data', chunk => {",
    '  buffer += chunk;',
    '  let newline;',
    "  while ((newline = buffer.indexOf('\\n')) !== -1) {",
    '    const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);',
    '    if (!line.trim()) continue;',
    '    const frame = JSON.parse(line);',
    "    if (frame.method === 'initialize') {",
    "      emit({id: frame.id, result: {serverInfo: {name: 'deepseek-harness-sdk-runtime', version: '1.0.0'}}});",
    "    } else if (frame.method === 'session/prompt') {",
    "      const messageId = 'm-standin';",
    "      emit({id: frame.id, result: {messageId}});",
    '      const sessionId = frame.params.sessionId;',
    "      emit({method: 'session.event', params: {sessionId, event: {type: 'agent/inbox/spliced', data: {inserted: [{id: messageId}]}}}});",
    "      emit({method: 'session.event', params: {sessionId, event: {type: 'assistant/message', data: {message: {content: [{type: 'text', text: 'stand-in finished'}]}}}}});",
    "      emit({method: 'session.event', params: {sessionId, event: {type: 'turn/end', data: {reason: {kind: 'completed'}}}}});",
    "      emit({method: 'session.status', params: {sessionId, status: 'idle'}});",
    "    } else if (frame.method === 'session/wait') {",
    `      emit({id: frame.id, result: {}});`,
    `      setTimeout(() => process.exit(${exitCode}), 20);`,
    "    } else if (frame.method === 'shutdown') {",
    '      emit({id: frame.id, result: {}});',
    `      setTimeout(() => process.exit(${exitCode}), 20);`,
    '    }',
    '  }',
    '});',
    '',
  ].join('\n'));
  return entry;
}

test('the inspection window defaults to 15s and rejects out-of-range values', () => {
  assert.equal(resolveInspectTimeout({}), 15_000);
  assert.equal(resolveInspectTimeout({AISEP_DSH_INSPECT_TIMEOUT_MS: '30000'}), 30_000);
  assert.equal(resolveInspectTimeout({AISEP_DSH_INSPECT_TIMEOUT_MS: '10'}), 10);
  // The bounded parser rejects anything outside [10, 60000] instead of silently clamping.
  assert.throws(() => resolveInspectTimeout({AISEP_DSH_INSPECT_TIMEOUT_MS: '999999'}),
    error => error.code === 'DEEPSEEK_CONFIG_INVALID');
  assert.throws(() => resolveInspectTimeout({AISEP_DSH_INSPECT_TIMEOUT_MS: '5'}),
    error => error.code === 'DEEPSEEK_CONFIG_INVALID');
  assert.throws(() => resolveInspectTimeout({AISEP_DSH_INSPECT_TIMEOUT_MS: 'nonsense'}),
    error => error.code === 'DEEPSEEK_CONFIG_INVALID');
});

test('the idempotent tree kill treats an absent PID as success', async () => {
  // PID 0 is never a process; the helper must resolve without throwing.
  assert.equal(await taskkillTreeByPid(0, 1_000), true);
  // A PID that has certainly exited (the current test process cannot be killed here, so
  // use an out-of-range PID that taskkill reports as not found).
  assert.equal(await taskkillTreeByPid(2_147_483_647, 3_000), true);
});

test('a cleanly settled turn is confirmed even though the runtime PID already exited', async t => {
  const {root, workspaceDir, homeDir} = tempRoot(t, 'deepseek-termination-clean-');
  const entry = standInRuntime(root, {exitCode: 0});
  const config = resolveDeepSeekConfig({env: baseEnv({AISEP_DSH_COMMAND: process.execPath, AISEP_DSH_ENTRY: entry})});
  const adapter = createDeepSeekAdapter(config);
  const result = await adapter.run({workspaceDir, homeDir, sessionId: 'clean-settlement', prompt: 'Finish the task.'});
  assert.equal(result.terminationConfirmed, true);
  assert.equal(result.finishReason, 'completed');
  assert.match(result.finalResponse, /stand-in finished/u);
});

test('an abnormal exit still keeps the fail-closed termination fault', async t => {
  const {root, workspaceDir, homeDir} = tempRoot(t, 'deepseek-termination-crash-');
  const entry = standInRuntime(root, {exitCode: 3});
  const config = resolveDeepSeekConfig({env: baseEnv({AISEP_DSH_COMMAND: process.execPath, AISEP_DSH_ENTRY: entry})});
  const adapter = createDeepSeekAdapter(config);
  await assert.rejects(adapter.run({workspaceDir, homeDir, sessionId: 'abnormal-exit', prompt: 'Finish the task.'}),
    error => error.code.startsWith('DEEPSEEK_'));
});

test('a cancelled run is never reported as cleanly terminated', async t => {
  const {root, workspaceDir, homeDir} = tempRoot(t, 'deepseek-termination-cancel-');
  const entry = standInRuntime(root, {exitCode: 0});
  const config = resolveDeepSeekConfig({env: baseEnv({AISEP_DSH_COMMAND: process.execPath, AISEP_DSH_ENTRY: entry})});
  const adapter = createDeepSeekAdapter(config);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(adapter.run({workspaceDir, homeDir, sessionId: 'cancelled-run', prompt: 'Finish the task.',
    signal: controller.signal}), error => error.code === 'DEEPSEEK_CANCELLED');
});
