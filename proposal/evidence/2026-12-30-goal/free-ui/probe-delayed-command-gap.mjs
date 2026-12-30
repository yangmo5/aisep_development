// Synthetic counterexample against an isolated Kernel. No real project is opened.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { generateUi } from '../../../../code/kernel/gen/ui-pipeline.mjs';
import { createKernelHttp } from '../../../../code/kernel/http.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { example, alice } from '../../../../code/kernel/test/example.mjs';

const evidence = resolve('proposal/evidence/2026-12-30-goal/free-ui');
const dir = join(evidence, 'delayed-command-gap'); mkdirSync(dir, { recursive: true });
const contract = example();
const html = `<!doctype html><html><head><title>Personal tool</title></head><body><main></main><script>
setTimeout(() => aisep.command('create', { qty: 4 }), 10000);
(async () => { await aisep.caps(); const { rows } = await aisep.query('own', {});
for (const row of rows) { const item = document.createElement('article');
item.dataset.aisepEntity = 'item'; item.dataset.aisepId = row._id;
const value = document.createElement('span'); value.dataset.aisepField = 'qty';
value.textContent = row.qty; item.append(value); document.querySelector('main').append(item); } })();
</script></body></html>`;
const report = { synthetic: true, modelCalls: 0, originalProjectWrites: 0, accepted: false, startedAt: new Date().toISOString() };
let app, browser;
try {
  const result = await generateUi({ contract, dir, authoredHtml: html });
  report.accepted = true;
  const filename = join(dir, 'isolated.sqlite');
  openKernel(contract, { filename }).close();
  app = createKernelHttp({ contract, filename, uiFile: result.uiFile, actors: { alice } });
  await app.listen(); report.port = Number(new URL(app.url()).port);
  const { chromium } = createRequire(resolve('code/studio-prototype/package.json'))('playwright');
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(alice).split('=')[1],
    url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  const command = page.waitForResponse(response => new URL(response.url()).pathname === '/api/cmd/create', { timeout: 20000 });
  await page.goto(app.url());
  report.before = await page.evaluate(async () => (await (await fetch('/api/q/own')).json()).rows.length);
  report.commandStatus = (await command).status();
  report.after = await page.evaluate(async () => (await (await fetch('/api/q/own')).json()).rows.length);
  report.noUserGesture = true;
  report.finishedAt = new Date().toISOString();
} catch (error) {
  report.error = { code: error.code, name: error.name, message: error.message };
  report.finishedAt = new Date().toISOString(); process.exitCode = 1;
} finally {
  writeFileSync(join(evidence, 'delayed-command-gap-result.json'), JSON.stringify(report, null, 2));
  await browser?.close(); await app?.close();
}
console.log(JSON.stringify(report));
