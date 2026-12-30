// Isolated replay of the archived, synthetic QA contract and its generated P.
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createKernelHttp } from '../../../../code/kernel/http.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const root = resolve('tmp/goal-20261230/qa/studio/projects/p_20261229_71fab3/kernel/db34ae85-afad-42a1-b4e8-2c8ec9ef9162');
const output = resolve('proposal/evidence/2026-12-30-goal/prototype-ui');
const phase = process.argv[2] || 'before';
if (!['before', 'after'].includes(phase)) throw Error('invalid phase');
const renderer = phase === 'before'
  ? resolve('tmp/goal-20261230/qa/snapshot/code/kernel/render/index.mjs')
  : resolve('code/kernel/render/index.mjs');
const { renderPresentationHtml } = await import(pathToFileURL(renderer).href);
const read = async name => JSON.parse(await readFile(join(root, name), 'utf8'));
const [contract, presentation] = await Promise.all([read('contract.json'), read('presentation.json')]);
const dir = await mkdtemp(join(tmpdir(), 'aisep-g3-native-'));
const filename = join(dir, 'working.sqlite');
const uiFile = join(dir, 'index.html');
const actors = {
  buyer: { id: 'buyer-1', roles: ['buyer'] },
  manager: { id: 'manager-1', roles: ['manager'] },
  warehouse: { id: 'warehouse-1', roles: ['warehouse'] },
};
const labels = { values: { pending: '待审批', approved: '已批准', rejected: '已驳回', arrived: '已到货' }, entities: { purchaseOrder: '采购订单' } };
const kernel = openKernel(contract, { filename });
const seed = kernel.command('createOrder', actors.buyer, { materialName: '合成物料甲', spec: '标准规格', supplier: '合成供应商甲', qty: 10, unit: '件' });
if (seed.status !== 'ok') throw Error(`seed failed: ${seed.code}`);
kernel.close();
await writeFile(uiFile, renderPresentationHtml({ contract, presentation, labels }));
const app = createKernelHttp({ contract, filename, uiFile, actors });
const require = createRequire(resolve('code/package.json'));
const { chromium } = require('playwright');
let browser;
const observations = { phase, source: 'QA synthetic contract and P; isolated fresh Kernel database', seed: seed.status, shots: [], errors: [] };
try {
  await app.listen();
  browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  observations.chrome = browser.version();
  for (const viewport of [{ width: 760, height: 900 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    page.on('pageerror', error => observations.errors.push(error.message));
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actors.manager).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    await page.goto(app.url());
    const frame = page.frameLocator('iframe');
    await frame.getByText('合成物料甲', { exact: true }).first().waitFor();
    const name = `${phase}-kernel-manager-${viewport.width}.png`;
    await page.screenshot({ path: join(output, name) });
    observations.shots.push({ name, viewport, text: await frame.locator('body').innerText() });
    if (phase === 'after') {
      const row = frame.locator('[data-dsl-target="card_managerOrders"] [data-aisep-id="1"]');
      const boxes = await row.getByRole('button', { name: '批准订单' }).evaluate(el => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, width: innerWidth, scroll: document.documentElement.scrollWidth };
      });
      if (boxes.left < 0 || boxes.right > boxes.width || boxes.scroll > boxes.width) throw Error(`action is clipped: ${JSON.stringify(boxes)}`);
      observations.shots.at(-1).geometry = boxes;
    }
    await context.close();
  }
} catch (error) {
  observations.failure = error.stack;
  throw error;
} finally {
  await writeFile(join(output, `${phase}-kernel-observations.json`), JSON.stringify(observations, null, 2) + '\n');
  await browser?.close();
  await app.close();
  await rm(dir, { recursive: true, force: true });
}
