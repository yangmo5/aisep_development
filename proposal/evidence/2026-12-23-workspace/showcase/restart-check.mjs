import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { evidence, folder, hash, oldStudio, raw, read, repo, save, sha, slot, workspace } from './paths.mjs';
import { api, bench, chrome, instance, journalFile, pathFor, project, query, releases, working } from './studio.mjs';
import { desktop, input, open, row, shot, shown, sizes, until } from './browser-support.mjs';

const ids=['threshold','note','review','expense','points','booking'];
const label=process.argv[2] ?? 'restart';
assert.match(label,/^[a-z][a-z0-9-]+$/u);
const summary = ui=>ui.page.getByRole('region',{name:'项目理解 · 预览',exact:true});
const draftInput=ui=>ui.page.getByRole('textbox',{name:'对话',exact:true});
const firstRecord = ui=>ui.frame.getByText('基线｜300 元培训',{exact:true});
const inspectDb = root => readdirSync(root).filter(item=>item.endsWith('.sqlite')).sort()
  .map(item=>[item,hash(join(root,item))]);
const readOnly = { readOnly:true };

function projectFiles(root) {
  function walk(path) {
    return readdirSync(join(root,path), { withFileTypes:true }).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(item=>{
      const relative = join(path,item.name);
      if (item.isDirectory()) return walk(relative);
      assert.ok(item.isFile(), relative);
      return [[relative,hash(join(root,relative))]];
    });
  }
  const files = walk('');
  return { count:files.length, sha256:sha(JSON.stringify(files)) };
}

function runScript(name, ...args) {
  return JSON.parse(execFileSync(process.execPath,[join(evidence,name),...args],{
    cwd:repo,windowsHide:true,timeout:55_000,encoding:'utf8',
  }));
}

function listenerPorts() {
  const script = '$p=Get-NetTCPConnection -State Listen -LocalPort 4383,4385,4386,4387 -ErrorAction SilentlyContinue;' +
    ' @($p | Sort-Object LocalPort | Select-Object LocalAddress,LocalPort,OwningProcess) | ConvertTo-Json -Compress';
  return JSON.parse(execFileSync('pwsh',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true}));
}

function protectedProjects() {
  const prior=read(join(workspace,'live/audit-final.json'));
  return Object.fromEntries(Object.entries(prior.projects).map(([key,item])=>{
    const dir=join(oldStudio,'projects',item.id);
    const db=hash(join(dir,'kernel/working.sqlite'));
    const journal=join(dir,'kernel/conversation.json');
    const previews=join(dir,'kernel/previews');
    return [key,{ id:item.id,db,matchArchiveDb:db===item.workingDb,
      project:hash(join(dir,'project.json')),journal:existsSync(journal) ? hash(journal) : null,
      previews:existsSync(previews) ? inspectDb(previews) : [], files:projectFiles(dir) }];
  }));
}

async function state() {
  return Object.fromEntries(await Promise.all(ids.map(async key=>{
    const {id,link}=project(key);
    const status=await bench(id);
    const opt=new URLSearchParams({view:'sources',...(status.preview && {requestId:status.preview.request})});
    const {http,data}=await api(`${pathFor(id)}/kernel?${opt}`);
    assert.equal(http,200,data.error);
    const { revision } = data;
    const readers = key==='points' ? [['scorer-1','currentGame']] : key==='booking'
      ? [['lab_member-1','instrumentBookings',{instrument:1}]]
      : [['colleague-1','myClaims'],['colleague-2','myClaims'],['manager-1','pendingApprovals'],['manager-2','pendingApprovals']];
    const rows=await Promise.all(readers.map(args=>query(id,...args)));
    const previews=join(folder(id),'kernel/previews');
    assert.equal(releases(id).length,0);
    if (['threshold','note'].includes(key)) assert.equal(revision.pageHash,read(join(evidence,`${key}-page.json`)).pageHash);
    return [key,{id,link,working:status.working,request:status.preview?.request ?? status.current.request,revision,rows,
      workingDb:hash(working(id)),journal:hash(journalFile(id)),previews:existsSync(previews)?inspectDb(previews):[],
      files:projectFiles(folder(id))}];
  })));
}

