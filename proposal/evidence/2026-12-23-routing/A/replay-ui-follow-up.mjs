import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateUi } from '../../../../tmp/swarm-work/code/kernel/gen/pipeline.mjs';
import { checkUiFollowUp } from '../../../../tmp/swarm-work/code/kernel/gen/route-follow-up.mjs';
import { createMeter } from '../../../../tmp/swarm-work/code/kernel/gen/usage.mjs';
import { createKernelHttp } from '../../../../tmp/swarm-work/code/kernel/http.mjs';
import { aimAt } from '../../../../tmp/swarm-work/code/kernel/ladder/browser.mjs';
import { validateUi } from '../../../../tmp/swarm-work/code/kernel/ui-check.mjs';
import { applyViewEdits } from '../../../../tmp/swarm-work/code/kernel/gen/view-revision.mjs';
import { generateUi as generateOriginalUi } from '../../../../tmp/route-real-chain/code/kernel/gen/pipeline.mjs';
import { includeVisualFoundation } from '../../../../tmp/route-real-chain/code/kernel/gen/visual-foundation.mjs';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const archive = resolve(repo, 'tmp/route-real-chain/data/projects/p_20261223_be09e8/kernel');
const output = '003ab382-690a-4326-b090-7fcba6ecd794/raw';
const installed = 'ecdbd92c-afd0-487e-9bbc-dd4cde845590';
const corrected = '6290a4ee-7432-43ae-a263-5e2bb60cd3aa';
const archived = file => readFileSync(join(archive, file), 'utf8');
const contract = JSON.parse(archived(`${installed}/contract.json`));
const design = JSON.parse(archived(`${installed}/design.json`));
const raw = archived(`${output}/04.txt`);
const first = archived(`${installed}/ui/index.html`);
const fixed = archived(`${corrected}/ui/index.html`);
const edit = archived(`${output}/06.txt`);
const digest = value => createHash('sha256').update(value).digest('hex');
assert.equal(digest(includeVisualFoundation(raw.trim())), digest(first.trim()));
assert.equal(digest(applyViewEdits(first, edit).trim()), digest(fixed.trim()));
const inspect = (spec, html, options) => validateUi(spec, html, { ...options, checkCreate:true });

async function generate(generatePage, replies, assertions) {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-ui-follow-up-'));
  const sent = [];
  const meter = createMeter(dir, { model:'offline', async chat(turns) {
    const content = replies[sent.length];
    assert.notEqual(content, undefined, 'Unexpected additional request');
    sent.push({ prompt:turns[0].content, data:JSON.parse(turns[1].content) });
    return { content, finishReason:'stop', usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2} };
  } });
  try {
    const result = await generatePage({ contract, design, dir, inspect, ask:meter.forLevel('offline') });
    return await assertions({ result, sent, dir });
  } finally { rmSync(dir, { recursive:true, force:true }); }
}

