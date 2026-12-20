// Run only in a fresh, offline study copy. Permit a single local draft per project.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const [suffix,port]=process.argv.slice(2);assert.match(suffix,/^entry[a-z]*$/);assert.match(port,/^43[0-9]{2}$/);
const origin='http://127.0.0.1:'+port,dir=path.resolve('code/data/studio-engineering-1217'+suffix,'projects'),out=path.join(__dirname,'entry-'+suffix);fs.mkdirSync(out);
const items=JSON.parse(fs.readFileSync(__dirname+'/baseline.json')).snapshot,results=[];
const save=()=>fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(results,null,2));
(async()=>{const {readReleaseReview}=await import('../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs');
const {readPrototypeTrial}=await import('../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs');
const b=await chromium.launch({channel:'chrome',headless:true});
try{for(const {project,hash,world,actions,queries} of items){
 const c={project,actions,queries,started:new Date().toISOString(),blocked:[],errors:[],posts:[],local:false,ok:false};results.push(c);save();
 const p=await b.newPage({viewport:{width:results.length%2?1440:1280,height:results.length%2?900:800}});p.setDefaultTimeout(60000);p.on('pageerror',e=>c.errors.push(e.message));
 const folder=path.join(dir,project);
 try{
 assert.equal(readReleaseReview(folder).working.hash,hash);assert.equal(readPrototypeTrial(folder).worldHash,world);
 let drafting=false;
 await p.route('**/*',r=>{const req=r.request(),url=new URL(req.url());if(url.origin===origin){
   if(['GET','HEAD'].includes(req.method()))return r.continue();
   if(drafting&&req.method()==='POST'&&url.pathname==='/api/projects/'+project+'/requirement-space/releases'&&req.postDataJSON().action==='suggest-process-review'&&!c.posts.length){c.posts.push('suggest-process-review');return r.continue()}
 }c.blocked.push(req.method());return r.abort()});
 await p.goto(origin+'/?lang=zh-CN&project='+project);await p.locator('.project-summary').waitFor();await p.getByTestId('studio-review-open').click();const panel=p.locator('#studio-release-host');await panel.getByRole('button',{name:/起草验收条件/}).first().waitFor();
 c.buttons=await panel.getByRole('button').allTextContents();c.local=c.buttons.includes('按原型整理验收条件');assert.ok(c.local);assert.deepEqual(c.posts,[]);
 drafting=true;await panel.getByRole('button',{name:'按原型整理验收条件',exact:true}).click();await panel.getByRole('button',{name:'确认验收条件',exact:true}).waitFor();
 const review=readReleaseReview(folder),contract=review.suggestion.contract;
 Object.assign(c,{calls:review.suggestion.model?.calls??review.suggestion.calls,criteria:contract.acceptance.length,scenarios:contract.specification.scenarios.length,permissions:contract.permissionAcceptance?.map(q=>({operation:q.operationId,access:q.access,roles:q.allowedRoleIds})),trialKept:readPrototypeTrial(folder).worldHash===world,confirmed:!!review.contract,versions:review.versions.length});
 assert.equal(c.calls,0);assert.ok(!c.confirmed&&!c.versions&&c.trialKept);assert.deepEqual(c.errors,[]);assert.deepEqual(c.blocked,[]);assert.deepEqual(c.posts,['suggest-process-review']);c.ok=true;
 }catch(e){c.failure=e.message.slice(0,380);process.exitCode=1}finally{c.ended=new Date().toISOString();console.log(project,c.ok,c.calls,c.criteria,c.scenarios,c.failure??'');save();await p.screenshot({path:path.join(out,project+'.png')}).catch(()=>{});await p.close()}
}}finally{save();await b.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