async function delivery(ui, snapshot) {
  const { page, frame } = ui;
  const tab = name=>page.getByRole('tab',{name,exact:true});
  const panel = page.getByRole('region',{name:'代码与交付',exact:true});
  const revisions = panel.getByLabel('文件修订',{exact:true});
  const code = panel.getByLabel('所选文件源码',{exact:true});
  const sourceText = () => code.locator('.kl-code-line').evaluateAll(rows=>rows.map(row=>row.lastChild.textContent).join('\n'));
  const limit = async () => {
    const text = await sourceText();
    if (!text) return;
    return JSON.parse(text).commands.find(command=>command.id==='submitClaim').effects[0].set.status[1][2];
  };
  const generate = page.getByRole('button',{name:'生成应用',exact:true});
  await page.getByRole('button',{name:'开发者版',exact:true}).click();
  await tab('代码与交付').click();
  await panel.locator('.kl-revision').getByText('预览 · V2',{exact:true}).waitFor();
  assert.equal(await revisions.inputValue(),snapshot.request);
  assert.ok(await generate.isDisabled());
  await until(limit,500,'default preview contract threshold');
  await code.locator('.kl-code-line').filter({hasText:/"approvalLimit": 500/u}).first().scrollIntoViewIfNeeded();
  await shot(ui,`${label}-delivery-default`);
  await revisions.selectOption('');
  await panel.locator('.kl-revision').getByText('已采用 · V1 · 外观',{exact:true}).waitFor();
  await until(limit,200,'explicit adopted contract threshold');
  await shot(ui,`${label}-delivery-adopted`);
  await panel.getByRole('button',{name:'跟随当前稿',exact:true}).click();
  await until(limit,500,'live preview after clearing selection');
  await panel.getByRole('button',{name:'页面源码',exact:true}).click();
  await until(async()=>/新单 500 元以内直接通过/u.test(await sourceText()),true,'same preview page source');
  await code.locator('.kl-code-line').filter({hasText:/新单 500 元以内/u}).first().scrollIntoViewIfNeeded();
  await shot(ui,`${label}-delivery-page`);
  await tab('原型').click();
  await frame.getByText('浏览器｜新单 501 元',{exact:true}).waitFor();
  await draftInput(ui).fill('未发送的预览反馈草稿');
  assert.ok(await page.getByRole('button',{name:'发送',exact:true}).isEnabled());
  return { requestId:snapshot.request, defaultLimit:500, explicitAdoptedLimit:200, pageHash:snapshot.revision.pageHash,
    feedbackComposerReady:true, reviewDisabledInPreview:true };
}

