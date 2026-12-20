import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire('C:/Users/MoreYoung/Desktop/aisep/consumer-case/');
const { chromium } = require('playwright-core');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FILE = 'file:///C:/Users/MoreYoung/Desktop/aisep/agent-v1/ui/prototype/aisep-p11-lite.html';
const SHOT_DIR = 'C:/Users/MoreYoung/Desktop/aisep/agent-v1/ui/prototype/p11-lite-assets/screenshots/';
const DATA_PATH = path.resolve(import.meta.dirname, '..', 'p11-lite-data.json');
const RESULT_PATH = path.resolve(import.meta.dirname, 'smoke-results.json');

const results = [];
const screenshots = [];
const consoleErrors = [];
const networkRequests = [];

function check(id, name, pass, detail) {
  results.push({ id, name, pass: !!pass, detail: detail == null ? '' : String(detail) });
}
function shotRel(name) {
  screenshots.push('agent-v1/ui/prototype/p11-lite-assets/screenshots/' + name);
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.on('pageerror', (err) => consoleErrors.push('pageerror: ' + err.message));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push('console: ' + msg.text()); });
page.on('request', (req) => networkRequests.push(req.url()));

const wait = (ms) => page.waitForTimeout(ms == null ? 200 : ms);
async function fresh(url) {
  await page.goto('about:blank');
  await page.goto(url || FILE, { waitUntil: 'load' });
  await wait(320);
}
async function shot(name) { await page.screenshot({ path: SHOT_DIR + name }); shotRel(name); }
async function txt(sel) { return page.locator(sel).first().innerText().catch(() => ''); }
async function count(sel) { return page.locator(sel).count(); }
async function selectCase(id) { await page.evaluate((cid) => window.__P11__.selectCase(cid), id); await wait(220); }

/* ============================ 0. load + constants ============================ */
await fresh();
const boot = await page.evaluate(() => {
  const st = window.__P11__.getState();
  return {
    hash: location.hash,
    trigger: (document.querySelector('#caseTriggerId') || {}).textContent,
    caseCount: st.caseCount,
    constants: st.constants,
    verified: window.__P11__.data.cases.map((c) => c.verification.verified),
    splits: window.__P11__.data.cases.map((c) => c.split),
    schema: window.__P11__.data.schema
  };
});
check('LOAD-01', '页面加载、内联数据与 6 case 可用', boot.caseCount === 6 && boot.trigger === 'PUB-D-ACL-01' && boot.hash.indexOf('case=PUB-D-ACL-01') >= 0, JSON.stringify({ hash: boot.hash, trigger: boot.trigger }));
check('LOAD-02', '四联常量为页面常量（0.895071 / 0.40625 / NOT EXECUTED / 0）', boot.constants.compat.value === 0.895071 && boot.constants.exactM8.value === 0.40625 && boot.constants.v4.status === 'NOT EXECUTED' && boot.constants.verified.count === 0, JSON.stringify(boot.constants));
check('LOAD-03', '6 case 的 verified 均为 false', boot.verified.length === 6 && boot.verified.every((v) => v === false), JSON.stringify(boot.verified));
check('LOAD-04', '数据仅含 public / dev case', boot.splits.every((s) => s === 'public' || s === 'dev') && boot.schema === 'aisep-p11-lite-data/1', JSON.stringify(boot.splits));

/* ============================ AC-01 first-screen disclosure ============================ */
const hs = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('.hs-unit')).map((el) => {
    const v = el.querySelector('.hs-value');
    const r = el.getBoundingClientRect();
    return { text: (v && v.textContent || '').trim(), top: r.top, bottom: r.bottom, left: r.left, right: r.right, visible: !!(r.width && r.height) };
  });
});
const wantHs = ['compat 0.895', 'exact M8 0.406', 'V4 NOT EXECUTED', 'verified = 0'];
wantHs.forEach((want, i) => {
  const got = hs[i] || {};
  check('AC-01-' + (i + 1), '首屏四联常显：' + want, got.text === want && got.visible && got.top >= 0 && got.bottom <= 900 && got.left >= 0 && got.right <= 1440, JSON.stringify(got));
});

/* ============================ AC-02 exact values in tooltips, no concatenation ============================ */
await page.click('[data-tip="heldout.compat"]');
await wait(180);
let tipText = await txt('#tipPopover');
check('AC-02-01', 'compat ⓘ 含全文精度 0.895071 与来源', tipText.indexOf('0.895071') >= 0 && /p10-heldout\/report\.md/.test(tipText), tipText.slice(0, 160));
await page.keyboard.press('Escape');
await wait(120);
await page.click('[data-tip="heldout.m8"]');
await wait(180);
tipText = await txt('#tipPopover');
check('AC-02-02', 'exact M8 ⓘ 含 0.40625、13/32、different 19', tipText.indexOf('0.40625') >= 0 && /13/.test(tipText) && /different 19/.test(tipText), tipText.slice(0, 180));
await page.keyboard.press('Escape');
const bodyText = await page.evaluate(() => document.body.innerText);
check('AC-02-03', '禁止 compat/M8 拼接（"M8 0.895" / "compat 0.406"）', bodyText.indexOf('M8 0.895') < 0 && bodyText.indexOf('compat 0.406') < 0, 'body length ' + bodyText.length);

/* ============================ AC-03 no fake verified ============================ */
const verifiedScan = await page.evaluate(() => {
  const text = document.body.innerText;
  const badAttrs = document.querySelectorAll('[data-verified="true"]').length;
  const verifiedChips = Array.from(document.querySelectorAll('.chip')).filter((el) => /verified/i.test(el.textContent || ''));
  return {
    badAttrs,
    verifiedChipTexts: verifiedChips.map((el) => el.textContent.trim()),
    textHasV4Pass: /V4\s*PASS/i.test(text),
    textHasVerifiedTrue: /verified\s*=\s*(1|true)/i.test(text),
    textHasVerifiedZero: /verified\s*=\s*0/.test(text)
  };
});
check('AC-03-01', 'DOM 无 data-verified="true"', verifiedScan.badAttrs === 0, String(verifiedScan.badAttrs));
check('AC-03-02', '无 "V4 PASS" / "verified=1/true" 文案', !verifiedScan.textHasV4Pass && !verifiedScan.textHasVerifiedTrue, JSON.stringify(verifiedScan));
check('AC-03-03', 'verified = 0 常显且无 verified 通过徽章', verifiedScan.textHasVerifiedZero && verifiedScan.verifiedChipTexts.every((t) => /0/.test(t)), JSON.stringify(verifiedScan.verifiedChipTexts));

