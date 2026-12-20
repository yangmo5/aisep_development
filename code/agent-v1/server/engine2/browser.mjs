// server/engine2/browser.mjs：v2 浏览器工具面（headless Chrome CDP 封装）。
//
// 设计要点：
// - 复用 server/core/runtime-verifier.mjs 的 Chrome 路径解析；启动/连接/CDP 调用全部真实执行，
//   找不到浏览器时抛出带 fixHint 的错误，绝不伪造成功。
// - Node 24 自带 WebSocket，无需第三方依赖。
// - 两种用法：
//   1) withBrowser(options, fn)：回调式，fn 结束后自动关闭 Chrome（一次性检查用）。
//   2) openBrowser(options)：返回可跨多次工具调用保持的持久会话 { session, close }。
//      index.mjs 在一次 run / 一次硬检查内只开一次，多次复用 session，最后 close。
// - console 收集只增不减：open() 重复导航不清空；drainConsole() 取走并清空。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

import { resolveBrowserPath } from '../core/runtime-verifier.mjs';

export { resolveBrowserPath };

const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_LOAD_TIMEOUT_MS = 10000;
const DEFAULT_LAUNCH_TIMEOUT_MS = 15000;
const DEFAULT_VIEWPORT = Object.freeze({ width: 1440, height: 900 });
// 全页截图的高度上限：防止长页面把 PNG 撑到内存/磁盘爆炸（超出部分截断，仍返回实际尺寸）。
const MAX_FULLPAGE_HEIGHT = 12000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toPositiveInt(value, fallback) {
  const number = Number(value);
  if (Number.isFinite(number) && number > 0) return Math.round(number);
  return fallback;
}

function chromeNotFoundError(preferred = null) {
  const suffix = preferred ? ` (CHROME_PATH=${preferred})` : '';
  const error = new Error(`No available Chrome / Edge browser was found${suffix}.`);
  error.code = 'CHROME_NOT_FOUND';
  error.fixHint = "Install Google Chrome or Microsoft Edge, or set CHROME_PATH to chrome.exe, then retry.";
  return error;
}

function launchError(message, cause = null) {
  const error = new Error(message);
  error.code = 'CHROME_LAUNCH_FAILED';
  error.fixHint = "Ensure CHROME_PATH points to an executable and the sandbox/antivirus does not block headless Chrome.";
  if (cause) error.cause = cause;
  return error;
}

function buildChromeArgs({ port, userDataDir }) {
  return [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-features=Translate,OptimizationHints,MediaRouter',
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    '--remote-allow-origins=*',
    `--user-data-dir=${userDataDir}`,
    `--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`,
    'about:blank',
  ];
}

// ---------- 底层 CDP 连接 ----------

class CdpConnection {
  constructor(wsUrl, { defaultTimeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    if (typeof wsUrl !== 'string' || !wsUrl) throw new Error("CdpConnection requires a WebSocket URL");
    this.wsUrl = wsUrl;
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.pending = new Map();
    this.listeners = new Set();
    this.seq = 0;
    this.closed = false;
    this.closeError = null;
    this.socket = new WebSocket(wsUrl);
    this.socket.addEventListener('message', (event) => this.handleMessage(event));
    this.socket.addEventListener('close', () => this.handleClose(new Error("CDP WebSocket closed")));
    this.socket.addEventListener('error', () => this.handleClose(new Error("CDP WebSocket connection error")));
    this.ready = new Promise((resolve, reject) => {
      const onOpen = () => {
        this.socket.removeEventListener('error', onError);
        resolve();
      };
      const onError = () => {
        this.socket.removeEventListener('open', onOpen);
        reject(new Error(`CDP WebSocket connection failed: ${wsUrl}`));
      };
      this.socket.addEventListener('open', onOpen, { once: true });
      this.socket.addEventListener('error', onError, { once: true });
    });
  }

  handleMessage(event) {
    let message;
    try {
      message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;
    if (message.id !== undefined) {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (waiter.timer) clearTimeout(waiter.timer);
      if (message.error) {
        const error = new Error(message.error.message || `CDP call failed: ${waiter.method}`);
        error.code = message.error.code;
        error.cdpMethod = waiter.method;
        error.data = message.error.data;
        waiter.reject(error);
      } else {
        waiter.resolve(message.result === undefined ? {} : message.result);
      }
      return;
    }
    if (typeof message.method !== 'string') return;
    for (const listener of [...this.listeners]) {
      try {
        listener(message.method, message.params || {});
      } catch {
        /* 事件处理器异常不能影响 CDP 主循环 */
      }
    }
  }

  handleClose(error) {
    if (this.closed) return;
    this.closed = true;
    this.closeError = error;
    for (const waiter of this.pending.values()) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pending.clear();
  }

  /** 订阅全部 CDP 事件；返回取消订阅函数 */
  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(method, params = {}, { timeoutMs = this.defaultTimeoutMs } = {}) {
    if (this.closed) return Promise.reject(this.closeError || new Error("CDP connection is closed"));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`CDP call timed out (${method}, ${timeoutMs}ms)`));
        }, timeoutMs)
        : null;
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        this.pending.delete(id);
        if (timer) clearTimeout(timer);
        reject(error);
      }
    });
  }

  close() {
    if (this.closed) return;
    this.handleClose(new Error("CDP connection is closed"));
    try {
      this.socket.close();
    } catch {
      /* 忽略关闭异常 */
    }
  }
}

