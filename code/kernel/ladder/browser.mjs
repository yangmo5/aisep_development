import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { commandInput, unionReads } from './checks.mjs';
import { createKernelHttp, queryArgs } from '../http.mjs';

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
  let entries=await describe();
  let radio=entries.every(e=>e.type==='radio');
  assert.ok(entries.length===1 || (radio && entries.length && entries.every(e=>e.sameGroup)),`Non-unique control for ${field}`);
  // A native minute-of-day control retains an explicit numeric fallback for
  // values outside the clock range. Do not treat ordinary numeric controls as clocks.
  if (entries.length===1 && entries[0].type==='time' && Number.isSafeInteger(value) && (value<0 || value>1440)) {
    const raw=box.locator('xpath=..').locator('[data-aisep-minute-raw]');
    assert.equal(await raw.count(),1,`No numeric control for ${field}`);
    await aimAt(raw);
    await raw.click();
    entries=await describe();
    radio=entries.every(e=>e.type==='radio');
    assert.equal(entries.length,1,`Non-unique control for ${field}`);
  }
  const [{type}]=entries;
  const clock=type==='time' && Number.isSafeInteger(value) && value>=0 && value<=1440;
  const clockText=clock ? `${String(Math.floor(value/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}` : undefined;
  let boundary;
  let text=String(value);
  if (radio) {
    const options=entries.flatMap((e,i)=>e.value===text ? [i] : []);
    assert.equal(options.length,1,`Non-unique radio choice for ${field}`);
    const choice=box.nth(options[0]);
    if (!entries[options[0]].checked) await aimAt(choice);
    await choice.check();
  } else if (type==='select-one') await box.selectOption({value:text});
  else if (type==='checkbox') {
    assert.equal(typeof value,'boolean',`Expected a boolean for ${field}`);
    if (entries[0].checked!==value) await aimAt(box);
    await box.setChecked(value);
  } else if (clock && value===1440) {
    boundary=box.locator('xpath=..').locator('[data-aisep-time-boundary="1440"]');
    assert.equal(await boundary.count(),1,`No end-of-day control for ${field}`);
    await aimAt(boundary);
    await boundary.click();
    text='';
  } else {
    if (clock) text=clockText;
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
  const verify=async()=>{
    const current=await describe();
    const diagnostic=`Control value changed for ${field}`;
    assert.equal(current.length,entries.length,`Non-unique control for ${field}`);
    assert.ok(current.every(e=>e.type===type),diagnostic);
    if (radio) assert.deepEqual(current.filter(e=>e.checked).map(e=>e.value),[text],diagnostic);
    else if (type==='checkbox') assert.equal(current[0].checked,value,diagnostic);
    else if (boundary) {
      assert.equal(current[0].value,'',diagnostic);
      assert.equal(await boundary.getAttribute('aria-pressed'),'true',diagnostic);
    }
    else if (type==='datetime-local') assert.equal(await box.evaluate(el=>Date.parse(el.value)),Date.parse(value),diagnostic);
    else assert.equal(current[0].value,text,diagnostic);
  };
  if (clock) verify.clockText=clockText;
  return verify;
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
    // Explicit labels are checked separately. Never take a number from a different label.
    const tokens=texts.flatMap(text=>normalizedText(text).split(' · '))
      .filter(part=>!/^\D[^:：=]*[:：=]/u.test(part))
      .flatMap(part=>part.split(/[\s,;:：，；()[\]{}]+/u).filter(Boolean));
    return tokens.includes(expected);
  }
  return false;
}

