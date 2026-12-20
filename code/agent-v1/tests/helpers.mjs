// tests/helpers.mjs：P1 测试公共工具（fake 模型 / 临时数据根 / 轮询 / SSE 读取）。
// 所有测试只用本文件里的 fake 模型，绝不联网、不读取真实 .env 密钥。

import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

import { EventLog } from '../server/events.mjs';
import { RunLoop } from '../server/loop.mjs';
import { Store } from '../server/store.mjs';

export const TMP_ROOT = path.join(import.meta.dirname, '.tmp');

export function createTempDir(prefix = 'case-') {
  mkdirSync(TMP_ROOT, { recursive: true });
  return mkdtempSync(path.join(TMP_ROOT, prefix));
}

export function removeTempDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* 忽略清理失败 */
  }
}

/** 建一个临时 dataRoot + store + events + 一个空项目 */
export function createTestEnv({ title = '测试项目', prefix = 'env-' } = {}) {
  const root = createTempDir(prefix);
  const store = new Store({ dataRoot: root });
  const events = new EventLog({ store });
  const project = store.createProject({ title });
  project.qualityMode = 'legacy';
  store.writeProject(project);
  return {
    root,
    dataRoot: root,
    store,
    events,
    project,
    cleanup: () => removeTempDir(root),
  };
}

// ---------- fake 模型 ----------

export function normalizeFakeResponse(entry = {}) {
  const toolCalls = (entry.toolCalls || []).map((call, index) => ({
    id: call.id || `call_${index + 1}`,
    name: call.name,
    arguments:
      typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments === undefined ? {} : call.arguments),
  }));
  return {
    content: entry.content === undefined || entry.content === null ? '' : String(entry.content),
    toolCalls,
    usage: entry.usage || { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    finishReason: entry.finishReason || (toolCalls.length > 0 ? 'tool_calls' : 'stop'),
    requestId: entry.requestId || null,
  };
}

/**
 * 可注入 fake 模型客户端。
 * script 支持：普通响应对象 / ({messages,tools,options,index}) => Promise<响应> 函数；
 * 脚本耗尽后返回最终文本「完成」；script 项为 {error:'...'} 时抛错。
 */
export function createFakeModel({ script = [], name = 'fake-model' } = {}) {
  const calls = [];
  const client = {
    name,
    model: name,
    calls,
    async chat(messages, tools, options = {}) {
      const index = calls.length;
      calls.push({
        index,
        messages: JSON.parse(JSON.stringify(messages)),
        tools: tools === undefined ? [] : JSON.parse(JSON.stringify(tools)),
        options,
      });
      if (options.signal && options.signal.aborted) {
        const error = new Error('aborted');
        error.name = 'AbortError';
        throw error;
      }
      const entry = script.length === 0 ? { content: '完成' } : script[Math.min(index, script.length - 1)];
      const resolved = typeof entry === 'function' ? await entry({ messages, tools, options, index, client }) : entry;
      if (resolved && resolved.error) {
        const error = new Error(resolved.error);
        if (resolved.errorName) error.name = resolved.errorName;
        throw error;
      }
      return normalizeFakeResponse(resolved);
    },
  };
  return client;
}

export function toolCall(name, args = {}) {
  return { toolCalls: [{ name, arguments: args }] };
}

export function toolCalls(...calls) {
  return { toolCalls: calls.map(([name, args]) => ({ name, arguments: args })) };
}

export function finalMessage(content = '完成') {
  return { content };
}

/** 永不主动返回的模型调用，收到 abort 时拒绝（用于 stop / busy 测试） */
export function hangingResponse(options = {}) {
  return new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal && signal.aborted) {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
      return;
    }
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        },
        { once: true },
      );
    }
  });
}

// ---------- 测试常量 ----------

export const VALID_REQUIREMENTS = [
  '# 演示原型需求',
  '',
  '## 用户明确要求',
  '- REQ-001 显示说明文字与指标',
  '- REQ-002 提供刷新按钮',
  '',
  '## AI 暂定',
  '',
].join('\n');