const require = createRequire(new URL('../../../../tmp/swarm-work/code/package.json', import.meta.url));
const { chromium } = require('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
async function exercise(uiFile, isFixed, start = 'startLeft') {
  const actor = { id:'scorer-1', roles:['scorer'] };
  const app = createKernelHttp({ contract, uiFile, actors:{ actor } });
  const browser = await chromium.launch({ headless:true, executablePath });
  try {
    await app.listen();
    const url = app.url();
    const page = await browser.newPage({ viewport:{width:1440,height:900}, serviceWorkers:'block' });
    page.setDefaultTimeout(8000);
    await page.context().addCookies([{ name:'aisep_session', value:app.sessionCookie(actor).split('=')[1],
      url, httpOnly:true, sameSite:'Strict' }]);
    await page.context().route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
    const responses = [];
    page.on('response', response => { if (new URL(response.url()).pathname.startsWith('/api/')) responses.push(response); });
    const frame = page.frameLocator('iframe');
    await page.goto(url);
    const act = async (selector, command) => {
      const button = await aimAt(frame.locator(selector));
      const [posted, read] = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === `/api/cmd/${command}`),
        page.waitForResponse(response => new URL(response.url()).pathname === '/api/q/boardView'),
        button.click(),
      ]);
      assert.equal(posted.status(), 200);
      return (await read.json()).rows;
    };
    await frame.locator('#hint').waitFor();
    await frame.locator('#addL:enabled').waitFor();
    const left = start === 'startLeft';
    const visible = n => frame.locator(`#${n}Score`).innerText();
    const opened = await act(left ? '#addL' : '#addR', start);
    assert.deepEqual(opened, [{_id:1,left:Number(left),right:Number(!left)}]);
    await frame.locator('[data-aisep-id="1"]').waitFor();
    assert.deepEqual([await visible('left'), await visible('right')], left ? ['1','0'] : ['0','1']);
    const next = left ? 'addRight' : 'addLeft';
    const after = await (await responses.filter(response => new URL(response.url()).pathname === '/api/caps').at(-1)).json();
    const cap = after.commands.find(c => c.id === next);
    assert.equal(cap.availability, 'select-record');
    assert.deepEqual(cap.ids, [1]);
    assert.equal(Object.hasOwn(cap, 'target'), false);
    assert.equal(await frame.locator(left ? '#subR' : '#subL').isDisabled(), true);
    const selector = left ? '#addR' : '#addL';
    assert.equal(await frame.locator(selector).isEnabled(), isFixed);
    if (!isFixed) return { start, opened, cap, followUpEnabled:false };
    assert.deepEqual(await act(selector, next), [{_id:1,left:1,right:1}]);
    assert.deepEqual(await act('#subL', 'subLeft'), [{_id:1,left:0,right:1}]);
    assert.deepEqual(await act('#resetBtn', 'reset'), [{_id:1,left:0,right:0}]);
    return { start, opened, cap, followUpEnabled:true, next, reset:[0,0] };
  } finally {
    await browser.close();
    await app.close();
  }
}

const baseline = await generate(generateOriginalUi, [raw], async ({ result, sent }) => {
  assert.equal(result.attempts, 1);
  assert.match(sent[0].prompt, /target\.by/u);
  assert.doesNotMatch(sent[0].prompt, /没有 target/u);
  assert.equal(sent[0].data.contract.commands.find(op => op.id === 'addRight').target.by, 'boardId');
  return { promptSha:digest(sent[0].prompt), transportedContract:digest(JSON.stringify(sent[0].data.contract)),
    oldCheckAccepted:true, observed:await exercise(result.uiFile, false) };
});

const revised = await generate(generateUi, [raw, fixed], async ({ result, sent, dir }) => {
  assert.equal(result.attempts, 2);
  assert.match(sent[0].prompt, /aisep\.caps\(\).*没有 target/u);
  assert.equal(digest(JSON.stringify(sent[0].data.contract)), baseline.transportedContract);
  assert.equal(sent[0].data.failure, undefined);
  assert.equal(sent[1].data.previousOutput, raw);
  const { failure } = JSON.parse(readFileSync(join(dir, 'ui-failure-1.json'), 'utf8'));
  assert.deepEqual(sent[1].data.failure, failure);
  assert.equal(failure.code, 'UI_FOLLOW_UP_DISABLED');
  assert.deepEqual(failure.capabilityIds,[1]);
  return { promptSha:digest(sent[0].prompt), failure,
    observed:[await exercise(result.uiFile, true), await exercise(result.uiFile, true, 'startRight')] };
});

const deny = structuredClone(contract);
deny.commands.find(op => op.id === 'addRight').guard = false;
assert.equal(await checkUiFollowUp(deny, first), undefined);
const alternate = first.replace('</main>', '<button type="button" id="other">More actions</button></main>');
assert.equal(await checkUiFollowUp(contract, alternate), undefined);

console.log(JSON.stringify({ mode:'archived-output-offline', externalModelCalls:0, archiveSha:{raw:digest(raw),fixed:digest(fixed)},
  baseline, revised, guards:{unavailable:'no finding',alternateEntry:'no finding'} }, null, 2));
