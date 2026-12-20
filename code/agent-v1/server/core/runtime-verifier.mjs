// server/core/runtime-verifier.mjs：用本机 headless Chrome 打开预览，做 M7 行为冒烟并产出可持久化报告。
// 不是“模型说通过”，而是实际加载页面、检查 DOM/异常/溢出/截图。
// 需要本机 Chrome；失败会明确写入 checks，不会伪造 ok。

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

export function resolveBrowserPath(preferred = null) {
  const candidates = preferred ? [preferred, ...BROWSER_CANDIDATES] : BROWSER_CANDIDATES;
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

const DEFAULT_CHROME = BROWSER_CANDIDATES[0] || null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCdp(port, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) return response.json();
    } catch {
      /* Chrome 还没起来 */
    }
    await sleep(120);
  }
  throw new Error("Timed out waiting for Chrome CDP to start");
}

function cdp(wsUrl) {
  const socket = new WebSocket(wsUrl);
  const pending = new Map();
  let seq = 0;
  const exceptions = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') {
      exceptions.push(message.params && message.params.exceptionDetails
        ? message.params.exceptionDetails.text || 'page exception'
        : 'page exception');
    }
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  });
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  return { ready, send, exceptions, close: () => socket.close() };
}

function check(id, ok, message, evidence = '', suggestion = '') {
  return { id, level: ok ? 'info' : 'fail', message, evidence, suggestion };
}

/**
 * @param {object} input
 * @param {string} input.url 预览 URL
 * @param {string} input.outputDir 项目目录（截图写这里）
 * @param {string} [input.revision]
 * @param {number} [input.timeoutMs]
 * @param {number} [input.port]
 * @param {string} [input.chromePath]
 */
function deriveFillValue(step) {
  const direct = step && step.value !== undefined && step.value !== null ? String(step.value) : '';
  if (direct) return direct;
  const expected = String(step && step.expected || '');
  const hint = String(step && step.hint || '');
  const source = `${hint} ${expected}`;
  const targetId = String(step && step.targetNodeId || '');
  if (/due|时间/.test(targetId) && /过去|早于/.test(source)) return '2020-01-01 10:00';
  if (/due|时间/.test(targetId) && /晚于|未来/.test(source)) {
    const date = new Date(Date.now() + 86400000);
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  const matchFrom = (pattern) => expected.match(pattern) || hint.match(pattern);
  const like = matchFrom(/(?:如|例如)\s*([\p{Script=Han}A-Za-z0-9_\-]{1,60})/u);
  if (like) return like[1].trim();
  const shown = matchFrom(/(?:显示|选中|选择)\s*([\p{Script=Han}A-Za-z0-9_\-]{1,60})/u);
  if (shown) return shown[1].trim();
  const quoted = matchFrom(/[「『"']([^」』"']{1,80})[」』"']/);
  if (quoted) return quoted[1].trim();
  const after = matchFrom(/(?:填入|输入|填写|设置为|为)\s*([\p{Script=Han}A-Za-z0-9_\-]{1,60})/u);
  return after ? after[1].trim() : '';
}

const FIND_TARGET_JS = `
  const wrapper = document.getElementById('verify-frame');
  if (!wrapper) throw new Error('missing #verify-frame');
  const doc = wrapper.contentDocument;
  const findTarget = (raw) => {
    const id = String(raw || '');
    let el = doc.querySelector('[data-node-id="' + id + '"]');
    if (el) return el;
    if (id.includes('.')) {
      const dot = id.indexOf('.');
      const moduleId = id.slice(0, dot);
      const anchor = id.slice(dot + 1);
      const moduleEl = doc.querySelector('[data-module="' + moduleId + '"]');
      if (moduleEl) {
        el = moduleEl.querySelector('[data-guide="' + anchor + '"]');
        if (el) return el;
      }
    }
    return doc.querySelector('[data-guide="' + id + '"]') || null;
  };
`;

async function evalWrapper(client, body, timeout = 5000) {
  const expression = `(async () => { ${FIND_TARGET_JS}\n${body}\n})()`;
  const response = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    timeout,
  });
  const result = response && response.result ? response.result : null;
  if (result && result.exceptionDetails) {
    const detail = result.exceptionDetails.exception && result.exceptionDetails.exception.description;
    throw new Error(detail || result.exceptionDetails.text || 'Runtime.evaluate failed');
  }
  return result && result.result ? result.result.value : null;
}

