const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const [id,stage='initial',port='4370',key]=process.argv.slice(2);assert.match(id,/^N[1-4]$/);assert.match(stage,/^[a-z0-9-]+$/);assert.match(port,/^\d+$/);
const dest=path.join(__dirname,'unseen',id+'-'+stage),base='http://127.0.0.1:'+port;fs.mkdirSync(path.dirname(dest),{recursive:true});fs.mkdirSync(dest);
const md=fs.readFileSync(path.join(__dirname,'unseen.md'));assert.equal(crypto.createHash('sha256').update(md).digest('hex').toUpperCase(),require('./unseen-sha.json').Hash);
const item=md.toString().split('## '+id+' ')[1].split('## ')[0];const prompt=item.match(/\n“(.+?)”/)[1];
const usage=()=>fs.readFileSync(path.join(__dirname,'usage.jsonl'),'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const out={id,stage,port,started:new Date().toISOString(),prompt,posts:[],errors:[],human:false};const save=()=>fs.writeFileSync(path.join(dest,'turn.json'),JSON.stringify(out,null,2));
const file=(k,val)=>fs.writeFileSync(path.join(dest,k+'.json'),JSON.stringify(val,null,2));const start=usage().length;
(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true}),p=await b.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(20000);
 const snap=name=>p.screenshot({path:path.join(dest,name+'.png')});
 p.on('request',r=>{if(r.method()==='POST'){const route=new URL(r.url()).pathname;out.posts.push(route);if(route.endsWith('/conversation'))out.project=route.split('/')[3];save();}});
 p.on('pageerror',e=>out.errors.push(e.message.slice(0,120)));
 const send=async button=>{const receipt=p.waitForResponse(r=>r.request().method()==='POST'&&/\/(?:conversation|surface-change|linked-display|optional-column|collection-view|collection-rules|collection-change|workspace-change|linked-change|change|feedback)$/.test(r.url()),{timeout:150000});await button.click();const response=await receipt;out.http=response.status();out.route=new URL(response.url()).pathname.split('/').at(-1);const j=await response.json();file('result',j);const t=j.turn,r=t?.result;
 Object.assign(out,{status:t?.status,code:r?.code||j.error,questions:r?.intake?.questions??r?.questions,readiness:r?.readiness,kind:r?.kind,entry:Object.keys(r??{})});save();return t};
 try{
  if(stage.startsWith('initial')){await p.goto(base+'/?lang=zh-CN');const box=p.getByTestId('studio-start-input');await box.fill(prompt);await snap('before');await send(p.getByTestId('studio-start-submit'));}
  else{
   const prior=JSON.parse(fs.readFileSync(path.join(__dirname,'unseen',id+'-'+(process.env.STUDY_PRIOR||'initial')+'/turn.json')));
   out.project=key||prior.project;assert.match(out.project,/^p_\d+_[a-f0-9]+$/);
   await p.goto(base+'/?lang=zh-CN&project='+out.project);await p.waitForLoadState('networkidle',{timeout:90000});await snap('before');
   if(stage.startsWith('answer')){
    const card=p.getByTestId('studio-intake-card');await card.waitFor();const answers=JSON.parse(fs.readFileSync(path.join(__dirname,'unseen',id+'-'+stage+'.json'),'utf8').trim());out.answers=answers;assert.equal(prior.questions.length,answers.length);
    for(const [i,q]of prior.questions.entries()){const custom=card.getByText('自己填写',{exact:true}).filter({visible:true});if(await custom.count())await custom.first().click();await card.locator('textarea[data-question-id="'+q.id+'"]').fill(answers[i]);if(i+1<answers.length)await card.getByRole('button',{name:'下一题'}).click()}
    await send(p.getByTestId('studio-intake-submit'));
   }else if(stage!=='read'){
    out.feedback=stage.startsWith('change')?item.match(/变更原话为“(.+?)”/)[1]:fs.readFileSync(path.join(__dirname,'unseen',id+'-'+(stage.startsWith('supplement')?'supplement':stage)+'.txt'),'utf8').trim();
    await p.locator('textarea[name=message]').fill(out.feedback);await send(p.locator('.studio-send:visible').first());
    if(stage.includes('full')&&out.code==='EVOLUTION_REQUEST_INVALID'){
      const button=p.getByRole('button',{name:'继续分析',exact:true});await button.waitFor();await snap('unsupported');
      out.prior={route:out.route,http:out.http,code:out.code};file('original-response',JSON.parse(fs.readFileSync(path.join(dest,'result.json'))));
      await send(button);
    }
   }
  }
  await p.waitForLoadState('networkidle',{timeout:90000});await p.waitForTimeout(850);
  if(out.project){const r=await fetch(base+'/api/projects/'+out.project+'/requirement-space/trials');out.trial=r.status;const j=await r.json();file('trial',j);out.commands=j.commands?.map(c=>c.name||c.id);out.tables=j.linkedRecords?.tables?.map(q=>q.name||q.id);out.world=j.worldHash;}
  out.visible=(await p.locator('body').innerText()).slice(-2200);
 }catch(e){out.error=e.message.slice(0,400);process.exitCode=1}
 finally{await snap('after').catch(()=>{});const rows=usage().slice(start).filter(r=>r.channel==='studio');out.calls=rows.filter(r=>r.event==='attempt').length;out.tokens=rows.reduce((n,r)=>n+(r.total||0),0);out.unknown=rows.filter(r=>r.event==='usage'&&r.total==null).length;out.end=new Date().toISOString();save();console.log(id,out.project,out.status,out.code,out.calls,out.tokens,out.questions?.length,out.commands,out.error);await b.close()}
})().catch(e=>{console.error(e.message.slice(0,200));process.exitCode=1});
