import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const config = () => import('../studio-config.mjs');
function fixture(t, body = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '.env'), body);
  return dir;
}

test('Studio configuration applies .env then process and explicit launch options without exposing model credentials', async t => {
  const { readStudioConfig } = await config();
  const root = fixture(t, `export AISEP_STUDIO_PORT="4319"
AISEP_STUDIO_DATA_DIR="data/本地 项目"
AISEP_REQUIREMENTS_WORKFLOW=coordinator-v2
AISEP_REQUIREMENTS_MAX_CALLS=14
AISEP_MAX_MODEL_CALLS=17
AISEP_MAX_TOOL_CALLS=39
AISEP_TOKEN_SOFT_LIMIT=52000
AISEP_PROMPT_PROFILE=full
AISEP_TITLE_MODE=first-prompt
DEEPSEEK_API_KEY=test-marker-not-a-real-key
`);
  const env = { AISEP_STUDIO_PORT: '4320', AISEP_MAX_MODEL_CALLS: '21' };
  const { options, summary } = readStudioConfig({ root, env, overrides: { port: '4321', workflow: 'workflow-v3' } });
  assert.equal(options.port, 4321);
  assert.equal(options.dataRoot, path.resolve(root, 'data/本地 项目'));
  assert.equal(options.requirementsWorkflow.mode, 'workflow-v3');
  assert.equal(options.requirementsWorkflow.limits.maxCalls, 14);
  assert.equal(options.loopConfig.promptProfile, 'full');
  assert.equal(options.loopConfig.maxModelCalls, 21);
  assert.equal(options.loopConfig.maxToolCalls, 39);
  assert.equal(options.loopConfig.tokenSoftLimit, 52000);
  assert.equal(summary.titleMode, 'first-prompt');
  assert.equal(summary.generation.maxModelCalls, 21);
  assert.doesNotMatch(JSON.stringify(summary), /test-marker|API_KEY|BASE_URL|PROVIDERS/);
  assert.deepEqual(env, { AISEP_STUDIO_PORT: '4320', AISEP_MAX_MODEL_CALLS: '21' });
  assert.equal(readStudioConfig({ root, env }).options.port, 4320);
  assert.equal(readStudioConfig({ root, env: {} }).options.port, 4319);
});

test('Studio uses the real defaults and keeps workflow and engineering budgets separate', async t => {
  const { readStudioConfig } = await config();
  const root = fixture(t);
  const { options, summary } = readStudioConfig({ root, env: {} });
  assert.equal(options.engine, 'v2');
  assert.equal(options.host, '127.0.0.1');
  assert.equal(options.port, 4318);
  assert.equal(options.narrativeGate, 'advisory');
  assert.equal(options.loadEnv, false);
  assert.equal(options.requirementsWorkflow.mode, 'workflow-v3');
  assert.equal(options.requirementsWorkflow.limits.maxCalls, 120);
  assert.equal(options.requirementsWorkflow.orchestrationLimits.softContextChars, 64000);
  assert.equal(summary.titleMode, 'local');
  assert.equal(options.env.AISEP_TITLE_MODE, 'local');
  assert.equal(options.loopConfig.promptProfile, 'concise');
  assert.ok(!fs.existsSync(options.dataRoot));
  for (const [mode, maxCalls] of [['classic', 12], ['coordinator-v2', 24]]) {
    const alt = readStudioConfig({ root, env: { AISEP_REQUIREMENTS_WORKFLOW: mode, AISEP_MAX_MODEL_CALLS: '7' } }).options;
    assert.equal(alt.requirementsWorkflow.limits.maxCalls, maxCalls);
    assert.equal(alt.loopConfig.maxModelCalls, 7);
    assert.ok(!alt.requirementsWorkflow.orchestrationLimits);
  }
  assert.notEqual(options.studioInstanceId, readStudioConfig({ root, env: {}, overrides: { dataDir: 'another' } }).options.studioInstanceId);
  assert.notEqual(options.studioInstanceId, readStudioConfig({ root, env: { AISEP_V1_MODEL: 'other-model' } }).options.studioInstanceId);
  assert.equal(options.studioInstanceId, readStudioConfig({ root, env: { DEEPSEEK_API_KEY: 'dummy' } }).options.studioInstanceId);
});

test('copying the Studio sample keeps built-in defaults and workflow-specific limits', async t => {
  const { readStudioConfig } = await config();
  const root = fixture(t);
  const defaults = readStudioConfig({ root, env: {} });
  fs.copyFileSync(new URL('../.env.example', import.meta.url), path.join(root, '.env'));
  const sample = readStudioConfig({ root, env: {} });
  assert.deepEqual(sample.summary, defaults.summary);
  assert.equal(sample.studioInstanceId, defaults.studioInstanceId);
  assert.equal(readStudioConfig({ root, env: {}, overrides: { workflow: 'classic' } }).summary.requirementsMaxCalls, 12);
});