async function runUseCasesInChrome(client, wrapperUrl, usecases, timeoutMs) {
  if (!wrapperUrl) return { results: [{ ok: false, error: 'missing wrapperUrl for usecase execution' }], interactionTimes: [] };
  await client.send('Page.navigate', { url: wrapperUrl });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const safeCases = usecases.slice(0, 20);
  const results = [];
  const interactionTimes = [];
  for (const usecase of safeCases) {
    const usecaseResults = [];
    // 每条用例从干净的初始页面开始，避免上一条用例切换角色后污染下一条。
    try {
      await evalWrapper(client, `doc.location.reload(); return true;`);
      await new Promise((resolve) => setTimeout(resolve, 900));
    } catch { /* 忽略 reload 失败 */ }
    for (const step of (usecase.steps || [])) {
      const action = String(step.action || '');
      const targetId = String(step.targetNodeId || '');
      let ok = false;
      let note = '';
      let renderMs = null;
      try {
        const probeTarget = async () => evalWrapper(client, `
          const el = findTarget(${JSON.stringify(targetId)});
          if (!el) return { found: false };
          const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
          return { found: true, visible: rect.width > 0 && rect.height > 0, tag: String(el.tagName || ''), value: el.value === undefined ? '' : String(el.value) };
        `);
        const target = await probeTarget();
        if (!target || !target.found) {
          note = "Target not found";
        } else if (!target.visible) {
          note = "Target is not visible";
        } else if (/填写|输入|设置|选择|展开|改为/.test(action)) {
          const fillValue = deriveFillValue(step);
          const isSelect = target.tag === 'SELECT';
          if (isSelect) {
            await evalWrapper(client, `
              const el = findTarget(${JSON.stringify(targetId)});
              const value = ${JSON.stringify(fillValue)};
              const options = Array.from(el.options || []);
              const matched = options.find((option) => String(option.value) === value || String(option.textContent || '').indexOf(value) >= 0);
              el.value = matched ? matched.value : (options[1] ? options[1].value : '');
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              return el.value;
            `);
          } else {
            await evalWrapper(client, `
              const el = findTarget(${JSON.stringify(targetId)});
              el.focus();
              if (el.select) el.select();
              return true;
            `);
            try {
              await client.send('Input.insertText', { text: fillValue });
            } catch { /* fallback below */ }
            const filled = await evalWrapper(client, `
              const el = findTarget(${JSON.stringify(targetId)});
              if (!el.value) el.value = ${JSON.stringify(fillValue)};
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              return String(el.value || '');
            `);
            if (filled !== fillValue) {
              // 某些 iframe 焦点下 Input.insertText 不落到目标，显式回退赋值。
              await evalWrapper(client, `
                const el = findTarget(${JSON.stringify(targetId)});
                el.value = ${JSON.stringify(fillValue)};
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
                return String(el.value || '');
              `);
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 120));
          ok = true;
          note = `Filled in ${fillValue}`;
        } else {
          const measured = await evalWrapper(client, `
            const el = findTarget(${JSON.stringify(targetId)});
            const start = performance.now();
            el.click();
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return performance.now() - start;
          `);
          if (Number.isFinite(Number(measured))) {
            renderMs = Math.round(Number(measured) * 1000) / 1000;
            interactionTimes.push(renderMs);
          }
          await new Promise((resolve) => setTimeout(resolve, 450));
          ok = true;
          note = "Click succeeded";
        }

        if (ok && step.assert && step.assert.type === 'text' && step.assert.contains) {
          const assertion = await evalWrapper(client, `
            const el = findTarget(${JSON.stringify(step.assert.target || targetId)});
            const expected = ${JSON.stringify(String(step.assert.contains || ''))};
            const targetText = el ? String(el.textContent || '') : '';
            const pageText = String(doc.body && (doc.body.innerText || doc.body.textContent) || '');
            return { ok: targetText.indexOf(expected) >= 0 || pageText.indexOf(expected) >= 0, targetText: targetText.slice(0, 200), pageHit: pageText.indexOf(expected) >= 0 };
          `);
          if (!assertion || !assertion.ok) {
            ok = false;
            note = `Assertion failed: text not found: "${step.assert.contains}"`;
          } else {
            note = "Text assertion passed";
          }
        } else if (ok && step.assert && step.assert.type === 'exists' && step.assert.target) {
          const exists = await evalWrapper(client, `
            const el = findTarget(${JSON.stringify(step.assert.target)});
            return Boolean(el);
          `);
          if (!exists) {
            ok = false;
            note = "Assertion failed: assertion target does not exist";
          }
        }
      } catch (error) {
        ok = false;
        note = `Execution error: ${error && error.message ? error.message : error}`;
      }
      usecaseResults.push({
        n: step.n,
        action: step.action || '',
        targetNodeId: step.targetNodeId || '',
        expected: step.expected || '',
        ok,
        note,
        optional: Boolean(step.optional),
        asserted: Boolean(step.assert),
        renderMs,
      });
    }
    // optional 只能跳过无断言辅助步骤；带 assert 的步骤失败不能被 optional 吞掉。
    const failed = usecaseResults.filter((item) => item.ok === false && (!item.optional || item.asserted));
    results.push({ type: 'aisep:usecase-result', usecaseId: usecase.id, title: usecase.title || '', ok: failed.length === 0, failed: failed.length, results: usecaseResults });
  }
  return { results, interactionTimes };
}

