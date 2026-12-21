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

export async function desktop({ dir, level, contract, uiFile, externDir, binding, trial, browserNow, now }) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  const { actors } = binding;
  const task = level.browser;
  const by = task?.by ?? level.checks.find(s=>s.by && !level.actors[s.by].outside)?.by;
  const switchFrom = task?.switchFrom;
  let app, page;
  try {
    const filename = join(dir, 'desktop.sqlite');
    if (trial) copyFileSync(trial, filename);
    app = createKernelHttp({ contract, externDir, uiFile, actors, filename, now:task ? browserNow : now });
    await app.listen();
    const url = app.url();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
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
    const {id,inputs,entity}=binding.actions[task.do];
    const expected=commandInput(binding,task);
    const button=frame.getByRole('button',{name:binding.button,exact:true});
    await button.waitFor({state:'visible'});
    assert.equal(await button.count(),1,'The bound action button must be unique');
    // Anchor search to the chosen button. A second form can legitimately use the same
    // command and input names, and an id might also belong to a heading or a label.
    let scope=button.locator('xpath=ancestor::*[@data-aisep-command][1]');
    if (await scope.count()) assert.equal(await scope.getAttribute('data-aisep-command'),id);
    else scope=button.locator('xpath=ancestor::*[self::form or self::section][1]');
    const controls=':is(input:not([type=submit]):not([type=button]):not([type=hidden]),textarea,select):visible';
    const boxes=frame.locator(controls);
    if (Object.keys(expected).length) await boxes.first().waitFor();
    async function find(parent,field,term) {
      const named=parent.locator(`${controls}:is([data-aisep-input="${field}"],[name="${field}"],[id="${field}"])`);
      return await named.count() ? named : parent.getByLabel(term,{exact:true}).and(parent.locator(controls));
    }
    for (const term of Object.keys(task.input ?? {})) {
      const field=inputs[term], value=expected[field];
      let box=await find(scope,field,term);
      if (!await box.count()) box=await find(frame,field,term);
      if (!await box.count() && Object.keys(expected).length===1) box=boxes;
      const types=await box.evaluateAll(elements=>elements.map(el=>el.type));
      if (types.length && types.every(type=>type==='radio')) {
        const match=await box.evaluateAll((elements,value)=>elements.flatMap((el,i)=>el.value===value ? [i] : []),String(value));
        assert.equal(match.length,1,`Non-unique radio choice for ${field}`);
        await box.nth(match[0]).check();
        continue;
      }
      assert.equal(types.length,1,`Non-unique control for ${field}`);
      const [type]=types;
      if (type==='select-one') await box.selectOption({value:String(value)});
      else if (type==='checkbox') await box.setChecked(value);
      else if (type==='datetime-local') await box.fill(String(value).replace(/Z$/u,''));
      else await box.fill(String(value));
    }
    await aimAt(button);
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
    const reads = await Promise.all(queries.map(async q => {
      const response = await page.request.get(`${url}/api/q/${q.id}?_id=${result.id}`);
      return response.json();
    }));
    // The desktop follows the current identity's actual visibility. Only frozen tasks require self-read.
    assert.ok(queries.length);
    const actual=unionReads(queries,reads,!binding.compare?.length);
    assert.equal(actual.status,'ok');
    const visible=actual.rows.length>0;
    if (visible || binding.compare?.length) {
      assert.deepEqual(actual.rows.map(r=>r.id),[result.id]);
      await row.waitFor();
      for (const name of binding.compare ?? []) {
        assert.equal(actual.rows[0][name],task.input[name]);
        await row.filter({hasText:task.input[name]}).waitFor();
      }
      assert.equal(await row.count(),1);
    } else assert.equal(await row.count(),0);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: join(dir, 'desktop.png') });
    return { passed: true, switchFrom, by, entity, id: result.id, visible, screenshot: 'desktop.png' };
  } catch (error) {
    await page?.screenshot({ path: join(dir, 'desktop-failed.png'), timeout: 3000 }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    await app?.close();
  }
}
