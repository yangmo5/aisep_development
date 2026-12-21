// The parent only receives the export location once this Studio process has closed.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../../agent-v1/server/index.mjs';
import { digest } from '../../runtime/storage.mjs';
import { aimAt } from '../browser.mjs';
import { rowHashes } from '../../row-hashes.mjs';

const [dataRoot, out] = process.argv.slice(2);
const read = path => readFileSync(new URL(path,import.meta.url),'utf8');
const levels = [...JSON.parse(read('../board/levels.json')),JSON.parse(read('../board/L3.json'))];
const sourceDir = name => fileURLToPath(new URL(`../../../../proposal/evidence/2026-12-21-${name}/`,import.meta.url));
const k6 = sourceDir('K6/live-2'), k9 = sourceDir('K9/independent-2');
const entries = dir => readFileSync(join(dir,'usage.jsonl'),'utf8').trim().split('\n').map(line=>({...JSON.parse(line),dir}));
const queue = entries(k6);
const checks = entries(k9).filter(c=>c.stage==='expectation' && c.level!=='L5');
const source = JSON.parse(readFileSync(join(k6,'raw/08.txt')));
const report = { mode:'K6 live-2 + K9 independent-2 archive', modelCalls:0, automaticConfirmation:true,
  versions:[], previewDisabled:[], archiveSourceAdaptations:[] };

// K9 was recorded before clarification answers were kept beside their individual
// questions. Accept only that known, lossless source regrouping during archive
// replay. The product still receives the current source list, and the archived
// plan is remapped to its current ids before the normal strict parser runs.
function archiveSourceMap(currentSources, archivedSources) {
  if (!Array.isArray(currentSources) || !Array.isArray(archivedSources) ||
      currentSources.some(source => Object.hasOwn(source, 'options'))) return null;
  const current = currentSources.map((source, index) => ({ index, text:source.text }));
  const used = new Set(), map = new Map();
  for (const source of archivedSources) {
    const match = current.find(item => !used.has(item.index) && item.text === source.text);
    if (!match) continue;
    used.add(match.index);
    map.set(source.id, [match.index]);
  }
  const remainingArchived = archivedSources.filter(source => !map.has(source.id));
  const remainingCurrent = current.filter(item => !used.has(item.index));
  if (remainingArchived.length !== 1 || !remainingCurrent.length ||
      remainingCurrent.map(item => item.text).join('\n') !== remainingArchived[0].text) return null;
  map.set(remainingArchived[0].id, remainingCurrent.map(item => item.index));
  return map.size === archivedSources.length && used.size + remainingCurrent.length === current.length ? map : null;
}

function archivePlanForCurrentSources(raw, sourceMap) {
  const plan = JSON.parse(raw);
  for (const scenario of plan.scenarios ?? []) {
    const ids = [...new Set((scenario.sources ?? []).flatMap(id => sourceMap.get(id) ?? []))];
    ids.sort((a,b) => a - b);
    scenario.sources = ids.map(item => `s${item + 1}`);
  }
  return JSON.stringify(plan);
}
let calls = 0, archived = 0, checked = 0;
const replies = [];
const app = createApp({ dataRoot, engine:'v2', newTrialBackend:'kernel', loadEnv:false, port:0,
  modelClient:{model:'archive',async chat(turns) {
    const input=JSON.parse(turns[1].content);
    const next=input.sources ? checks[checked++] : queue[archived++];
    assert.ok(next,'unexpected generation');
    let content;
    if (input.sources) {
      const archivedInput=JSON.parse(readFileSync(join(k9,next.level,'expectation-input.json')));
      if (isDeepStrictEqual(input, archivedInput)) content=undefined;
      else {
        const actualRest=structuredClone(input), archivedRest=structuredClone(archivedInput);
        delete actualRest.sources; delete archivedRest.sources;
        const sourceMap=archiveSourceMap(input.sources, archivedInput.sources);
        if (!sourceMap || !isDeepStrictEqual(actualRest, archivedRest)) assert.deepEqual(input, archivedInput);
        report.archiveSourceAdaptations.push({level:next.level, currentSources:input.sources.length,
          archivedSources:archivedInput.sources.length});
        const path=join(next.dir,next.output);
        content=archivePlanForCurrentSources(readFileSync(path,'utf8'), sourceMap);
      }
    }
    const path=join(next.dir,next.output);
    replies.push(relative(out,path).replaceAll('\\','/'));
    calls++;
    return {content:content ?? readFileSync(path,'utf8'),finishReason:next.finish,usage:{total_tokens:next.tokens}};
  }} });
