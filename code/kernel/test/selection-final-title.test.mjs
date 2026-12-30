import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startServer } from '../../server/index.mjs';

async function setup(t, mode, titleReply = { content:'{"title":"器材预约台"}',
  usage:{ prompt_tokens:10, completion_tokens:5, total_tokens:15 } }) {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-title-final-'));
  let titleCalls = 0;
  const app = await startServer({ dataRoot:dir, newTrialBackend:'kernel', loadEnv:false,
    env:{ AISEP_TITLE_MODE:mode }, orchestration:false,
    modelClient:{ async chat() { return { content:JSON.stringify({ decisions:[{
      text:'谁能使用？', options:['成员','管理员'], reason:'权限不同',
    }] }), usage:{ total_tokens:20 } }; } },
    titleModelClient:{ model:'synthetic-title', async chat(_messages, _tools, options) {
      titleCalls++; assert.equal(options.reasoningEffort, 'off');
      if (titleReply instanceof Error) throw titleReply;
      return titleReply;
    } },
  });
  t.after(async () => { await app.close(); rmSync(dir, { recursive:true, force:true }); });
  const headers = { 'content-type':'application/json', origin:app.baseUrl };
  const post = async (path, body, method = 'POST') => {
    const res = await fetch(app.baseUrl + path, { method, headers, body:JSON.stringify(body) });
    return { status:res.status, body:await res.json() };
  };
  const created = await post('/api/projects', { title:'做一个器材预约台', titleSource:'opening' });
  const pid = created.body.project.id;
  const base = `/api/projects/${pid}`;
  const send = (id, text = '做一个器材预约台') => post(`${base}/requirement-space/conversation`, { requestId:id, text });
  const calls = () => {
    const root = join(dir, 'projects', pid, 'kernel');
    return readdirSync(root, { recursive:true }).filter(name => name.endsWith('usage.jsonl'))
      .flatMap(name => readFileSync(join(root, name), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse))
      .filter(item => item.event === 'call' && item.stage === 'projectTitle');
  };
  return { send, post, base, calls, get titleCalls() { return titleCalls; } };
}

test('local title mode does not request the configured model', async t => {
  const f = await setup(t, 'local');
  assert.equal((await f.send('local-1')).status, 200);
  assert.equal(f.titleCalls, 0);
  assert.equal(f.calls().length, 0);
});

test('explicit AI title is metered once, respects a manual name and does not repeat on replay', async t => {
  const f = await setup(t, 'all-prompts');
  const first = await f.send('title-1');
  assert.equal(first.status, 200);
  assert.equal(first.body.projectTitle, '器材预约台');
  assert.equal(first.body.titleSource, 'ai');
  assert.equal(f.titleCalls, 1);
  assert.equal((await f.send('title-1')).status, 200);
  assert.equal(f.titleCalls, 1);
  const [call] = f.calls();
  assert.equal(call.level, 'title-1');
  assert.equal(call.tokens, 15);
  assert.equal(call.reasoningEffort, 'off');
  assert.equal((await f.post(`${f.base}/title`, { title:'我的手工名称' }, 'PUT')).status, 200);
  assert.equal((await f.send('title-2', '再说一件事')).body.projectTitle, '我的手工名称');
  assert.equal(f.titleCalls, 1);
});

test('failed or unreported AI title usage is recorded as unknown', async t => {
  const f = await setup(t, 'first-prompt', new Error('synthetic timeout'));
  assert.equal((await f.send('title-error')).status, 200);
  const [call] = f.calls();
  assert.equal(call.tokens, null);
  assert.ok(call.error);
});

test('an explicit AI title selection works in local mode and remains separate from manual naming', async t => {
  const f = await setup(t, 'local');
  await f.send('local-before-choice');
  await f.post(`${f.base}/title`, { title:'手动名称' }, 'PUT');
  assert.equal((await f.send('manual-follow-up')).body.projectTitle, '手动名称');
  assert.equal(f.titleCalls, 0);
  const chosen = await f.post(`${f.base}/title`, { autoTitle:true }, 'PUT');
  assert.equal(chosen.body.project.title, '器材预约台');
  assert.equal(chosen.body.project.titleSource, 'ai');
  assert.equal(f.titleCalls, 1);
  assert.equal(f.calls().length, 1);
  assert.equal(f.calls()[0].level, 'manual-follow-up');
});

test('first-prompt mode meters only the first prompt', async t => {
  const f = await setup(t, 'first-prompt');
  await f.send('first');
  await f.send('second', '补充一个说明');
  assert.equal(f.titleCalls, 1);
  assert.equal(f.calls().length, 1);
});