// ---------- 浏览器启动 / 发现 ----------

async function waitForCdp(port, timeoutMs, { checkAbort = null } = {}) {
  const startedAt = Date.now();
  let lastError = null;
  while (Date.now() - startedAt < timeoutMs) {
    if (typeof checkAbort === 'function') checkAbort();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1200) });
      if (response.ok) return await response.json();
      lastError = new Error(`CDP HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(120);
  }
  const error = new Error(`Timed out waiting for Chrome CDP to start (${timeoutMs}ms, port=${port})`);
  error.code = 'CDP_TIMEOUT';
  error.fixHint = "Ensure the port is available and headless Chrome is not blocked by the sandbox/antivirus; you can also supply port or CHROME_PATH explicitly.";
  if (lastError) error.cause = lastError;
  throw error;
}

async function pickPageTarget(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
  if (!response.ok) throw launchError(`Failed to read the Chrome target list: HTTP ${response.status}`);
  const targets = await response.json();
  const page = Array.isArray(targets)
    ? targets.find((target) => target && target.type === 'page' && target.webSocketDebuggerUrl)
    : null;
  if (page) return page;
  // 某些启动参数组合下只有 about:blank 的 non-page target，主动创建一个 page。
  try {
    const created = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
      method: 'PUT',
      signal: AbortSignal.timeout(2000),
    });
    if (created.ok) {
      const target = await created.json();
      if (target && target.webSocketDebuggerUrl) return target;
    }
  } catch {
    /* 落到底部错误 */
  }
  throw launchError("Chrome has no available page target");
}

function waitForChildExit(child, timeoutMs) {
  if (!child || child.exitCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('exit', () => finish(true));
  });
}

async function removeDirWithRetry(dir, attempts = 5) {
  for (let index = 0; index < attempts; index += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Chrome 可能还持有 profile 文件句柄，稍后重试 */
    }
    if (!fs.existsSync(dir)) return true;
    await sleep(120);
  }
  return false;
}

// ---------- BrowserSession ----------

const FIND_ELEMENT_JS = `
    const findElement = (sel) => {
      try {
        const direct = document.querySelector(sel);
        if (direct) return direct;
      } catch (error) { /* Try data-guide after an invalid CSS selector */ }
      if (/^[A-Za-z0-9_-]+$/.test(sel)) {
        try {
          const byGuide = document.querySelector('[data-guide="' + sel + '"]');
          if (byGuide) return byGuide;
        } catch (error) { /* Ignore */ }
      }
      return null;
    };
`;

function clickScript(selector) {
  return `/* aisep-action:click */ (() => {
  const raw = ${JSON.stringify(selector)};
${FIND_ELEMENT_JS}
  const el = findElement(raw);
  if (!el) return { ok: false, matched: 0, tag: '', text: '' };
  try {
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
  } catch (error) { /* Ignore scroll failures */ }
  const tag = String(el.tagName || '');
  const text = String(el.textContent || '').trim().slice(0, 120);
  try {
    el.click();
  } catch (error) {
    return { ok: false, matched: 1, tag, text, error: String((error && error.message) || error) };
  }
  return { ok: true, matched: 1, tag, text };
})()`;
}

function fillScript(selector, value) {
  return `/* aisep-action:fill */ (() => {
  const raw = ${JSON.stringify(selector)};
  const value = ${JSON.stringify(value === undefined || value === null ? '' : String(value))};
${FIND_ELEMENT_JS}
  const el = findElement(raw);
  if (!el) return { ok: false, matched: 0, value: null, tag: '' };
  const tag = String(el.tagName || '').toUpperCase();
  try {
    el.focus();
  } catch (error) { /* Ignore focus failures */ }
  if (el.isContentEditable) {
    el.textContent = value;
  } else if (tag === 'SELECT') {
    const options = Array.from(el.options || []);
    const matched = options.find((option) => String(option.value) === value
      || String(option.textContent || '').trim().indexOf(value) >= 0);
    el.value = matched ? matched.value : (options[0] ? options[0].value : '');
  } else {
    el.value = value;
  }
  try {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } catch (error) { /* Ignore event dispatch failures */ }
  const filled = el.isContentEditable
    ? String(el.textContent || '')
    : (el.value === undefined ? '' : String(el.value));
  return { ok: true, matched: 1, value: filled, tag };
})()`;
}

function summarizeConsoleArgs(args) {
  const parts = [];
  for (const arg of Array.isArray(args) ? args : []) {
    if (!arg || typeof arg !== 'object') continue;
    if (Object.prototype.hasOwnProperty.call(arg, 'value')) {
      const value = arg.value;
      parts.push(typeof value === 'string' ? value : safeJson(value));
    } else if (typeof arg.description === 'string' && arg.description) {
      parts.push(arg.description);
    } else if (arg.preview && Array.isArray(arg.preview.properties)) {
      parts.push(`{ ${arg.preview.properties.map((item) => `${item.name}: ${item.value}`).join(', ')} }`);
    } else if (arg.type) {
      parts.push(String(arg.type));
    }
  }
  return parts.join(' ').slice(0, 800);
}

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * 一个已经连接 CDP 的页面会话。按契约「内部构造，不直接 new」：
 * 通过 withBrowser(options, fn) 的 fn 参数或 openBrowser(options).session 获取。
 *
 * @param {object} input
 * @param {string|null} [input.wsUrl] 页面 target 的 WebSocket URL（仅当没有 send 时内部自建连接）
 * @param {Function|null} [input.send] CDP 发送函数 (method, params) => Promise<result>
 * @param {Function|null} [input.onEvent] 事件订阅函数 onEvent(handler) => unsubscribe
 * @param {Function|null} [input.close] 关闭底层连接
 * @param {number} [input.timeoutMs] 单次 CDP 调用默认超时
 * @param {number} [input.loadTimeoutMs] open() 等待 document complete 的超时
 * @param {string|null} [input.browserPath] 浏览器可执行文件路径（报告用）
 */
export class BrowserSession {
  constructor({
    wsUrl = null,
    send = null,
    onEvent = null,
    close = null,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    loadTimeoutMs = DEFAULT_LOAD_TIMEOUT_MS,
    browserPath = null,
  } = {}) {
    this.wsUrl = wsUrl;
    this.browserPath = browserPath;
    this.timeoutMs = toPositiveInt(timeoutMs, DEFAULT_TIMEOUT_MS);
    this.loadTimeoutMs = toPositiveInt(loadTimeoutMs, DEFAULT_LOAD_TIMEOUT_MS);
    this.closed = false;
    this._send = typeof send === 'function' ? send : null;
    this._close = typeof close === 'function' ? close : null;
    this._connection = null;
    this.ready = Promise.resolve();
    if (!this._send) {
      if (!wsUrl) throw new Error("BrowserSession requires send or wsUrl");
      const connection = new CdpConnection(wsUrl, { defaultTimeoutMs: this.timeoutMs });
      this._connection = connection;
      this._send = (method, params, options) => connection.send(method, params, options);
      if (!this._close) this._close = () => connection.close();
      this.ready = connection.ready;
    }
    this._consoleErrors = [];
    this._eventListeners = [];
    this._url = null;
    this._viewport = null;
    this._unsubscribe = null;
    if (typeof onEvent === 'function') {
      const unsubscribe = onEvent((method, params) => this._handleEvent(method, params));
      if (typeof unsubscribe === 'function') this._unsubscribe = unsubscribe;
    }
  }

  /**
   * 薄转发的公开事件订阅：实验/验收 runner 需要在**跨导航**期间持续收集 console 与网络事件，
   * 而内部的 _consoleErrors 只在最终 drain 时读取。回调收到原始 (method, params)。
   * @param {(method: string, params: object) => void} listener
   * @returns {() => void} 取消订阅
   */
  subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError("subscribe(listener) requires a function");
    this._eventListeners.push(listener);
    return () => {
      this._eventListeners = this._eventListeners.filter((item) => item !== listener);
    };
  }

  /** 薄转发的公开 CDP 调用（实验适配器用）；不改变既有 send 语义。 */
  async send(method, params = {}, options = {}) {
    return this._cdp(method, params, options);
  }

  _handleEvent(method, params) {
    // 外部订阅者先收到原始事件（跨导航不断开），内部收集逻辑保持原样。
    for (const listener of this._eventListeners) {
      try {
        listener(method, params);
      } catch {
        /* 订阅者异常不影响浏览器会话 */
      }
    }
    if (method === 'Runtime.consoleAPICalled') {
      if (!params || params.type !== 'error') return;
      const frame = params.stackTrace && Array.isArray(params.stackTrace.callFrames)
        ? params.stackTrace.callFrames[0]
        : null;
      this._consoleErrors.push({
        type: 'console-error',
        text: summarizeConsoleArgs(params.args) || 'console.error()',
        url: frame && frame.url ? String(frame.url) : '',
        lineNumber: frame && Number.isFinite(Number(frame.lineNumber)) ? Number(frame.lineNumber) + 1 : null,
        timestamp: Date.now(),
      });
    } else if (method === 'Runtime.exceptionThrown') {
      const details = params && params.exceptionDetails ? params.exceptionDetails : {};
      const exception = details.exception && typeof details.exception === 'object' ? details.exception : {};
      const text = [details.text, exception.description || exception.value]
        .filter((item) => typeof item === 'string' && item)
        .join(' | ') || 'page exception';
      const frame = Array.isArray(details.stackTrace && details.stackTrace.callFrames)
        ? details.stackTrace.callFrames[0]
        : null;
      this._consoleErrors.push({
        type: 'exception',
        text: String(text).slice(0, 800),
        url: details.url || (frame && frame.url) || '',
        lineNumber: Number.isFinite(Number(details.lineNumber)) ? Number(details.lineNumber) + 1 : null,
        timestamp: Date.now(),
      });
    }
    // 事件收集有界，避免长会话无限增长（保留最近 200 条）。
    if (this._consoleErrors.length > 200) {
      this._consoleErrors.splice(0, this._consoleErrors.length - 200);
    }
  }

  async _cdp(method, params = {}, options = {}) {
    if (this.closed) {
      const error = new Error("BrowserSession is closed; further operations are unavailable");
      error.code = 'BROWSER_CLOSED';
      throw error;
    }
    await this.ready;
    return this._send(method, params, options);
  }

  /** 导航到 url，等待 document.readyState=complete（默认 <=10s）。返回 { url, loaded } */
  async open(url) {
    const target = String(url || '').trim();
    if (!target) throw new Error("open(url) requires a nonempty url");
    const result = await this._cdp('Page.navigate', { url: target });
    if (result && result.errorText) {
      const error = new Error(`Page navigation failed: ${result.errorText}`);
      error.code = 'NAVIGATION_FAILED';
      error.fixHint = "Ensure the preview service is running and the URL is reachable (/p/<pid>/live/ or /p/<pid>/rev_N/).";
      throw error;
    }
    this._url = target;
    const loaded = await this._waitForDocumentComplete(this.loadTimeoutMs);
    try {
      const href = await this.eval('location.href', { timeoutMs: 2000 });
      if (typeof href === 'string' && href) this._url = href;
    } catch {
      /* 保留请求 url */
    }
    // 注意：open() 不清空 console 收集，只有 drainConsole() 清空。
    return { url: this._url, loaded };
  }

  async _waitForDocumentComplete(timeoutMs) {
    const deadline = Date.now() + Math.max(100, timeoutMs);
    while (Date.now() < deadline) {
      const remaining = Math.max(100, deadline - Date.now());
      try {
        const state = await this.eval('document.readyState', { timeoutMs: Math.min(1500, remaining) });
        if (state === 'complete') {
          await sleep(50);
          return true;
        }
      } catch {
        /* 导航过程中执行上下文可能被销毁，继续等 */
      }
      await sleep(80);
    }
    return false;
  }

  /** 设置视口（CSS 像素，deviceScaleFactor=1）。 */
  async setViewport({ width, height } = {}) {
    const w = Math.round(Number(width));
    const h = Math.round(Number(height));
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) {
      throw new Error("setViewport requires positive integer width/height");
    }
    await this._cdp('Emulation.setDeviceMetricsOverride', {
      width: w,
      height: h,
      deviceScaleFactor: 1,
      mobile: false,
      screenWidth: w,
      screenHeight: h,
    });
    this._viewport = { width: w, height: h };
    return { width: w, height: h };
  }

  /** 执行页面 JS 表达式（支持返回 Promise），返回 JSON 可序列化值。 */
  async eval(expression, { timeoutMs = this.timeoutMs } = {}) {
    let source;
    if (typeof expression === 'function') source = `(${String(expression)})()`;
    else source = String(expression === undefined || expression === null ? '' : expression);
    if (!source.trim()) throw new Error("eval(expression) requires a nonempty expression");
    const evaluateTimeoutMs = Math.max(1000, Math.min(toPositiveInt(timeoutMs, this.timeoutMs), this.timeoutMs));
    const response = await this._cdp(
      'Runtime.evaluate',
      {
        expression: source,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
        timeout: evaluateTimeoutMs,
      },
      { timeoutMs: evaluateTimeoutMs + 2000 },
    );
    if (response && response.exceptionDetails) {
      const details = response.exceptionDetails;
      const exception = details.exception && typeof details.exception === 'object' ? details.exception : {};
      const message = exception.description || exception.value || details.text || "Page script execution exception";
      const error = new Error(`eval execution exception: ${String(message).slice(0, 500)}`);
      error.code = 'EVAL_EXCEPTION';
      throw error;
    }
    const result = response && response.result ? response.result : null;
    if (!result) return null;
    if (result.unserializableValue !== undefined) return result.unserializableValue;
    if (result.type === 'undefined') return undefined;
    return result.value;
  }

  /**
   * 截图并落盘。
   * @param {{path:string, fullPage?:boolean, width?:number, height?:number}} input
   *   width/height 可选：传入时先 setViewport 再截图（便于工具调用一条命令完成）。
   * @returns {Promise<{path:string,bytes:number,width:number,height:number}>}
   */
  async screenshot({ path: filePath, fullPage = false, width = null, height = null } = {}) {
    if (!filePath || typeof filePath !== 'string') throw new Error("screenshot({ path }) requires a file path");
    if (Number.isFinite(Number(width)) && Number(width) > 0
      && Number.isFinite(Number(height)) && Number(height) > 0) {
      await this.setViewport({ width, height });
    }
    let captureWidth = this._viewport ? this._viewport.width : 0;
    let captureHeight = this._viewport ? this._viewport.height : 0;
    let params = { format: 'png' };
    if (fullPage) {
      const layout = await this._cdp('Page.getLayoutMetrics');
      const contentSize = (layout && (layout.cssContentSize || layout.contentSize)) || {};
      captureWidth = Math.max(1, Math.ceil(Number(contentSize.width) || captureWidth || 0));
      captureHeight = Math.max(1, Math.ceil(Number(contentSize.height) || captureHeight || 0));
      if (captureHeight > MAX_FULLPAGE_HEIGHT) captureHeight = MAX_FULLPAGE_HEIGHT;
      params = {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: captureWidth, height: captureHeight, scale: 1 },
      };
    }
    const shot = await this._cdp('Page.captureScreenshot', params, { timeoutMs: this.timeoutMs });
    const data = shot && shot.data;
    if (!data) throw new Error("Page.captureScreenshot returned no image data");
    const buffer = Buffer.from(data, 'base64');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, buffer);
    return {
      path: filePath,
      bytes: buffer.length,
      width: Math.round(captureWidth),
      height: Math.round(captureHeight),
    };
  }

  /** 点击元素：支持 CSS selector（含 [data-guide="x"]）与裸 data-guide 名称。 */
  async click(selector) {
    const raw = String(selector || '').trim();
    if (!raw) throw new Error("click(selector) requires a nonempty selector");
    const result = await this.eval(clickScript(raw));
    if (!result || typeof result !== 'object') return { ok: false, matched: 0, tag: '', text: '' };
    return {
      ok: result.ok === true,
      matched: Number(result.matched) || 0,
      tag: String(result.tag || ''),
      text: String(result.text || ''),
      ...(result.error ? { error: String(result.error) } : {}),
    };
  }

  /** 填写输入：input/textarea/contenteditable/select（select 按 value 或文本匹配）。 */
  async fill(selector, value) {
    const raw = String(selector || '').trim();
    if (!raw) throw new Error("fill(selector, value) requires a nonempty selector");
    const result = await this.eval(fillScript(raw, value));
    if (!result || typeof result !== 'object') return { ok: false, matched: 0, value: null, tag: '' };
    return {
      ok: result.ok === true,
      matched: Number(result.matched) || 0,
      value: result.value === undefined ? null : result.value,
      tag: String(result.tag || ''),
    };
  }

  /** 当前会话收集到的 console error + uncaught exception（摘要数组，不清空）。 */
  consoleErrors() {
    return this._consoleErrors.map((item) => ({ ...item }));
  }

  /** 取走并清空 console 收集。 */
  async drainConsole() {
    const errors = this.consoleErrors();
    this._consoleErrors.length = 0;
    return errors;
  }

  /** 当前页面 URL（open() 后更新；未导航时为 null）。 */
  pageUrl() {
    return this._url;
  }

  /** 页面标题（便捷方法，内部 eval）。 */
  async title() {
    try {
      const value = await this.eval('document.title', { timeoutMs: 5000 });
      return typeof value === 'string' ? value : '';
    } catch {
      return '';
    }
  }

  /** 关闭会话（幂等）。底层 CDP 连接由 openBrowser().close() 统一关闭。 */
  async close() {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this._unsubscribe) this._unsubscribe();
    } catch {
      /* 忽略取消订阅失败 */
    }
    this._unsubscribe = null;
    try {
      if (this._close) await this._close();
    } catch {
      /* 忽略关闭连接失败 */
    }
  }
}

// ---------- 启动入口 ----------

/**
 * 启动 headless Chrome 并连接 CDP，返回可长期复用的会话句柄。
 * 调用方必须在使用完后 await handle.close()（会关闭 CDP 连接、杀掉 Chrome 进程、清理临时 profile）。
 *
 * @param {object} [options]
 * @param {string} [options.chromePath] 指定浏览器路径（否则 CHROME_PATH / 常见安装路径）
 * @param {number} [options.port] 固定 CDP 端口（否则 9300-9900 随机）
 * @param {string} [options.userDataDir] 指定 profile 目录（传入时关闭不删除；否则临时目录并清理）
 * @param {number} [options.timeoutMs] 单次 CDP 调用超时（默认 30000）
 * @param {number} [options.launchTimeoutMs] 等待 CDP 启动超时（默认 15000）
 * @param {number} [options.loadTimeoutMs] open() 等待加载超时（默认 10000）
 * @returns {Promise<{session:BrowserSession, close:()=>Promise<void>, browserPath:string, port:number, userDataDir:string}>}
 */
export async function openBrowser(options = {}) {
  const settings = options && typeof options === 'object' ? options : {};
  const chromePath = resolveBrowserPath(settings.chromePath || null);
  if (!chromePath) throw chromeNotFoundError(settings.chromePath || null);
  const timeoutMs = toPositiveInt(settings.timeoutMs, DEFAULT_TIMEOUT_MS);
  const loadTimeoutMs = toPositiveInt(settings.loadTimeoutMs, Math.min(DEFAULT_LOAD_TIMEOUT_MS, timeoutMs));
  const launchTimeoutMs = toPositiveInt(settings.launchTimeoutMs, Math.max(DEFAULT_LAUNCH_TIMEOUT_MS, loadTimeoutMs));
  const port = toPositiveInt(settings.port, 9300 + Math.floor(Math.random() * 600));
  const providedProfile = typeof settings.userDataDir === 'string' && settings.userDataDir.trim() !== '';
  const userDataDir = providedProfile
    ? path.resolve(settings.userDataDir)
    : path.join(os.tmpdir(), `aisep-chrome-${process.pid}-${randomBytes(4).toString('hex')}`);

  let child = null;
  let connection = null;
  let session = null;
  let closed = false;
  let spawnFailure = null;

  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    child = spawn(chromePath, buildChromeArgs({ port, userDataDir }), { stdio: 'ignore', windowsHide: true });
    child.once('error', (error) => {
      spawnFailure = error;
    });
    await waitForCdp(port, launchTimeoutMs, {
      checkAbort: () => {
        if (spawnFailure) throw launchError(`Chrome failed to start: ${spawnFailure.message}`, spawnFailure);
        if (child && child.exitCode !== null) throw launchError(`Chrome exited early (exitCode=${child.exitCode})`);
      },
    });
    const page = await pickPageTarget(port);
    connection = new CdpConnection(page.webSocketDebuggerUrl, { defaultTimeoutMs: timeoutMs });
    await connection.ready;
    session = new BrowserSession({
      wsUrl: page.webSocketDebuggerUrl,
      send: (method, params, sendOptions) => connection.send(method, params, sendOptions),
      onEvent: (listener) => connection.onEvent(listener),
      close: () => connection.close(),
      timeoutMs,
      loadTimeoutMs,
      browserPath: chromePath,
    });
    await connection.send('Page.enable');
    await connection.send('Runtime.enable');
    await session.setViewport({ ...DEFAULT_VIEWPORT });

    const closeHandle = async () => {
      if (closed) return;
      closed = true;
      try {
        if (session) await session.close();
      } catch {
        /* 忽略 */
      }
      try {
        if (connection) connection.close();
      } catch {
        /* 忽略 */
      }
      try {
        if (child) child.kill();
      } catch {
        /* 忽略 */
      }
      const exited = await waitForChildExit(child, 2500);
      if (!exited) {
        try {
          if (child) child.kill('SIGKILL');
        } catch {
          /* 忽略 */
        }
        await waitForChildExit(child, 1000);
      }
      if (!providedProfile) await removeDirWithRetry(userDataDir);
    };

    return { session, close: closeHandle, browserPath: chromePath, port, userDataDir };
  } catch (error) {
    try {
      if (session) await session.close();
    } catch {
      /* 忽略 */
    }
    try {
      if (connection) connection.close();
    } catch {
      /* 忽略 */
    }
    try {
      if (child) child.kill();
    } catch {
      /* 忽略 */
    }
    await waitForChildExit(child, 1500);
    if (!providedProfile) await removeDirWithRetry(userDataDir);
    throw error;
  }
}

/**
 * 回调式浏览器会话：openBrowser → fn(session) → 关闭。
 * @template T
 * @param {object} [options] 同 openBrowser
 * @param {(session: BrowserSession) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withBrowser(options, fn) {
  let settings = options;
  let callback = fn;
  if (typeof options === 'function' && fn === undefined) {
    callback = options;
    settings = {};
  }
  if (typeof callback !== 'function') throw new Error("withBrowser(options, fn) requires a callback");
  const handle = await openBrowser(settings || {});
  try {
    return await callback(handle.session);
  } finally {
    await handle.close();
  }
}