export async function verifyRuntime({
  url,
  outputDir,
  revision = null,
  usecases = [],
  wrapperUrl = null,
  timeoutMs = 20000,
  port = 9300 + Math.floor(Math.random() * 120),
  chromePath = null,
} = {}) {
  const started = Date.now();
  const resolvedBrowser = resolveBrowserPath(chromePath || DEFAULT_CHROME);
  const browserLabel = resolvedBrowser && /msedge/i.test(resolvedBrowser) ? 'Edge' : 'Chrome';
  const profile = path.join(outputDir, `.runtime-chrome-${process.pid}-${Date.now()}`);
  fs.mkdirSync(outputDir, { recursive: true });
  fs.rmSync(profile, { recursive: true, force: true });
  let chrome = null;
  let client = null;
  const checks = [];
  let metrics = null;
  let browser = null;
  let screenshot = null;
  try {
    if (!resolvedBrowser) {
      checks.push(check('chrome-available', false, "Chrome / Edge browser not found", JSON.stringify(BROWSER_CANDIDATES), "Set CHROME_PATH or install Chrome/Edge."));
      return buildReport();
    }
    chromePath = resolvedBrowser;
    chrome = spawn(chromePath, [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      '--hide-scrollbars',
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profile}`,
      'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    browser = await waitForCdp(port, Math.min(timeoutMs, 10000));
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((item) => item.type === 'page');
    if (!page || !page.webSocketDebuggerUrl) throw new Error("No available Chrome page target");
    client = cdp(page.webSocketDebuggerUrl);
    await client.ready;
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await client.send('Page.navigate', { url });
    await sleep(1400);
    const evaluated = await client.send('Runtime.evaluate', {
      expression: `(() => {
        const nodes = Array.from(document.querySelectorAll('[data-node-id]'));
        const all = Array.from(document.querySelectorAll('body *'));
        const tiny = all.filter((el) => {
          const size = parseFloat(getComputedStyle(el).fontSize || '0');
          return size > 0 && size < 11 && (el.textContent || '').trim().length > 0;
        }).length;
        return {
          readyState: document.readyState,
          title: document.title || '',
          bodyTextLength: (document.body && document.body.innerText || '').trim().length,
          nodeCount: nodes.length,
          appbar: document.querySelectorAll('.rilc-appbar').length,
          buttons: document.querySelectorAll('.rilc-button').length,
          tables: document.querySelectorAll('.rilc-table').length,
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          tinyText: tiny,
          contentHeight: document.documentElement.scrollHeight,
        };
      })()`,
      returnByValue: true,
    });
    metrics = evaluated.result && evaluated.result.result ? evaluated.result.result.value : null;
    const pageReady = Boolean(metrics && metrics.readyState === 'complete' && metrics.bodyTextLength > 0);
    checks.push(check('page-loaded', pageReady, pageReady ? "Page loaded and has visible content." : "Page did not load or has no visible content.", metrics ? `readyState=${metrics.readyState} text=${metrics.bodyTextLength}` : ''));
    const hasNodes = Boolean(metrics && metrics.nodeCount > 0);
    checks.push(check('ril-nodes', hasNodes, hasNodes ? `Found ${metrics.nodeCount} data-node-id nodes.` : "No RIL nodes were found; the page may be blank or the runtime may have failed.", metrics ? `nodes=${metrics.nodeCount}` : ''));
    checks.push(check('no-page-errors', client.exceptions.length === 0, client.exceptions.length === 0 ? "No page exceptions." : `Page exceptions: ${client.exceptions.length}.`, client.exceptions.slice(0, 3).join("; "), "Fix runtime errors and verify again."));
    const noOverflow = Boolean(metrics && metrics.overflowX === false);
    checks.push(check('layout-overflow', noOverflow, noOverflow ? "No horizontal overflow." : "The page has horizontal overflow.", metrics ? `scrollWidth > innerWidth` : '', "Check the widest elements, tables and long text."));
    const tinyOk = Boolean(metrics && metrics.tinyText <= 2);
    checks.push({
      id: 'tiny-text',
      level: tinyOk ? 'info' : 'warn',
      message: tinyOk ? "No clearly undersized text." : `Found ${metrics.tinyText} text elements smaller than 11px.`,
      evidence: metrics ? `tinyText=${metrics.tinyText}` : '',
      suggestion: "Check typography tokens and card density.",
    });
    const shot = await client.send('Page.captureScreenshot', { format: 'png' });
    if (shot.result && shot.result.data) {
      screenshot = 'runtime-verification.png';
      fs.writeFileSync(path.join(outputDir, screenshot), Buffer.from(shot.result.data, 'base64'));
    }
    const cases = Array.isArray(usecases) ? usecases.filter((item) => item && item.id && Array.isArray(item.steps)) : [];
    let usecaseResults = [];
    let interactionTimes = [];
    if (cases.length > 0) {
      const usecaseRun = await runUseCasesInChrome(client, wrapperUrl, cases, Math.min(timeoutMs, 45000));
      usecaseResults = usecaseRun.results;
      interactionTimes = usecaseRun.interactionTimes;
      const failedCases = usecaseResults.filter((item) => item && item.ok !== true);
      checks.push(check(
        'usecases-run',
        failedCases.length === 0,
        failedCases.length === 0
          ? `Functional use cases passed: ${usecaseResults.length}/${cases.length}.`
          : `Functional use cases failed: ${failedCases.length}/${cases.length}.`,
        failedCases.slice(0, 3).map((item) => `${item.usecaseId || 'usecase'}: ${item.error || item.timeout ? 'timeout' : `${item.failed || 0} step failed`}`).join("; "),
        "Fix the use-case target or prototype interaction and verify again.",
      ));
    }
    return buildReport(usecaseResults, interactionTimes);
  } catch (error) {
    checks.push(check('runtime-error', false, `Runtime acceptance failed: ${error && error.message ? error.message : error}`, '', "Check Chrome, the preview URL and runtime errors."));
    return buildReport();
  } finally {
    try { if (client) client.close(); } catch { /* ignore */ }
    try { if (chrome) chrome.kill(); } catch { /* ignore */ }
    await sleep(250);
    fs.rmSync(profile, { recursive: true, force: true });
  }

  function buildReport(usecaseReport = [], operationTimes = []) {
    const failed = checks.filter((item) => item.level === 'fail');
    const warned = checks.filter((item) => item.level === 'warn');
    return {
      schema: 'aisep-runtime-verification/1',
      generatedAt: new Date().toISOString(),
      revision,
      url,
      ok: failed.length === 0,
      checks,
      metrics: {
        ...(metrics || {}),
        operationCount: operationTimes.length,
        operationAvgMs: operationTimes.length ? Math.round((operationTimes.reduce((sum, value) => sum + value, 0) / operationTimes.length) * 100) / 100 : null,
        operationMaxMs: operationTimes.length ? Math.max(...operationTimes) : null,
        operationP95Ms: operationTimes.length ? [...operationTimes].sort((a, b) => a - b)[Math.min(operationTimes.length - 1, Math.ceil(operationTimes.length * 0.95) - 1)] : null,
      },
      browser,
      browserPath: chromePath,
      screenshot,
      usecases: Array.isArray(usecaseReport) ? usecaseReport : [],
      durationMs: Date.now() - started,
      summary: {
        passed: checks.filter((item) => item.level === 'info').length,
        warnings: warned.length,
        failed: failed.length,
      },
    };
  }
}
