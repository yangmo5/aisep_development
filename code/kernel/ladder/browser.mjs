import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { commandInput, unionReads } from './checks.mjs';
import { createKernelHttp } from '../http.mjs';

// A freshly swapped sandbox can render before Chrome routes pointer events to it.
// Wait for a real hit inside the frame. Never retry a click or synthesize a submission.
export async function aimAt(control) {
  const until = performance.now() + 3000;
  do {
    await control.hover();
    // In quirks mode a bare :hover does not match non-links. Qualify the element type.
    if (await control.evaluate(el=>el.matches(el.localName + ':hover'))) return control;
  } while (performance.now() < until);
  throw new Error('Desktop pointer did not reach the target in the frame');
}

const timeout=10000;
const controls=':is(input:not([type=submit],[type=button],[type=hidden],[type=reset],[type=image]),textarea,select):visible';

async function actionScope(frame,button,id) {
  const tagged=button.locator('xpath=ancestor::*[@data-aisep-command][1]');
  if (await tagged.count()) {
    assert.equal(await tagged.getAttribute('data-aisep-command'),id);
    return tagged;
  }
  const region=button.locator('xpath=ancestor::*[self::form or self::section][1]');
  return await region.count() ? region : frame;
}

// Wait for this field in the button's own operation, even if another operation
// already has an identically named input. Only a real radio group can be plural.
async function fillControl(scope,term,field,value) {
  const named=scope.locator(`${controls}:is([data-aisep-input="${field}"],[name="${field}"],[id="${field}"])`);
  const labeled=scope.getByLabel(term,{exact:true}).and(scope.locator(controls));
  const box=named.or(labeled);
  await box.first().waitFor();
  const describe=()=>box.evaluateAll(els=>els.map(el=>({type:el.type,value:el.value,checked:el.checked,
    sameGroup:Boolean(el.name && el.name===els[0].name && el.form===els[0].form)})));
  const entries=await describe();
  const radio=entries.every(e=>e.type==='radio');
  assert.ok(entries.length===1 || (radio && entries.length && entries.every(e=>e.sameGroup)),`Non-unique control for ${field}`);
  const [{type}]=entries;
  let text=String(value);
  if (radio) {
    const options=entries.flatMap((e,i)=>e.value===text ? [i] : []);
    assert.equal(options.length,1,`Non-unique radio choice for ${field}`);
    await box.nth(options[0]).check();
  } else if (type==='select-one') await box.selectOption({value:text});
  else if (type==='checkbox') {
    assert.equal(typeof value,'boolean',`Expected a boolean for ${field}`);
    await box.setChecked(value);
  } else {
    if (type==='datetime-local') text=await box.evaluate((el,value)=>{
      // Use the browser's offset at the requested instant (including DST). Let Chrome
      // serialize the local value with exactly the precision supported by this input.
      const date=new Date(value), local=el.cloneNode();
      local.valueAsNumber=date.getTime()-date.getTimezoneOffset()*60000;
      return local.value;
    },value);
    await box.fill(text);
  }
  // A later change handler can replace or reset any earlier input. Never submit a
  // different value in the hope that retrying the click will fix it.
  return async()=>{
    const current=await describe();
    const diagnostic=`Control value changed for ${field}`;
    assert.equal(current.length,entries.length,`Non-unique control for ${field}`);
    assert.ok(current.every(e=>e.type===type),diagnostic);
    if (radio) assert.deepEqual(current.filter(e=>e.checked).map(e=>e.value),[text],diagnostic);
    else if (type==='checkbox') assert.equal(current[0].checked,value,diagnostic);
    else if (type==='datetime-local') assert.equal(await box.evaluate(el=>Date.parse(el.value)),Date.parse(value),diagnostic);
    else assert.equal(current[0].value,text,diagnostic);
  };
}


function normalizedText(value) {
  return String(value).replace(/\s+/gu,' ').trim();
}

function visibleValuePresent(texts,value) {
  const expected=normalizedText(value);
  if (!expected) return texts.some(text=>text==='');
  if (texts.some(text=>normalizedText(text)===expected)) return true;
  // Numbers and booleans commonly sit beside a label. Token comparison avoids
  // accepting 1 as evidence for 10 while keeping punctuation around a value legal.
  if (typeof value==='number' || typeof value==='boolean') {
    const tokens=texts.flatMap(text=>normalizedText(text).split(/[\s,;:：，；()[\]{}]+/u).filter(Boolean));
    return tokens.includes(expected);
  }
  return false;
}