export const VALID_DATA = JSON.stringify(
  {
    datasets: {},
    metrics: { count: 0 },
  },
  null,
  2,
);

export const VALID_SPEC = [
  '@meta spec="1" title="演示原型"',
  '',
  'view prototype "演示原型"',
  '',
  '  ui.page id=home "首页"',
  '    ui.appbar id=appbar_home title="演示原型"',
  '    ui.text id=hint text="这是测试原型。" refs=[REQ-001]',
  '    ui.metrics id=metrics_home bind=metrics refs=[REQ-001]',
  '    ui.buttons id=actions_home',
  '      ui.button id=btn_refresh "刷新" emit=refresh refs=[REQ-002]',
  '',
].join('\n');

export const BAD_SPEC = [
  '@meta spec="1" title="坏 spec"',
  '',
  'view prototype "坏 spec"',
  '',
  '  ui.page id=home "首页"',
  '    ui.unknown id=boom "未知组件"',
  '',
].join('\n');

export const VALID_MODULE = [
  '// 测试模块',
  'AisepModules.define("demo_module", function (api) {',
  '  return {',
  '    mount(el) {',
  '      var button = document.createElement("button");',
  '      button.textContent = "点我";',
  '      button.addEventListener("click", function () { api.log("点击"); });',
  '      el.appendChild(button);',
  '      return function unmount() {};',
  '    },',
  '  };',
  '});',
  '',
].join('\n');

// ---------- 轮询 / HTTP / SSE ----------

export async function waitFor(check, { timeout = 4000, interval = 10, label = '条件' } = {}) {
  const startedAt = Date.now();
  let lastError = null;
  while (Date.now() - startedAt < timeout) {
    try {
      const value = await check();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error(`等待超时（${label}）${lastError ? `：${lastError.message}` : ''}`);
}

export async function httpJson(baseUrl, pathname, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

/** 建立 SSE 连接并收集事件，直到 until(event) 为真或超时 */
export async function collectSse(url, { until = null, timeout = 5000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
  if (!response.ok) {
    clearTimeout(timer);
    throw new Error(`SSE HTTP ${response.status}`);
  }
  const events = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice(6))
          .join('\n');
        if (data) {
          let event = null;
          try {
            event = JSON.parse(data);
          } catch {
            event = null;
          }
          if (event) {
            events.push(event);
            if (typeof until === 'function' && until(event)) {
              controller.abort();
              return events;
            }
          }
        }
        boundary = buffer.indexOf('\n\n');
      }
    }
  } catch (err) {
    if (!err || err.name !== 'AbortError') throw err;
  } finally {
    clearTimeout(timer);
    try {
      controller.abort();
    } catch {
      /* 忽略 */
    }
  }
  if (typeof until === 'function') throw new Error('SSE 超时：未收到目标事件');
  return events;
}

/** 在测试里启动一个 run loop（不经 HTTP），返回 loop / promise / runId */
export function startLoopHarness(env, { model, prompt = '做一个演示原型', config = {}, systemPrompt = '测试系统提示', modelSelection = null, workspace = null } = {}) {
  const project = env.store.readProject(env.project.id);
  const modelName = model && typeof model.model === 'string' ? model.model : 'none';
  const run = env.store.createRun(project.id, { prompt, model: modelName });
  env.store.updateProject(project.id, (current) => ({ ...current, activeRunId: run.id }));
  env.events.append(project.id, run.id, 'run_started', { prompt, model: run.model });
  env.events.append(project.id, run.id, 'user_message', { text: prompt });
  const loop = new RunLoop({
    store: env.store,
    events: env.events,
    project,
    run,
    modelClient: model || null,
    systemPrompt,
    config,
    modelSelection,
    workspace,
  });
  const promise = loop.start();
  return { loop, promise, runId: run.id, projectId: project.id };
}

/** 读取某类事件 */
export function eventTypes(events) {
  return events.map((event) => event.type);
}

export function findEvents(events, type) {
  return events.filter((event) => event.type === type);
}