// Observe the browser's own reads, not the verifier's HTTP client. Mark the
// request at its start so late responses from startup cannot satisfy the check.
function watchPageReads(page,url,command,queries,contract) {
  const ready=new Map(queries.map(({id},i)=>[id,{id,i,...Promise.withResolvers()}]));
  const pending=new WeakMap();
  let committed=false, writes=0;
  const onRequest=request=>{
    if (request.method()==='POST' && request.url().startsWith(`${url}/api/cmd/`)) writes++;
    if (!committed || request.method()!=='GET') return;
    const {origin,pathname,searchParams}=new URL(request.url());
    const id=pathname.match(/^\/api\/q\/([A-Za-z][A-Za-z0-9_]*)$/u)?.[1];
    const entry=ready.get(id);
    if (origin!==url || !entry) return;
    entry.requested=true;
    // A detail request may precede the list but cannot replace it.
    if (queryArgs(contract.queries.find(q=>q.id===id),searchParams).id!==undefined) entry.detail=true;
    else pending.set(request,entry);
  };
  const onResponse=response=>{
    const request=response.request();
    if (request.method()==='POST' && response.url()===`${url}/api/cmd/${command}`) committed=true;
    pending.get(request)?.resolve(response);
  };
  page.on('request',onRequest);
  page.on('response',onResponse);
  const checkWrites=()=>{
    assert.equal(writes,1,'Expected exactly one command from the click');
    for (const entry of ready.values()) assert.ok(!(entry.denied && entry.requested),`Page attempted a ROLE-denied read of ${entry.id}`);
  };
  return {
    checkWrites,
    async verify(reference) {
      const allowed=[...ready.values()].filter(e=>reference[e.i].status==='ok');
      for (const entry of ready.values()) entry.denied=reference[entry.i].code==='ROLE';
      checkWrites();
      // A write-only user must not issue a forbidden read. For every accessible
      // projection, a post-command read must match its same-identity reference.
      if (!allowed.length) return;
      const groups=[];
      for (const entry of allowed) {
        const {id,roles,sources,...projection}=contract.queries.find(q=>q.id===entry.id);
        const value=reference[entry.i];
        // Two authorized aliases can serve the same projection. Never infer
        // equivalence from coincidentally equal rows or an empty result alone.
        const group=groups.find(g=>isDeepStrictEqual(projection,g.projection) && isDeepStrictEqual(value,g.value));
        if (group) group.entries.push(entry);
        else groups.push({projection,value,entries:[entry]});
      }
      const checks=groups.map(async ({entries,value})=>{
        const response=await Promise.race(entries.map(e=>e.promise));
        const actual=await response.json();
        checkWrites();
        assert.deepEqual(actual,value,`Page re-read differs from full query ${entries[0].id}`);
        for (const entry of entries) entry.checked=true;
      });
      let timer;
      try {
        const deadline=new Promise((_,reject)=>{
          timer=setTimeout(()=>{
            const missing=allowed.filter(e=>!e.checked);
            const reason=missing.some(e=>e.detail) ? 'Incomplete page re-read for' : 'Browser page did not re-read';
            reject(new Error(`${reason} ${missing.map(e=>e.id).join(', ')}`));
          },3000);
        });
        await Promise.race([Promise.all(checks),deadline]);
      } finally { clearTimeout(timer); }
    },
    close() { page.off('request',onRequest); page.off('response',onResponse); },
  };
}

async function checkRenderedRows(frame,entity,rows,id,visible) {
  const selector=`[data-aisep-entity="${entity}"][data-aisep-id]`;
  const expected=rows.map(row=>String(row.id)).sort();
  // Start the quiet interval at the last required page response. Also wait for
  // the expected ids, since a quiet page may still have a deferred render.
  await frame.evaluate(()=>{
    const started=performance.now();
    const state={started,last:started};
    state.observer=new MutationObserver(()=>{state.last=performance.now();});
    state.observer.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
    window.__aisepDesktopSettle=state;
  });
  try {
    await frame.waitForFunction(({selector,expected})=>{
      const {started,last}=window.__aisepDesktopSettle;
      if (performance.now()-started<500 || performance.now()-last<150) return false;
      const found=new Set([...document.querySelectorAll(selector)].map(el=>el.dataset.aisepId));
      return expected.every(key=>found.has(key));
    },{selector,expected},{timeout:3000});
  } catch (error) {
    if (error.name!=='TimeoutError') throw error;
    throw new Error('Rendered records did not settle to the authorized list',{cause:error});
  } finally {
    await frame.evaluate(()=>{window.__aisepDesktopSettle.observer.disconnect(); delete window.__aisepDesktopSettle;});
  }
  const ids=els=>els.map(el=>el.dataset.aisepId).sort();
  const all=await frame.locator(selector).evaluateAll(ids);
  if (!visible && all.includes(String(id))) throw new Error('Unexpected invisible record in the rendered page');
  // Compare multisets, including any duplicate or hidden DOM copies.
  assert.deepEqual(all,expected,'Rendered records differ from authorized query');
  assert.deepEqual(await frame.locator(`${selector}:visible`).evaluateAll(ids),expected,'Rendered records are hidden');
}