async function installDesktopSettler(frame) {
  await frame.evaluate(() => {
    const state=window.__aisepDesktopSettle ?? {started:performance.now(),last:performance.now()};
    if (!state.observer) {
      state.observer=new MutationObserver(() => { state.last=performance.now(); });
      state.observer.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
    }
    window.__aisepDesktopSettle=state;
  });
}

async function startDesktopSettle(frame) {
  await frame.evaluate(() => {
    const state=window.__aisepDesktopSettle;
    if (state) { state.started=performance.now(); state.last=state.started; }
  });
}

async function waitForDesktopSettle(frame) {
  await frame.waitForFunction(() => {
    const state=window.__aisepDesktopSettle;
    return state && performance.now()-state.started >= 500 && performance.now()-state.last >= 150;
  }, undefined, {timeout:3000});
}

function watchPageReads(page,url,queryIds) {
  const requests=new Map();
  const reads=[];
  let sequence=0, commandSequence=0, currentCommandId='', commandResponseSeen=false, resolveFirst;
  const first=new Promise(resolve=>{ resolveFirst=resolve; });
  const onRequest=request => {
    const number=++sequence;
    requests.set(request,number);
    if (request.method()==='POST' && request.url()===`${url}/api/cmd/${currentCommandId}`) commandSequence=number;
  };
  const onResponse=response => {
    if (response.request().method()==='POST' && response.url()===`${url}/api/cmd/${currentCommandId}`) {
      commandResponseSeen=true;
      return;
    }
    const number=requests.get(response.request());
    if (!commandResponseSeen || !number || number<=commandSequence || response.request().method()!=='GET') return;
    const match=new URL(response.url());
    const matchId=match.pathname.match(/^\/api\/q\/([A-Za-z][A-Za-z0-9_]*)$/u)?.[1];
    if (!queryIds.has(matchId)) return;
    response.json().then(value => {
      reads.push({id:matchId,value});
      resolveFirst();
    }).catch(() => {});
  };
  page.on('request',onRequest);
  page.on('response',onResponse);
  return {
    arm(id) { currentCommandId=id; },
    async wait() {
      let timer;
      try {
        await Promise.race([first,new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new Error('Browser page did not re-read the written record')),3000);
        })]);
      } finally { clearTimeout(timer); }
      await new Promise(resolve=>setTimeout(resolve,150));
      return reads.slice();
    },
    close() { page.off('request',onRequest); page.off('response',onResponse); },
  };
}