/* ============================ AC-18 wording / AC-13 no CTA ============================ */
const requiredWords = ['近似', '非执行', '非语义等价', 'exploratory', '最多 validated'];
requiredWords.forEach((w, i) => check('AC-18-0' + (i + 1), '诚实口径必需词：' + w, bodyText.indexOf(w) >= 0, ''));
const forbiddenWords = ['Odoo 官方 DSL', '整体 PASS', '能力通过'];
forbiddenWords.forEach((w, i) => check('AC-18-F' + (i + 1), '禁用词不出现：' + w, bodyText.indexOf(w) < 0, ''));
const buttons = await page.evaluate(() => Array.from(document.querySelectorAll('button')).map((b) => (b.textContent || '').trim()).filter(Boolean));
const cta = buttons.filter((t) => /(运行|安装|验证|发布|采用)/.test(t));
check('AC-13-01', '无运行/安装/验证类主动作按钮', cta.length === 0, JSON.stringify(cta));

/* ============================ AC-19 caveats visible ============================ */
await selectCase('PUB-D-ACL-01');
await page.locator('#b-dim-presentation .dim-row-main').click();
await wait(150);
let presentationDetail = await txt('#b-dim-presentation');
check('AC-19-01', 'presentation atoms>0 & mean=0 显示“计分口径注意，0 不代表未绑定”', /计分口径注意/.test(presentationDetail) && /0 不代表未绑定/.test(presentationDetail), presentationDetail.slice(0, 240));
await page.locator('#b-dim-configInvariants .dim-row-main').click();
await wait(150);
const configDetail = await txt('#b-dim-configInvariants');
check('AC-19-02', 'configInvariants 标注固定 partial 0.65', /固定 partial/.test(configDetail), configDetail.slice(0, 200));
const m8Text = await txt('#panelC');
check('AC-19-03', 'public case exact M8 显示 N/A（单说法）', /N\/A（单说法/.test(m8Text), '');

/* ============================ AC-04 case switching (all 6) ============================ */
const cases = await page.evaluate(() => window.__P11__.data.cases.map((c) => ({ id: c.id, split: c.split, compat: c.compat.value, area: c.area })));
for (let i = 0; i < cases.length; i++) {
  const c = cases[i];
  await selectCase(c.id);
  const snap = await page.evaluate(() => ({
    trigger: (document.querySelector('#caseTriggerId') || {}).textContent,
    hash: location.hash,
    aId: (document.querySelector('.case-head .ch-id') || {}).textContent,
    aText: document.querySelector('#panelA').innerText,
    bText: document.querySelector('#panelB').innerText,
    cText: document.querySelector('#panelC').innerText,
    bScore: (document.querySelector('.score-num') || {}).textContent,
    cCount: (document.querySelector('#cCount') || {}).textContent
  }));
  const expectedScore = c.compat.toFixed(3);
  check('AC-04-' + (i + 1), 'case 切换：' + c.id, snap.trigger === c.id && snap.hash.indexOf('case=' + c.id) >= 0 && snap.aId === c.id && snap.bScore === expectedScore && /NOT EXECUTED/.test(snap.cText) && /verified\s*=\s*0/.test(snap.cText), JSON.stringify({ trigger: snap.trigger, hash: snap.hash, bScore: snap.bScore }));
}

/* switch via picker + keyboard */
await fresh();
await page.click('#caseTrigger');
await wait(200);
await page.fill('#cpSearch', 'survey');
await wait(200);
await page.keyboard.press('Enter');
await wait(250);
let afterPicker = await page.evaluate(() => ({ id: (document.querySelector('#caseTriggerId') || {}).textContent, hash: location.hash, expanded: document.querySelector('#caseTrigger').getAttribute('aria-expanded') }));
check('AC-04-07', '选择器搜索 + Enter 可切换 case 并更新 hash', afterPicker.id === 'PUB-D-SUR-01' && afterPicker.hash.indexOf('PUB-D-SUR-01') >= 0 && afterPicker.expanded === 'false', JSON.stringify(afterPicker));

