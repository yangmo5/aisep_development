import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { evidence } from './paths.mjs';
import { origin } from './studio.mjs';

export const sizes = [[1440,900],[1280,800]];
const iframe = 'iframe[data-kernel-frame]';

export async function desktop(browser,width,height,{readOnly = false} = {}) {
  const context = await browser.newContext({ viewport:{width,height},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce' });
  const traffic = [], errors = [], external = [], blocked = [];
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) {
      external.push(url.origin);
      return route.abort();
    }
    if (readOnly) {
      const trialRead = req.method() === 'POST' && url.pathname.endsWith('/kernel') &&
        ['caps','query','draftReceipts'].includes(req.postDataJSON()?.method);
      if (url.pathname.startsWith('/__build') || req.method() !== 'GET' && !trialRead) {
        blocked.push({ path:url.pathname, method:req.method() });
        return route.abort();
      }
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('request',req => {
    const {pathname} = new URL(req.url());
    if (!/^\/(?:api\/|__build)/u.test(pathname)) return;
    const body = req.method() === 'POST' && pathname.endsWith('/kernel') ? req.postDataJSON() : undefined;
    traffic.push({ pathname,method:req.method(),...(body && {action:body.method,operation:body.id,actor:body.actor}) });
  });
  page.on('pageerror',error => errors.push(error.message));
  page.on('console',entry => {
    if (/content security policy|refused to apply/iu.test(entry.text())) errors.push(entry.text());
  });
  return {context,page,frame:page.frameLocator(iframe),width,height,traffic,errors,external,blocked,commands:[],images:[]};
}

export async function open(ui,link) {
  await ui.page.goto(link,{waitUntil:'domcontentloaded'});
  await ui.page.locator(iframe).waitFor();
  await ui.frame.locator('body').waitFor();
}

export const input = (ui,name) => ui.frame.locator(`:is(input,select,textarea)[data-aisep-input="${name}"]:visible`);
export const action = (ui,name) => ui.frame.locator(`button[data-aisep-command="${name}"]:visible, [data-aisep-command="${name}"]:not(button) button:visible`);
export const row = (ui,entity,id) => ui.frame.locator(`[data-aisep-entity="${entity}"][data-aisep-id="${id}"]:visible`);
export const field = (parent,name) => parent.locator(`[data-aisep-field="${name}"]:visible`);

export async function until(check, expected, message) {
  const deadline=Date.now()+7000;
  let actual;
  while (Date.now() < deadline) {
    actual=await check();
    if (Object.is(actual,expected)) return actual;
    await delay(80);
  }
  assert.equal(actual,expected,message);
}

export const shown = (locator, pattern) => until(async()=>pattern.test(await locator.innerText()),true,`visible text ${pattern}`);

export async function shot(ui, name) {
  await ui.page.evaluate(()=>document.fonts.ready);
  const relative = `screens/${name}-${ui.width}.png`;
  const file = join(evidence,relative);
  mkdirSync(join(evidence,'screens'),{recursive:true});
  assert.ok(!existsSync(file),name);
  await ui.page.screenshot({path:file,animations:'disabled'});
  ui.images.push(relative);
}

export async function identity(ui, id, index) {
  const menu = ui.page.getByRole('button',{name:/^切换试用身份 ·/u});
  await menu.click();
  await ui.page.getByRole('group',{name:'切换试用身份'}).getByRole('button').nth(index).click();
  await until(()=>ui.page.getByTestId('kernel-actor').inputValue(),id,'trial identity');
}

function operationOf(response) {
  const req=response.request();
  if (req.method() === 'POST' && new URL(req.url()).pathname.endsWith('/kernel')) return req.postDataJSON();
}

export async function runCommand(ui,name,control,readId,{keyboard,actor}={}) {
  const accepts = (method,id) => response => {
    const sent = operationOf(response);
    return sent?.method === method && sent.id === id && (!actor || sent.actor === actor);
  };
  let readResult;
  const check = ui.page.waitForResponse(accepts('command',name));
  const readBack = readId && ui.page.waitForResponse(accepts('query',readId));
  const [response, after] = await Promise.all([check,readBack,keyboard ? control.press(keyboard) : control.click()]);
  const sent = operationOf(response);
  const result = await response.json();
  assert.equal(response.status(),200,JSON.stringify(result));
  if (after) readResult = await after.json();
  ui.commands.push({ operation:name,actor:sent.actor,input:sent.input,reply:result,...(readResult && {readBack:{id:readId,...readResult}}) });
  return { result,readResult };
}

export async function layout(ui) {
  const amount = input(ui,'amount'), submit = action(ui,'submitClaim');
  await amount.waitFor();
  const rectangle = locator => locator.evaluate(element => {
    const {x,y,width,height} = element.getBoundingClientRect();
    return {x,y,width,height};
  });
  return {amount:await rectangle(amount),submit:await rectangle(submit)};
}

export function noSideEffects(traffic) {
  assert.deepEqual(traffic.filter(({pathname,method,action})=>
    pathname.startsWith('/__build') || method !== 'GET' && !['caps','query','command'].includes(action)),[]);
}
