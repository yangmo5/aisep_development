import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test('delivery review separates history and sends only the current confirmed IDs', { timeout: 30000 }, async t => {
  const { outputFiles } = await build({ stdin: {
    contents: "import { reviewKernelExport } from './shared/studio/kernel-export.js'; window.openDeliveryReview = reviewKernelExport;",
    resolveDir: resolve(import.meta.dirname, '../..'), sourcefile: 'entry.js', loader: 'js',
  }, bundle: true, format: 'iife', write: false });
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-sync'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.setContent('<button id="open">打开</button>');
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(() => {
    window.reviewData = { status: 'review_required', version: 2, hash: 'contract', digest: 'review',
      items: [{ id: 'keep', label: '有效建议', summary: '仍需核对。', applicability: 'unknown' }],
      historicalItems: [{ id: 'old', label: '历史建议', summary: '原权限。', decisionStatus: 'provisional',
        relevance: { status: 'historical_conflict', changedVersion: 2 } }] };
    window.openDeliveryReview({ kernel: { current: { number: 2 }, history: [], session: 'session' }, hash: 'contract',
      tr: (zh) => zh, trigger: document.querySelector('#open'), active: () => true,
      renderUnderstanding: () => document.createElement('div'), requestReview: async () => ({ deliveryReview: window.reviewData }),
      confirm: async value => { window.submitted = value; throw Error('simulated stop'); } });
  });
  const dialog = page.getByTestId('kernel-export-review');
  const consent = dialog.getByTestId('kernel-export-defaults-approval');
  await consent.waitFor();
  assert.equal(await dialog.getByTestId('kernel-export-confirm').isDisabled(), true);
  const history = dialog.getByTestId('kernel-export-historical-suggestions');
  await history.locator('summary').click();
  assert.match(await history.innerText(), /历史建议/u);
  assert.match(await history.innerText(), /自 V2 起采用的规则与此建议不一致/u);
  assert.equal(await history.getByRole('button', { name: '排除此项' }).count(), 0);
  await consent.check();
  await dialog.getByTestId('kernel-export-confirm').click();
  await page.waitForFunction(() => window.submitted);
  const approval = await page.evaluate(() => window.submitted.defaultsApproval);
  assert.deepEqual(approval.reviewedIds, ['keep']);
  assert.equal(approval.reviewDigest, 'review');
});

test('unverified suggestions do not become consent to their full implementation', { timeout: 30000 }, async t => {
  const { outputFiles } = await build({ stdin: {
    contents: "import { reviewKernelExport } from './shared/studio/kernel-export.js'; window.openDeliveryReview = reviewKernelExport;",
    resolveDir: resolve(import.meta.dirname, '../..'), sourcefile: 'entry.js', loader: 'js',
  }, bundle: true, format: 'iife', write: false });
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-sync'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<button id="open">打开</button>');
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(() => {
    const review = { status: 'review_required', version: 1, hash: 'contract', digest: 'review',
      confirmationScope: 'implemented_working_version', items: [
        { id: 'existing', label: '暂定权限', implementationEvidence: 'declared_in_contract', verification: 'unverified' },
        { id: 'unlinked', label: '可选署名', implementationEvidence: 'unlinked', verification: 'unverified' },
        { id: 'unresolved', label: '重要范围待定', reversible: false, verification: 'unverified' },
      ] };
    window.openDeliveryReview({ kernel: { current: { number: 1 }, session: 'session' }, hash: 'contract',
      tr: zh => zh, trigger: document.querySelector('#open'), active: () => true,
      renderUnderstanding: () => document.createElement('div'), requestReview: async () => ({ deliveryReview: review }),
      confirm: async value => { window.submitted = value; throw Error('simulated stop'); } });
  });
  const dialog = page.getByTestId('kernel-export-review');
  const consent = dialog.getByTestId('kernel-export-defaults-approval');
  await consent.waitFor();
  assert.match(await dialog.innerText(), /未单独核验的建议不会因确认而成为你的同意/u);
  assert.match(await dialog.innerText(), /尚无规则绑定/u);
  assert.match(await dialog.innerText(), /关联规则不代表整条建议已实现/u);
  assert.match(await consent.locator('..').innerText(), /当前原型中实际存在/u);
  assert.doesNotMatch(await consent.locator('..').innerText(), /全部保留/u);
  assert.equal(await dialog.getByTestId('kernel-export-confirm').isDisabled(), true);
  await consent.check();
  await dialog.getByTestId('kernel-export-confirm').click();
  await page.waitForFunction(() => window.submitted);
  assert.equal((await page.evaluate(() => window.submitted.defaultsApproval)).confirmationScope, 'implemented_working_version');
});