/* M1 regression (task-95): real mouse click on every picker option */
const allCaseIds = await page.evaluate(() => window.__P11__.data.cases.map((c) => c.id));
let mouseFails = [];
for (const cid of allCaseIds) {
  await fresh();
  await page.click('#caseTrigger');
  await wait(180);
  await page.fill('#cpSearch', cid);
  await wait(220);
  const pos = await page.evaluate((want) => {
    const el = Array.from(document.querySelectorAll('#cpList [role="option"]')).find((o) => o.getAttribute('data-case-id') === want);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) };
  }, cid);
  if (pos) await page.mouse.click(pos.x, pos.y);
  await wait(280);
  const st = await page.evaluate(() => ({
    id: (document.querySelector('#caseTriggerId') || {}).textContent,
    hash: location.hash,
    open: !document.querySelector('#casePopover').hidden,
    expanded: document.querySelector('#caseTrigger').getAttribute('aria-expanded'),
    announcer: (document.querySelector('#announcer') || {}).textContent
  }));
  const ok = pos && st.id === cid && !st.open && st.expanded === 'false' && st.hash.indexOf('case=' + cid) >= 0 && st.announcer.indexOf('已切换到 ' + cid) >= 0;
  if (!ok) mouseFails.push({ id: cid, pos, st });
  check('M1-MOUSE-' + cid, 'M1 真实鼠标点击选择器选项可切换：' + cid, ok, JSON.stringify({ pos: pos && { w: pos.w, h: pos.h }, st }));
}
await fresh();
await page.click('#caseTrigger');
await wait(250);
const stkPos = await page.evaluate(() => {
  const el = Array.from(document.querySelectorAll('#cpList [role="option"]')).find((o) => o.getAttribute('data-case-id') === 'PUB-T-STK-05');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
if (stkPos) await page.mouse.click(stkPos.x, stkPos.y);
await wait(320);
const mouseShot = await page.evaluate(() => ({ id: (document.querySelector('#caseTriggerId') || {}).textContent, open: !document.querySelector('#casePopover').hidden }));
check('M1-SHOT', 'M1 鼠标选择后截图态正确（STK-05、选择器关闭）', mouseShot.id === 'PUB-T-STK-05' && mouseShot.open === false, JSON.stringify(mouseShot));
await shot('p11-1440-picker-mouse.png');
await page.click('#caseTrigger');
await wait(220);
await page.mouse.click(900, 620);
await wait(250);
const outsideClose = await page.evaluate(() => ({ open: !document.querySelector('#casePopover').hidden, id: (document.querySelector('#caseTriggerId') || {}).textContent }));
check('M1-OUTSIDE', 'M1 点击选择器外部可关闭', !outsideClose.open, JSON.stringify(outsideClose));

/* M3 regression: per-case gap badge equals data gaps minus fixed evidence gap */
await fresh();
const gapExpect = await page.evaluate(() => window.__P11__.data.cases.map((c) => ({
  id: c.id,
  expected: c.gaps.filter((g) => g.kind !== 'verification.not-executed').length
})));
for (const g of gapExpect) {
  await page.evaluate((cid) => window.__P11__.selectCase(cid), g.id);
  await wait(200);
  const badge = (await txt('#bHeadMeta .gap-toggle .badge')).trim();
  check('M3-GAP-' + g.id, 'M3 缺口徽标与数据一致：' + g.id, badge === String(g.expected), 'badge=' + badge + ' expected=' + g.expected);
}

/* keyboard [ ] within split + history */
await selectCase('PUB-D-ACL-01');
await page.keyboard.press(']');
await wait(220);
const afterNext = async () => page.evaluate(() => (document.querySelector('#caseTriggerId') || {}).textContent);
check('AC-04-08', '快捷键 ] 切到当前 split 下一个 case', (await afterNext()) === 'PUB-T-STK-05', await afterNext());
await page.keyboard.press('[');
await wait(220);
check('AC-04-09', '快捷键 [ 切回上一个 case', (await afterNext()) === 'PUB-D-ACL-01', await afterNext());
await page.goBack();
await wait(280);
check('AC-04-10', '浏览器后退恢复 case', (await afterNext()) === 'PUB-T-STK-05', (await afterNext()) + ' · hash=' + await page.evaluate(() => location.hash));
await page.goForward();
await wait(280);
check('AC-04-11', '浏览器前进恢复 case', (await afterNext()) === 'PUB-D-ACL-01', (await afterNext()));

/* dev variants */
await selectCase('DEV-SAL-SHORT-01');
const variants = await page.evaluate(() => Array.from(document.querySelectorAll('.variant-tab')).map((b) => ({ text: b.textContent.trim(), selected: b.getAttribute('aria-selected'), disabled: b.disabled })));
check('AC-04-12', 'dev 三说法 tab：formal 选中，另两个未装载且 disabled', variants.length === 3 && variants[0].selected === 'true' && !variants[0].disabled && variants[1].disabled && variants[2].disabled, JSON.stringify(variants));
await selectCase('PUB-D-ACL-01');
const publicVariants = await page.evaluate(() => Array.from(document.querySelectorAll('.variant-tab')).map((b) => ({ text: b.textContent.trim(), disabled: b.disabled })));
check('AC-04-13', 'public 单说法只读标签', publicVariants.length === 1 && publicVariants[0].text === '单说法' && publicVariants[0].disabled === false, JSON.stringify(publicVariants));

/* ============================ AC-05 boundaries ============================ */
await fresh(FILE + '#case=NO-SUCH-CASE-99');
const unknownState = await page.evaluate(() => ({
  title: (document.querySelector('.state-title') || {}).textContent,
  hash: location.hash,
  firstCase: (document.querySelector('#caseTriggerId') || {}).textContent,
  strip: (document.querySelector('#honestyStrip') || {}).innerText
}));
check('AC-05-01', 'E-05 未知 case 显式错误且不自动选择', /case 不存在/.test(unknownState.title || '') && unknownState.firstCase === '未选择 case' && unknownState.hash.indexOf('NO-SUCH-CASE-99') >= 0, JSON.stringify(unknownState).slice(0, 200));
await shot('p11-ux-error-unknown.png');

await fresh(FILE + '#case=P4H-SECRET-01');
const sealedState = await page.evaluate(() => ({
  title: (document.querySelector('.state-title') || {}).textContent,
  body: document.body.innerText,
  hash: location.hash,
  options: document.querySelectorAll('#cpList [role="option"]').length
}));
check('AC-05-02', 'E-11 封存深链阻断且不回显内容/数量', /封存 held-out 不在工作台开放/.test(sealedState.title || '') && sealedState.body.indexOf('P4H-SECRET') < 0 && /仅聚合披露/.test(sealedState.body), sealedState.body.slice(0, 160));
check('AC-05-03', '封存态不枚举 held-out case', selectedHeldoutCount(sealedState.body) === 0 && sealedState.options === 0, 'options=' + sealedState.options);
function selectedHeldoutCount(text) {
  return (text.match(/P4H-|P9H-|HOLD-[A-Z0-9]+-[0-9]+/g) || []).length;
}
await shot('p11-ux-error-sealed.png');

await fresh();
await page.click('#caseTrigger');
await wait(150);
await page.fill('#cpSearch', 'zzzzz');
await wait(180);
const emptySearch = await page.evaluate(() => ({
  text: (document.querySelector('#cpList') || {}).innerText,
  sub: (document.querySelector('#cpSub') || {}).textContent
}));
check('AC-05-04', 'E-10 搜索无结果显式空态（不静默回退）', /没有匹配的 case/.test(emptySearch.text || '') && /0 个匹配/.test(emptySearch.sub || ''), JSON.stringify(emptySearch).slice(0, 200));
await page.fill('#cpSearch', '');
await wait(150);
await page.click('#cpTabs [data-split-tab="dev"]');
await wait(200);
const devOptions = await page.evaluate(() => ({ count: document.querySelectorAll('#cpList [role="option"]').length, heldDisabled: document.querySelector('#cpTabs [data-split-tab="heldout"]').disabled }));
check('AC-05-05', 'dev split tab 装载 2 case；held-out tab disabled', devOptions.count === 2 && devOptions.heldDisabled === true, JSON.stringify(devOptions));
await page.keyboard.press('Escape');
await wait(120);

/* ============================ AC-06 / AC-07 gap-only ============================ */
await fresh();
await selectCase('PUB-D-ACL-01');
const beforeGap = { rows: await count('.dim-row'), fixed: await count('#c-fixed .fixed-card') };
await page.click('#bHeadMeta .gap-toggle');
await wait(250);
const gapState = await page.evaluate(() => ({
  pressed: document.querySelector('#bHeadMeta .gap-toggle').getAttribute('aria-pressed'),
  rows: document.querySelectorAll('.dim-row').length,
  foldExact: !!document.querySelector('.fold-exact'),
  fixed: document.querySelectorAll('#c-fixed .fixed-card').length,
  stripVisible: !!(document.querySelector('#honestyStrip') && document.querySelector('#honestyStrip').getBoundingClientRect().height),
  aId: (document.querySelector('.case-head .ch-id') || {}).textContent,
  cText: document.querySelector('#panelC').innerText,
  bText: document.querySelector('#panelB').innerText,
  badge: (document.querySelector('#bHeadMeta .gap-toggle .badge') || {}).textContent,
  hash: location.hash
}));
const expectedCaseGaps = await page.evaluate(() => {
  const c = window.__P11__.data.cases.find((x) => x.id === 'PUB-D-ACL-01');
  return c.gaps.filter((g) => g.kind !== 'verification.not-executed').length;
});
check('AC-06-01', 'gap-only 开启后 B 维度行减少且全 exact 折叠', gapState.pressed === 'true' && gapState.rows < beforeGap.rows && gapState.rows > 0 && gapState.foldExact === true, JSON.stringify({ before: beforeGap.rows, after: gapState.rows, foldExact: gapState.foldExact }));
check('AC-06-02', 'gap-only 不隐藏四联与 G1–G5', gapState.stripVisible && gapState.fixed === 5, JSON.stringify({ stripVisible: gapState.stripVisible, fixed: gapState.fixed }));
check('AC-06-03', 'gap-only 保持 NOT EXECUTED 文案与 A 块不变', /NOT EXECUTED/.test(gapState.cText) && gapState.aId === 'PUB-D-ACL-01', '');
check('AC-06-04', '缺口计数与数据一致（不含固定证据缺口）', String(gapState.badge) === String(expectedCaseGaps), 'badge=' + gapState.badge + ' expected=' + expectedCaseGaps);
await shot('p11-1440-gaponly.png');
await page.evaluate(() => { const p = document.querySelector('#panelB'); p.scrollTop = p.scrollHeight * 0.5; });
await wait(150);
await shot('p11-1440-gaponly-b.png');

/* gap-only persists across case switch */
await selectCase('PUB-T-STK-05');
const gapSwitch = await page.evaluate(() => ({ pressed: document.querySelector('#bHeadMeta .gap-toggle').getAttribute('aria-pressed'), hash: location.hash }));
check('AC-07-01', 'gap-only 跨 case 切换保持并写入 URL', gapSwitch.pressed === 'true' && gapSwitch.hash.indexOf('gap=1') >= 0, JSON.stringify(gapSwitch));
await page.reload({ waitUntil: 'load' });
await wait(400);
const gapReload = await page.evaluate(() => ({ pressed: document.querySelector('#bHeadMeta .gap-toggle').getAttribute('aria-pressed'), id: (document.querySelector('#caseTriggerId') || {}).textContent }));
check('AC-07-02', '刷新后 gap-only 与 case 保持', gapReload.pressed === 'true' && gapReload.id === 'PUB-T-STK-05', JSON.stringify(gapReload));
await page.click('#bHeadMeta .gap-toggle');
await wait(200);
const gapOff = await page.evaluate(() => document.querySelector('#bHeadMeta .gap-toggle').getAttribute('aria-pressed'));
check('AC-07-03', 'toggle 可关闭 gap-only', gapOff === 'false', String(gapOff));
await page.click('#bHeadMeta .gap-toggle');
await wait(150);
await page.locator('#bHeadMeta .gap-toggle').focus();
await page.keyboard.press('Escape');
await wait(180);
const gapEsc = await page.evaluate(() => document.querySelector('#bHeadMeta .gap-toggle').getAttribute('aria-pressed'));
check('AC-07-04', 'Esc（焦点在筛选区）可恢复全量视图', gapEsc === 'false', String(gapEsc));

/* ============================ fixtures: empty / error states ============================ */
async function loadFixture(name, hash) {
  await page.goto(FILE + '?fixture=' + name + (hash || ''), { waitUntil: 'load' });
  await wait(380);
}
await loadFixture('no-data');
let fx = await page.evaluate(() => ({ banner: (document.querySelector('#globalBanner') || {}).innerText, strip: (document.querySelector('#honestyStrip') || {}).innerText, panels: document.querySelector('#panelA').innerText, fixed: document.querySelectorAll('#c-fixed .fixed-card').length }));
check('AC-09-01', 'E-02 数据失败：error banner + 四联仍显示 + 无数字', /数据快照未加载/.test(fx.banner || '') && fx.strip.indexOf('compat 0.895') >= 0 && fx.fixed === 5, JSON.stringify({ banner: (fx.banner || '').slice(0, 80), fixed: fx.fixed }));
await shot('p11-ux-error-nodata.png');

await loadFixture('schema');
fx = await page.evaluate(() => ({ banner: (document.querySelector('#globalBanner') || {}).innerText, panelB: document.querySelector('#panelB').innerText, strip: (document.querySelector('#honestyStrip') || {}).innerText, scoreNum: (document.querySelector('.score-num') || {}).textContent }));
check('AC-09-02', 'E-03 schema 不匹配：阻断且四联仍在', /schema 不匹配/.test(fx.banner || '') && /分数与绑定已阻断/.test(fx.panelB || '') && fx.strip.indexOf('V4 NOT EXECUTED') >= 0, JSON.stringify({ banner: (fx.banner || '').slice(0, 100), b: (fx.panelB || '').slice(0, 100) }));
await shot('p11-ux-error-schema.png');

await loadFixture('freeze');
fx = await page.evaluate(() => ({ banner: (document.querySelector('#globalBanner') || {}).innerText, panels: document.querySelector('#panelB').innerText }));
check('AC-09-03', 'E-04 冻结校验失败 fail-closed', /冻结校验失败/.test(fx.banner || '') && /阻断/.test(fx.panels || ''), (fx.banner || '').slice(0, 100));

await loadFixture('snapshot-expired');
fx = await page.evaluate(() => ({ banner: (document.querySelector('#globalBanner') || {}).innerText, hasCase: !!document.querySelector('.case-head') }));
check('AC-08-01', 'E-14 快照时间不可信仍只读展示 + warning', /快照时间不可信/.test(fx.banner || '') && fx.hasCase === true, (fx.banner || '').slice(0, 100));

await loadFixture('no-compat');
fx = await page.evaluate(() => ({ score: (document.querySelector('.score-num') || {}).textContent, b: document.querySelector('#panelB').innerText, strip: (document.querySelector('#honestyStrip') || {}).innerText }));
check('AC-08-02', 'E-06 无 compat 快照：不显示 0 / split 均值', fx.score === '—' && /无 compat 快照/.test(fx.b || '') && /不显示 0/.test(fx.b || '') && fx.strip.indexOf('compat 0.895') >= 0, JSON.stringify(fx).slice(0, 200));

await loadFixture('required-missing');
fx = await page.evaluate(() => ({ row: document.querySelector('#b-dim-entityModel').innerText, b: document.querySelector('#panelB').innerText }));
check('AC-08-03', 'E-09 required 缺失显示 required 缺失 = 0', /required 缺失 = 0/.test(fx.row || ''), (fx.row || '').slice(0, 160));

await page.goto(FILE + '?fixture=no-gaps#case=PUB-D-ACL-01&gap=1', { waitUntil: 'load' });
await wait(400);
fx = await page.evaluate(() => ({ c: document.querySelector('#panelC').innerText, badge: (document.querySelector('#bHeadMeta .gap-toggle .badge') || {}).textContent, fixed: document.querySelectorAll('#c-fixed .fixed-card').length }));
check('AC-08-04', 'E-16 0 缺口空态 + 固定披露仍在', /无 binding \/ contract \/ compat 缺口/.test(fx.c || '') && String(fx.badge) === '0' && fx.fixed === 5, JSON.stringify({ badge: fx.badge, fixed: fx.fixed }));
await shot('p11-ux-empty-gap.png');

/* E-07 not-applicable / 未绑定态 */
await fresh();
await selectCase('PUB-D-SUR-01');
const noBinding = await page.evaluate(() => ({ b: document.querySelector('#panelB').innerText, c: document.querySelector('#panelC').innerText }));
check('AC-08-05', 'E-07 未绑定 / not-applicable 不显示 exact 绿', /not-applicable/.test(noBinding.b || '') && /不伪造/.test(noBinding.b || ''), '');
check('AC-08-06', 'E-13 单说法 M8 显示 N/A 而非 0', /N\/A（单说法/.test(noBinding.c || ''), '');

/* ============================ AC-10 held-out protection ============================ */
const dataFile = JSON.parse(await readFile(DATA_PATH, 'utf8'));
const caseIds = dataFile.cases.map((c) => c.id);
check('AC-10-01', '数据快照只含 public/dev 6 case，无 held-out case 对象', caseIds.length === 6 && dataFile.cases.every((c) => c.split === 'public' || c.split === 'dev'), JSON.stringify(caseIds));
check('AC-10-02', '数据 boundaries 未读 held-out', dataFile.boundaries.heldoutRead === false && Array.isArray(dataFile.boundaries.notIncluded) && dataFile.boundaries.notIncluded.length >= 5, JSON.stringify({ read: dataFile.boundaries.heldoutRead, notIncluded: dataFile.boundaries.notIncluded.length }));
await fresh();
await page.click('#caseTrigger');
await wait(200);
const protection = await page.evaluate(() => {
  const pop = document.querySelector('#casePopover');
  const text = pop ? pop.innerText : '';
  return {
    hasHeldoutCaseId: /P4H-|P9H-|HOLD-/.test(text),
    options: document.querySelectorAll('#cpList [role="option"]').length,
    heldTabDisabled: document.querySelector('#cpTabs [data-split-tab="heldout"]').disabled,
    textHasLockedNote: /封存 held-out 仅聚合披露/.test(text)
  };
});
check('AC-10-03', '选择器不列 held-out case，held-out tab disabled', !protection.hasHeldoutCaseId && protection.options === 4 && protection.heldTabDisabled && protection.textHasLockedNote, JSON.stringify(protection));
await page.keyboard.press('Escape');

/* ============================ AC-14 sources / evidence traceability ============================ */
await fresh();
await page.click('[data-tip="case.compat"]');
await wait(160);
const compatTip = await txt('#tipPopover');
check('AC-14-01', '本 case compat ⓘ 可打开且含来源', compatTip.indexOf('p10-compat/out/compat.json') >= 0 && /0\.837/.test(compatTip), compatTip.slice(0, 150));
await page.keyboard.press('Escape');
await page.click('#sourcesBtn');
await wait(250);
const sources = await page.evaluate(() => ({ visible: !document.querySelector('#sourcesSheet').hidden, text: document.querySelector('#sourcesSheet').innerText, frozen: document.querySelectorAll('#sourcesBody .chip').length }));
check('AC-14-02', '来源面板可打开并含报告路径与冻结校验', sources.visible && /p10-heldout\/report\.md/.test(sources.text) && /p9-heldout\/m8-result\.json/.test(sources.text) && /冻结先于评估/.test(sources.text), sources.text.slice(0, 200));
check('AC-14-03', '来源面板不枚举 sealed / held-out 工件路径', !/heldout-sealed|p4-heldout-sealed\.json|p10-heldout\/out\//.test(sources.text), '');
await shot('p11-1440-sources.png');
await page.keyboard.press('Escape');
const manifestInB = await txt('#panelB');
check('AC-14-04', 'B 块显示 manifest / Odoo 版本 / db', /manifest/.test(manifestInB) && /20\.0\.1\.3/.test(manifestInB) && /\baisep\b/.test(manifestInB), '');
const evidenceInC = await page.evaluate(() => document.querySelector('#panelC').innerText + document.querySelector('#panelC').innerHTML);
check('AC-14-05', 'C 证据链含冻结 sha / M8 度量 / 聚合硬门', /75806ee2/.test(evidenceInC) && /183 refs/.test(evidenceInC) && /frozenAt/.test(evidenceInC), '');

/* tip screenshot */
await page.evaluate(() => window.scrollTo(0, 0));
await page.click('[data-tip="heldout.m8"]');
await wait(180);
await shot('p11-1440-tip.png');
await page.keyboard.press('Escape');

/* ============================ AC-20 historical V4 reference ============================ */
await fresh();
await selectCase('PUB-D-ACL-01');
const v4Hist = await page.evaluate(() => {
  const c = document.querySelector('#panelC');
  return { text: c.innerText, hasFold: /历史 V4 参考（不适用本 draft/.test(c.innerText) };
});
check('AC-20-01', 'PUB-D-ACL-01 历史 V4 仅进入“不适用本 draft”折叠区', v4Hist.hasFold && /applicableToThisDraft=false/.test(v4Hist.text), '');
await page.evaluate(() => {
  const summaries = Array.from(document.querySelectorAll('#panelC summary'));
  const target = summaries.find((s) => /历史 V4 参考/.test(s.textContent || ''));
  if (target) target.click();
});
await wait(200);
const v4Open = await page.evaluate(() => document.querySelector('#panelC').innerHTML);
check('AC-20-02', '历史 366/366 明确标注不可升级 verified，无 "V4 PASS"', /366/.test(v4Open) && /不得/.test(v4Open) && !/V4\s*PASS/.test(v4Open), '');
await selectCase('PUB-T-STK-05');
const noV4Text = await txt('#panelC');
check('AC-20-03', '无历史 V4 的 case 不虚构参考', noV4Text.indexOf('无历史 V4 参考') >= 0, '');

/* ============================ AC-12 DSH visual tokens ============================ */
await fresh();
const tokens = await page.evaluate(() => {
  const bodyStyle = getComputedStyle(document.body);
  const badWeights = [];
  const radii = new Set();
  document.querySelectorAll('body *').forEach((el) => {
    const st = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (st.display === 'none' || !rect.width || !rect.height) return;
    if (Number(st.fontWeight) > 500) badWeights.push(el.tagName + '.' + (el.className || '').toString().slice(0, 24));
    const area = rect.width * rect.height;
    if (area >= 400 && st.borderRadius && st.borderRadius !== '0px') radii.add(st.borderRadius);
  });
  const cssText = Array.from(document.styleSheets).map((s) => { try { return Array.from(s.cssRules).map((r) => r.cssText).join('\n'); } catch (e) { return ''; } }).join('\n');
  const panelC = getComputedStyle(document.querySelector('.panel-c'));
  return {
    bodyFont: bodyStyle.fontSize,
    bodyLine: bodyStyle.lineHeight,
    badWeights: badWeights.slice(0, 10),
    radii: Array.from(radii),
    hairline: panelC.borderLeftWidth,
    hairVar: getComputedStyle(document.documentElement).getPropertyValue('--hair').trim(),
    hairRules: (cssText.match(/border[^;{]*:\s*(?:var\(--hair\)|\.5px|0\.5px)/g) || []).length,
    hasGradient: /gradient/i.test(cssText)
  };
});
check('AC-12-01', 'body 14px、无 >500 字重', tokens.bodyFont === '14px' && tokens.badWeights.length === 0, JSON.stringify({ font: tokens.bodyFont, badWeights: tokens.badWeights }));
const allowedCorner = new Set(['0px', '4px', '8px', '12px', '20px', '28px']);
const badRadii = tokens.radii.filter((r) => r.split(' ').some((corner) => !allowedCorner.has(corner)));
check('AC-12-02', '圆角收敛在 8/12/20/28（细节 0/4），无随机半径', badRadii.length === 0, JSON.stringify(tokens.radii));
const hairPx = Number.parseFloat(tokens.hairVar);
check('AC-12-03', '0.5px 发丝线、无渐变', hairPx === 0.5 && tokens.hairRules > 0 && tokens.hasGradient === false, JSON.stringify({ hairVar: tokens.hairVar, hairRules: tokens.hairRules, computedBorder: tokens.hairline, gradient: tokens.hasGradient }));

/* ============================ AC-16 data consistency ============================ */
const weights = dataFile.metricDefinitions.compat.dimensionWeights;
const weightSum = Object.values(weights).reduce((a, b) => a + b, 0);
check('AC-16-01', '九维权重总和 = 1', Math.abs(weightSum - 1) < 1e-9, String(weightSum));
let maxDelta = 0;
dataFile.cases.forEach((c) => {
  const dims = c.compat.dimensions;
  let sum = 0;
  let wsum = 0;
  Object.keys(dims).forEach((k) => { sum += (weights[k] || 0) * dims[k].mean; wsum += weights[k] || 0; });
  maxDelta = Math.max(maxDelta, Math.abs(sum / (wsum || 1) - c.compat.value));
});
check('AC-16-02', '6 case compat 与冻结维度分复算一致（1e-6）', maxDelta < 1e-6, 'maxDelta=' + maxDelta);
check('AC-16-03', 'verification 五态与 verified=false 一致', dataFile.cases.every((c) => c.verification.verified === false && c.verification.levels.V3 === 'NOT EXECUTED' && c.verification.levels.V4 === 'NOT EXECUTED'), '');

/* ============================ AC-17 no network + performance ============================ */
const httpRequests = networkRequests.filter((u) => /^https?:/i.test(u));
check('AC-17-01', '无网络请求（仅 file:// 文档）', httpRequests.length === 0, JSON.stringify(httpRequests.slice(0, 5)));
const perf = await page.evaluate(async () => {
  const t0 = performance.now();
  window.__P11__.selectCase('PUB-T-STK-05');
  const switchMs = performance.now() - t0;
  const perfNav = performance.getEntriesByType('navigation')[0];
  return { switchMs, loadEnd: perfNav ? perfNav.domContentLoadedEventEnd : null };
});
check('AC-17-02', 'case 切换 <100ms（同步渲染）', perf.switchMs < 100, 'switch=' + perf.switchMs.toFixed(2) + 'ms');

/* ============================ AC-11 responsive ============================ */
const viewports = [[1440, 900, 'p11-1440-default.png'], [1280, 800, 'p11-1280.png'], [1024, 768, 'p11-1024.png'], [768, 900, 'p11-768.png'], [390, 844, 'p11-390-b.png']];
for (const [w, h, name] of viewports) {
  await page.setViewportSize({ width: w, height: h });
  await fresh(FILE + '#case=PUB-D-ACL-01');
  const m = await page.evaluate(() => {
    const units = Array.from(document.querySelectorAll('.hs-unit')).map((el) => (el.querySelector('.hs-value') || {}).textContent);
    const strip = document.querySelector('#honestyStrip');
    const sr = strip.getBoundingClientRect();
    const vw = innerWidth;
    const activePanels = Array.from(document.querySelectorAll('.panel')).filter((el) => getComputedStyle(el).display !== 'none').length;
    return {
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      units,
      stripInViewport: sr.left >= 0 && sr.right <= vw + 0.5,
      activePanels,
      mobileTabs: getComputedStyle(document.querySelector('#mobileTabs')).display,
      drawerBtn: getComputedStyle(document.querySelector('#drawerBtn')).display
    };
  });
  const want = ['compat 0.895', 'exact M8 0.406', 'V4 NOT EXECUTED', 'verified = 0'];
  check('AC-11-' + w, w + 'px 无横向滚动、四联完整', m.scrollWidth <= w && m.bodyScrollWidth <= w && JSON.stringify(m.units) === JSON.stringify(want) && m.stripInViewport, JSON.stringify({ sw: m.scrollWidth, units: m.units.slice(0, 4), strip: m.stripInViewport }));
  await shot(name);
}
/* tablet drawer */
await page.setViewportSize({ width: 900, height: 800 });
await fresh(FILE + '#case=PUB-D-ACL-01');
const drawerBefore = await page.evaluate(() => ({ display: getComputedStyle(document.querySelector('#drawerBtn')).display, open: document.body.classList.contains('drawer-open') }));
await page.click('#drawerBtn');
await wait(300);
const drawerOpen = await page.evaluate(() => {
  const a = document.querySelector('#block-a');
  const r = a.getBoundingClientRect();
  return { open: document.body.classList.contains('drawer-open'), left: r.left, width: r.width, expanded: document.querySelector('#drawerBtn').getAttribute('aria-expanded') };
});
check('AC-11-DRAWER', '768–1023 需求抽屉可打开', drawerBefore.display !== 'none' && drawerOpen.open && drawerOpen.left >= -1 && drawerOpen.width > 300 && drawerOpen.expanded === 'true', JSON.stringify(drawerOpen));
await shot('p11-900-drawer.png');
await page.keyboard.press('Escape');
await wait(200);
const drawerClosed = await page.evaluate(() => !document.body.classList.contains('drawer-open'));
check('AC-11-DRAWER-CLOSE', '抽屉 Esc 可关闭', drawerClosed, '');
/* mobile single column + block tabs */
await page.setViewportSize({ width: 390, height: 844 });
await fresh(FILE + '#case=PUB-D-ACL-01');
const mobile = await page.evaluate(() => ({ tabs: getComputedStyle(document.querySelector('#mobileTabs')).display, b: getComputedStyle(document.querySelector('#block-b')).display, a: getComputedStyle(document.querySelector('#block-a')).display, c: getComputedStyle(document.querySelector('#block-c')).display }));
check('AC-11-MOBILE-1', '390px 单栏：默认 B 块 + sticky 块 tabs', mobile.tabs === 'flex' && mobile.b === 'flex' && mobile.a === 'none' && mobile.c === 'none', JSON.stringify(mobile));
await shot('p11-390-b.png');
await page.evaluate(() => window.scrollTo(0, 600));
await wait(300);
const sticky = await page.evaluate(() => {
  const strip = document.querySelector('#honestyStrip').getBoundingClientRect();
  const tabs = document.querySelector('#mobileTabs').getBoundingClientRect();
  return { stripTop: strip.top, tabsTop: tabs.top, stripH: strip.height, scrollY: window.scrollY };
});
check('AC-11-MOBILE-2', '390px 滚动后四联条吸顶、块 tabs 在其下方', Math.abs(sticky.stripTop) <= 1 && sticky.tabsTop >= sticky.stripH - 1 && sticky.scrollY > 0, JSON.stringify(sticky));
await page.evaluate(() => window.scrollTo(0, 0));
await page.click('#mobileTabs [data-view-btn="A"]');
await wait(220);
const viewA = await page.evaluate(() => ({ a: getComputedStyle(document.querySelector('#block-a')).display, b: getComputedStyle(document.querySelector('#block-b')).display, selected: document.querySelector('#mobileTabs [data-view-btn="A"]').getAttribute('aria-selected') }));
check('AC-11-MOBILE-3', '移动端切到 A 块，B 隐藏', viewA.a === 'flex' && viewA.b === 'none' && viewA.selected === 'true', JSON.stringify(viewA));
await shot('p11-390-a.png');
await page.click('#mobileTabs [data-view-btn="C"]');
await wait(220);
const viewC = await page.evaluate(() => ({ c: getComputedStyle(document.querySelector('#block-c')).display, fixed: document.querySelectorAll('#c-fixed .fixed-card').length }));
check('AC-11-MOBILE-4', '移动端切到 C 块，固定披露存在', viewC.c === 'flex' && viewC.fixed === 5, JSON.stringify(viewC));
await shot('p11-390-c.png');
/* M2 regression (task-95): 390 coarse pointer touch targets >= 44x44 */
const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const touchPage = await touchContext.newPage();
const touchErrors = [];
touchPage.on('pageerror', (err) => touchErrors.push(err.message));
await touchPage.goto('about:blank');
await touchPage.goto(FILE, { waitUntil: 'load' });
await touchPage.waitForTimeout(500);
const touchTargets = await touchPage.evaluate(() => {
  const els = Array.from(document.querySelectorAll('button, [role="option"], [data-tip], summary, input[type="search"], a[href]'));
  return els.filter((el) => {
    if (el.disabled) return false;
    if (el.classList && el.classList.contains('sr-only')) return false;
    if (el.closest('[hidden]')) return false;
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  }).map((el) => {
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName,
      cls: (el.className || '').toString().slice(0, 46),
      text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30),
      w: Math.round(r.width),
      h: Math.round(r.height)
    };
  }).filter((t) => t.w < 44 || t.h < 44);
});
check('M2-01', 'M2 390 coarse 可见交互目标均 >=44x44', touchTargets.length === 0, JSON.stringify(touchTargets.slice(0, 15)));
const touchTopbar = await touchPage.evaluate(() => {
  const trigger = document.querySelector('#caseTrigger').getBoundingClientRect();
  const prev = document.querySelector('#prevCase').getBoundingClientRect();
  const src = document.querySelector('#sourcesBtn').getBoundingClientRect();
  const strip = document.querySelector('#honestyStrip').getBoundingClientRect();
  const tip = document.querySelector('.hs-tip').getBoundingClientRect();
  return { trigger: [Math.round(trigger.width), Math.round(trigger.height)], prev: [Math.round(prev.width), Math.round(prev.height)], sources: [Math.round(src.width), Math.round(src.height)], stripH: Math.round(strip.height), tip: [Math.round(tip.width), Math.round(tip.height)] };
});
check('M2-02', 'M2 390 coarse 关键控件尺寸（‹›/来源/ⓘ/切换器）', touchTopbar.trigger[1] >= 44 && touchTopbar.prev[0] >= 44 && touchTopbar.prev[1] >= 44 && touchTopbar.sources[1] >= 44 && touchTopbar.tip[0] >= 44 && touchTopbar.tip[1] >= 44, JSON.stringify(touchTopbar));
await touchPage.screenshot({ path: SHOT_DIR + 'p11-390-coarse.png' });
shotRel('p11-390-coarse.png');
await touchContext.close();

/* restore desktop */
await page.setViewportSize({ width: 1440, height: 900 });
await fresh();
await shot('p11-1440-default.png');

/* picker screenshot */
await page.click('#caseTrigger');
await wait(250);
await shot('p11-1440-picker.png');
await page.keyboard.press('Escape');
/* C fixed cards screenshot */
await page.evaluate(() => { const p = document.querySelector('#panelC'); p.scrollTop = p.scrollHeight; });
await wait(250);
await shot('p11-1440-c-fixed.png');
await page.evaluate(() => { const p = document.querySelector('#panelC'); p.scrollTop = 0; });

/* ============================ AC-15 a11y / keyboard ============================ */
await fresh();
await page.click('#caseTrigger');
await wait(200);
const a11yBefore = await page.evaluate(() => ({ expanded: document.querySelector('#caseTrigger').getAttribute('aria-expanded'), role: document.querySelector('#cpList').getAttribute('role'), active: document.querySelector('#cpList').getAttribute('aria-activedescendant'), focus: document.activeElement && document.activeElement.id }));
check('AC-15-01', '选择器 listbox + aria-activedescendant + 焦点入搜索框', a11yBefore.expanded === 'true' && a11yBefore.role === 'listbox' && !!a11yBefore.active && a11yBefore.focus === 'cpSearch', JSON.stringify(a11yBefore));
await page.fill('#cpSearch', 'inventory');
await wait(180);
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await wait(260);
const a11yAfter = await page.evaluate(() => ({ id: (document.querySelector('#caseTriggerId') || {}).textContent, expanded: document.querySelector('#caseTrigger').getAttribute('aria-expanded'), announcer: (document.querySelector('#announcer') || {}).textContent, focus: document.activeElement && (document.activeElement.id || document.activeElement.tagName) }));
check('AC-15-02', '键盘搜索 + Enter 选择 + aria-live 播报 + 焦点回触发按钮', a11yAfter.id === 'PUB-T-STK-05' && a11yAfter.expanded === 'false' && /已切换到 PUB-T-STK-05/.test(a11yAfter.announcer) && a11yAfter.focus === 'caseTrigger', JSON.stringify(a11yAfter));
await page.emulateMedia({ reducedMotion: 'reduce' });
const reduce = await page.evaluate(() => getComputedStyle(document.querySelector('.construct-row') || document.body).animationDuration);
check('AC-15-03', 'prefers-reduced-motion 生效', Number.parseFloat(reduce) <= 0.001, String(reduce));
await page.emulateMedia({ reducedMotion: 'no-preference' });

/* ============================ final visual scan: no fake verified / heldout ============================ */
const finalScan = await page.evaluate(() => {
  const text = document.body.innerText;
  return {
    hasVerifiedTrue: /verified\s*=\s*(1|true)/i.test(text),
    hasV4Pass: /V4\s*PASS/i.test(text),
    heldCaseIds: (text.match(/P4H-[A-Z0-9-]+/g) || []),
    stripOk: text.indexOf('compat 0.895') >= 0 && text.indexOf('exact M8 0.406') >= 0 && text.indexOf('V4 NOT EXECUTED') >= 0 && text.indexOf('verified = 0') >= 0
  };
});
check('FINAL-01', '终态扫描：无 fake verified、无 held-out case 回显、四联常显', !finalScan.hasVerifiedTrue && !finalScan.hasV4Pass && finalScan.heldCaseIds.length === 0 && finalScan.stripOk, JSON.stringify(finalScan));
check('FINAL-02', '无 console / pageerror', consoleErrors.length === 0, JSON.stringify(consoleErrors.slice(0, 5)));

/* ============================ summary ============================ */
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
const summary = {
  generatedAt: new Date().toISOString(),
  file: 'agent-v1/ui/prototype/aisep-p11-lite.html',
  checks: results.length,
  passed,
  failed: failed.length,
  failedChecks: failed,
  consoleErrors,
  networkHttpRequests: networkRequests.filter((u) => /^https?:/i.test(u)),
  screenshots,
  results
};
await writeFile(RESULT_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ checks: results.length, passed, failed: failed.length, consoleErrors: consoleErrors.length, httpRequests: summary.networkHttpRequests.length, screenshots: screenshots.length }, null, 2));
if (failed.length) {
  console.log('FAILED:');
  failed.forEach((f) => console.log(' - ' + f.id + ' ' + f.name + ' :: ' + f.detail));
}
await browser.close();
if (failed.length) process.exitCode = 1;
