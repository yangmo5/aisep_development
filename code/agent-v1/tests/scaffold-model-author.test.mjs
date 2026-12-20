import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord, readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {runScaffoldModelAuthor} from '../server/harness/scaffold-model-author.mjs';
import {DEVELOPMENT_PROMPT} from '../ui/shared/development-request.js';
import {startServer} from '../server/index.mjs';
import {createTempDir, removeTempDir, httpJson} from './helpers.mjs';

function buildMultiEntityWorkspaceSpace() {
  const text = '团队改进建议箱，成员可以提交建议、写评论、投票支持，不能给自己投票，每人每条建议只能投一次且可以撤回投票。';
  const plan = {
    title: '团队改进建议箱',
    summary: '支持成员提交建议、评论及防自投/每人一次可撤回投票。',
    roles: ['成员'],
    trackAuthor: true,
    records: [
      {
        name: '建议',
        fields: [{label: '标题', kind: 'text', required: true}, {label: '详情', kind: 'text', required: true}],
        read: ['成员'],
        add: {label: '发布建议', roles: ['成员']},
        flags: [{label: '已关闭', set: '关闭建议', clear: '重新开放', roles: ['成员'], ownerOnly: true}],
      },
      {
        name: '评论',
        parent: '建议',
        fields: [{label: '内容', kind: 'text', required: true}],
        read: ['成员'],
        add: {label: '发表评论', roles: ['成员']},
        flags: [],
      },
      {
        name: '投票',
        parent: '建议',
        fields: [],
        read: ['成员'],
        add: {label: '投票支持', roles: ['成员']},
        flags: [{label: '已撤回', set: '撤回投票', clear: '重新投票', roles: ['成员'], ownerOnly: true}],
        forbidSelfParent: true,
        uniquePerAuthor: true,
      },
    ],
  };
  const {draft} = compileWorkspace(text, plan);
  // Default Workspace action names are now fully compiled, without an author.
  // Use a custom business operation for this test of the author fallback.
  const custom = JSON.parse(JSON.stringify(draft).replaceAll('action.work.set0flag1', 'action.suggestion.close'));
  const compiled = compileDraft(custom, {now: '2026-12-17T00:00:00.000Z'});
  if (!compiled.space) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.space;
}

const VALIDATION_CODE = `
const TEXT_LIMITS = {
  'action.work.add0': [{id: 'add0.c0', min: 1, max: 120}, {id: 'add0.c1', min: 1, max: 500}],
  'action.work.add1': [{id: 'add1.parentId', min: 1, max: 120}, {id: 'add1.c0', min: 1, max: 500}],
  'action.work.add2': [{id: 'add2.parentId', min: 1, max: 120}],
};

export function validateOperationInput(operationId, rawInput) {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return {ok: false, code: 'INVALID_INPUT', message: 'Request object is required.'};
  }
  for (const rule of TEXT_LIMITS[operationId] ?? []) {
    const val = rawInput[rule.id];
    if (typeof val !== 'string') {
      return {ok: false, code: 'INVALID_INPUT', message: rule.id + ' is required.'};
    }
    const count = Array.from(val.trim()).length;
    if (count < rule.min || count > rule.max) {
      return {ok: false, code: 'INVALID_INPUT', message: rule.id + ' length out of range.'};
    }
  }
  if (operationId.startsWith('action.work.set')) {
    const idKey = Object.keys(rawInput).find(k => k.endsWith('.id'));
    if (!idKey || typeof rawInput[idKey] !== 'string' || !rawInput[idKey].trim()) {
      return {ok: false, code: 'INVALID_INPUT', message: 'Record id is required.'};
    }
  }
  return {ok: true, value: rawInput};
}
`;