function renderedValues(element) {
  const fields=Object.create(null), unmarked=[], badges=[];
  for (const node of element.querySelectorAll('[data-aisep-field]')) fields[node.dataset.aisepField]=[];
  const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
  const range=document.createRange();
  for(let node=walker.nextNode();node;node=walker.nextNode()) {
    const parent=node.parentElement;
    if (!parent?.getClientRects().length || !parent.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue;
    if (parent.closest('select,option,textarea,button')) continue;
    if (parent.closest('[data-aisep-entity][data-aisep-id]')!==element) continue;
    range.selectNodeContents(node);
    const {width,height}=range.getBoundingClientRect();
    if (!width || !height || /^rgba\(.*?, 0\)$/u.test(getComputedStyle(parent).color)) continue;
    if (parent.matches('.tag,[role=status]') && parent.childNodes.length===1) badges.push(node.nodeValue);
    const field=parent.closest('[data-aisep-field]');
    if (field && element.contains(field)) (fields[field.dataset.aisepField]??=[]).push(node.nodeValue);
    else unmarked.push(node.nodeValue);
  }
  return {fields,unmarked,badges,lines:element.innerText.split('\n')};
}

// Only the frozen field description can justify a unit. A matching number
// elsewhere in the request or another column is not evidence for this pair.
function quantitySegment(text,name,value,say) {
  if (text===String(value)) return true;
  const [number,unit,...rest]=text.split(' ');
  if (number!==String(value) || !unit || rest.length || !/^\p{L}+$/u.test(unit)) return false;
  const pattern=new RegExp(`(?<!\\w)${RegExp.escape(normalizedText(name))}\\s*[（(]([^()（）]+)[）)]`,'gu');
  const notes=[...normalizedText(say ?? '').matchAll(pattern)];
  return notes.length===1 && ` ${notes[0][1].trim()}`.endsWith(` ${text}`);
}

// A labelled quantity can fall anywhere within an explicitly stated range.
// A reused view can still display the original unit after a rule-only edit.
function labelledQuantity(actual,name,value,requests) {
  const [number,unit,...extra]=actual.split(' ');
  if (number!==String(value) || extra.length || !unit || !/^\p{L}+$/u.test(unit)) return false;
  const field=RegExp.escape(normalizedText(name));
  const prefix=/^[a-z]/iu.test(name) ? '(?:^|[^a-zA-Z0-9_\\s]\\s*)' : '(?<!\\w)';
  const term=`(?:${prefix}${field}|“${field}”|"${field}")`;
  const pattern=new RegExp(`${term}\\s*[（(]([^()（）]+)[）)]`,'gu');
  const notes=requests.flatMap(text=>[...normalizedText(text ?? '').matchAll(pattern)].map(m=>m[1].trim()));
  if (notes.length!==1) return false;
  if (notes[0]===actual) return true;
  // Only a full range or the unit immediately attached to the numeric type
  // is evidence. Additional conditions must not hide a conflicting bound.
  let found=false;
  for (const clause of notes[0].split(/\s*[,，;；]\s*/u)) {
    const range=/^(\d+)\s*(?:to|到|至|[-–~])\s*(\d+)\s+(\p{L}+)$/u.exec(clause);
    const type=/^(?:正?整数|(?:positive )?integer in )\s*(\p{L}+)$/u.exec(clause);
    if (range && (range[3]!==unit || Number(range[1])>value || value>Number(range[2]))) return false;
    if (type && type[1]!==unit) return false;
    if (range || type) found=true;
  }
  return found;
}

// Only a complete visible text node from this field can supply evidence. The
// rendered line is a boundary check, never a source of text from other nodes.
function labelledValue(texts,lines,name,value,requests) {
  const label=normalizedText(name), expected=normalizedText(value);
  let found=false;
  for (const raw of texts) {
    // Split an ideographic column gap only when another explicit label follows.
    for (const segment of raw.split(/\s+·\s+|\u3000(?=[^:：=\s]+[:：=])/u).map(normalizedText)) {
      const pair=/^([^:：=]+?)\s*[:：=]\s*(.*)$/u.exec(segment);
      if (!pair || pair[1]!==label) continue;
      if (!lines.has(normalizedText(raw))) return false;
      if (pair[2]!==expected && !(Number.isSafeInteger(value) && labelledQuantity(pair[2],name,value,requests))) return false;
      found=true;
    }
  }
  return found || undefined;
}

function enumPair(texts,lines,label,name,value,say) {
  // A DOM node boundary alone need not separate words or numbers on screen.
  // Require the same complete line, with no competing quantity for this label.
  const pairs=texts.map(normalizedText).filter(t=>t.includes(' · ') && t.split(' · ').includes(label));
  if (!pairs.length || new Set(pairs).size!==1 || !lines.some(line=>normalizedText(line)===pairs[0])) return false;
  const parts=pairs[0].split(' · ');
  return parts.length===2 && quantitySegment(parts[0]===label ? parts[1] : parts[0],name,value,say);
}

async function checkEcho(row,created,{entity,queries,binding,level,contract,expected,priorView,clockValues}) {
  const {input={},do:action}=level.browser;
  const {inputs}=binding.actions[action];
  const columns=contract.entities.find(e=>e.id===entity).fields;
  const projection=Object.fromEntries(queries.flatMap(q=>Object.entries(q.fields)));
  const required=binding.compare ?? [];
  // For ordinary tasks, only compare input terms explicitly mapped back to
  // readable fields. Never infer a match between unrelated inputs and columns.
  const names=new Set([...required,...Object.keys(input).filter(name=>Object.hasOwn(projection,name) && Object.hasOwn(created,name))]);
  if (!names.size) return;
  const {fields,unmarked,lines,badges}=await row.evaluate(renderedValues);
  // The shared status component can sit beside a labelled field. A separate,
  // visible badge and a space are both required to establish that boundary.
  const bounded=new Set(lines.map(normalizedText));
  for (const line of [...bounded]) for (const badge of badges.map(normalizedText)) {
    if (!badge) continue;
    if (line.startsWith(badge+' ')) bounded.add(line.slice(badge.length+1));
    if (line.endsWith(' '+badge)) bounded.add(line.slice(0,-badge.length-1));
  }
  const display=new Map();
  const terms=Object.keys(input);
  const quantity=terms.length===2 && terms.find(name=>Number.isSafeInteger(input[name]) &&
    input[name]===created[name] && expected[inputs[name]]===created[name] &&
    columns.some(f=>f.id===projection[name] && f.type==='integer'));
  let paired;
  for (const name of names) {
    const field=projection[name], value=input[name];
    const words=binding.enums?.[entity]?.[field];
    const mapped=typeof value==='string' && words && Object.hasOwn(words,value);
    const translated=mapped ? words[value] : value;
    if (required.includes(name)) assert.equal(created[name],translated);
    display.set(name,created[name]===translated ? value : created[name]);
    if (!mapped) continue;
    const column=columns.find(f=>f.id===field);
    assert.ok(column?.type==='enum' && column.values.includes(translated),`Invalid enum mapping for ${name}`);
    assert.equal(expected[inputs[name]],translated,`Submitted option differs for ${name}`);
    assert.equal(created[name],translated,`Stored option differs for ${name}`);
    // A correct label cannot override another option in the same column.
    // Check both the field id and its bound name, including untranslated ids.
    const other=new Set(column.values.filter(id=>id!==translated));
    for (const [label,id] of Object.entries(words)) if (id!==translated) other.add(normalizedText(label));
    const texts=fields[field] && fields[name] ? [...fields[field],...fields[name]] : fields[field] ?? fields[name] ?? unmarked;
    assert.ok(!texts.some(t=>normalizedText(t).split(' · ').some(part=>other.has(part))),`Conflicting options for ${name}`);
    if (quantity && !Object.keys(fields).length &&
      enumPair(unmarked,lines,normalizedText(value),quantity,input[quantity],level.say)) paired=name;
  }
  // A single unlabelled text node can show the complete tuple in input order.
  // Do not use substring matching, or rescue an explicitly marked wrong column.
  const combined=Object.keys(fields).length===0 && display.size>1 &&
    [...display.values()].every(v=>v!=null && normalizedText(v)) &&
    unmarked.some(t=>normalizedText(t)===[...display.values()].map(normalizedText).join(' '));
  for (const [name,echo] of display) {
    const fieldTexts=fields[projection[name]] ?? fields[name];
    const texts=fieldTexts ?? unmarked;
    const requests=[level.say];
    if (priorView?.queries.some(q=>q.entity===entity && q.fields[name]===projection[name])) requests.push(priorView.say);
    const labelled=labelledValue(texts,bounded,name,echo,requests);
    const clock=clockValues.get(name);
    const clockLabelled=clock===undefined ? undefined : labelledValue(texts,bounded,name,clock,requests);
    const clockShown=clock!==undefined && (clockLabelled ?? visibleValuePresent(texts,clock));
    assert.ok((labelled ?? (combined || paired===name || visibleValuePresent(texts,echo))) || clockShown,`Visible record does not show ${name}`);
  }
}

export async function desktop({ dir, level, contract, uiFile, externDir, binding, trial, browserNow, now, timezoneId, priorView }) {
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
    const {id,inputs,entity}=binding.actions[task.do];
    const expected=commandInput(binding,task);
    const button=frame.getByRole('button',{name:binding.button,exact:true});
    await button.waitFor({state:'visible'});
    assert.equal(await button.count(),1,'The bound action button must be unique');
    const scope=await actionScope(frame,button,id);
    const verify=[], clockValues=new Map();
    for (const term of Object.keys(task.input ?? {})) {
      const field=inputs[term];
      const check=await fillControl(scope,term,field,expected[field]);
      verify.push(check);
      if (check.clockText!==undefined) clockValues.set(term,check.clockText);
    }
    await aimAt(button);
    for (const check of verify) await check();
    const queries=binding.queries.filter(q=>q.entity===entity);
    assert.ok(queries.length);
    pageReads=watchPageReads(page,url,id,queries,contract);
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === `${url}/api/cmd/${id}` && r.request().method() === 'POST'),
      button.click(),
    ]);
    const submitted=response.request().postDataJSON();
    for (const [field,value] of Object.entries(expected)) assert.equal(submitted[field],value);
    const result = await response.json();
    assert.equal(result.status, 'ok');
    assert.ok(Number.isSafeInteger(result.id) && result.id>0);
    // This HTTP client shares the actor's cookies, but its reads are independent
    // of the page's filters and do not trigger page request events.
    const reference=await Promise.all(queries.map(async q=>{
      const response=await page.request.get(`${url}/api/q/${q.id}`);
      return response.json();
    }));
    const writeOnly=reference.every(r=>r.status==='denied' && r.code==='ROLE') &&
      !contract.queries.some(q=>q.entity===entity && q.roles.some(r=>actors[by].roles.includes(r)));
    const actual=unionReads(queries,reference,writeOnly);
    assert.equal(actual.status,'ok');
    await pageReads.verify(reference);
    const created=actual.rows.find(r=>r.id===result.id);
    const visible=Boolean(created);
    assert.ok(visible || !binding.compare?.length,'The written record is not readable');
    await checkRenderedRows(uiFrame,entity,actual.rows,result.id,visible);
    if (visible) {
      const row=frame.locator(`[data-aisep-entity="${entity}"][data-aisep-id="${result.id}"]`);
      await checkEcho(row,created,{entity,queries,binding,level,contract,expected,priorView,clockValues});
    }
    pageReads.checkWrites();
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
