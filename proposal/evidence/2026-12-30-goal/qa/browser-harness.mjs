// Independent QA: real installed Chrome, a fresh profile, and a local Studio only.
import fs from 'node:fs/promises';
import process from 'node:process';
import { createRequire } from 'node:module';
import path from 'node:path';

const qa = 'E:/AISEP_New/tmp/goal-20261230/qa';
const evidence = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/qa';
const require = createRequire(path.join(qa, 'snapshot/code/package.json'));
const { chromium } = require('playwright');
const events = path.join(evidence, 'browser-events.jsonl');
const record = async (entry) => fs.appendFile(events, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');

export async function start() {
  const context = await chromium.launchPersistentContext(path.join(qa, 'chrome-profile'), {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    env: { ...process.env, TMP: path.join(qa, 'tmp'), TEMP: path.join(qa, 'tmp') },
    args: ['--disable-extensions', '--disable-crash-reporter', `--disk-cache-dir=${path.join(qa, 'browser-cache')}`],
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== 'http://127.0.0.1:4761' || !url.pathname.startsWith('/api/')) return;
    if (response.status() === 200 && response.request().method() === 'GET' && url.pathname.endsWith('/conversation')) return;
    void record({ type: 'response', method: response.request().method(), path: url.pathname, status: response.status() });
  });
  page.on('pageerror', error => void record({ type: 'pageerror', message: String(error.message).slice(0, 500) }));
  await page.goto('http://127.0.0.1:4761/', { waitUntil: 'domcontentloaded' });
  await record({ type: 'browser-start', browser: 'installed Chrome via Playwright', viewport: '1440x900', mode: 'headless' });
  return { context, page };
}

export async function capture(page, label, details = {}) {
  if (!/^[a-z0-9-]+$/.test(label)) throw Error('Use a simple evidence label');
  await page.screenshot({ path: path.join(evidence, `${label}.png`), fullPage: false });
  const frames = [];
  for (const frame of page.frames()) {
    try {
      const url = new URL(frame.url());
      if (!['http://127.0.0.1:4761', 'null'].includes(url.origin)) continue;
      frames.push({ path: url.pathname, text: (await frame.locator('body').innerText()).slice(0, 50000) });
    } catch { /* an unloaded or detached frame is evidence only when visible */ }
  }
  await fs.writeFile(path.join(evidence, `${label}.json`), JSON.stringify({ label, ...details, frames }, null, 2) + '\n');
  await record({ type: 'capture', label, ...details });
}

export async function note(label, details = {}) { await record({ type: 'observation', label, ...details }); }

