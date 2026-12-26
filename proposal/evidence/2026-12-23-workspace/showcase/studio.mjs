import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { dataRoot, folder, read, repo, slot } from './paths.mjs';

export const origin = 'http://127.0.0.1:4387';
export const pathFor = id => `/api/projects/${id}/requirement-space`;
export const link = id => `${origin}/?project=${id}`;
export const working = id => join(folder(id), 'kernel/working.sqlite');
export const journalFile = id => join(folder(id), 'kernel/conversation.json');
export const project = key => read(join(slot, `${key}.project.json`));

export async function api(path, body, { timeout = 32_000 } = {}) {
  const started = performance.now();
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(origin + path, { agent:false, signal:AbortSignal.timeout(timeout), ...(payload && {method:'POST', headers:{
      'content-type':'application/json', 'content-length':Buffer.byteLength(payload),
    }}) }, res => {
      const chunks = [];
      res.setEncoding('utf8');
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        try { resolve({ http:res.statusCode, data:JSON.parse(chunks.join('')), elapsedMs:Math.round(performance.now()-started) }); }
        catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

export async function instance() {
  const record = read(join(slot,'studio-instance.json'));
  const marker = read(join(dataRoot,'workspace-final.json'));
  assert.equal(marker.schema,'aisep-workspace-final/1');
  assert.equal(marker.dataRoot,dataRoot);
  assert.equal(record.origin,origin);
  assert.equal(record.dataRoot,dataRoot);
  const { http,data } = await api('/__workspace_final_instance');
  assert.equal(http,200);
  assert.equal(data.id,record.id);
  assert.equal(data.pid,record.pid);
  assert.equal(data.draining,false);
  return { ...record, ...data };
}

export async function create(title) {
  await instance();
  const { http,data } = await api('/api/projects',{ title,titleSource:'user' });
  assert.equal(http,200,data.error);
  const { id,trialBackend } = data.project;
  assert.equal(trialBackend,'kernel');
  mkdirSync(join(folder(id),'kernel'));
  return { id,title,link:link(id) };
}

export async function bench(id) {
  const {http,data} = await api(pathFor(id)+'/workbench');
  assert.equal(http,200,data.error);
  return data.kernel;
}

export async function kernel(id, action) {
  const {session} = await bench(id);
  return api(pathFor(id)+'/kernel', {session,...action});
}

export async function query(id, actor, operation, input = {}) {
  const {http,data} = await kernel(id,{method:'query',actor,id:operation,input});
  assert.equal(http,200,data.error);
  return data;
}

export async function seed(id, commands) {
  for (const [actor, operation, input] of commands) {
    const {http,data} = await kernel(id,{method:'command',actor,id:operation,input});
    assert.equal(http,200,data.error);
    assert.equal(data.status,'ok',JSON.stringify(data));
  }
}

export function releases(id) {
  const dir = join(folder(id),'exports');
  return existsSync(dir) ? readdirSync(dir) : [];
}

export async function chrome() {
  const { chromium } = createRequire(join(repo,'code/package.json'))('playwright');
  return chromium.launch({ headless:true, executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe' });
}

