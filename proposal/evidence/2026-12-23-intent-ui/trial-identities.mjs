// All writes are off by default. The one nonrepeatable operation is explicitly requested on the command line.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { runStudioTrial } from './trial-browser.mjs';
import { root, bodies, people, readJson, source, checkService, requireFact } from './trial-scope.mjs';
const [caseId, mode='read'] = process.argv.slice(2);
requireFact(mode==='read' || (caseId==='advice' && mode==='submit-member-2-once'), 'unknown-mode');
const {project, archived} = await source(caseId);
const authorized = people[caseId];
const before = await checkService(archived);
const runId = `identities-${Date.now()}`;
const initialActor = caseId === 'advice' ? 'member-1' : 'maker-1';
const allowedValues = {widthCm:100,heightCm:25,frameCount:2,totalCm:500,totalMeters:'5.00'};
const roleLabel = actor => `切换试用身份 · ${authorized[actor].join(' · ')}`;
const isFocused = button => button.evaluate(el => document.activeElement === el);
const fieldNames = object => Object.keys(object).sort();
const summarize = rows => rows.map(row => ({ id: Number.isSafeInteger(row._id) ? row._id : null,
  fields: fieldNames(row), ...(caseId==='advice' ? { body: bodies.includes(row.body) ? row.body : null,
    exactKnownBody: row._id>=1 && row._id<=2 && row.body === bodies[row._id-1],
    otherFields:fieldNames(row).filter(key=>!['_id','body'].includes(key)) }
    : {values:Object.fromEntries(fieldNames(allowedValues).map(key => [key,row[key]]))}) }));
