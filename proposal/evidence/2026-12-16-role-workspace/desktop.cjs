const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root='http://127.0.0.1:4356';
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true}),results=[];try{
 const projects=(await (await fetch(root+'/api/projects')).json()).projects;assert.equal(projects.length,8);
 for(const [width,height] of [[1440,900],[1280,800]]){
 const p=await b.newPage({viewport:{width,height}});const errors=[],posts=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/api/**',r=>{if(r.request().method()!=='GET'){posts.push(r.request().method()+' '+new URL(r.request().url()).pathname.split('/').at(-1));return r.abort()}return r.continue()});
 for(const {id} of projects){const before=Date.now();await p.goto(root+'/?lang=zh-CN&project='+id);const s=p.locator('.project-summary');await s.waitFor({timeout:45000});const ms=Date.now()-before;await p.locator('#studio-review-open:visible').waitFor();const version=await s.getAttribute('data-version');const selected=await p.locator('#studio-chat-project').innerText();const v=await(await fetch(root+`/api/projects/${id}/requirement-space/trials`)).json();assert.equal(version,v.working.hash);
 assert.equal(await p.locator('#hci-conversation-log > .project-summary:last-child').count(),1);assert.equal(await p.locator('[role=tab]:visible').count(),1);assert.equal(await s.count(),1);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.equal(await p.locator('body').getByText('核对业务流程',{exact:true}).count(),0);
 const file='studio-'+width+'-'+id.slice(-6)+'.png';await p.screenshot({path:path.join(__dirname,file)});results.push({id,selected,width,height,ms,version,world:v.worldHash,rows:await s.locator(':scope > dl:not(.summary-stack) > div').count(),file});
 }
 assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);await p.close();
 }
 fs.writeFileSync(path.join(__dirname,'desktop.json'),JSON.stringify({posts:0,results},null,2));console.log('desktop checks',results.length);
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
