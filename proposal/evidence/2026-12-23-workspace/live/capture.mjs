import assert from 'node:assert/strict';
import { checkedInstance, chrome, deepLink, desktop, manifest, report, screenshotPath, workbench } from './fieldwork.mjs';

const [key, label] = process.argv.slice(2);
assert.match(label, /^[a-z][a-z0-9-]+$/u);
const { id } = manifest(key);

const input = (frame, name) => frame.locator(`:is(input,select,textarea)[data-aisep-input="${name}"]:visible`);
const button = (frame, command) => frame.locator(`button[data-aisep-command="${command}"]:visible, [data-aisep-command="${command}"]:not(button) button:visible`);

async function bounds(control) {
  if (await control.count() !== 1) return null;
  return control.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height, fontSize:parseFloat(getComputedStyle(element).fontSize) };
  });
}

await checkedInstance();
const kernel = await workbench(id);
const browser = await chrome();
const results = [];
try {
  for (const [width,height] of [[1440,900],[1280,800]]) {
    const { context, page, frame } = await desktop(browser,width,height);
    const requests = [];
    page.on('response',response => {
      const { pathname } = new URL(response.url());
      if (pathname.startsWith('/api/')) requests.push({ path:pathname, status:response.status(), method:response.request().method() });
    });
    try {
      await page.goto(deepLink(id));
      await page.locator('iframe[data-kernel-frame]').waitFor();
      const amount = input(frame,'amount'), submit = button(frame,'submitClaim');
      await amount.waitFor();
      await submit.waitFor();
      await frame.getByText('基线｜300 元培训',{ exact:true }).waitFor();
      await page.evaluate(() => document.fonts.ready);
      await frame.locator('body').evaluate(() => document.fonts.ready);
      const name = `${label}-${width}`;
      await page.screenshot({ path:screenshotPath(name), animations:'disabled' });
      const a = await bounds(amount), b = await bounds(submit);
      const viewport = await frame.locator('body').evaluate(() => ({ width:innerWidth, scrollWidth:document.documentElement.scrollWidth }));
      results.push({ width,height, image:`screens/${name}.png`, amount:a, submit:b, viewport,
        sameRowToRight:b.x >= a.x + a.width - 1 && Math.max(a.y,b.y) < Math.min(a.y+a.height,b.y+b.height),
        visibleFieldKeys:await frame.locator('[data-aisep-input]:is(input,select,textarea):visible')
          .evaluateAll(els => els.map(el => el.getAttribute('data-aisep-input'))), requests });
    } catch (error) {
      const name=`${label}-${width}-failed`;
      await page.screenshot({ path:screenshotPath(name),animations:'disabled',timeout:3000 }).catch(() => {});
      results.push({ width,height,error:error.message,image:`screens/${name}.png`,requests });
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
report(`capture-${label}.json`,{ browser:browser.version(), id, version:kernel.current.number, preview:kernel.preview?.request, results });
console.log(JSON.stringify(results.map(({ width,amount,submit,viewport,sameRowToRight,visibleFieldKeys,error }) =>
  ({ width,amount,submit,viewport,sameRowToRight,visibleFieldKeys,error }))));
if (results.some(result => result.error)) process.exitCode = 1;