test('mistyped budget, workflow, title and prompt options are rejected before launch', async t => {
  const { readStudioConfig } = await config();
  const root = fixture(t);
  for (const [key, value] of Object.entries({
    AISEP_MAX_MODEL_CALLS: '0',
    AISEP_MAX_TOOL_CALLS: '1.5',
    AISEP_TOKEN_SOFT_LIMIT: 'x',
    AISEP_REQUIREMENTS_MAX_CALLS: '-1',
    AISEP_STUDIO_PORT: '65536',
    AISEP_REQUIREMENTS_WORKFLOW: 'workflow-v4',
    AISEP_TITLE_MODE: 'expensive',
    AISEP_PROMPT_PROFILE: 'ful',
    AISEP_GENERATION_EXECUTOR: 'wrong',
  })) {
    assert.throws(() => readStudioConfig({ root, env: { [key]: value } }), new RegExp(key));
  }
  assert.throws(() => readStudioConfig({ root, env: { AISEP_NARRATIVE_GATE: 'none' } }), { code: 'WORKFLOW_CONFIG_INVALID' });
  assert.throws(() => readStudioConfig({ root, env: { AISEP_ORCHESTRATION_HARD_CONTEXT_CHARS: '4000' } }), { code: 'WORKFLOW_LIMITS_INVALID' });
});

test('the experimental intent gate is an exclusive opt-in on both Studio launchers', async t => {
  const { readStudioConfig } = await config();
  const root = fixture(t);
  const ids = new Set();
  for (const [key, unified, open, intent] of [['unified', true, false, false], ['open', true, true, false], ['intent', true, false, true], ['classic', false, false, false]]) {
    const { options, summary } = readStudioConfig({ root, env: { AISEP_STUDIO_INTAKE: key } });
    assert.equal(summary.intake, key);
    ids.add(options.studioInstanceId);
    assert.deepEqual([options.unifiedIntake, options.openDecisions, options.intentFirst], [unified, open, intent]);
  }
  assert.equal(ids.size, 4);
  assert.equal(readStudioConfig({ root, env: {} }).summary.intake, 'unified');
  assert.throws(() => readStudioConfig({ root, env: { AISEP_STUDIO_INTAKE: 'intend' } }), /AISEP_STUDIO_INTAKE/);
});

test('new-project backend is opt-in, checked and part of Studio instance identity', async t => {
  const { readStudioConfig } = await config();
  const root = fixture(t);
  const normal = readStudioConfig({ root, env: {} });
  const pilot = readStudioConfig({ root, env: { AISEP_STUDIO_TRIAL_BACKEND: 'rdl-v2' } });
  assert.equal(normal.options.newTrialBackend, 'legacy');
  assert.equal(pilot.options.newTrialBackend, 'rdl-v2');
  assert.equal(readStudioConfig({ root, env: { AISEP_STUDIO_TRIAL_BACKEND: 'kernel' } }).options.newTrialBackend, 'kernel');
  assert.notEqual(normal.options.studioInstanceId, pilot.options.studioInstanceId);
  assert.throws(() => readStudioConfig({ root, env: { AISEP_STUDIO_TRIAL_BACKEND: 'unknown' } }), /AISEP_STUDIO_TRIAL_BACKEND/);
});

test('React Studio resolves the Kernel and its frontend-specific identity without Vite', async t => {
  const root = fixture(t, 'AISEP_STUDIO_PORT=4322\nAISEP_STUDIO_TRIAL_BACKEND=rdl-v2\n');
  const { readStudioConfig } = await config();
  const env = { AISEP_STUDIO_PORT: '4320', AISEP_REQUIREMENTS_WORKFLOW: 'workflow-v3', AISEP_STUDIO_TRIAL_BACKEND: 'legacy' };
  const overrides = { port: '0', workflow: 'classic', dataDir: 'data/本地 项目' };
  const { options, summary } = readStudioConfig({ root, env, overrides, frontend: 'react' });
  assert.equal(summary.frontend, 'react');
  assert.equal(summary.newTrialBackend, 'kernel');
  assert.equal(options.env.AISEP_STUDIO_TRIAL_BACKEND, 'kernel');
  assert.equal(summary.port, 0);
  assert.equal(options.requirementsWorkflow.mode, 'classic');
  assert.equal(summary.dataRoot, path.resolve(root, overrides.dataDir));
  assert.ok(!fs.existsSync(summary.dataRoot));
  assert.equal(readStudioConfig({ root, env, frontend: 'react' }).summary.port, 4320);
  const fromFile = readStudioConfig({ root, env: {}, frontend: 'react' }).summary;
  assert.equal(fromFile.port, 4322);
  assert.equal(fromFile.newTrialBackend, 'kernel');
  assert.equal(readStudioConfig({ root, env: {} }).summary.newTrialBackend, 'rdl-v2');

  const traditional = readStudioConfig({ root, env: { ...env, AISEP_STUDIO_TRIAL_BACKEND: 'kernel' }, overrides });
  assert.equal(traditional.summary.newTrialBackend, 'kernel');
  assert.notEqual(traditional.options.studioInstanceId, options.studioInstanceId);
  assert.equal(env.AISEP_STUDIO_TRIAL_BACKEND, 'legacy');
});
