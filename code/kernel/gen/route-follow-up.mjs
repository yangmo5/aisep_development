import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { prototypeHtml } from '../client/page.mjs';
import { queryArgs } from '../client/protocol.mjs';
import { openKernel } from '../runtime/runtime.mjs';

function transition({ commands, queries, scenarios }) {
  if ([...commands, ...queries].some(op => op.impl)) return;
  for (const { initial, steps } of scenarios) {
    if (initial) continue;
    const [first, next] = steps.filter(step => step.command && step.expect.status === 'ok');
    if (!next || !Number.isSafeInteger(first.expect.id) || !isDeepStrictEqual(first.actor, next.actor)) continue;
    const start = commands.find(op => op.id === first.command);
    const follow = commands.find(op => op.id === next.command);
    if (!start || start.target || start.input.length || start.effects?.length !== 1) continue;
    const [effect] = start.effects;
    if (effect.op === 'insert' && follow?.target?.entity === effect.entity && follow.input.length === 1 &&
        next.input?.[follow.target.by] === first.expect.id) return { first, follow, entity:effect.entity };
  }
}

const origin = 'https://follow-up.invalid';
const client = new URL('../client/aisep-client.js', import.meta.url);
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; sandbox allow-scripts allow-same-origin; form-action 'none'; base-uri 'none'";

