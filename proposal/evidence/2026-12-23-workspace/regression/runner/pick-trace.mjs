import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const trace = process.env.AISEP_REGRESSION_PICK_TRACE;
if (trace) {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { chromium } = require('playwright');
  const launch = chromium.launch.bind(chromium);
  const record = event => appendFileSync(trace, JSON.stringify({ driverAt: Date.now(), ...event }) + '\n');
  chromium.launch = async (...args) => {
    const browser = await launch(...args);
    const newPage = browser.newPage.bind(browser);
    browser.newPage = async (...options) => {
      const page = await newPage(...options);
      page.on('console', consoleMessage => {
        const text = consoleMessage.text();
        if (text.startsWith('regression-pick:')) record(JSON.parse(text.slice('regression-pick:'.length)));
      });
      page.on('request', request => {
        if (!request.url().endsWith('/kernel') || request.method() !== 'POST') return;
        const { method, entity, id, requestId } = request.postDataJSON();
        if (['select', 'command', 'query'].includes(method)) record({ action: 'request', method, entity, id, requestId });
      });
      page.on('response', async response => {
        const request = response.request();
        if (!request.url().endsWith('/kernel') || request.method() !== 'POST') return;
        const { method, id, requestId } = request.postDataJSON();
        if (!['command', 'query'].includes(method)) return;
        const body = await response.json().catch(() => ({}));
        record({ action: 'response', method, id, requestId, status: response.status(), result: body.status,
          code: body.code ?? body.error?.code ?? body.error, rows: body.rows?.length });
      });
      await page.addInitScript(() => {
        const from = window === window.top ? 'studio' : 'prototype';
        const note = parts => console.debug('regression-pick:' + JSON.stringify({
          pageAt: performance.timeOrigin + performance.now(), from, ...parts,
        }));
        window.addEventListener('message', event => {
          const { type, active, entity, id } = event.data ?? {};
          if (type === 'aisep:pick' || type === 'aisep:picked') note({ action: type, active, entity, id });
          if (type === 'aisep:request' || type === 'aisep:response') {
            const { method, seq, code, value } = event.data;
            note({ action: type, method, id, seq, code, rows: value?.rows?.length });
          }
        }, true);
        for (const action of ['pointerdown', 'pointerup', 'click', 'keydown']) {
          window.addEventListener(action, event => {
            if (action === 'keydown' && !['Enter', ' '].includes(event.key)) return;
            const target = event.target;
            const row = target?.closest?.('[data-aisep-entity][data-aisep-id]');
            const selector = target?.closest?.('[data-testid="kernel-select"]');
            note({ action, key: event.key, tag: target?.tagName, row: row?.dataset.aisepId,
              target: target?.id, trusted: event.isTrusted,
              pickControl: selector?.getAttribute('aria-pressed') });
          }, true);
        }
      });
      return page;
    };
    return browser;
  };
}