export async function desktop({ dir, level, contract, uiFile, externDir, binding, trial, browserNow, now, timezoneId }) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  const { actors } = binding;
  const task = level.browser;
  const by = task?.by ?? level.checks.find(s=>s.by && !level.actors[s.by].outside)?.by;
  const switchFrom = task?.switchFrom;
  let app, page, pageReads;
  try {
    const filename = join(dir, 'desktop.sqlite');
    if (trial) copyFileSync(trial, filename);
    app = createKernelHttp({ contract, externDir, uiFile, actors, filename, now:task ? browserNow : now });
    await app.listen();
    const url = app.url();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId });
    page.setDefaultTimeout(timeout);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === url) return route.continue();
      errors.push('external request');
      return route.abort();
    });
    const frame = page.frameLocator('iframe');
    async function openAs(actor) {
      await page.context().addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
        url, httpOnly: true, sameSite: 'Strict' }]);
      const [read] = await Promise.all([
        page.waitForResponse(r => r.url().startsWith(`${url}/api/`) && r.request().method() === 'GET'),
        page.goto(`${url}/`),
      ]);
      assert.equal(read.status(), 200);
      await frame.locator('body').waitFor();
    }
    if (switchFrom) await openAs(actors[switchFrom]);
    if (!task) {
      // A change may only affect reads. Exercise a real page query on the adopted database.
      const [response] = await Promise.all([
        page.waitForResponse(r=>r.url().startsWith(`${url}/api/q/`) && r.request().method()==='GET' && r.ok()),
        openAs(actors[by]),
      ]);
      const result=await response.json();
      assert.equal(result.status,'ok');
      const query=contract.queries.find(q=>q.id===new URL(response.url()).pathname.split('/').at(-1));
      assert.ok(query);
      if (result.rows.length) await frame.locator(`[data-aisep-entity="${query.entity}"][data-aisep-id="${result.rows[0]._id}"]`).first().waitFor();
      assert.deepEqual(errors,[]);
      await page.screenshot({path:join(dir,'desktop.png')});
      return {passed:true,by,query:query.id,screenshot:'desktop.png'};
    }
    await openAs(actors[by]);
    const uiFrame=page.frames().find(candidate=>candidate.url().startsWith(`${url}/ui/`));
    assert.ok(uiFrame,'The generated page frame must be present');
    await installDesktopSettler(uiFrame);
    const {id,inputs,entity}=binding.actions[task.do];
    const expected=commandInput(binding,task);
    const button=frame.getByRole('button',{name:binding.button,exact:true});
    await button.waitFor({state:'visible'});
    assert.equal(await button.count(),1,'The bound action button must be unique');
    const scope=await actionScope(frame,button,id);
    const verify=[];
    for (const term of Object.keys(task.input ?? {})) {
      const field=inputs[term];
      verify.push(await fillControl(scope,term,field,expected[field]));
    }
    await aimAt(button);
    for (const check of verify) await check();
    await startDesktopSettle(uiFrame);
    pageReads=watchPageReads(page,url,new Set(binding.queries.filter(q=>q.entity===entity).map(q=>q.id)));
    pageReads.arm(id);
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === `${url}/api/cmd/${id}` && r.request().method() === 'POST'),
      button.click(),
    ]);
    const submitted=response.request().postDataJSON();
    for (const [field,value] of Object.entries(expected)) assert.equal(submitted[field],value);
    const result = await response.json();
    assert.equal(result.status, 'ok');
    const row = frame.locator(`[data-aisep-entity="${entity}"][data-aisep-id="${result.id}"]`);
    assert.ok(Number.isSafeInteger(result.id) && result.id>0);
    const queries=binding.queries.filter(q=>q.entity===entity);
    assert.ok(queries.length);
    const readResults=await pageReads.wait();
    pageReads.close();
    pageReads=null;
    const reads=queries.map(q=>readResults.find(read=>read.id===q.id)?.value ?? {status:'denied',code:'ROLE'});
    const actual=unionReads(queries,reads,binding.outside?.includes(task.by)===true);
    assert.equal(actual.status,'ok');
    await waitForDesktopSettle(uiFrame);
    const visible=actual.rows.length>0;
    const rowSelector=`[data-aisep-entity="${entity}"][data-aisep-id="${result.id}"]`;
    if (visible || binding.compare?.length) {
      assert.deepEqual(actual.rows.map(r=>r.id),[result.id]);
      await row.waitFor({state:'visible'});
      const visibleTexts=await row.evaluate((element,aliases)=>{
        const texts=node=>{
          const result=[];
          const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
          for(let current=walker.nextNode();current;current=walker.nextNode()) {
            const parent=current.parentElement;
            if (parent && parent.getClientRects().length && getComputedStyle(parent).visibility!=='hidden') result.push(current.nodeValue);
          }
          return result;
        };
        const fields=Object.fromEntries(aliases.map(alias=>[alias,[]]));
        for (const node of element.querySelectorAll('[data-aisep-field]')) {
          const field=node.getAttribute('data-aisep-field');
          if (Object.hasOwn(fields,field) && node.getClientRects().length && getComputedStyle(node).visibility!=='hidden') fields[field].push(...texts(node));
        }
        return {all:texts(element),fields};
      },[...new Set([
        ...(binding.compare ?? []),
        ...binding.queries.filter(q=>q.entity===entity).flatMap(q=>Object.values(q.fields)),
      ])]);
      for (const name of binding.compare ?? []) {
        const query=binding.queries.find(q=>q.entity===entity && Object.hasOwn(q.fields,name));
        const field=query?.fields[name];
        const translated=binding.enums?.[entity]?.[field]?.[task.input[name]] ?? task.input[name];
        assert.equal(actual.rows[0][name],translated);
        if (Object.hasOwn(task.input,name)) {
          const fieldTexts=visibleTexts.fields[name] ?? visibleTexts.fields[field];
          assert.ok(visibleValuePresent(fieldTexts?.length ? fieldTexts : visibleTexts.all,task.input[name]),`Visible record does not show ${name}`);
        }
      }
      assert.equal(await row.count(),1);
    } else {
      const count=await frame.locator(rowSelector).count();
      if (count) throw new Error('Unexpected invisible record in the rendered page');
    }
    assert.deepEqual(errors, []);
    await page.screenshot({ path: join(dir, 'desktop.png') });
    return { passed: true, switchFrom, by, entity, id: result.id, visible, screenshot: 'desktop.png' };
  } catch (error) {
    await page?.screenshot({ path: join(dir, 'desktop-failed.png'), timeout: 3000 }).catch(() => {});
    throw error;
  } finally {
    pageReads?.close();
    await browser.close();
    await app?.close();
  }
}