// This probe can prove a dead end on a directly shown record. Menus, extra
// inputs, multiple entry choices and paths without strong evidence stay with
// the ordinary checks. Only a trusted click may write to the disposable kernel.
async function inspectTransition(page, prototype, contract, path, externDir) {
  const { first, follow, entity } = path;
  using kernel = openKernel(contract, { externDir });
  const { actor } = first;
  const id = first.expect.id;
  const entry = `[data-aisep-command="${first.command}"]`;
  let armed = false, served = false, invalid = false, posted = false, written = false, cap, read;
  const reject = route => { invalid = true; return route.abort(); };
  await page.addInitScript(marker => {
    let clicked = false;
    addEventListener('click', event => {
      if (event.isTrusted && event.target.closest('[data-aisep-command]')?.matches(marker)) clicked = true;
    }, true);
    Object.defineProperty(window, '__aisepFollowUpClicked', { value:() => clicked });
  }, entry);
  page.on('pageerror', () => { invalid = true; });
  await page.context().routeWebSocket('**/*', socket => { invalid = true; return socket.close(); });
  await page.context().route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return reject(route);
    if (!served && req.isNavigationRequest() && url.pathname === '/') {
      served = true;
      return route.fulfill({ body:prototype, contentType:'text/html; charset=utf-8', headers:{ 'Content-Security-Policy':policy } });
    }
    if (armed && !posted && req.method() === 'POST' && url.pathname === `/api/cmd/${first.command}`) {
      posted = true;
      if (!await page.evaluate(() => window.__aisepFollowUpClicked())) return reject(route);
      let input;
      try { input = req.postDataJSON(); } catch { return reject(route); }
      if (!isDeepStrictEqual(input, {})) return reject(route);
      const result = kernel.command(first.command, actor, input);
      if (!isDeepStrictEqual(result, first.expect)) return reject(route);
      written = true;
      return route.fulfill({ json:result });
    }
    if (req.method() !== 'GET') return reject(route);
    if (url.pathname === '/api/caps') {
      const caps = kernel.caps(actor);
      if (written) cap = caps.commands.find(op => op.id === follow.id);
      return route.fulfill({ json:caps });
    }
    const query = contract.queries.find(op => url.pathname === `/api/q/${op.id}`);
    if (!query) return reject(route);
    const args = queryArgs(query, url.searchParams);
    const result = kernel.query(query.id, actor, args.input, { id:args.id });
    if (written && query.entity === entity && result.rows?.some(row => row._id === id)) read = query.id;
    return route.fulfill({ json:result, status:result.status === 'ok' ? 200 : 403 });
  });
  await page.goto(origin, { waitUntil:'load', timeout:2500 });
  const start = page.getByRole('button').and(page.locator(`${entry}, ${entry} *`)).filter({ visible:true });
  const enabled = start.and(page.locator(':enabled'));
  await enabled.first().waitFor({ timeout:1000 });
  if (invalid || await enabled.count() !== 1) return;
  armed = true;
  const accepted = page.waitForResponse(response => response.url() === `${origin}/api/cmd/${first.command}` && response.ok(), { timeout:1600 });
  await Promise.all([accepted, enabled.click({ timeout:1200 })]);

  const record = `[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`;
  const marker = `[data-aisep-command="${follow.id}"]`;
  const row = page.locator(record).filter({ visible:true });
  await row.first().waitFor({ timeout:1200 });
  const controls = page.getByRole('button').and(page.locator(`${marker}, ${marker} *`)).filter({ visible:true });
  const blocked = () => controls.evaluateAll((buttons, { record, marker }) => {
    const onRecord = buttons.filter(button => button.closest('[data-aisep-command]')?.matches(marker) &&
      button.closest('[data-aisep-entity][data-aisep-id]')?.matches(record));
    if (!onRecord.length || !onRecord.every(button => button.matches(':disabled'))) return false;
    if (onRecord.some(button => button.closest('[aria-busy="true"],[inert],[aria-hidden="true"]'))) return false;
    // Any other exposed control could offer an alternate path.
    const interaction = 'button,a[href],input:not([type="hidden"]),select,textarea,summary,[role],[tabindex],[contenteditable]';
    return ![...document.querySelectorAll(interaction)].some(node =>
      (node.matches('button,a[href],input,select,textarea,summary,[tabindex],[contenteditable]') ||
        /^(?:button|link|menu|menuitem\w*|tab|switch|checkbox|radio|textbox|combobox|option|spinbutton|slider)$/u.test(node.getAttribute('role'))) &&
      !node.matches(':disabled') && !node.closest('[inert],[aria-hidden="true"]') &&
      node.checkVisibility({ opacityProperty:true, visibilityProperty:true }));
  }, { record, marker });
  const eligible = () => !invalid && read && cap?.availability === 'select-record' && cap.ids?.includes(id);
  if (!eligible() || !await blocked()) return;
  // Give the page time to finish any deferred activation after readback.
  try { await controls.and(page.locator(':enabled')).first().waitFor({ timeout:800 }); return; }
  catch (error) { if (error.name !== 'TimeoutError') throw error; }
  if (!eligible() || await row.count() !== 1 || !await blocked()) return;
  return { code:'UI_FOLLOW_UP_DISABLED', command:follow.id, after:first.command, query:read, recordId:id,
    capabilityIds:cap.ids.slice(0,20), availability:cap.availability,
    reason:`${first.command} 成功后，页面实际用 ${read} 读到 _id=${id}，同一身份的 ${follow.id} 能力包含该编号，但绑定按钮仍禁用。按回读行与 cmd.ids 重算按钮，目标输入名取契约的 target.by。保留授权及拒绝条件。` };
}

export async function checkUiFollowUp(contract, html, externDir, { browser: sharedBrowser } = {}) {
  const path = transition(contract);
  if (!path) return;
  const prototype = prototypeHtml(html, `<script>${readFileSync(client, 'utf8')}</script>`);
  let browser = sharedBrowser;
  let ownsBrowser = false;
  if (!browser) {
    const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
    const { chromium } = createRequire(import.meta.url)('playwright');
    browser = await chromium.launch({ headless:true, executablePath, timeout:3000 }).catch(() => undefined);
    if (!browser) return;
    ownsBrowser = true;
  }
  const context = await browser.newContext({ viewport:{width:1440,height:900}, acceptDownloads:false, serviceWorkers:'block' });
  try {
    const page = await context.newPage();
    return await inspectTransition(page, prototype, contract, path, externDir);
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
  } finally {
    await context.close().catch(() => {});
    if (ownsBrowser) await browser.close();
  }
}
