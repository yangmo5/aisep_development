// The parent only receives the export location once this Studio process has closed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../../server/index.mjs';
import { digest } from '../../runtime/storage.mjs';
import { aimAt } from '../browser.mjs';
import { rowHashes } from '../../row-hashes.mjs';
import { archivePlanForCurrentSources, archiveSourceMap, sameSourcePayload } from './archive-source-map.mjs';
import { trialPeople } from '../../../studio-prototype/src/trial-people.mjs';

const [dataRoot, out] = process.argv.slice(2);
const read = path => readFileSync(new URL(path,import.meta.url),'utf8');
const levels = [...JSON.parse(read('../board/levels.json')),JSON.parse(read('../board/L3.json'))];
const sourceDir = name => fileURLToPath(new URL(`../../../../proposal/evidence/2026-12-21-${name}/`,import.meta.url));
const k6 = sourceDir('K6/live-2'), k9 = sourceDir('K9/independent-2');
const entries = dir => readFileSync(join(dir,'usage.jsonl'),'utf8').trim().split('\n').map(line=>({...JSON.parse(line),dir}));
const queue = entries(k6);
const checks = entries(k9).filter(c=>c.stage==='expectation' && c.level!=='L5');
const source = JSON.parse(readFileSync(join(k6,'raw/08.txt')));
const parts = levels[0].answer.split(/(?<=，)/u);
const questions = JSON.parse(readFileSync(join(k6,queue[0].output))).decisions;
assert.equal(questions.length,parts.length);
const pairs = questions.map(({text},i)=>({question:text,answer:parts[i]}));
const report = { mode:'K6 live-2 + K9 independent-2 archive', modelCalls:0, automaticConfirmation:true,
  versions:[], previewDisabled:[], archiveSourceAdaptations:[] };

let calls = 0, archived = 0, checked = 0;
const replies = [];
const app = createApp({ dataRoot, engine:'v2', newTrialBackend:'kernel', loadEnv:false, localWorkspaceConfig:false,
  env:{ AISEP_TITLE_MODE:'local' }, port:0,
  modelClient:{model:'archive',async chat(turns) {
    const input=JSON.parse(turns[1].content);
    const next=input.sources ? checks[checked++] : queue[archived++];
    assert.ok(next,'unexpected generation');
    let content;
    if (input.sources) {
      const archivedInput=JSON.parse(readFileSync(join(k9,next.level,'expectation-input.json')));
      if (sameSourcePayload(input, archivedInput)) content=undefined;
      else {
        const actualRest=structuredClone(input), archivedRest=structuredClone(archivedInput);
        delete actualRest.sources; delete archivedRest.sources;
        const sourceMap=archiveSourceMap(input.sources, archivedInput.sources, pairs);
        if (!sourceMap || !sameSourcePayload(actualRest, archivedRest)) assert.deepEqual(input, archivedInput);
        report.archiveSourceAdaptations.push({level:next.level, currentSources:input.sources.length,
          archivedSources:archivedInput.sources.length,
          mapping:Object.fromEntries([...sourceMap].map(([id,indexes])=>[id,indexes.map(i=>input.sources[i].id)]))});
        const path=join(next.dir,next.output);
        content=archivePlanForCurrentSources(readFileSync(path,'utf8'), sourceMap, input.sources);
      }
    }
    const path=join(next.dir,next.output);
    replies.push(relative(out,path).replaceAll('\\','/'));
    calls++;
    return {content:content ?? readFileSync(path,'utf8'),finishReason:next.finish,usage:{total_tokens:next.tokens}};
  }} });
const {chromium} = createRequire(import.meta.url)('playwright');
// Serve the current React workbench in memory. The old static Studio was
// removed; this preserves the real HTTP service and never writes shared dist.
const studio = new URL('../../../studio-prototype/', import.meta.url);
const { build } = createRequire(new URL('package.json', studio))('esbuild');
const { outputFiles } = await build({ absWorkingDir:fileURLToPath(studio), entryPoints:['src/main.jsx'],
  bundle:true, platform:'browser', write:false, outdir:'assets', loader:{ '.woff2':'dataurl' } });
