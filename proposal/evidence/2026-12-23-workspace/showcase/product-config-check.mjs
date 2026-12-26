import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempDisposableSync } from 'node:fs';
import { createServer as createListener } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createModelClient, resolveModelConfig } from '../../../../code/agent-v1/server/model.mjs';
import { readStudioConfig } from '../../../../code/studio-config.mjs';
import { repo, slot } from './paths.mjs';
import { chrome } from './studio.mjs';

// Exercise the unchanged Vite product plugin against a disposable store.
// Only project creation and read endpoints are used.
using temp = mkdtempDisposableSync(join(slot, 'product-config-'));
process.env.AISEP_STUDIO_DATA_DIR = join(temp.path, 'studio');
const studio = join(repo, 'code/studio-prototype');
const { createServer } = await import(pathToFileURL(join(studio, 'node_modules/vite/dist/node/index.js')).href);
const { options, summary } = readStudioConfig({ env:{ ...process.env, AISEP_STUDIO_TRIAL_BACKEND:'kernel' } });
const client = createModelClient(resolveModelConfig(options.env), { maxRetries:0 });
assert.ok(client, 'Configure the existing DeepSeek provider before delivery');
const free = createListener().listen(0, '127.0.0.1');
await once(free, 'listening');
const listenPort = free.address().port;
await new Promise((done, fail) => free.close(err => err ? fail(err) : done()));
const server = await createServer({ root:studio, cacheDir:join(temp.path, 'vite-cache'),
  server:{ host:'127.0.0.1', port:listenPort, strictPort:true, watch:null, hmr:false } });
let browser;
try {
  await server.listen();
  const { address, port } = server.httpServer.address();
  assert.equal(address, '127.0.0.1');
  assert.equal(port, listenPort);
  const origin = 'http://' + address + ':' + port;
  const api = async (path, options) => {
    const response = await fetch(origin + path, options);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  const title = '启动核验 · 临时项目';
  assert.deepEqual((await api('/api/projects')).projects, []);
  const { project } = await api('/api/projects', { method:'POST', headers:{ 'content-type':'application/json' },
    body:JSON.stringify({ title, titleSource:'user' }) });
  assert.equal(project.trialBackend, 'kernel');
  assert.deepEqual((await api('/api/projects')).projects.map(row => [row.id, row.title]), [[project.id, title]]);
  const root = '/api/projects/' + project.id + '/requirement-space';
  const { kernel } = await api(root + '/workbench');
  assert.ok(kernel.session);
  assert.equal(kernel.current, undefined);
  assert.deepEqual((await api(root + '/conversation')).turns, []);
  assert.ok(server.config.plugins.some(plugin => plugin.name === 'local-studio'));
  browser = await chrome();
  const context = await browser.newContext({ locale:'zh-CN', serviceWorkers:'block' });
  const blocked = [];
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'GET' && url.origin === origin && !url.pathname.startsWith('/__build')) return route.continue();
    blocked.push(url.pathname);
    return route.abort();
  });
  const page = await context.newPage();
  await page.goto(origin + '/?project=' + project.id);
  await page.getByRole('textbox', { name:'对话', exact:true }).fill('未发送的首轮草稿');
  assert.ok(await page.getByRole('button', { name:'发送', exact:true }).isEnabled());
  assert.deepEqual(blocked, []);
  assert.deepEqual((await api(root + '/conversation')).turns, []);
  console.log(JSON.stringify({ origin, entry:'studio-prototype/vite.config.mjs (local-studio)',
    kernelAuthoring:summary.kernelAuthoring, workflow:summary.workflow, newTrialBackend:summary.newTrialBackend,
    configured:true, model:client.model, createdAndRead:true, composerReady:true, conversationPosts:0, modelTransportCalls:0 }, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
