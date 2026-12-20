// Run the real download action, keeping downloads outside the research evidence folder.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');const {chromium}=require('playwright');
const [suffix,id,tag,locale='zh-CN',width='1280',port='4367']=process.argv.slice(2);assert.match(id,/^p_\d+_[a-f0-9]+$/);assert.match(suffix,/^[a-z]+$/);assert.match(tag,/^[a-z0-9-]+$/);
const dir=path.join(__dirname,tag);fs.mkdirSync(dir);const root=path.resolve('code/data/studio-engineering-1217'+suffix),folder=path.join(root,'downloads',tag);fs.mkdirSync(folder,{recursive:true});
const result={id,suffix,locale,width,begin:new Date().toISOString(),approved:false,posts:[],errors:[]};const base='http://127.0.0.1:'+port;
(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true}),p=await b.newPage({acceptDownloads:true,viewport:{width:+width,height:width==='1280'?800:900}});p.setDefaultTimeout(60000);
 const shot=k=>p.screenshot({path:path.join(dir,k+'.png')});const by=id=>p.getByTestId(id);
 p.on('request',r=>{if(r.method()==='POST')result.posts.push(new URL(r.url()).pathname)});p.on('pageerror',e=>result.errors.push(e.message.slice(0,100)));
 try{
  await p.goto(base+'/?lang='+locale+'&tab=app&project='+id);await p.waitForLoadState('networkidle');await shot('app');
  const download=by('studio-desktop-package');await download.waitFor({timeout:20000});
  const details=p.locator('.desktop-setup details summary');await details.focus();await p.keyboard.press('Enter');await by('studio-copy-setup').waitFor();
  result.command=await p.locator('.desktop-setup textarea').inputValue();result.database=await p.locator('.desktop-setup code').innerText();assert.ok(result.command.includes(root)&&result.database.startsWith(root));
  await shot('account');await details.click();const at=await download.getAttribute('href');await download.focus();const [d]=await Promise.all([p.waitForEvent('download',{timeout:45000}),p.keyboard.press('Enter')]);
  const name=d.suggestedFilename();assert.match(name,/^aisep-p_[a-z0-9_]+-rev_\d+.zip$/);const location=path.join(folder,name);await d.saveAs(location);const bytes=fs.readFileSync(location);
  result.download=name;result.bytes=bytes.length;result.sha256=crypto.createHash('sha256').update(bytes).digest('hex');
  const direct=await fetch(new URL(at,base));result.http=direct.status;result.content=direct.headers.get('content-type');assert.equal(result.http,200);const data=Buffer.from(await direct.arrayBuffer());result.directSha256=crypto.createHash('sha256').update(data).digest('hex');assert.equal(result.directSha256,result.sha256);
  const stale=new URL(at,base);stale.searchParams.set('revision','rev_000');result.stale=(await fetch(stale)).status;assert.equal(result.stale,409);assert.equal(result.posts.length,0);assert.equal(result.errors.length,0);result.ok=true;
 }catch(e){result.error=e.message.slice(0,330);result.visible=(await p.locator('body').innerText()).slice(-570);await shot('failed');process.exitCode=1;}
 finally{result.end=new Date().toISOString();fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result,null,2));console.log(result.ok,result.http,result.bytes,result.stale,result.error);await b.close();}
})().catch(e=>{console.error(e.message.slice(0,140));process.exitCode=1});