const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), {
  contentType:file.path.endsWith('.css') ? 'text/css' : 'application/javascript', body:Buffer.from(file.contents),
}]));
assets.set('/', { contentType:'text/html; charset=utf-8', body:readFileSync(new URL('index.html', studio),'utf8')
  .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
  .replace('/src/main.jsx', '/assets/main.js') });
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
const page = await browser.newPage({viewport:{width:1440,height:900}});
await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== app.baseUrl) return route.abort();
  if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
  if (url.pathname === '/favicon.ico') return route.fulfill({ status:204 });
  return route.continue();
});
page.setDefaultTimeout(12000);
const errors=[];
page.on('pageerror',err=>errors.push(err.name));
const control = id=>page.getByTestId('kernel-'+id);
const open = page.getByRole('button',{name:'生成应用',exact:true});
const frame = page.frameLocator('iframe[data-kernel-frame]');
const shot = name=>page.screenshot({path:join(out,name+'.png')});
const row = text=>frame.locator('[data-aisep-id]').filter({hasText:text});
const call = async trigger=>{
  const turn = page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/requirement-space/conversation'),{timeout:45000});
  await trigger();
  const completed = await turn;
  const response = await completed.json();
  assert.ok(response.turn, JSON.stringify(response));
  const project = /\/api\/projects\/([^/]+)\/requirement-space\/conversation$/u.exec(new URL(completed.url()).pathname)?.[1];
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
  await page.getByRole('textbox',{name:'对话',exact:true}).fill(levels[0].say);
  await call(()=>page.getByRole('button',{name:'发送',exact:true}).click());
  const card=page.getByRole('region',{name:'确认需求'});
  await card.waitFor();
  assert.equal(await open.count(),0);
  for (const [i,part] of parts.entries()) {
    await card.getByRole('button',{name:'自己填写',exact:true}).click();
    await card.getByRole('textbox',{name:'自定义回答'}).fill(part);
    if (!i) await card.getByRole('button',{name:'下一题'}).click();
  }
  await call(()=>card.getByRole('button',{name:'提交回答'}).press('Enter'));
  const project = app.store.projectDir(report.project), root = join(project,'kernel');
  const exportsDir = join(project,'exports');
  const usage = () => readdirSync(root,{recursive:true}).filter(f=>f.endsWith('usage.jsonl')).flatMap(f=>
    readFileSync(join(root,f),'utf8').trim().split('\n').map(JSON.parse));
  for (const [index,level] of levels.entries()) {
    if (index) {
      const input=page.getByRole('textbox',{name:'对话',exact:true});
      await input.fill(level.say);
      await call(()=>page.getByRole('button',{name:'发送',exact:true}).click());
      await control('adopt').waitFor();
      assert.ok(await open.isDisabled());
      report.previewDisabled.push(level.id);
      await control('adopt').click();
    }
    await page.getByTestId('understanding-pill-current').getByText('当前工作版',{exact:true}).waitFor();
    const workbench = await (await fetch(`${app.baseUrl}/api/projects/${report.project}/requirement-space/workbench`)).json();
    assert.equal(workbench.kernel.current.number,index+1);
    report.versions.push(index+1);
    if (index===2) {
      const person = trialPeople(workbench.kernel,true).find(item=>item.id==='teacher-1');
      assert.ok(person);
      await page.locator('.k-people > button').click();
      await page.locator('.k-people .dropdown button').filter({hasText:person.name}).click();
      await page.waitForFunction(()=>document.querySelector('[data-testid="kernel-actor"]')?.value==='teacher-1');
      await post('临时停课');
      await control('select').click();
      await row('临时停课').click();
      await page.getByTestId('record-reference').getByText(/临时停课/).waitFor();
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
  const business=review.getByRole('region',{name:'项目理解 · V4'});
  const engineering=review.locator('.kernel-export-engineering');
  await business.getByRole('heading',{name:'项目理解 · V4'}).waitFor();
  await review.getByRole('heading',{name:'导出内容'}).waitFor();
  assert.equal(await engineering.evaluate(details=>details.open),false);
  assert.equal(await engineering.locator('code').isVisible(),false);
  const byRole=business.locator('.kernel-roles > details');
  assert.equal(await byRole.evaluate(details=>details.open),false);
  assert.equal(await review.locator('table').isVisible(),false);
  const rules=business.locator('.kernel-other:has(.kernel-roles)');
  if (await rules.count()) await rules.locator(':scope > summary').click();
  await byRole.locator('summary').click();
  await review.locator('table').waitFor();
  await engineering.locator('summary').click();
  await engineering.locator('code').waitFor();
  assert.ok((await review.innerText()).includes(digest(source)));
  assert.match(await review.innerText(),/V4/);
  assert.ok(!existsSync(exportsDir)); log('review');
  await shot('review');
  await review.getByRole('button',{name:'返回原型'}).click();
  await review.waitFor({state:'hidden'});
  assert.ok(await open.evaluate(el=>el.ownerDocument.activeElement===el));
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