const {chromium} = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
const page = await browser.newPage({viewport:{width:1440,height:900}});
page.setDefaultTimeout(12000);
const errors=[];
page.on('pageerror',err=>errors.push(err.name));
const control = id=>page.getByTestId('kernel-'+id);
const open = page.getByTestId('studio-review-open');
const frame = page.frameLocator('iframe[data-kernel-frame]');
const shot = name=>page.screenshot({path:join(out,name+'.png')});
const row = text=>frame.locator('[data-aisep-id]').filter({hasText:text});
const call = async trigger=>{
  const turn = page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/requirement-space/conversation'),{timeout:45000});
  await trigger();
  const response = await (await turn).json();
  assert.ok(response.turn, response.error?.code);
  const project = new URL(page.url()).searchParams.get('project');
  assert.ok(project);
  report.project ??= project;
  assert.equal(project,report.project);
};
async function post(text) {
  await frame.locator('input[name=content]').fill(text);
  const submit = await aimAt(frame.getByRole('button',{name:/发布/}).first());
  await submit.click();
  await row(text).waitFor();
}
try {
  await app.listen();
  await page.goto(app.baseUrl+'/?lang=zh-CN');
  await page.getByTestId('studio-start-input').fill(levels[0].say);
  await call(()=>page.getByTestId('studio-start-submit').click());
  const card=page.locator('.studio-clarification:visible');
  await card.waitFor();
  assert.ok(await open.isDisabled());
  const parts = levels[0].answer.split(/(?<=，)/u);
  for (const [i,part] of parts.entries()) {
    const field=card.locator('fieldset:visible');
    await field.locator('[data-option-id="__other__"]').check();
    await field.locator('textarea').fill(part);
    if (!i) await card.getByRole('button',{name:'下一题'}).click();
  }
  await call(()=>card.locator('[data-testid$="-submit"]').press('Enter'));
  const project = app.store.projectDir(report.project), root = join(project,'kernel');
  const exportsDir = join(project,'exports');
  const usage = () => readdirSync(root,{recursive:true}).filter(f=>f.endsWith('usage.jsonl')).flatMap(f=>
    readFileSync(join(root,f),'utf8').trim().split('\n').map(JSON.parse));
  for (const [index,level] of levels.entries()) {
    if (index) {
      const input=page.locator('#hci-conversation-form textarea[name=message]');
      await input.fill(level.say);
      await call(()=>input.press('Enter'));
      await control('adopt').waitFor();
      assert.ok(await open.isDisabled());
      report.previewDisabled.push(level.id);
      await control('adopt').click();
    }
    await page.locator('[data-kernel-current] h3').filter({hasText:`V${index+1}`}).waitFor();
    report.versions.push(index+1);
    if (index===2) {
      await control('actor').selectOption('teacher-1');
      await post('临时停课');
      await control('select').click();
      await row('临时停课').click();
      await page.locator('#studio-trial-reference').getByText(/临时停课/).waitFor();
    }
  }
  await post('仅存于试用库的独立样本');
  report.trialRows = rowHashes(join(root,'working.sqlite')).message.length;
  assert.equal(report.trialRows,2);
  assert.equal(archived,queue.length);
  assert.equal(checked,checks.length);
  report.archivedExpectations=checked;
  report.archivedReplies = calls;
  const baseline = usage();
  assert.equal(baseline.length,calls);
  const log = stage => {
    assert.deepEqual(usage(),baseline);
    assert.equal(calls,report.archivedReplies);
    (report.callsByStage ??= {})[stage]=calls-report.archivedReplies;
  };
  await open.click();
  const review=control('export-review');
  await review.locator('table').waitFor();
  assert.ok((await review.innerText()).includes(digest(source)));
  assert.match(await review.innerText(),/V4/);
  assert.ok(!existsSync(exportsDir)); log('review');
  await shot('review');
  await review.getByRole('button',{name:'返回原型'}).click();
  await row('仅存于试用库的独立样本').waitFor();
  assert.ok(!existsSync(exportsDir)); log('return');
  await open.press('Enter');
  const response=page.waitForResponse(r=>r.url().endsWith('/requirement-space/kernel') && r.request().postDataJSON()?.method==='export');
  await control('export-confirm').click();
  const result=await (await response).json();
  assert.equal(result.hash,digest(source));
  assert.equal(result.number,4);
  assert.equal(readdirSync(exportsDir).length,1);
  await review.getByText(result.acceptance,{exact:true}).waitFor();
  assert.ok((await review.innerText()).includes(result.directory));
  assert.ok((await review.innerText()).includes(result.start));
  report.hash=result.hash;
  log('confirmAndExport');
  report.exportCalls=calls-report.archivedReplies;
  assert.deepEqual(errors,[]);
  writeFileSync(join(out,'usage.jsonl'),baseline.map((r,i)=>JSON.stringify({...r,mode:'archive',output:replies[i]})).join('\n')+'\n');
  writeFileSync(join(dataRoot,'handoff.json'),JSON.stringify({path:relative(dataRoot,result.directory),report}));
} catch (error) {
  await shot('studio-failure'); throw error;
} finally { await browser.close(); await app.close(); }
