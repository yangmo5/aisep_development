import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {engineeringFixture,collection,memberPrice,taskFixture} from './effect-handoff-fixture.mjs';
import {buildApplicationScaffold,seedApplicationScaffold,MODEL_AUTHORED_FILES} from '../server/harness/application-scaffold-seeder.mjs';
import {openBrowser,resolveBrowserPath} from '../server/engine2/browser.mjs';
import {buildDevelopmentTaskPlan} from '../server/engine2/development-task-plan.mjs';
import {dispatchApplicationChecks} from '../server/engine2/application-check-dispatch.mjs';
import {writeDevelopmentInput} from '../server/engine2/requirements-package-adapter.mjs';
import {fileHash,sha256,saveApplicationDispatch,verifiedDispatchForPublication} from '../server/core/publication-record.mjs';
import {verifiedEffectRows} from '../server/engine2/presentation-effect-evidence.mjs';

function application(t,fixture=engineeringFixture()){
  const root=createTempDir('effect-application-');
  t.after(()=>removeTempDir(root));
  const scaffold=buildApplicationScaffold(fixture);
  for(const file of scaffold.files){
    const target=path.join(root,file.path);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,file.bytes);
  }
  return {root,scaffold,profile:fixture.profile,cwd:path.join(root,'application')};
}

test('the formal SQLite repository keeps the collection counter across reopen and rejected writes',async t=>{
  const {cwd,root,profile}=application(t);
  const baseline=execFileSync(process.execPath,['tests/run-checks.mjs'],{cwd:root,encoding:'utf8',windowsHide:true});
  assert.match(baseline,/PASS [1-9]\d* baseline checks/);
  const repository=await import(pathToFileURL(path.join(cwd,'lib/repository.mjs')));
  const name=path.join(root,'isolated.sqlite');
  let db=new DatabaseSync(name);
  try{
    db.exec(profile.contract.database.schemaSql);
    const add=(roles)=>repository.executeCommand(db,'action.collection.add',
      {'add.f1':'青釉杯','add.f2':3650,'add.f3':123,'add.f4':'https://example.invalid/'},{roles});
    assert.equal(add(['role.owner']).status,'allowed');
    db.close();db=new DatabaseSync(name);
    assert.equal(add([]).status,'denied');
    assert.equal(add(['role.owner']).status,'allowed');
    const state=repository.loadWorld(db);
    assert.equal(state['field.collection.lastId'],2);
    assert.deepEqual(state['field.collection.rows'].map(r=>[r.rowId,r.f2]),[[1,3650],[2,3650]]);
  }finally{db.close();}
});

async function waitUntil(check,diagnostic){
  for(let n=0;n<100;n++){
    const result=await check();
    if(result)return result;
    await delay(50);
  }
  assert.fail(await diagnostic());
}

