import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const trace = process.env.AISEP_REGRESSION_DRAFT_TRACE;
const require = createRequire(join(process.cwd(), 'package.json'));
const { chromium } = require('playwright');
const launch = chromium.launch.bind(chromium);
const prefix = 'regression-draft:';

chromium.launch = async (...args) => {
  const browser = await launch(...args);
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (...options) => {
    const page = await newPage(...options);
    page.on('console', message => {
      const text = message.text();
      if (text.startsWith(prefix)) appendFileSync(trace, text.slice(prefix.length) + '\n');
    });
    page.on('request', request => {
      if (!request.url().endsWith('/kernel') || request.method() !== 'POST') return;
      const { method } = request.postDataJSON();
      if (['adopt', 'discard', 'preview'].includes(method)) {
        appendFileSync(trace, JSON.stringify({ at: Date.now(), action: method }) + '\n');
      }
    });
    await page.addInitScript(prefix => {
      const topFrame = window === window.top;
      const note = detail => console.debug(prefix + JSON.stringify({
        at: Date.now(), frame: topFrame ? 'studio' : 'prototype', ...detail,
      }));
      const summarize = raw => {
        if (raw === null) return { exists: false };
        try {
          const value = JSON.parse(raw);
          return { exists: true, count: (Array.isArray(value) ? value : value.entries).length };
        } catch { return { exists: true }; }
      };
      window.addEventListener('message', event => {
        const { type, entries, entry } = event.data ?? {};
        if (type === 'aisep:restore') note({ action: type, count: entries?.length });
        if (type === 'aisep:edit') note({ action: type, cleared: entry === undefined });
        if (type === 'aisep:form-ready') note({ action: type });
      }, true);
      if (!topFrame) return;
      const methods = Storage.prototype;
      const get = methods.getItem;
      for (const action of ['getItem', 'setItem', 'removeItem']) {
        const original = methods[action];
        methods[action] = function (key, ...args) {
          const result = original.call(this, key, ...args);
          if (this === sessionStorage && typeof key === 'string' && key.startsWith('aisep.kernel.form.')) {
            const scope = key.slice(key.indexOf(':') + 1).split('.');
            scope.pop();
            note({ action, scope: scope.join('.'), ...summarize(get.call(this, key)) });
          }
          return result;
        };
      }
    }, prefix);
    return page;
  };
  return browser;
};