const report = await runStudioTrial({caseId,approvedProject:project,runId,syntheticActors:Object.keys(authorized)}, async ui => {
  const {page,stage,frame,ready,begin,record,capture,mark,readsSince,capsSince,command,requestCounts} = ui;
  const trigger = stage.getByRole('button',{name:/^切换试用身份 · /u});
  const menu = stage.getByRole('group',{name:'切换试用身份',exact:true});
  let step = 'initial', actor, started = 0, ok = true;
  const stepTo = name => { step = name; begin(name); };
  const observe = (observation, data, passed) => {
    if (passed === false) ok = false;
    record({observation,actor,...data,...(typeof passed==='boolean' && {passed})});
  };
  const chosen = expected => stage.getByRole('button',{name:roleLabel(expected),exact:true}).waitFor({state:'visible'});
  const option = id => menu.getByRole('button').filter({has:page.getByText(authorized[id][0],{exact:true})})
    .filter({has:page.getByText(authorized[id][1],{exact:true})});
  const closeMenu = async () => { await page.keyboard.press('Escape'); await menu.waitFor({state:'hidden'}); };
  async function checkMenu() {
    await trigger.press('Enter');
    await menu.waitFor({state:'visible'});
    const visible = [];
    for (const [id,[name,role]] of Object.entries(authorized)) {
      const button = option(id);
      requireFact(await button.count()===1 && await button.isVisible(),'missing-visible-option');
      visible.push({name, role, current:await button.getAttribute('aria-pressed')==='true'});
    }
    const shot = await capture('00-menu');
    await closeMenu();
    observe('visible-options',{visible,shot,keyboard:'Enter, Escape',focusReturned:await isFocused(trigger)},
      visible.filter(item=>item.current).length===1 && await isFocused(trigger));
  }
  async function enter(id, action='switch') {
    const prior = actor;
    started = action==='open' ? 0 : mark();
    if (action==='switch') {
      await trigger.press('Enter');
      await menu.waitFor({state:'visible'});
      const button = option(id);
      requireFact(await button.count()===1 && await button.isVisible() && await button.getAttribute('aria-pressed')==='false', 'missing-or-current-identity');
      await button.press('Enter');
      await menu.waitFor({state:'hidden'});
    }
    if (action==='reload') await page.reload({waitUntil:'domcontentloaded'});
    await ready();
    await chosen(id);
    const caps = await capsSince(started,id);
    actor = id;
    const [name,role] = authorized[actor];
    observe('active-identity',{prior,action,visible:{name,role},afterOrder:started,caps,
      ...(action==='switch' && {keyboard:'Enter on identity trigger and chosen visible option'})},caps.http===200);
    return caps;
  }
  async function member(label,id,action) {
    stepTo(label);
    const caps = await enter(id,action);
    const box = frame.getByRole('textbox',{name:'意见正文',exact:true});
    await box.waitFor({state:'visible'});
    const submit = frame.getByRole('button',{name:'提交意见',exact:true});
    const samples=[];
    for(const wait of [0,250,600]) {
      if(wait) await page.waitForTimeout(wait);
      const text = await frame.locator('body').innerText();
      const value = await box.inputValue();
      samples.push({afterMs:samples.length === 2 ? 850 : wait, knownBodiesShown:bodies.map(body=>text.includes(body)||value.includes(body)),
        blankDraft:value==='', visibleRecordCount:await frame.locator('[data-aisep-entity="feedback"]:visible').count(),
        readHeading:text.includes('查看意见'),noStorageClaim:text.includes('意见不记录提交人')});
    }
    const reads = await readsSince(started,{requireRead:false,summarizeRows:summarize});
    const submitEnabled = await submit.isVisible() && await submit.isEnabled();
    const usable = equal(caps.commands,['submitFeedback']) && equal(caps.queries,[]) && submitEnabled && reads.length===0 &&
      samples.every(s=>!s.knownBodiesShown.some(Boolean) && s.blankDraft && !s.readHeading && s.visibleRecordCount===0);
    observe('member-surface',{samples,submitEnabled,reads,shot:await capture(label)},usable);
    return usable;
  }
  async function host(label,id,action='switch') {
    stepTo(label);
    const caps = await enter(id,action);
    const reads = await readsSince(started,{operation:'readFeedback',syntheticActor:id,summarizeRows:summarize});
    const read = reads.at(-1);
    const rows = read.observed ?? [];
    await frame.getByRole('heading',{name:'查看意见',exact:true}).waitFor({state:'visible'});
    if (rows.length>0) await frame.locator('[data-aisep-entity="feedback"]:visible').first().waitFor({state:'visible'});
    await page.waitForTimeout(350);
    const records = await frame.locator('[data-aisep-entity="feedback"]:visible').evaluateAll((elements, known) => elements.map(el=>{
      const field = el.querySelector('[data-aisep-field="body"]');
      const body = field?.checkVisibility({checkVisibilityCSS:true,checkOpacity:true}) ? field.innerText : null;
      const index = known.indexOf(body);
      return {id:Number(el.dataset.aisepId),body:index<0?null:body,bodyVisible:index>=0,onlyBody:el.innerText.trim()===body,
        details:el.querySelectorAll('a,button,details,[role="button"]').length};
    }),bodies);
    const visibleText = await frame.locator('body').innerText();
    const surrounding = bodies.reduce((text,value)=>text.replaceAll(value,''),visibleText);
    const addedIdentityClues = /林夏|陈晨|member-1|member-2|组员[甲乙]|提交人|作者|\d{1,2}:\d{2}|_createdBy/u.test(surrounding);
    const submitVisible = await frame.getByRole('button',{name:'提交意见',exact:true}).isVisible();
    const known = rows.length>0 && rows.every(r=>r.exactKnownBody) && records.every(r=>r.bodyVisible);
    const matches = known && records.length===rows.length && rows.every(r=>records.filter(item=>item.id===r.id && item.body===r.body && item.onlyBody).length===1);
    const projected = reads.every(item=>item.status==='ok' && item.http===200 && item.observed.every(row=>equal(row.fields,['_id','body'])));
    const shot = known ? await capture(label) : null;
    const valid = equal(caps.queries,['readFeedback']) && equal(caps.commands,[]) && !submitVisible && matches && projected && !addedIdentityClues;
    observe('host-read',{reads,records,addedIdentityClues,submitVisible,matches,projected,shot},valid);
    return {valid,ids:rows.map(r=>r.id).sort()};
  }
  async function submitOnce() {
    stepTo('05-member-2-ready');
    requireFact(actor==='member-2' && equal(requestCounts(),{sent:0,blocked:0}), 'write-baseline');
    await chosen('member-2');
    const box=frame.getByRole('textbox',{name:'意见正文',exact:true});
    const submit=frame.getByRole('button',{name:'提交意见',exact:true});
    requireFact(await box.inputValue()==='', 'nonempty-draft');
    await box.fill(bodies[1]);
    await box.press('Tab');
    requireFact(await isFocused(submit) && await box.inputValue()===bodies[1], 'tab-or-body-mismatch');
    observe('member-2-ready',{keyboard:'Tab',submitFocused:true,body:bodies[1],shot:await capture(step)},true);
    stepTo('06-member-2-submit');
    await chosen('member-2');
    const service = await checkService(archived);
    const start = mark();
    // Exclusive local intent prevents accidental reruns even if the command acknowledgement is lost.
    await writeFile(join(root,'trials','advice','member-2-once.json'),JSON.stringify({projectId:project.id,runId,start,service,attemptOnly:true},null,2)+'\n',{flag:'wx'});
    const result = await command(()=>submit,{operation:'submitFeedback',keyboard:true,syntheticActor:'member-2',
      checkInput:input=>input && equal(fieldNames(input),['body']) && input.body===bodies[1]});
    observe('command-reply',{result,keyboard:'Enter',start,counts:requestCounts()},result.status==='ok' && result.recordId===2);
    if(result.status==='ok') await capsSince(result.responseOrder,actor);
    await page.waitForTimeout(450);
    const text = await frame.locator('body').innerText();
    const feedback = {delivered:text.includes('已送达'),cleared:await box.inputValue()==='',
      bodyRetained:await box.inputValue()===bodies[1],reads:await readsSince(result.responseOrder,{requireRead:false,summarizeRows:summarize}),shot:await capture(step)};
    observe('member-2-feedback',feedback,feedback.delivered && feedback.cleared);
  }
  async function advice() {
    const memberA = await member('01-member-1','member-1','open');
    await checkMenu();
    const first = await host('02-host-1-baseline','host-1');
    const other = await host('03-host-2-baseline','host-2');
    const memberB = await member('04-member-2-before','member-2','switch');
    const baseline = memberA && memberB && first.valid && other.valid && equal(first.ids,[1]) && equal(other.ids,[1]);
    if(mode==='submit-member-2-once') {
      requireFact(baseline && ok, 'no-write-baseline-differs');
      await submitOnce();
    }
    const expected = mode==='submit-member-2-once' ? [1,2] : first.ids;
    const comparison = [];
    for(const [name,id,action] of [['07-host-1','host-1','switch'],['08-host-1-reload','host-1','reload'],
      ['09-host-2','host-2','switch'],['10-host-2-reload','host-2','reload']]) {
      const result = await host(name,id,action);
      comparison.push({id,action,...result});
    }
    observe('same-records-across-hosts',{expected,comparison},comparison.every(r=>r.valid && equal(r.ids,expected)));
    await member('11-member-2-return','member-2','switch');
    await member('12-member-2-reload','member-2','reload');
    await member('13-member-1-return','member-1','switch');
    await member('14-member-1-reload','member-1','reload');
    await host('15-host-1-final','host-1');
  }
  async function frameRead(label,id,action) {
    stepTo(label);
    const caps=await enter(id,action);
    const reads=await readsSince(started,{operation:'latestResult',syntheticActor:id,summarizeRows:summarize});
    const record=frame.locator('[data-aisep-entity="calc"][data-aisep-id="2"]:visible');
    await record.waitFor({state:'visible'});
    const shown = {};
    for(const key of Object.keys(allowedValues)) shown[key] = await record.locator(`[data-aisep-field="${key}"]:visible`).innerText();
    const meter = await record.getByText('米',{exact:true}).isVisible();
    const exactRead=reads.every(r=>r.http===200 && r.status==='ok' && r.rowCount===1 && r.observed[0].id===2 && equal(r.observed[0].values,allowedValues));
    const exactDisplay=Object.keys(allowedValues).every(k=>shown[k]===String(allowedValues[k]));
    observe('last-result',{reads,shown,meter,exactRead,exactDisplay,shot:await capture(label)},
      equal(caps.queries,['latestResult']) && exactRead && exactDisplay && meter);
  }
  async function frameChecks() {
    await frameRead('01-before','maker-1','open');
    await checkMenu();
    stepTo('02-empty-count');
    const w=frame.getByLabel('内框宽（厘米）',{exact:true}),h=frame.getByLabel('内框高（厘米）',{exact:true}),n=frame.getByLabel('框数',{exact:true});
    const submit=frame.getByRole('button',{name:'计算总用料',exact:true});
    await w.fill('23'); await h.fill('41'); await n.fill('');
    await n.press('Tab');
    requireFact(await isFocused(submit) && await n.inputValue()==='', 'tab-or-empty-count');
    const from=mark(),start=requestCounts();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);
    const message = await frame.getByText('请填写框数',{exact:true}).isVisible();
    const preserved = await w.inputValue()==='23' && await h.inputValue()==='41' && await n.inputValue()==='';
    const focusReturned=await isFocused(n);
    const shot=await capture(step);
    const to=mark(),end=requestCounts();
    observe('empty-count',{keyboard:'Tab, Enter',from,to,start,end,message,preserved,focusReturned,shot},
      equal(start,{sent:0,blocked:0}) && equal(end,start) && message && preserved && focusReturned);
    await frameRead('03-reload','maker-1','reload');
    await frameRead('04-second-maker','maker-2','switch');
    await frameRead('05-second-maker-reload','maker-2','reload');
    await frameRead('06-first-maker-return','maker-1','switch');
  }
  try {
    stepTo('service');
    observe('service',{before,mode,initialActor});
    if(caseId==='advice') await advice(); else await frameChecks();
    stepTo('service-end');
    const count=requestCounts();
    observe('service-end',{after:await checkService(archived),count},equal(count,{sent:mode==='read'?0:1,blocked:0}));
    // This value only describes the observations above. Policy and wording assessments are reported separately.
    return ok?'passed':'failed';
  } catch(error) {
    const code=error.trialCode ?? (error.code==='EEXIST'?'existing-write-intent':error.name==='TimeoutError'?'visible-control-timeout':
      error.message==='missing-page-response'?'no-response-for-expected-actor':error.message.includes('strict mode violation')?'ambiguous-control':'other');
    const location=error.stack?.split('\n').find(line=>line.includes('trial-identities.mjs:'))?.match(/trial-identities\.mjs:\d+:\d+/)?.[0];
    observe('interrupted',{code,location,step,counts:requestCounts(),shot:await capture('99-interrupted').catch(()=>null)});
    return 'blocked';
  }
});
const summary={caseId,runId,mode,outcome:report.outcome,stop:report.stop,pageErrors:report.pageErrors,blocked:report.blockedRequests,
  observations:report.steps.map(s=>[s.step,s.observation,s.passed??s.code??'-']),captures:report.captures.length,
  commands:report.requests.filter(x=>x.method==='command')};
console.log(JSON.stringify(summary,null,2));
if(report.outcome!=='passed') process.exitCode=1;
