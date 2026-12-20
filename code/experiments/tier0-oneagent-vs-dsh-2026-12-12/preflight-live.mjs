// Live preflight WITHOUT any model request: verifies the isolated AISEP server wiring
// (real harness config resolved, requirementsWorkflow:false, model selection low) and
// performs only the DSH stdio `initialize` handshake (no session/prompt, so no tokens).
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';

import {startServer} from '../../agent-v1/server/index.mjs';
import {resolveDeepSeekConfig} from '../../agent-v1/server/harness/deepseek-adapter.mjs';
import {AISEP_DATA, CODE_ROOT, DATA_ROOT, ensureDir, httpJson, loadDotEnv, nowIso, portFree, redact, collectSecrets, writeJson} from './lib/util.mjs';

const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env,
  AISEP_GENERATION_EXECUTOR: 'deepseek', AISEP_DSH_MAX_REPAIRS: '1'};
const secrets = collectSecrets(env);

async function aisepWiring() {
  ensureDir(path.join(DATA_ROOT, 'preflight'));
  const dataRoot = path.join(DATA_ROOT, 'preflight', 'aisep');
  fs.rmSync(dataRoot, {recursive: true, force: true});
  ensureDir(dataRoot);
  if (!(await portFree(4332))) throw new Error('port 4332 busy');
  const app = await startServer({host: '127.0.0.1', port: 4332, env, loadEnv: false, dataRoot,
    engine: 'v2', canonicalNarrative: true, requirementsWorkflow: false, enableTitleGeneration: false});
  try {
    const created = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Tier0 preflight'}});
    const projectId = created.json.project.id;
    const set = await httpJson(app.baseUrl, `/api/projects/${projectId}/model-selection`, {method: 'PUT',
      body: {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'}});
    const lifecycle = await httpJson(app.baseUrl, `/api/projects/${projectId}/lifecycle`);
    return {ok: created.status === 200 && set.status === 200 && lifecycle.status === 200,
      projectId, selection: set.json?.selection ?? null,
      generationExecutor: lifecycle.json?.execution?.generationExecutor ?? lifecycle.json?.deployment ?? null,
      interactionPhase: lifecycle.json?.interactionPhase ?? null,
      permittedActions: lifecycle.json?.permittedActions ?? null};
  } finally {
    await app.close();
  }
}

function dshInitialize() {
  const config = resolveDeepSeekConfig({env});
  const workspaceDir = path.join(DATA_ROOT, 'preflight', 'dsh-workspace');
  const homeDir = path.join(DATA_ROOT, 'preflight', 'dsh-home');
  fs.rmSync(workspaceDir, {recursive: true, force: true});
  fs.rmSync(homeDir, {recursive: true, force: true});
  ensureDir(workspaceDir);
  ensureDir(homeDir);
  const childEnv = {...env, DEEPSEEK_BASE_URL: String(env.AISEP_DSH_BASE_URL || '').trim() || 'https://api.deepseek.com/anthropic',
    ELECTRON_RUN_AS_NODE: '1', DSH_HOME: homeDir};
  return new Promise((resolve, reject) => {
    const child = spawn(config.command, config.args, {cwd: workspaceDir, env: childEnv, windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']});
    const pending = new Map();
    let nextId = 1;
    let buffer = '';
    let stderr = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch {}
      setTimeout(() => { try { child.kill(); } catch {} }, 1500);
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`initialize timeout\n${stderr.slice(-2000)}`)), 120000);
    const send = frame => child.stdin.write(JSON.stringify({jsonrpc: '2.0', ...frame}) + '\n');
    const request = (method, params, ms) => new Promise((resolve_, reject_) => {
      const id = nextId++;
      const requestTimer = setTimeout(() => { pending.delete(id); reject_(new Error(`${method} timeout`)); }, ms);
      pending.set(id, {resolve: resolve_, reject: reject_, timer: requestTimer});
      send({id, method, params});
    });
    const decoder = new StringDecoder('utf8');
    child.stdout.on('data', bytes => {
      buffer += decoder.write(bytes);
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index).replace(/\r$/u, '');
        buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        let frame;
        try { frame = JSON.parse(line); } catch { continue; }
        if (frame.method && frame.id !== undefined) {
          send({id: frame.id, result: {outcome: 'rejected'}});
          continue;
        }
        const waiter = pending.get(frame.id);
        if (!waiter) continue;
        pending.delete(frame.id);
        clearTimeout(waiter.timer);
        if (frame.error) waiter.reject(new Error(redact(frame.error.message ?? 'rpc error', secrets)));
        else waiter.resolve(frame.result);
      }
    });
    child.stderr.on('data', bytes => { stderr = (stderr + redact(bytes.toString('utf8'), secrets)).slice(-4000); });
    child.once('error', error => finish(error));
    child.once('close', () => { if (!settled) finish(new Error(`runtime closed: ${stderr.slice(-1000)}`)); });
    request('initialize', {cwd: workspaceDir, provider: config.provider, model: config.model,
      reasoningEffort: 'low', capabilities: {userQuestions: false}}, 90000)
      .then(async result => {
        const value = {ok: result?.serverInfo?.name === 'deepseek-harness-sdk-runtime', response: result,
          sent: {provider: config.provider, model: config.model, reasoningEffort: 'low'}, stderrTail: stderr.slice(-800)};
        try { await Promise.race([request('shutdown', null, 5000), new Promise(resolve_ => setTimeout(resolve_, 5500))]); } catch {}
        finish(null, value);
      })
      .catch(error => finish(error));
  });
}

const output = {schema: 'tier0-live-preflight/1', at: nowIso(), aisep: null, dsh: null, errors: []};
try { output.aisep = await aisepWiring(); } catch (error) { output.errors.push({stage: 'aisep', message: String(error?.message ?? error)}); }
try { output.dsh = await dshInitialize(); } catch (error) { output.errors.push({stage: 'dsh', message: String(error?.message ?? error)}); }
const safe = JSON.parse(redact(JSON.stringify(output), secrets));
writeJson(path.join(DATA_ROOT, 'live-preflight.json'), safe);
console.log(JSON.stringify(safe, null, 2));
process.exit(output.errors.length ? 1 : 0);
