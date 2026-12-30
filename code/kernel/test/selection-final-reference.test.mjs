import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { startTrial } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example } from './example.mjs';
import { uiContextReference } from '../../studio-prototype/src/conversation-reference.mjs';

const makeHtml = extra => `<!doctype html><html><head><title>工具</title><style>#focus{color:red}</style></head>
<body><h1 id="focus">工具</h1>${extra || ''}</body></html>`;
const archivedFree = JSON.parse(readFileSync(new URL('./fixtures/selection-final-free.json', import.meta.url), 'utf8'));

async function setup(t, extra = '', style = false) {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-free-ref-'));
  const calls = [];
  const app = createApp({ dataRoot:dir, engine:'v2', loadEnv:false, newTrialBackend:'kernel',
    orchestration:style, env:{ AISEP_TITLE_MODE:'local' },
    modelClient:{ async chat(messages) {
      const input = JSON.parse(messages.at(-1).content);
      calls.push(input);
      if (style) {
        const prompt = messages[0].content;
        if (prompt.includes('判断本轮需求应怎样继续')) return { content:JSON.stringify({ route:'direct', plan:false, boost:false, reason:'样式' }), usage:{ total_tokens:10 } };
        if (input.previousHtml) return { content:input.previousHtml.replace('color:red', 'color:blue'), usage:{ total_tokens:10 } };
        if (input.text?.includes('为什么')) return { content:JSON.stringify({ feedback:'answer', reply:'这是当前预览的标题。' }), usage:{ total_tokens:10 } };
        return { content:JSON.stringify({ turn:{ view:true } }), usage:{ total_tokens:10 } };
      }
      return { content:JSON.stringify({ feedback:'answer', reply:'当前页面标题。' }), usage:{ total_tokens:10 } };
    } },
  });
  const project = app.store.createProject({ title:'隔离自由页', titleSource:'user' });
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const root = join(projectDir, 'kernel'), filename = join(root, 'working.sqlite');
  mkdirSync(root, { recursive:true });
  const contract = style ? structuredClone(archivedFree.contract) : example();
  openKernel(contract, { filename }).close();
  startTrial(filename, style ? { contract, html:archivedFree.html.replace('</style>', '#focus{color:red}</style>'),
    verification:archivedFree.verification } : { contract, html:makeHtml(extra) });
  await app.listen();
  t.after(async () => { await app.close(); rmSync(dir, { recursive:true, force:true }); });
  const base = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const workbench = async () => (await (await fetch(`${base}/workbench`)).json()).kernel;
  const kernel = await workbench();
  const scope = { projectId:project.id, session:kernel.session, actor:style ? kernel.actors[0].id : 'member-1',
    working:kernel.working, previewRequestId:null };
  const ref = (id = '#focus') => uiContextReference(project.id, kernel, scope.actor, { cssPath:id });
  const send = async (id, reference, text = '为什么这个标题是这样？') => {
    const res = await fetch(`${base}/conversation`, { method:'POST', headers:{ 'content-type':'application/json' },
      body:JSON.stringify({ requestId:id, text, actor:scope.actor, session:scope.session,
        requestScope:{ session:scope.session, actor:scope.actor, working:scope.working, previewRequestId:null },
        contextReference:reference }) });
    return { status:res.status, body:await res.json() };
  };
  return { app, project, kernel, scope, ref, send, calls, workbench, base };
}

test('a free HTML selection is tied to the exact saved page and resolved from its unique id', async t => {
  const f = await setup(t);
  assert.match(f.kernel.current.pageHash, /^[a-f0-9]{64}$/u);
  const reference = f.ref();
  assert.equal(reference.source.pageHash, f.kernel.current.pageHash);
  assert.equal(f.calls.length, 0); // merely constructing a reference does no work
  const response = await f.send('free-read', reference);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(f.calls[0].referenceContext.targetStatus, 'page-location-verified');
  assert.equal(f.calls[0].referenceContext.target.id, 'css:#focus');
  assert.equal(f.calls[0].selectedTarget.target, '#focus');
  assert.equal(response.body.turn.text, '为什么这个标题是这样？');
});

