import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { startServer } from '../../agent-v1/server/index.mjs';
import {
  canAutoUpdateTitle,
  sanitizeSummarizedTitle,
  summarizeProjectTitle,
} from '../../agent-v1/server/core/project-title-summarizer.mjs';

test('sanitizeSummarizedTitle cleans wrappers, prefixes, punctuation, and placeholders', () => {
  assert.equal(sanitizeSummarizedTitle('标题：「实验室器材借用管理」。'), '实验室器材借用管理');
  assert.equal(sanitizeSummarizedTitle('  "Expense Tracker!"  '), 'Expense Tracker');
  assert.equal(sanitizeSummarizedTitle('《班级留言与修订审核》'), '班级留言与修订审核');
  assert.equal(sanitizeSummarizedTitle('新项目'), '');
  assert.equal(sanitizeSummarizedTitle('Untitled project'), '');
  assert.equal(sanitizeSummarizedTitle('A'.repeat(60)).length, 32);
});

test('canAutoUpdateTitle allows opening/fallback/prototype/ai and protects manual user rename', () => {
  assert.equal(canAutoUpdateTitle({ titleSource: 'opening' }), true);
  assert.equal(canAutoUpdateTitle({ titleSource: 'fallback' }), true);
  assert.equal(canAutoUpdateTitle({ titleSource: 'prototype' }), true);
  assert.equal(canAutoUpdateTitle({ titleSource: 'ai' }), true);
  assert.equal(canAutoUpdateTitle({ titleSource: 'user' }), false);
});

test('summarizeProjectTitle uses AI modelClient and falls back safely on error', async () => {
  let receivedPayload = null;
  const mockTitleClient = {
    model: 'deepseek-flash',
    async chat(messages) {
      receivedPayload = JSON.parse(messages[1].content);
      return { content: JSON.stringify({ title: '「器材借用与维修追踪」' }) };
    },
  };

  const result = await summarizeProjectTitle({
    currentTitle: '器材借用登记',
    titleSource: 'ai',
    turns: [{ requestId: 'r1', status: 'prototype', text: '做个器材借用登记', result: { title: '器材借用登记' } }],
    latestTurn: { requestId: 'r2', status: 'note', text: '再加上器材报修和超期提醒', result: { message: '已加入报修流程' } },
    latestText: '再加上器材报修和超期提醒',
    modelClient: mockTitleClient,
  });

  assert.equal(result.title, '器材借用与维修追踪');
  assert.equal(result.source, 'ai');
  assert.equal(result.provider, 'deepseek-flash');
  assert.equal(receivedPayload.recentConversation.length, 2);
  assert.equal(receivedPayload.currentTitle, '器材借用登记');

  // Failing modelClient falls back to latestTurn.result.title without throwing
  const failingClient = {
    async chat() {
      throw new Error('timeout');
    },
  };
  const fallback = await summarizeProjectTitle({
    currentTitle: '我想做一个很长的需求...',
    titleSource: 'opening',
    latestTurn: { requestId: 'r3', status: 'prototype', text: '我想做一个很长的需求', result: { title: '采购审批表' } },
    modelClient: failingClient,
  });
  assert.deepEqual(fallback, { title: '采购审批表', source: 'prototype', provider: null });
});