const THEME_CSS = `/* Clean offline theme for scripted author E2E test */
:root { --bg: #f6f3ec; --surface: #ffffff; --ink: #1e293b; --muted: #64748b; --line: #e2dcd0; --accent: #0f766e; }
body { background: var(--bg); color: var(--ink); font-family: system-ui, "Microsoft YaHei", sans-serif; line-height: 1.6; }
header.app-header { max-width: 1180px; margin: 0 auto; padding: 18px 24px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--line); }
header.app-header .brand { display: flex; align-items: center; gap: 10px; }
header.app-header .brand svg { width: 28px; height: 28px; color: var(--accent); flex-shrink: 0; }
header.app-header h1 { margin: 0; font-size: 1.25rem; font-weight: 700; }
main.stack { max-width: 1180px; margin: 24px auto; padding: 0 24px 40px; display: grid; gap: 20px; }
section.panel { background: var(--surface); border: 1px solid var(--line); border-radius: 16px; padding: 24px; box-shadow: 0 8px 24px -16px rgba(15, 23, 42, 0.16); }
.who { font-weight: 600; color: var(--accent); }
form.login-form { display: grid; gap: 12px; max-width: 420px; }
label { display: grid; gap: 6px; font-size: 0.9rem; font-weight: 500; }
input { padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
button { padding: 10px 18px; border: 0; border-radius: 999px; background: var(--accent); color: #fff; font-weight: 600; cursor: pointer; }
.state { padding: 10px 14px; border-radius: 10px; background: #ecfdf5; color: #065f46; }
.card-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
.card { border: 1px solid var(--line); border-radius: 12px; padding: 16px; background: #fffdf9; }
.avatar--0 { background: #e0f2fe; color: #075985; }
.avatar--1 { background: #dcfce7; color: #166534; }
@media (max-width: 820px) { header.app-header, main.stack { padding-inline: 16px; } }
`;

const INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>团队改进建议箱</title>
  <link rel="stylesheet" href="styles.css">
  <link rel="stylesheet" href="theme.css">
</head>
<body>
  <header class="app-header">
    <div class="brand">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="currentColor"></circle></svg>
      <h1>团队改进建议箱</h1>
    </div>
    <span id="who" class="who"></span>
  </header>
  <main class="stack">
    <section class="panel" id="auth-box">
      <div class="auth-tabs"><button type="button">登录</button><button type="button">注册</button></div>
      <form class="login-form" id="login-form">
        <label>用户名 <input type="text" name="username" autocomplete="username"></label>
        <label>密码 <input type="password" name="password" autocomplete="current-password"></label>
        <button type="submit">登录</button>
      </form>
    </section>
    <section class="panel"><div id="notice" class="state" hidden></div><div id="app" class="card-grid"></div></section>
  </main>
  <script type="module" src="app.js"></script>
</body>
</html>
`;

const APP_JS = `import {loadSession, login, logout, request} from './auth.js';

