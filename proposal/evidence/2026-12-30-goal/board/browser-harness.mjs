// Real installed Chrome, isolated profile and isolated Studio. All actions are simulated users.
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
const root = 'E:/AISEP_New/tmp/goal-20261230/board';
const evidence = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/board';
const require = createRequire(`${root}/snapshot-02/code/package.json`);
const { chromium } = require('playwright');
const log = async (event) => fs.appendFile(`${evidence}/events.jsonl`, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');
export async function start() {
  const context = await chromium.launchPersistentContext(`${root}/chrome-profile`, {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1,
    env: { ...process.env, TMP: `${root}/tmp`, TEMP: `${root}/tmp` },
    args: ['--disable-extensions', '--disable-crash-reporter', `--disk-cache-dir=${root}/browser-cache`],
  });
  const page = context.pages()[0] || await context.newPage();
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin !== 'http://127.0.0.1:4763' || !url.pathname.startsWith('/api/')) return;
    if (response.request().method() === 'GET' && url.pathname.endsWith('/conversation')) return;
    void log({ type: 'response', method: response.request().method(), path: url.pathname, status: response.status() });
  });
  page.on('pageerror', (error) => void log({ type: 'pageerror', message: String(error.message).slice(0, 500) }));
  await page.goto('http://127.0.0.1:4763/', { waitUntil: 'domcontentloaded' });
  await log({ type: 'start', actor: 'simulated user', browser: 'installed Chrome via Playwright, headless', viewport: '1440x900' });
  return { context, page };
}
export async function capture(page, label, details = {}) {
  if (!/^[a-z0-9-]+$/.test(label)) throw Error('Invalid evidence label');
  await page.screenshot({ path: `${evidence}/${label}.png`, fullPage: false });
  const frames = [];
  for (const frame of page.frames()) {
    try {
      if (frame !== page.mainFrame() && !await (await frame.frameElement()).isVisible()) continue;
      const url = new URL(frame.url());
      if (!['http://127.0.0.1:4763', 'null'].includes(url.origin)) continue;
      frames.push({ path: url.pathname, text: (await frame.locator('body').innerText()).slice(0, 80000) });
    } catch { /* detached frame */ }
  }
  await fs.writeFile(`${evidence}/${label}.json`, JSON.stringify({ label, at: new Date().toISOString(), ...details, frames }, null, 2) + '\n');
  await log({ type: 'capture', label, ...details });
  return frames;
}
export async function act(label, action) {
  const started = Date.now();
  try {
    const result = await action();
    await log({ type: 'action', label, actor: 'simulated user', action: String(action), ms: Date.now() - started, status: 'ok' });
    return result;
  } catch (error) {
    await log({ type: 'action', label, actor: 'simulated user', action: String(action), ms: Date.now() - started, status: 'error', message: String(error.message).slice(0, 700) });
    throw error;
  }
}
export async function note(label, details = {}) { await log({ type: 'observation', label, ...details }); }
