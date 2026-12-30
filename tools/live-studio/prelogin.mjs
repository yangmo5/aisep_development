import { createRequire } from 'node:module';
import { existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { argument, isolatedEnv, PORTS, requireRuntime } from './common.mjs';

const dirs = requireRuntime(argument('root', path.resolve(import.meta.dirname, '..')));
const app = argument('app');
const role = argument('role');
const checkVisible = process.argv.includes('--check-visible');
const check = process.argv.includes('--check') || checkVisible;
if (!['native', 'harness'].includes(app) || !['teacher', 'student-a', 'student-b'].includes(role)) {
  throw new Error('Choose a known application and role.');
}
const env = isolatedEnv(dirs.run);
const file = path.join(dirs.run, 'credentials', app + '-' + role + '.dpapi');
if (!existsSync(file)) throw new Error('This protected account is unavailable.');
const powershell = path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const decoded = spawnSync(powershell,
  ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(dirs.tools, 'credentials.ps1'), '-Mode', 'read', '-Path', file],
  { cwd: dirs.run, env, encoding: 'utf8', windowsHide: true, timeout: 30000 });
if (decoded.status !== 0) throw new Error('Cannot unlock the account for this Windows user.');
let credential;
try {
  credential = JSON.parse(decoded.stdout);
  if (typeof credential.login !== 'string' || typeof credential.password !== 'string') throw new Error();
} catch {
  throw new Error('The protected account is invalid.');
}
decoded.stdout = '';
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
if (!existsSync(chrome)) throw new Error('Google Chrome was not found at its standard path.');
const browserDir = path.join(dirs.run, 'browser', (check ? 'check-' : '') + app + '-' + role + (check ? '-' + Date.now() : ''));
mkdirSync(browserDir, { recursive: true });
const require = createRequire(path.join(dirs.code, 'package.json'));
const { chromium } = require('playwright');
const context = await chromium.launchPersistentContext(browserDir, {
  executablePath: chrome, headless: check && !checkVisible, env,
  args: ['--no-first-run', '--disable-background-networking', '--disable-sync'],
  viewport: { width: 1280, height: 800 },
});
try {
  const page = context.pages()[0] || await context.newPage();
  await page.goto('http://127.0.0.1:' + PORTS[app] + '/', { waitUntil: 'domcontentloaded', timeout: 15000 });
  const login = page.locator('input[name="login"]');
  if (await login.count()) {
    await login.fill(credential.login);
    await page.locator('input[name="password"]').fill(credential.password);
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith('/api/login') && response.request().method() === 'POST'),
      page.locator('form button[type="submit"]').click(),
    ]).then(([response]) => { if (!response.ok()) throw new Error('Login was rejected.'); });
  }
  await page.waitForFunction(() => !document.querySelector('input[name="password"]'), null, { timeout: 15000 });
  if (check) {
    const api = await page.evaluate(async () => {
      const me = await fetch('/api/me');
      const caps = await fetch('/api/caps');
      const messages = await fetch('/api/q/listMessages');
      return { me: me.ok, caps: caps.ok, messages: messages.ok };
    });
    if (!api.me || !api.caps || !api.messages) throw new Error('Authenticated read check failed.');
    console.log('Pre-login check passed.');
    await context.close();
  } else {
    console.log('Pre-login completed. Close this browser window when finished.');
    await new Promise((resolve) => context.once('close', resolve));
  }
} catch {
  await context.close();
  console.error('Pre-login failed. Check that the selected service is running.');
  process.exitCode = 1;
}
