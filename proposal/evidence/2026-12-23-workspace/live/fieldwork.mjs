import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

export const evidence = import.meta.dirname;
export const repo = resolve(evidence, '../../../..');
export const slot = join(repo, 'tmp/workspace-4386');
export const read = file => JSON.parse(readFileSync(file, 'utf8'));
export const sha = value => createHash('sha256').update(value).digest('hex');
export const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag:'wx' });
export const iso = () => new Date().toISOString();
export const report = (name, value) => save(join(evidence, name), value);
export const append = (name, value) => writeFileSync(join(evidence, name), JSON.stringify(value) + '\n', { flag:'a' });
export const instance = read(join(slot, 'studio-instance.json'));
export const { origin, dataRoot } = instance;
assert.match(origin, /^http:\/\/127\.0\.0\.1:43(?:8[6-9]|9[0-6])$/u);
assert.equal(dataRoot, join(slot, 'studio'));
const marker = read(join(dataRoot, 'workspace-4386.json'));
assert.equal(marker.schema, 'aisep-workspace-4386/1');
assert.equal(marker.dataRoot, dataRoot);
export const projectDir = id => {
  assert.match(id, /^p_\d{8}_[a-f0-9]{6}$/u);
  return join(dataRoot, 'projects', id);
};
export const kernelDir = id => join(projectDir(id), 'kernel');
export const workingFile = id => join(kernelDir(id), 'working.sqlite');
export const projectPath = id => `/api/projects/${id}/requirement-space`;
export const deepLink = id => `${origin}/?project=${id}`;
export const manifest = key => read(join(slot, `${key}.json`));

export async function api(path, body, timeout = 30_000) {
  const start = performance.now();
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const response = await new Promise((done,reject) => {
    const req = request(origin + path,{ signal:AbortSignal.timeout(timeout), ...(payload && { method:'POST', headers:{
      'content-type':'application/json', 'content-length':Buffer.byteLength(payload),
    } }) }, res => {
      const chunks=[];
      res.setEncoding('utf8');
      res.on('data',chunk => chunks.push(chunk));
      res.on('error',reject);
      res.on('end',() => {
        try { done({ http:res.statusCode, data:JSON.parse(chunks.join('')) }); }
        catch (error) { reject(error); }
      });
    });
    req.on('error',reject);
    req.end(payload);
  });
  return { ...response, elapsedMs:Math.round(performance.now() - start) };
}

export async function checkedInstance() {
  const { http, data } = await api('/__workspace_4386_instance');
  assert.equal(http, 200);
  assert.equal(data.id, instance.id);
  assert.equal(data.pid, instance.pid);
  assert.equal(data.origin, origin);
  assert.equal(data.draining, false);
  return data;
}

export async function workbench(id) {
  const { http, data } = await api(projectPath(id) + '/workbench');
  assert.equal(http, 200, `workbench ${id}: ${data.error}`);
  return data.kernel;
}

export async function action(id, body, view) {
  const kernel = view ?? await workbench(id);
  return api(projectPath(id) + '/kernel', { ...body, session:kernel.session });
}

export async function command(id, actor, name, input, requestId = randomUUID()) {
  const result = await action(id, { method:'command', actor, id:name, input, requestId });
  assert.equal(result.http, 200, `command ${name}: ${result.data.error}`);
  return result.data;
}

export async function query(id, actor, name, input = {}) {
  const result = await action(id, { method:'query', actor, id:name, input });
  assert.equal(result.http, 200, `query ${name}: ${result.data.error}`);
  return result.data;
}

export function journal(id) {
  const file = join(kernelDir(id), 'conversation.json');
  return existsSync(file) ? read(file) : { turns:[] };
}

export function usage(id) {
  return readdirUsage(kernelDir(id)).flatMap(file =>
    readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)));
}

function readdirUsage(dir) {
  return readdirSync(dir, { withFileTypes:true }).filter(entry => entry.isDirectory())
    .map(entry => join(dir, entry.name, 'usage.jsonl')).filter(existsSync);
}

export async function chrome() {
  const { chromium } = createRequire(join(repo, 'code/package.json'))('playwright');
  const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  return chromium.launch({ headless:true, executablePath });
}

export async function desktop(browser, width, height) {
  const context = await browser.newContext({ viewport:{ width, height }, locale:'zh-CN', timezoneId:'Asia/Shanghai', reducedMotion:'reduce' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  return { context, page, frame:page.frameLocator('iframe[data-kernel-frame]') };
}

export function screenshotPath(name) {
  const dir = join(evidence, 'screens');
  mkdirSync(dir, { recursive:true });
  const path = join(dir, name + '.png');
  assert.ok(!existsSync(path), `Screenshot exists: ${name}`);
  return path;
}