test('wrong page, identity, version, missing or arbitrary selectors are not authorized', async t => {
  const f = await setup(t);
  const original = f.ref();
  const invalid = [
    { ...original, scope:{ ...original.scope, projectId:'wrong' } },
    { ...original, scope:{ ...original.scope, actor:'viewer-1' } },
    { ...original, source:{ ...original.source, version:99 } },
    { ...original, source:{ ...original.source, pageHash:'0'.repeat(64) } },
    f.ref('#removed'), f.ref('body > h1'),
  ];
  for (const [i, reference] of invalid.entries()) {
    const response = await f.send(`bad-${i}`, reference, '把这个改成蓝色');
    assert.equal(response.status, 409, `${i}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error, 'STALE_REFERENCE');
  }
  assert.equal(f.calls.length, 0);
  assert.equal((await f.workbench()).preview, undefined);
});

test('a duplicate id in the actual page cannot authorize a target', async t => {
  const f = await setup(t, '<h2 id="focus">重复</h2>');
  const response = await f.send('duplicate', f.ref(), '把这个改成蓝色');
  assert.equal(response.status, 409, JSON.stringify(response.body));
  assert.equal(response.body.error, 'STALE_REFERENCE');
  assert.equal(f.calls.length, 0);
  assert.equal((await f.workbench()).preview, undefined);
});

test('a target hidden by the saved page stylesheet cannot authorize a change', async t => {
  const f = await setup(t, `<style>#focus { display: none; }</style>
    <script>document.getElementById('focus').style.display = 'block';</script>`);
  const response = await f.send('hidden-by-css', f.ref(), '把这个改成蓝色');
  assert.equal(response.status, 409, JSON.stringify(response.body));
  assert.equal(response.body.error, 'STALE_REFERENCE');
  assert.equal(f.calls.length, 0);
  assert.equal((await f.workbench()).preview, undefined);
});

test('HTTP applies a verified free-page title color through the existing review preview', { timeout:60000 }, async t => {
  const f = await setup(t, '', true);
  const response = await f.send('free-style', f.ref(), '把这个标题改成蓝色');
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const after = await f.workbench();
  assert.equal(after.preview?.request, 'free-style');
  assert.notEqual(after.preview.pageHash, f.kernel.current.pageHash);
  assert.deepEqual(after.preview.contract, f.kernel.current.contract);
  const frame = await fetch(`${f.base}/kernel-frame?session=${after.session}`);
  assert.equal(frame.status, 200);
  assert.match(await frame.text(), /color:blue/u);
  assert.ok(f.calls.some(input => input.referenceContext?.targetStatus === 'page-location-verified'));
  assert.ok(f.calls.some(input => input.previousHtml && input.selectedTarget?.target === '#focus'));
  const liveScope = { session:after.session, actor:f.scope.actor, working:after.working, previewRequestId:after.preview.request };
  const submitPreview = async (id, contextReference) => {
    const res = await fetch(`${f.base}/conversation`, { method:'POST', headers:{ 'content-type':'application/json' },
      body:JSON.stringify({ requestId:id, text:'为什么这个标题这样？', actor:f.scope.actor, session:after.session,
        previewRequestId:after.preview.request, requestScope:liveScope, contextReference }) });
    return { status:res.status, body:await res.json() };
  };
  const old = await submitPreview('old-selection', f.ref());
  assert.equal(old.status, 409);
  assert.equal(old.body.error, 'STALE_REFERENCE');
  const previewRef = uiContextReference(f.project.id, after, f.scope.actor, { cssPath:'#focus' });
  assert.equal(previewRef.source.kind, 'preview');
  assert.equal(previewRef.source.pageHash, after.preview.pageHash);
  const read = await submitPreview('preview-read', previewRef);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.turn.status, 'answered');
  assert.equal((await f.workbench()).preview.request, 'free-style');
});