const desktop={skip:!resolveBrowserPath() && 'Desktop Chromium is unavailable',timeout:60000};
async function withDesktop({root,cwd,scaffold},exercise,existingData,form='[data-operation="action.collection.add"]'){
  assert.equal(scaffold.prefilled,true);
  const data=existingData??path.join(root,'empty-store'),downloads=path.join(root,'downloads');
  if(!existingData)fs.mkdirSync(data);
  fs.mkdirSync(downloads);
  const manage=(...args)=>execFileSync(process.execPath,['manage.mjs',...args,'--data-dir',data],{cwd,windowsHide:true});
  manage('migrate');
  if(!existingData)manage('user','add','--username','sample','--password','Synthetic-User-1','--roles','role.owner');
  const app=spawn(process.execPath,['server.mjs','--host','127.0.0.1','--port','0','--data-dir',data],
    {cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let browser;
  try{
    const lines=createInterface({input:app.stdout});
    const [line]=await once(lines,'line',{signal:AbortSignal.timeout(6000)});
    const origin=`http://127.0.0.1:${JSON.parse(line).port}`,url=origin+'/health?item=1&kind=2';
    browser=await openBrowser();
    const page=browser.session;
    await page.setViewport({width:1280,height:800});
    await page.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    const waitFor=expression=>waitUntil(()=>page.eval(expression),async()=>`${expression} | ${await page.eval('document.body.innerText')} | ${JSON.stringify(await page.drainConsole())}`);
    await page.open(origin);
    await waitFor('!!document.querySelector("#login")?.onsubmit');
    await page.fill('[name="username"]','sample');await page.fill('[name="password"]','Synthetic-User-1');
    await page.click('#login button');
    await waitFor(`!!document.querySelector('${form}')`);
    const submit=async values=>{
      for(const [index,value] of values.entries())await page.fill(`[name="add.f${index+1}"]`,value);
      await page.click(form+' button');
    };
    const download=async()=>{
      await page.click('button[data-effect="download.csv"]');
      const file=await waitUntil(()=>fs.readdirSync(downloads).find(f=>f.endsWith('.csv')),async()=>'Missing downloaded file');
      return fs.readFileSync(path.join(downloads,file),'utf8');
    };
    return await exercise({page,submit,waitFor,download,data,downloads,origin,url,form});
  }finally{
    try{await browser?.close();}finally{
      if(app.exitCode===null){const exited=once(app,'exit');app.kill();await exited;}
    }
  }
}

// Real application and observation bytes, isolated run metadata and no certificate or publication.
async function dispatchDesktop(app,fixture,observe){
  const plan=buildDevelopmentTaskPlan(fixture),root=app.root;
  const {sha256:inputSha256}=writeDevelopmentInput(root,fixture.developmentInput);
  const binding={projectId:'synthetic',runId:'isolated',attempt:1,planHash:plan.planHash,inputHash:plan.source.inputHash,
    developmentInputSha256:inputSha256,profileHash:fixture.profile.profileHash};
  const run={id:binding.runId,executor:'deepseek',rdl:{developmentInputHash:inputSha256}};
  const store={runDir:()=>root,readRun:()=>run,updateRun:(_p,_r,data)=>Object.assign(run,data)};
  const files=plan.nodes.find(n=>n.id==='application.assembly').outputs.map(o=>({path:o.path,sha256:fileHash(path.join(root,o.path))}));
  const currentFiles=app.scaffold.files.map(f=>({path:f.path,sha256:sha256(f.bytes)}));
  const checker={id:'test.desktop',environment:'desktop-browser.foreground',exclusiveResource:'isolated-tab',
    sha256:fileHash(new URL(import.meta.url)),kinds:Object.keys(observe),async run({effect}){
      const {expected,actual}=await observe[effect.kind]();
      const evidence=path.join(root,effect.id+'.json');
      fs.writeFileSync(evidence,JSON.stringify({binding,effect,expected,actual}));
      return {expectedHash:sha256(expected),observedHash:sha256(actual),evidenceHash:fileHash(evidence)};
    }};
  let pin;
  await dispatchApplicationChecks({plan,binding,files,currentFiles,gates:true,resources:true,policy:true,
    registered:fixture.profile.contract.verification.suites,effectCheckers:[checker],
    save:row=>{pin=saveApplicationDispatch(store,row);},verify:()=>({testOnly:true})});
  const read=()=>verifiedDispatchForPublication({...binding,store,plan,pin,inputSha256});
  const rows=verifiedEffectRows(plan,binding,read(),files);
  assert.equal(rows.length,Object.keys(observe).length);
  for(const row of rows)assert.equal(fileHash(path.join(root,row.effectId+'.json')),row.evidenceHash);
  fs.appendFileSync(path.join(root,'harness','attempt-1','application-dispatch.json'),' ');
  assert.equal(read(),null);
}

test('desktop application saves, reloads, downloads actual CSV bytes and opens the stored URL by click and Enter',desktop,async t=>{
  const fixture=taskFixture(),app=application(t,fixture);
  await withDesktop(app,async({page,submit,waitFor,download,origin,url,form})=>{
    await submit(['青釉杯,"甲"','36.501','1.23',url]);
    await waitFor('document.querySelector("#notice").classList.contains("error")');
    assert.equal(await page.eval('document.querySelectorAll("tbody tr").length'),0);
    assert.equal(await page.eval(`document.querySelector('[name="add.f2"]').value`),'36.501');
    await submit(['青釉杯,"甲"','36.50','1.23',url]);
    await waitFor('document.querySelectorAll("tbody tr").length===1');
    await submit(['素陶盘','0.01','-0.05','javascript:void(0)']);
    await waitFor('document.querySelector("#notice").textContent.includes("HTTP")');
    assert.equal(await page.eval('document.querySelectorAll("tbody tr").length'),1);
    assert.equal(await page.eval(`document.querySelector('[name="add.f1"]').value`),'素陶盘');
    await page.fill('[name="add.f4"]',origin+'/health?item=2');
    await page.click(form+' button');
    await waitFor('document.querySelectorAll("tbody tr").length===2');
    await page.open(origin+'/');
    await waitFor('document.querySelectorAll("tbody tr").length===2');
    assert.equal(await page.eval('document.querySelectorAll("tbody a").length'),2);
    assert.equal(await page.eval('document.querySelector("tbody a").textContent'),'青釉杯,"甲"');
    const visit=async activation=>{
      if(activation==='mouse'){
        const point=await page.eval(`(()=>{const a=document.querySelector('tbody a');a.scrollIntoView();const r=a.getBoundingClientRect();return {x:r.x+4,y:r.y+4}})()`);
        for(const type of ['mousePressed','mouseReleased'])await page.send('Input.dispatchMouseEvent',{...point,type,button:'left',clickCount:1});
      }else{
        await page.eval('document.querySelector("tbody a").focus()');
        for(const type of ['keyDown','keyUp'])await page.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      }
      await waitFor(`location.href===${JSON.stringify(url)} && document.body.innerText.includes('ok')`);
      const landed=await page.eval('location.href');
      await page.open(origin+'/');await waitFor('!!document.querySelector("tbody a")');
      return landed;
    };
    await dispatchDesktop(app,fixture,{
      'download.csv':async()=>({actual:await download(),expected:'\uFEFF标题,价格,距离\r\n"青釉杯,""甲""",36.50,1.23\r\n素陶盘,0.01,-0.05\r\n'}),
      'navigate.url':async()=>({actual:JSON.stringify([await visit('mouse'),await visit('keyboard')]),expected:JSON.stringify([url,url])}),
    });
  });
});

test('the same isolated SQLite store and account survive a derived price upgrade, fractional cents and filtered CSV',desktop,async t=>{
  const first=application(t);
  const data=await withDesktop(first,async({submit,waitFor,download,url,data})=>{
    await submit(['青釉杯','36.50','1.23',url]);
    await waitFor('document.querySelectorAll("tbody tr").length===1');
    await submit(['瓷盘','0.05','0.10',url]);
    await waitFor('document.querySelectorAll("tbody tr").length===2');
    assert.equal(await download(),'\uFEFF标题,价格,距离\r\n青釉杯,36.50,1.23\r\n瓷盘,0.05,0.10\r\n');
    return data;
  });
  const repository=await import(pathToFileURL(path.join(first.cwd,'lib/repository.mjs')));
  const snapshot=()=>{
    const db=new DatabaseSync(path.join(data,first.profile.contract.database.file),{readOnly:true});
    try{return repository.loadWorld(db);}finally{db.close();}
  };
  const before=snapshot();
  assert.deepEqual(before['field.collection.rows'].map(row=>row.f2),[3650,5]);
  for(const [rounding,exported,last] of [['exact',true,'不足整分'],['nearest',true,'0.05'],['truncate',true,'0.04'],['exact',false,'不足整分']]){
    const next=application(t,engineeringFixture(collection({...memberPrice,rounding,exported}).spec));
    await withDesktop(next,async({page,waitFor,download,downloads,origin})=>{
      await page.open(origin+'/');
      await waitFor('document.querySelectorAll("tbody tr").length===2');
      assert.equal(await page.eval('document.querySelector("thead tr th:last-child").textContent'),'会员价');
      const values=await page.eval('[...document.querySelectorAll("tbody tr")].map(r=>[r.cells[1].textContent,r.lastElementChild.textContent])');
      assert.deepEqual(values[0],['36.50','32.85']);
      assert.equal(values[1][0],'0.05');assert.ok(values[1][1].includes(last));
      if(rounding==='exact'&&exported){
        await page.click('button[data-effect="download.csv"]');
        await waitFor('document.querySelector("#notice").textContent.includes("舍入")');
        assert.deepEqual(fs.readdirSync(downloads),[]);
        await page.fill('input[type="search"]','青釉杯');
        await waitFor('document.querySelectorAll("tbody tr").length===1');
      }
      const expected=exported?'\uFEFF标题,价格,距离,会员价\r\n青釉杯,36.50,1.23,32.85\r\n'+(rounding==='exact'?'':`瓷盘,0.05,0.10,${last}\r\n`):
        '\uFEFF标题,价格,距离\r\n青釉杯,36.50,1.23\r\n瓷盘,0.05,0.10\r\n';
      assert.equal(await download(),expected);
    },data);
    assert.deepEqual(snapshot(),before);
  }
});

test('six-place decimals reload without CSV and one-place decimals export without a two-place fallback',desktop,async t=>{
  for(const [withCsv,scale,value,raw] of [[false,6,'-0.000001',-1],[true,1,'2.3',23]]){
    const fixture=taskFixture(collection(undefined,{withCsv,scale}).spec),app=application(t,fixture);
    await withDesktop(app,async({page,submit,waitFor,url,download,origin,data})=>{
      await submit(['样品','0.05',value+'1',url]);
      await waitFor(`document.querySelector('#notice').textContent.includes('${scale} 位小数')`);
      assert.equal(await page.eval('document.querySelectorAll("tbody tr").length'),0);
      await submit(['样品','0.05',value,url]);
      await waitFor('document.querySelectorAll("tbody tr").length===1');
      await page.open(origin+'/');await waitFor('document.querySelectorAll("tbody tr").length===1');
      assert.deepEqual(await page.eval('[...document.querySelectorAll("tbody td")].slice(1,3).map(n=>n.textContent)'),['0.05',value]);
      assert.equal(await page.eval('!!document.querySelector("[data-effect=\\"download.csv\\"]")'),withCsv);
      if(withCsv)assert.equal(await download(),'\uFEFF标题,价格,距离\r\n样品,0.05,2.3\r\n');
      const repository=await import(pathToFileURL(path.join(app.cwd,'lib/repository.mjs')));
      const db=new DatabaseSync(path.join(data,app.profile.contract.database.file),{readOnly:true});
      try{
        const [row]=repository.loadWorld(db)['field.collection.rows'];
        assert.equal(row.f2,5);assert.equal(row.f3,raw);
      }finally{db.close();}
    });
  }
});

test('approved allocation surfaces ship a working position map, with separate groups and release by record id',desktop,async t=>{
  const {compileAllocation}=await import('../server/core/allocation-draft.mjs');
  const {compileDraft}=await import('../server/requirements/space/drafting/draft-compiler.mjs');
  const {materializeCandidate}=await import('../server/requirements/space/materialize.mjs');
  const {directPresentationBinding}=await import('../server/requirements/space/hci/direct-release-compiler.mjs');
  const {draft}=compileAllocation('Reserve a workstation on the floor map. Permit release.',{kind:'grid',title:'Shared desks',resource:'Desk',subject:'Visitor',groups:['Morning','Afternoon'],rows:2,columns:4,release:true});
  const {space}=compileDraft(draft),{specification:spec}=materializeCandidate(space,{});
  spec.presentationBindings=[...spec.model.actions.map(operation=>directPresentationBinding({kind:'command',operation})),...spec.queryModule.queries.map(operation=>directPresentationBinding({kind:'query',operation}))];
  const app=application(t,engineeringFixture(spec));
  await withDesktop(app,async({page,waitFor})=>{
    const seat='[data-cell="B2"]',group=n=>`.ax-sessions button:nth-child(${n})`;
    await waitFor('document.querySelectorAll("[data-cell]").length===8');
    const reserve=async name=>{await page.click(seat);await page.fill('[name="subject"]',name);await page.click('[data-testid="reserve"]');await waitFor(`document.querySelector('${seat}').textContent.includes('${name}')`);};
    // Load a second copy of the desktop through the regular startup sequence.
    await page.eval(`(() => {window.second=window.open(location.href,'otherDesk');return !!window.second;})()`);
    await waitFor(`window.second?.document.querySelectorAll('[data-cell]').length===8`);
    await reserve('One');await page.click(group(2));await reserve('Two');
    await page.eval(`window.second.close()`);
    await page.click(group(1));await page.click(seat);await page.click('[data-testid="release"]');
    await waitFor(`document.querySelector('.ax-past')?.textContent.includes('One')`);
    await reserve('Three');await page.click(group(2));await page.click('#refresh');
    await waitFor(`document.querySelector('${seat}').textContent.includes('Two')`);
    assert.equal(await page.eval(`document.querySelectorAll('.ax-place.taken').length`),1);
    await page.click('#exit');await waitFor('document.querySelector("#desk").hidden');
    assert.equal(await page.eval(`document.querySelectorAll('.ax-place').length`),0);
  },undefined,'[data-testid="allocation"]');
});


test('an upgrade recompiles the whole untouched starter in staging, but preserves custom and incomplete editors',t=>{
  const priorFixture=engineeringFixture(),next=engineeringFixture(collection({...memberPrice,rounding:'nearest'}).spec);
  const {root}=application(t,priorFixture);
  const manifest=()=>MODEL_AUTHORED_FILES.map(name=>({path:name,sha256:fileHash(path.join(root,name))}));
  const prepare=()=>buildApplicationScaffold({...next,priorFixture,baseManifest:manifest(),workspaceDir:root});
  const baseManifest=manifest(),scaffold=prepare(),writes=[];
  assert.equal(scaffold.prefilled,true);
  assert.equal(buildApplicationScaffold({...next,baseManifest}).prefilled,false);
  assert.equal(buildApplicationScaffold({...next,priorFixture,baseManifest:baseManifest.slice(1),workspaceDir:root}).prefilled,false);
  const seed=()=>seedApplicationScaffold({workspaceDir:root,scaffold,baseManifest,seedFile:(_,name,bytes)=>writes.push({name,bytes})});
  const result=seed();
  assert.ok(result.refreshed.includes('application/public/app.js'));
  assert.match(writes.find(f=>f.name==='application/public/app.js').bytes.toString(),/会员价/u);
  assert.doesNotMatch(result.brief,/Read them first/);
  writes.length=0;
  for(const name of MODEL_AUTHORED_FILES){
    const file=path.join(root,name),original=fs.readFileSync(file);
    fs.appendFileSync(file,'\n// custom edit');
    assert.equal(prepare().prefilled,false,name);
    assert.throws(seed,{code:'APPLICATION_STARTER_CHANGED'});
    assert.equal(writes.length,0);
    fs.writeFileSync(file,original);
  }
});

test('a packaged grid swaps assignments and enforces a locked place even in the opposite view',desktop,async t=>{
  const {compileAllocation}=await import('../server/core/allocation-draft.mjs');
  const {compileDraft}=await import('../server/requirements/space/drafting/draft-compiler.mjs');
  const {materializeCandidate}=await import('../server/requirements/space/materialize.mjs');
  const {directPresentationBinding}=await import('../server/requirements/space/hci/direct-release-compiler.mjs');
  const {draft}=compileAllocation('Swap desks, lock desks and view them from the opposite side.',{kind:'grid',title:'Office',resource:'Desk',subject:'Name',groups:['Office'],rows:2,columns:3,swap:true,locking:true,reverseView:true});
  const {space}=compileDraft(draft),{specification:spec}=materializeCandidate(space,{});
  spec.presentationBindings=[...spec.model.actions.map(operation=>directPresentationBinding({kind:'command',operation})),...spec.queryModule.queries.map(operation=>directPresentationBinding({kind:'query',operation}))];
  const app=application(t,engineeringFixture(spec));
  await withDesktop(app,async({page,waitFor})=>{
    const seat=id=>`[data-cell="${id}"]`,click=id=>page.click(seat(id));
    const occupant=(id,name)=>waitFor(`document.querySelector('${seat(id)}')?.textContent.includes('${name}')`);
    for(const [id,name] of [['A1','One'],['B3','Two']]){
      await click(id);await page.fill('[name="subject"]',name);await page.click('[data-testid="reserve"]');await occupant(id,name);
    }
    await click('A1');await click('B3');await occupant('B3','One');await occupant('A1','Two');
    await click('A1');await page.click('[data-testid="position-lock"]');await waitFor(`document.querySelector('[data-cell="A1"].ax-locked')!==null`);
    await page.click('[data-testid="reverse-grid"]');await waitFor(`document.querySelector('.ax-place')?.dataset.cell==='B3'`);
    await click('B3');await click('A1');await occupant('B3','One');await occupant('A1','Two');
    await click('B3');await click('A2');await occupant('A2','One');await page.click('#refresh');await occupant('A2','One');
    assert.equal(await page.eval(`document.querySelectorAll('.ax-place.taken').length`),2);
  },undefined,'[data-testid="allocation"]');
});