const browser=await chrome();
let persisted, chromeResult, from, to, before, after, sourcesBefore, sourcesAfter, portsBefore, portsAfter;
try {
  const productConfig = runScript('product-config-check.mjs');
  const replay = runScript('replay.mjs');
  sourcesBefore=protectedProjects();
  portsBefore=listenerPorts();
  from=await instance();
  assert.equal(from.active,0);
  assert.equal(from.abandoned,0);
  const kept = await desktop(browser,1440,900,readOnly);
  await open(kept,project('threshold').link);
  await firstRecord(kept).waitFor();
  await draftInput(kept).fill('重启复验 · 对话草稿');
  await input(kept,'reason').fill('重启复验 · 表单草稿');
  await input(kept,'amount').fill('71');
  await kept.page.waitForLoadState('networkidle');
  before=await state();
  assert.equal(before.threshold.rows[0].rows.find(r=>r.reason==='基线｜300 元培训')?.status,'pending');
  assert.equal(before.review.rows[0].rows.find(r=>r.reason==='基线｜300 元培训')?.status,'approved');
  const archives = [join(slot,'model-traffic.jsonl'),join(evidence,'replay-note-first.json')];
  const archiveHashes = archives.map(hash);
  const source = runScript('launch.mjs','fingerprint');
  runScript('launch.mjs','restart');
  to=await instance();
  assert.equal(to.mode,'product');
  assert.deepEqual(to.source,source);
  assert.notEqual(to.id,from.id);
  assert.notEqual(to.pid,from.pid);
  assert.equal(to.origin,from.origin);
  assert.equal(to.dataRoot,from.dataRoot);
  after=await state();
  assert.deepEqual(after,before);
  const { data:{ projects } } = await api('/api/projects');
  assert.ok(ids.every(key=>projects.some(item=>item.id===after[key].id && item.trialBackend==='kernel')));
  sourcesAfter=protectedProjects();
  assert.deepEqual(sourcesAfter,sourcesBefore);
  portsAfter=listenerPorts();
  assert.deepEqual(portsAfter.filter(p=>p.LocalPort!==4387),portsBefore.filter(p=>p.LocalPort!==4387));
  // Refresh the original tab first, then re-open each deep link in a fresh Chrome context.
  let reloadInterruption;
  try {
    await kept.page.reload({waitUntil:'domcontentloaded'});
  } catch (error) {
    if (!/net::ERR_(?:ABORTED|CONNECTION_RESET)/u.test(error.message)) throw error;
    reloadInterruption = error.message.split('\n')[0];
    await kept.page.goto(project('threshold').link,{waitUntil:'domcontentloaded'});
  }
  await firstRecord(kept).waitFor();
  await until(()=>draftInput(kept).inputValue(),'重启复验 · 对话草稿','chat draft across restart');
  await input(kept,'reason').waitFor();
  await until(()=>input(kept,'reason').inputValue(),'重启复验 · 表单草稿','form draft across restart');
  const amount=await input(kept,'amount').inputValue();
  assert.equal(amount,'71');
  assert.deepEqual(kept.blocked,[]);
  persisted={ draftRestored:true, dialog:await draftInput(kept).inputValue(),
    form:await input(kept,'reason').inputValue(), amount, reloadInterruption };
  await kept.context.close();
  chromeResult=[];
  for (const [width,height] of sizes) {
    const subjects = {
      threshold:async ui=>{
        await firstRecord(ui).waitFor();
        await shown(summary(ui),/新单 500 元以内直接通过/u);
        await summary(ui).getByRole('heading').first().evaluate(el=>el.scrollIntoView({block:'start'}));
        await shown(ui.frame.locator('[data-aisep-rule]:visible'),/新单 500 元以内直接通过/u);
        await ui.frame.getByText('浏览器｜新单 501 元',{exact:true}).waitFor();
      },
      note:async ui=>{
        await input(ui,'note').waitFor();
        await ui.frame.getByText('仅试用备注',{exact:true}).waitFor();
      },
      review:async ui=>{
        await ui.page.getByRole('button',{name:'生成应用',exact:true}).click();
        const modal=ui.page.getByTestId('kernel-export-review');
        await shown(modal,/生成应用 · V2[\s\S]*新单 500 元以内直接通过/u);
        await modal.getByText('工程详情',{exact:true}).click();
        await shown(modal,new RegExp(after.review.working.hash,'u'));
        await shot(ui,`${label}-review-modal`);
        await modal.getByRole('button',{name:'返回原型',exact:true}).click();
      },
      expense:async ui=>ui.frame.getByText('视觉稿｜300 元采购',{exact:true}).waitFor(),
      points:async ui=>shown(row(ui,'Game',1),/1[\s\S]*1/u),
      booking:async ui=>row(ui,'booking',2).waitFor(),
    };
    for (const key of ids) {
      const ui=await desktop(browser,width,height,readOnly);
      try {
        await open(ui,project(key).link);
        await subjects[key](ui);
        await shot(ui,`${label}-${key}`);
        const proof = key==='threshold' && await delivery(ui,after.threshold);
        assert.deepEqual(ui.errors,[]);
        assert.deepEqual(ui.external,[]);
        assert.deepEqual(ui.blocked,[]);
        assert.ok(!ui.traffic.some(entry=>entry.action==='command'||entry.pathname.startsWith('/__build')));
        chromeResult.push({key,width,height,images:ui.images,...(proof && { proof })});
      } finally { await ui.context.close(); }
    }
  }
  assert.deepEqual(archives.map(hash),archiveHashes);
  assert.deepEqual(await state(),before);
  assert.deepEqual(protectedProjects(),sourcesBefore);
  save(join(evidence,`${label}-result.json`),{from,to,before,after,portsBefore,portsAfter,originals:sourcesAfter,
    browser:browser.version(),chromeResult,persisted,productConfig,replay,projectCount:projects.length,originalFirstReplayHash:archiveHashes[1],
    liveCalls:raw(join(slot,'model-traffic.jsonl')).trim().split('\n').map(JSON.parse)
      .filter(record=>record.kind==='live-end'),modelCallsDuringRestart:0,formalExports:0 });
  console.log(JSON.stringify({link:project('threshold').link,before:from.pid,after:to.pid,
    sourceUnchanged:from.source.sha256===to.source.sha256,persisted,browserChecks:chromeResult.length,
    originalProjects: Object.keys(sourcesAfter).length,oldPorts:portsAfter.filter(p=>p.LocalPort!==4387)},null,2));
} catch(error) {
  save(join(evidence,`${label}-failure.json`),{from,to,persisted,chromeResult,portsBefore,portsAfter,detail:error.message,
    originalHashMatches:sourcesAfter && JSON.stringify(sourcesBefore)===JSON.stringify(sourcesAfter),
    projectHashMatches:after && JSON.stringify(before)===JSON.stringify(after)});
  throw error;
} finally { await browser.close(); }
