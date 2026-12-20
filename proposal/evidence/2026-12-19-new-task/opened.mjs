import {load,save,dir} from './common.mjs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const [source='show',tag='opened',port=4387]=process.argv.slice(2);
const info=load(source),host='http://127.0.0.1:'+port,url=host+'/?lang=zh-CN&project='+info.pid;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),posts=[],errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
 const web=await page.goto(url);assert.equal(web.status(),200);
 const proto=page.getByTestId('studio-prototype');await proto.locator('.lr-row').filter({hasText:'青柠皂-001'}).waitFor();
 const guide=await page.getByTestId('project-understanding').innerText();assert.match(guide,/第 28 天/);
 const api=await page.request.get(`${host}/api/projects/${info.pid}/requirement-space/trials`);assert.ok(api.ok());const data=await api.json();assert.equal(data.worldHash,info.worldHash);
 const view=await proto.innerText();for(const r of info.rows)assert(view.includes(r.code));assert.equal(await proto.locator('.lr-row').count(),3);assert.equal(await proto.locator('.lr-eligibility').count(),3);
 await page.screenshot({path:join(dir,tag+'.png')});assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);
 const result={url,web:web.status(),trials:api.status(),posts,errors,guide,view,date:data.businessDate,worldHash:data.worldHash};save(tag,result);console.log(result);
}finally{await browser.close()}