test('HTTP conversation updates AI project title every turn, respects manual rename, and supports autoTitle reset', async (t) => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-ai-title-'));
  t.after(() => fs.rmSync(dataRoot, { recursive: true, force: true }));

  const titleReplies = [
    '实验室器材借用登记',
    '器材借用与审批追踪',
    '器材借用审批与维修管理',
  ];
  const titlePrompts = [];
  const titleModelClient = {
    model: 'deepseek-flash',
    async chat(messages) {
      titlePrompts.push(JSON.parse(messages[1].content));
      const next = titleReplies.shift() || '默认汇总标题';
      return { content: JSON.stringify({ title: next }) };
    },
  };

  // Minimal mocked kernel modelClient with .chat() returning clarification turns cleanly
  const kernelModelClient = {
    model: 'mock-kernel',
    async chat(messages) {
      let payload = {};
      try { payload = JSON.parse(messages?.at(-1)?.content || '{}'); } catch {}
      if (payload.questions) {
        return {
          content: JSON.stringify({ items: [] }),
          usage: { prompt_tokens: 60, completion_tokens: 20, total_tokens: 80 },
        };
      }
      return {
        content: JSON.stringify({
          decisions: [{
            text: '学生提交借用申请后，是否需要老师审批才生效？',
            options: ['需要老师审批后生效', '提交即自动生效'],
            reason: '避免高价值器材未经确认被直接借走。',
          }],
        }),
        usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 },
      };
    },
  };

  const app = await startServer({
    dataRoot,
    newTrialBackend: 'kernel',
    orchestration: false,
    modelClient: kernelModelClient,
    titleModelClient,
    loadEnv: false,
  });
  t.after(() => app.close());

  const headers = {
    'content-type': 'application/json',
    origin: app.baseUrl,
  };

  // Create project with opening snippet
  const createdRes = await fetch(`${app.baseUrl}/api/projects`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      title: '我想做一个实验室器材借用登记工具，学生可以提交申请',
      titleSource: 'opening',
    }),
  });
  assert.equal(createdRes.status, 200);
  const { project } = await createdRes.json();
  assert.equal(project.titleSource, 'opening');

  // Turn 1: AI summarizes initial title even on first clarification turn
  const turn1Res = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      requestId: 'req-title-1',
      text: '我想做一个实验室器材借用登记工具，学生可以提交申请',
    }),
  });
  assert.equal(turn1Res.status, 200);
  const turn1Body = await turn1Res.json();
  assert.equal(turn1Body.projectTitle, '实验室器材借用登记');
  assert.equal(turn1Body.titleSource, 'ai');

  // Turn 2: AI re-summarizes based on cumulative turns
  const turn2Res = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      requestId: 'req-title-2',
      text: '还要加上老师审批流程和借出归还状态追踪',
    }),
  });
  assert.equal(turn2Res.status, 200);
  const turn2Body = await turn2Res.json();
  assert.equal(turn2Body.projectTitle, '器材借用与审批追踪');
  assert.equal(turn2Body.titleSource, 'ai');
  assert.equal(titlePrompts.length, 2);
  assert.equal(titlePrompts[1].recentConversation.length, 2);

  // Verify GET /api/projects and GET /conversation reflect latest AI title
  const listBody = await (await fetch(`${app.baseUrl}/api/projects`)).json();
  const listed = listBody.projects.find((item) => item.id === project.id);
  assert.equal(listed.title, '器材借用与审批追踪');
  assert.equal(listed.titleSource, 'ai');

  const convBody = await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`)).json();
  assert.equal(convBody.projectTitle, '器材借用与审批追踪');
  assert.equal(convBody.prototypeTitle, '器材借用与审批追踪');

  // Manual rename locks titleSource to 'user'
  const renameRes = await fetch(`${app.baseUrl}/api/projects/${project.id}/title`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ title: '我的自定义名称' }),
  });
  assert.equal(renameRes.status, 200);

  // Turn 3 after manual rename keeps user's explicit title
  const turn3Res = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      requestId: 'req-title-3',
      text: '顺便增加一个器材报修和报废登记',
    }),
  });
  assert.equal(turn3Res.status, 200);
  const turn3Body = await turn3Res.json();
  assert.equal(turn3Body.projectTitle, '我的自定义名称');
  assert.equal(turn3Body.titleSource, 'user');
  assert.equal(titlePrompts.length, 2); // Not called while user-locked

  // Re-enabling autoTitle unlocks and immediately re-summarizes via AI
  const unlockRes = await fetch(`${app.baseUrl}/api/projects/${project.id}/title`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ autoTitle: true }),
  });
  assert.equal(unlockRes.status, 200);
  const unlockBody = await unlockRes.json();
  assert.equal(unlockBody.project.title, '器材借用审批与维修管理');
  assert.equal(unlockBody.project.titleSource, 'ai');
  assert.equal(titlePrompts.length, 3);
});
