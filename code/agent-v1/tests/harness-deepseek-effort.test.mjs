// S3(1): the build-stage reasoning effort is configurable through
// AISEP_DSH_EFFORT without changing the historical default, and the public
// metadata echoes the resolved value instead of a hard-coded constant.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {resolveDeepSeekConfig, publicDeepSeekConfig, createDeepSeekAdapter} from '../server/harness/deepseek-adapter.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';

const baseEnv = extra => ({AISEP_GENERATION_EXECUTOR: 'deepseek', DEEPSEEK_API_KEY: 'unit-test-key', ...extra});
const waitForFile = async (file, timeoutMs = 5000) => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${path.basename(file)}`);
};

test('AISEP_DSH_EFFORT resolves low|high and keeps high as the default', () => {
  const unset = resolveDeepSeekConfig({env: baseEnv({})});
  assert.equal(unset.reasoningEffort, 'high', 'unset effort keeps the historical High default');
  assert.equal(publicDeepSeekConfig(unset).reasoningEffort, 'high');

  const low = resolveDeepSeekConfig({env: baseEnv({AISEP_DSH_EFFORT: 'low'})});
  assert.equal(low.reasoningEffort, 'low');
  assert.equal(publicDeepSeekConfig(low).reasoningEffort, 'low', 'public metadata echoes the resolved effort');

  const high = resolveDeepSeekConfig({env: baseEnv({AISEP_DSH_EFFORT: 'high'})});
  assert.equal(high.reasoningEffort, 'high');
  assert.equal(publicDeepSeekConfig(high).reasoningEffort, 'high');

  assert.equal(publicDeepSeekConfig({reasoningEffort: 'low'}).reasoningEffort, 'low');
  assert.equal(publicDeepSeekConfig({}).reasoningEffort, 'high');
});

test('an unsupported AISEP_DSH_EFFORT is rejected instead of coerced', () => {
  for (const value of ['invalid', 'max', 'off', 'medium']) {
    assert.throws(() => resolveDeepSeekConfig({env: baseEnv({AISEP_DSH_EFFORT: value})}),
      error => error.code === 'DEEPSEEK_CONFIG_INVALID', `AISEP_DSH_EFFORT=${value} must be rejected`);
  }
});

test('public metadata still never contains the credential', () => {
  const config = resolveDeepSeekConfig({env: baseEnv({AISEP_DSH_EFFORT: 'low'})});
  assert.equal(JSON.stringify(publicDeepSeekConfig(config)).includes('unit-test-key'), false);
});

test('the resolved effort is the effort the adapter actually initializes the runtime with', async t => {
  const root = createTempDir('deepseek-effort-');
  t.after(() => removeTempDir(root));
  const workspaceDir = path.join(root, 'workspace');
  const homeDir = path.join(root, 'home');
  fs.mkdirSync(workspaceDir, {recursive: true});
  fs.mkdirSync(homeDir, {recursive: true});
  // A bounded runtime stand-in records the initialize parameters and exits; the
  // adapter must fail with a termination fault, never silently succeed.
  const entry = path.join(root, 'runtime-standin.mjs');
  const recordFile = path.join(root, 'initialize.json');
  fs.writeFileSync(entry, [
    "import fs from 'node:fs';",
    'let buffer = "";',
    "process.stdin.setEncoding('utf8');",
    "process.stdin.on('data', chunk => {",
    '  buffer += chunk;',
    '  let newline;',
    "  while ((newline = buffer.indexOf('\\n')) !== -1) {",
    '    const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);',
    '    if (!line.trim()) continue;',
    '    const frame = JSON.parse(line);',
    "    if (frame.method === 'initialize') {",
    `      fs.writeFileSync(${JSON.stringify(recordFile)}, JSON.stringify(frame.params));`,
    '      process.exit(0);',
    '    }',
    '  }',
    '});',
    '',
  ].join('\n'));
  const runWith = async effort => {
    fs.rmSync(recordFile, {force: true});
    const env = baseEnv({AISEP_DSH_COMMAND: process.execPath, AISEP_DSH_ENTRY: entry, ...(effort ? {AISEP_DSH_EFFORT: effort} : {})});
    const config = resolveDeepSeekConfig({env});
    assert.equal(config.available, true);
    const adapter = createDeepSeekAdapter(config);
    await assert.rejects(adapter.run({workspaceDir, homeDir, sessionId: `effort-${effort ?? 'default'}`,
      prompt: 'Record the initialize parameters.'}), error => {
      assert.ok(typeof error.code === 'string' && error.code.startsWith('DEEPSEEK_'), JSON.stringify(error.code));
      return true;
    });
    return JSON.parse(await waitForFile(recordFile));
  };
  const low = await runWith('low');
  assert.equal(low.reasoningEffort, 'low', 'the adapter must initialize the runtime with the resolved effort');
  assert.equal(low.model, 'deepseek-v4-flash');
  const byDefault = await runWith(undefined);
  assert.equal(byDefault.reasoningEffort, 'high');
});