async function init() {
  if (typeof document === 'undefined') return;
  const session = await loadSession();
  const who = document.getElementById('who');
  const authBox = document.getElementById('auth-box');
  if (session.ok && session.data?.principal?.actorId) {
    if (authBox) authBox.hidden = true;
    if (who) who.textContent = session.data.principal.username || session.data.principal.actorId;
    await request('/auth/users');
    await request('/api/queries/query-work-q0');
  }
}
if (typeof document !== 'undefined') init();
export {init, login, logout};
`;

const VALID_EXTENSIONS_JS = `export async function handleExtensionRequest(ctx) {
  if (ctx.method === 'GET' && ctx.path === '/api/ext/summary') {
    ctx.sendJson(200, {notes: ctx.extStore.list('notes')});
    return true;
  }
  return false;
}
`;

function createScriptedAuthorModel() {
  let step = 0;
  let sawCssGateFailure = false;
  let sawExtIsolationFailure = false;
  let inspectResult = null;
  return {
    model: 'fake-author-model',
    get sawCssGateFailure() { return sawCssGateFailure; },
    get sawExtIsolationFailure() { return sawExtIsolationFailure; },
    get inspectResult() { return inspectResult; },
    async chat(messages) {
      step += 1;
      if (step === 1) {
        return {
          content: '',
          usage: {prompt_tokens: 1200, completion_tokens: 450, total_tokens: 1650},
          toolCalls: [
            {id: 'c1', name: 'write_file', arguments: JSON.stringify({path: 'application/lib/validation.mjs', content: VALIDATION_CODE})},
            {id: 'c2', name: 'write_file', arguments: JSON.stringify({path: 'application/public/index.html', content: INDEX_HTML})},
            {id: 'c3', name: 'write_file', arguments: JSON.stringify({path: 'application/public/app.js', content: APP_JS})},
            {id: 'c4', name: 'write_file', arguments: JSON.stringify({path: 'application/public/theme.css', content: 'body { background: url(http://remote.invalid/x.png); }\n' + '/* pad */'.repeat(220)})},
            {id: 'c4b', name: 'write_file', arguments: JSON.stringify({path: 'application/lib/extensions.mjs', content: "import fs from 'node:fs';\nexport async function handleExtensionRequest() { return Boolean(fs); }\n"})},
          ],
        };
      }
      if (step === 2) {
        return {
          content: '',
          usage: {prompt_tokens: 800, completion_tokens: 40, total_tokens: 840},
          toolCalls: [{id: 'c5', name: 'run_checks', arguments: '{}'}],
        };
      }
      if (step === 3) {
        const lastTool = messages.filter(m => m.role === 'tool').at(-1);
        const parsed = lastTool ? JSON.parse(lastTool.content) : null;
        const diag = String(parsed?.stdout ?? '') + String(parsed?.stderr ?? '');
        sawCssGateFailure = parsed?.ok === false && /remote URLs/u.test(diag);
        sawExtIsolationFailure = parsed?.ok === false && /node:sqlite\/fs\/child_process/u.test(diag);
        return {
          content: '',
          usage: {prompt_tokens: 700, completion_tokens: 180, total_tokens: 880},
          toolCalls: [
            {id: 'c6', name: 'write_file', arguments: JSON.stringify({path: 'application/public/theme.css', content: THEME_CSS})},
            {id: 'c6b', name: 'write_file', arguments: JSON.stringify({path: 'application/lib/extensions.mjs', content: VALID_EXTENSIONS_JS})},
          ],
        };
      }
      if (step === 4) {
        return {
          content: '',
          usage: {prompt_tokens: 700, completion_tokens: 40, total_tokens: 740},
          toolCalls: [
            {id: 'c7', name: 'run_checks', arguments: '{}'},
            {id: 'c8', name: 'inspect_ui', arguments: '{}'},
          ],
        };
      }
      const toolMsgs = messages.filter(m => m.role === 'tool').slice(-2);
      for (const m of toolMsgs) {
        const p = JSON.parse(m.content);
        if (Object.hasOwn(p, 'signedIn') || p?.code === 'TOOL_ARGUMENT_ERROR' || Object.hasOwn(p, 'available')) inspectResult = p;
      }
      return {
        content: 'All files written, verified, and inspected cleanly.',
        usage: {prompt_tokens: 600, completion_tokens: 80, total_tokens: 680},
        toolCalls: [{
          id: 'c9',
          name: 'finish',
          arguments: JSON.stringify({summary: 'Implemented validation, HTML, client script, and domain theme.css.', completedNodes: []}),
        }],
      };
    },
  };
}

test('runScaffoldModelAuthor rejects sealed paths, enforces run_checks before finish, and enforces budget cap', async t => {
  const root = createTempDir('aisep-author-guards-');
  t.after(() => removeTempDir(root));
  const workspaceDir = path.join(root, 'workspace');
  const inputsDir = path.join(root, 'inputs');
  fs.mkdirSync(path.join(workspaceDir, 'application', 'lib'), {recursive: true});
  fs.mkdirSync(path.join(workspaceDir, 'application', 'public'), {recursive: true});
  fs.mkdirSync(path.join(workspaceDir, 'tests'), {recursive: true});
  fs.mkdirSync(inputsDir, {recursive: true});
  fs.writeFileSync(path.join(inputsDir, 'brief.md'), '# Brief\n');
  fs.writeFileSync(path.join(inputsDir, 'task-plan.json'), JSON.stringify({nodes: [{id: 'n1', kind: 'impl', stage: 'implementation', executionKind: 'model', title: 'Impl'}]}));
  fs.writeFileSync(path.join(workspaceDir, 'tests', 'run-checks.mjs'), 'console.log("ok");\n');

  const observedToolResults = [];
  let turn = 0;
  const sealedTestModel = {
    model: 'fake-model',
    async chat(messages) {
      for (const m of messages) {
        if (m.role === 'tool' && !observedToolResults.some(x => x.id === m.tool_call_id)) {
          observedToolResults.push({id: m.tool_call_id, payload: JSON.parse(m.content)});
        }
      }
      turn += 1;
      if (turn === 1) {
        return {
          content: '',
          usage: {prompt_tokens: 100, completion_tokens: 50, total_tokens: 150},
          toolCalls: [
            {id: 't-sealed', name: 'write_file', arguments: JSON.stringify({path: 'application/lib/http.mjs', content: 'hacked'})},
            {id: 't-w1', name: 'write_file', arguments: JSON.stringify({path: 'application/lib/validation.mjs', content: VALIDATION_CODE})},
            {id: 't-w2', name: 'write_file', arguments: JSON.stringify({path: 'application/public/index.html', content: INDEX_HTML})},
            {id: 't-w3', name: 'write_file', arguments: JSON.stringify({path: 'application/public/app.js', content: APP_JS})},
            {id: 't-early-finish', name: 'finish', arguments: JSON.stringify({summary: 'skip check'})},
          ],
        };
      }
      if (turn === 2) {
        return {
          content: '',
          usage: {prompt_tokens: 100, completion_tokens: 20, total_tokens: 120},
          toolCalls: [{id: 't-check', name: 'run_checks', arguments: '{}'}],
        };
      }
      return {
        content: 'done',
        usage: {prompt_tokens: 100, completion_tokens: 20, total_tokens: 120},
        toolCalls: [{id: 't-finish', name: 'finish', arguments: JSON.stringify({summary: 'Done'})}],
      };
    },
  };

  const task = {
    root,
    workspaceDir,
    taskPlanHash: 'p'.repeat(64),
    scaffoldModelFiles: ['application/lib/validation.mjs', 'application/public/index.html', 'application/public/app.js'],
  };
  const res = await runScaffoldModelAuthor({task, modelClient: sealedTestModel});
  assert.equal(res.ok, true);
  assert.equal(res.calls, 3);
  assert.equal(res.usage.totalTokens, 390);
  const sealedResult = observedToolResults.find(x => x.id === 't-sealed');
  assert.equal(sealedResult.payload.ok, false);
  assert.equal(sealedResult.payload.code, 'SEALED_OR_DISALLOWED_PATH');
  const earlyFinishResult = observedToolResults.find(x => x.id === 't-early-finish');
  assert.equal(earlyFinishResult.payload.ok, false);
  assert.equal(earlyFinishResult.payload.code, 'RUN_CHECKS_REQUIRED');
  assert.ok(fs.existsSync(res.taskPlanExecutionPath));

  // Budget exhaustion check
  await assert.rejects(
    () => runScaffoldModelAuthor({
      task,
      modelClient: {
        async chat() {
          return {
            content: '',
            usage: {prompt_tokens: 50, completion_tokens: 10, total_tokens: 60},
            toolCalls: [{id: randomUUID(), name: 'run_checks', arguments: '{}'}],
          };
        },
      },
      maxCalls: 2,
    }),
    err => err.code === 'SCAFFOLD_AUTHOR_BUDGET_EXCEEDED',
  );
});

test('server V3 multi-entity workspace uses bounded scaffoldModelAuthor end-to-end and passes all independent checks', async t => {
  const dataRoot = createTempDir('aisep-author-e2e-');
  const modelClient = createScriptedAuthorModel();
  const app = await startServer({dataRoot, env: {}, loadEnv: false, modelClient, engine: 'v2', enableTitleGeneration: false});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });

  const created = await httpJson(app.baseUrl, '/api/projects', {
    method: 'POST',
    body: {title: '团队改进建议箱', prompt: '团队改进建议箱'},
  });
  assert.equal(created.status, 200, created.text);
  const projectId = created.json.project.id;

  const projectDir = app.store.projectDir(projectId);
  const space = buildMultiEntityWorkspaceSpace();
  createSpaceRecord(projectDir, {...space, events: [], decisions: [], evidence: [], artifacts: []});
  const relRes = await httpJson(app.baseUrl, `/api/projects/${projectId}/requirement-space/releases`);
  assert.equal(relRes.status, 200, relRes.text);
  const work = relRes.json.working;

  const confirm = await httpJson(app.baseUrl, `/api/projects/${projectId}/requirement-space/releases`, {
    method: 'POST',
    body: {
      action: 'fast-confirm',
      requestId: randomUUID(),
      workingRevision: work.revision,
      workingHash: work.hash,
      confirmed: true,
      includeApplicationEnvironment: true,
    },
  });
  assert.equal(confirm.status, 200, confirm.text);
  const inputHash = confirm.json.inputHash;
  assert.ok(inputHash, confirm.text);

  const gen = await httpJson(app.baseUrl, `/api/projects/${projectId}/messages`, {
    method: 'POST',
    body: {text: `${DEVELOPMENT_PROMPT}\nDevelopment input: ${inputHash}`, expectedDevelopmentInputHash: inputHash},
  });
  assert.ok([200, 202].includes(gen.status), gen.text);
  assert.equal(gen.json.accepted, true, gen.text);
  const runId = gen.json.runId;

  let run = null;
  for (let i = 0; i < 400; i++) {
    run = app.store.readRun(projectId, runId);
    if (run && ['completed', 'failed', 'stopped'].includes(run.status)) break;
    await new Promise(r => setTimeout(r, 150));
  }
  assert.equal(run?.status, 'completed', JSON.stringify(run));
  assert.equal(run.executor, 'internal');
  assert.equal(run.calls, 5);
  assert.equal(run.usageMissing, false);
  assert.equal(run.usage.totalTokens, 4790);
  assert.equal(modelClient.sawCssGateFailure, true);
  assert.equal(modelClient.sawExtIsolationFailure, true);
  if (modelClient.inspectResult?.available) {
    assert.equal(modelClient.inspectResult.ok, true, JSON.stringify(modelClient.inspectResult));
    assert.equal(modelClient.inspectResult.consoleErrorCount, 0);
    assert.equal(modelClient.inspectResult.signedIn.themeCssLoaded, true);
    assert.equal(modelClient.inspectResult.signedIn.signedInUserShown, true);
    assert.equal(modelClient.inspectResult.signedIn.metaOk, true);
    assert.equal(modelClient.inspectResult.signedIn.horizontalOverflow1440, false);
    assert.equal(modelClient.inspectResult.viewport1280.horizontalOverflow1280, false);
  }

  const execPlanFile = path.join(projectDir, 'runs', runId, 'harness', 'attempt-1', 'task-plan-execution.json');
  assert.ok(fs.existsSync(execPlanFile), 'task-plan-execution.json must exist under task.root');
  const execPlan = JSON.parse(fs.readFileSync(execPlanFile, 'utf8'));
  assert.equal(execPlan.schema, 'aisep-task-plan-execution/1');
  assert.equal(execPlan.checksPassed, true);
  assert.equal(execPlan.uiInspections.length, 1, JSON.stringify(modelClient.inspectResult));

  const attemptFile = path.join(projectDir, 'runs', runId, 'harness', 'attempt-1', 'attempt.json');
  const attempt = JSON.parse(fs.readFileSync(attemptFile, 'utf8'));
  assert.equal(attempt.executor, 'internal');
  assert.equal(attempt.verified, true);
  assert.equal(attempt.published, true);
  assert.equal(attempt.applicationCertified, true);
});
