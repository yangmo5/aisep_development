// Isolated browser proof that a real business choice stays reachable exactly once.
const {chromium}=require('playwright');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const assert=require('node:assert/strict');
const out=path.resolve(process.argv[2] || 'decision-results');
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const {startServer}=await import('../../agent-v1/server/index.mjs');
  const {compileDraft}=await import('../../agent-v1/server/requirements/space/drafting/draft-compiler.mjs');
  const {createSpaceRecord,readSpaceRecord}=await import('../../agent-v1/server/requirements/space/space-store.mjs');
  const {libraryConversationDraft}=await import('../../agent-v1/tests/fixtures/space/library-conversation-draft.mjs');
  const {withLibraryTrajectoryExpectations}=await import('../../agent-v1/tests/helpers/library-trajectory-expectations.mjs');
  const temp=fs.realpathSync(os.tmpdir());
  const root=fs.mkdtempSync(path.join(temp,'aisep-choice-test-'));
  let calls=0;
  const server=await startServer({host:'127.0.0.1',port:0,dataRoot:root,env:{},loadEnv:false,enableTitleGeneration:false,
    engine:'v2',canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},
    modelClient:{defaultSelection:{},async chat(){calls++;throw Error('Unexpected model request');}}});
  const checks=[],errors=[],posts=[];
  const pass=message=>{checks.push(message);console.log('PASS',message);};
  let browser,page;
  try{
    const project=server.store.createProject({title:'Library Loans'}).id;
    const directory=server.store.projectDir(project);
    const draft=withLibraryTrajectoryExpectations(libraryConversationDraft());
    const source=['Readers can borrow and return books.','The limit is 3 copies and enforcement is undecided.'];
    draft.inputText=source.join('\n');draft.sources=[{id:'source.user.1',kind:'user_stated',text:draft.inputText}];
    draft.clauses=draft.clauseKinds.map((clause,index)=>({text:source[index],...clause}));delete draft.clauseKinds;
    const compiled=compileDraft(draft);assert.ok(compiled.space,JSON.stringify(compiled.diagnostics));
    createSpaceRecord(directory,compiled.space);
    const current=()=>readSpaceRecord(directory).space;
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
    page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(12000);
    const loc=selector=>page.locator(selector),test=name=>page.getByTestId(name);
    const capture=name=>page.screenshot({path:path.join(out,name+'.png')});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.method()==='POST')posts.push({url:new URL(r.url()).pathname,body:r.postDataJSON()});});
    await page.goto(server.baseUrl+'/?project='+project+'&lang=en&mode=project');
    const decision=loc('.studio-business-choices button'),sources=test('source-interpretations');
    await decision.first().waitFor();await page.evaluate(()=>document.fonts.ready);
    assert.deepEqual(await decision.allInnerTexts(),['Loan limit enforcement']);assert.equal(await sources.isVisible(),false);
    await decision.press('Enter');const save=test('studio-policy-save'),options=loc('.studio-policy-options input');
    await save.waitFor();assert.match(await loc('#studio-policy-question').innerText(),/maximum of 3 books/);
    const rect=await save.boundingBox(),composer=await loc('#hci-conversation textarea').last().boundingBox();
    const collapse=await page.getByRole('button',{name:'Collapse',exact:true}).boundingBox();
    assert.ok(collapse.height<44,'The collapse label fits on one line.');
    assert.ok(rect.y+rect.height<=composer.y);assert.equal(await save.isDisabled(),true);assert.equal(await options.count(),2);
    assert.equal(await loc('.studio-policy-options input:checked').count(),0);await capture('choice');
    await page.getByRole('button',{name:'Decide later'}).click();assert.equal(current().revision,1);assert.deepEqual(posts,[]);
    pass('One real decision with two initially unselected options. Deferring leaves the working revision unchanged.');
    const submit=async (button,action)=>{
      const response=page.waitForResponse(r=>r.url().endsWith('/requirement-space') && r.request().method()==='POST' && r.request().postDataJSON().action===action);
      await button.click();const result=await response;assert.ok(result.ok(),(await result.text()).slice(0,300));
    };
    await decision.click();await page.getByRole('radio',{name:/Allow and flag/}).check();await submit(save,'confirm');
    await decision.waitFor({state:'detached'});assert.equal(current().revision,2);
    assert.equal(posts[0].body.holeId,'hole.borrowLimit');assert.equal(posts[0].body.value,'alt.borrow-limit.limit-record');
    await page.reload();await loc('#studio-review-open').waitFor();await loc('#studio-review-open').click();await sources.waitFor();
    assert.equal(await decision.count(),0);assert.equal(await sources.locator('li > button').count(),2);
    pass('Allow and flag is saved once. Reload hides the resolved decision and keeps both source interpretations available.');
    await sources.locator('summary').press('Enter');await sources.locator('li > button').first().click();
    await test('studio-source-note').fill('Checked in the isolated browser example.');
    await submit(page.getByRole('button',{name:'This is correct'}),'review-source');
    await page.waitForFunction(()=>document.querySelectorAll('[data-testid=source-interpretations] li > button').length===1);
    assert.equal(current().revision,3);assert.equal(current().sourceLedger.obligations.filter(o=>o.status==='confirmed').length,1);
    assert.equal(await decision.count(),0);await capture('after');
    pass('Explicitly reviewing one interpretation advances only that source in the review queue. No decision reappears.');
    const engineeringRuns=server.store.listRuns(project).length;
    assert.deepEqual(posts.map(p=>p.body.action),['confirm','review-source']);assert.deepEqual(errors,[]);assert.equal(calls,0);assert.equal(engineeringRuns,0);
    fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify({project,checks,posts,errors,calls,engineeringRuns},null,2)+'\n');
  }catch(error){
    if(page){console.error((await page.locator('body').innerText()).slice(-1600),posts,errors);await page.screenshot({path:path.join(out,'failure.png')});}
    throw error;
  }finally{
    await browser?.close();await server.close();
    if(fs.realpathSync(root)===root && path.dirname(root)===temp && path.basename(root).startsWith('aisep-choice-test-'))fs.rmSync(root,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