test('a changed history digest invalidates the consent before submission', { timeout: 30000 }, async t => {
  const { outputFiles } = await build({ stdin: {
    contents: "import { reviewKernelExport } from './shared/studio/kernel-export.js'; window.openDeliveryReview = reviewKernelExport;",
    resolveDir: resolve(import.meta.dirname, '../..'), sourcefile: 'entry.js', loader: 'js',
  }, bundle: true, format: 'iife', write: false });
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-sync'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<button id="open">打开</button>');
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(() => {
    const review = { status: 'review_required', version: 2, hash: 'contract', digest: 'before',
      items: [{ id: 'keep', label: '有效建议' }], historicalItems: [{ id: 'old', label: '历史建议',
        relevance: { status: 'historical_conflict', changedVersion: 2 } }] };
    let calls = 0;
    window.openDeliveryReview({ kernel: { current: { number: 2 }, session: 'session' }, hash: 'contract',
      tr: (zh) => zh, trigger: document.querySelector('#open'), active: () => true,
      renderUnderstanding: () => document.createElement('div'),
      requestReview: async () => ({ deliveryReview: calls++ ? { ...review, digest: 'history-changed' } : review }),
      confirm: async () => { window.submitted = true; } });
  });
  const dialog = page.getByTestId('kernel-export-review');
  await dialog.getByTestId('kernel-export-defaults-approval').check();
  await dialog.getByTestId('kernel-export-confirm').click();
  await dialog.getByText('审阅内容已变化，本次确认已失效。请重新获取并核对。').waitFor();
  assert.equal(await page.evaluate(() => Boolean(window.submitted)), false);
});

test('native login boundary follows the selected delivery method and remains in its result', { timeout: 30000 }, async t => {
  const { outputFiles } = await build({ stdin: {
    contents: "import { reviewKernelExport } from './shared/studio/kernel-export.js'; window.openDeliveryReview = reviewKernelExport;",
    resolveDir: resolve(import.meta.dirname, '../..'), sourcefile: 'entry.js', loader: 'js',
  }, bundle: true, format: 'iife', write: false });
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-sync'] });
  t.after(() => browser.close());

  for (const available of [false, true]) {
    const page = await browser.newPage();
    await page.setContent('<button id="open">打开</button>');
    await page.addScriptTag({ content: outputFiles[0].text });
    await page.evaluate(enabled => {
      const review = { status: 'none', version: 1, hash: 'contract', digest: 'review', items: [] };
      window.openDeliveryReview({ kernel: { current: { number: 1 }, session: 'session' }, hash: 'contract',
        tr: zh => zh, trigger: document.querySelector('#open'), active: () => true,
        harnesses: enabled ? [{ id: 'deepseek-harness', status: 'active' }] : [],
        renderUnderstanding: () => document.createElement('div'),
        requestReview: async () => ({ deliveryReview: review }),
        confirm: async value => { window.submitted = value; return { number: 1,
          deliveryEvidence: { acceptance: { status: 'passed' } } }; } });
    }, available);
    const dialog = page.getByTestId('kernel-export-review');
    const note = dialog.getByTestId('kernel-export-native-auth-note');
    await dialog.getByTestId('kernel-export-confirm').waitFor({ state: 'visible' });
    if (available) {
      assert.equal(await note.isVisible(), false);
      await dialog.locator('details.ke-options > summary').click();
      await dialog.locator('input[value="kernel-native"]').check();
      assert.equal(await note.isVisible(), true);
      await dialog.locator('input[value="deepseek-harness"]').check();
      assert.equal(await note.isVisible(), false);
      await dialog.locator('input[value="kernel-native"]').check();
    }
    assert.equal(await note.isVisible(), true);
    assert.equal(await note.evaluate(node => node.parentElement.matches('dialog')), true);
    assert.match(await note.innerText(), /需账号登录/u);
    assert.match(await note.innerText(), /角色不代表匿名开放/u);
    assert.match(await note.innerText(), /免登录访问.*不能.*验收/u);
    await dialog.getByTestId('kernel-export-confirm').click();
    const resultNote = dialog.getByTestId('kernel-export-native-auth-note');
    await resultNote.waitFor({ state: 'visible' });
    assert.match(await resultNote.innerText(), /免登录访问.*不能.*验收/u);
    assert.match(await dialog.innerText(), /自动检查已通过.*未提供独立验收/u);
    assert.equal((await page.evaluate(() => window.submitted)).harnessId, 'kernel-native');
    await page.close();
  }

  const page = await browser.newPage();
  await page.setContent('<button id="open">打开</button>');
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(() => {
    window.openDeliveryReview({ kernel: { current: { number: 1 }, session: 'session' }, hash: 'contract',
      tr: zh => zh, trigger: document.querySelector('#open'), active: () => true,
      harnesses: [{ id: 'deepseek-harness', status: 'active' }],
      renderUnderstanding: () => document.createElement('div'),
      requestReview: async () => ({ deliveryReview: { status: 'none', version: 1, hash: 'contract', digest: 'review', items: [] } }),
      confirm: async value => { window.submitted = value; return { number: 1, deliveryEvidence: { acceptance: { status: 'passed' } } }; } });
  });
  const dialog = page.getByTestId('kernel-export-review');
  await dialog.getByTestId('kernel-export-confirm').click();
  await dialog.getByText('检查结果').waitFor();
  assert.equal(await dialog.getByTestId('kernel-export-native-auth-note').isVisible(), false);
  assert.equal((await page.evaluate(() => window.submitted)).harnessId, 'deepseek-harness');
});
