// Independent browser observations for an explicitly adopted publication rule.
// Exercise only a byte-identical copy of the maintained desktop application,
// with new local accounts and no Studio records or preview identities.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {removedColumn} from '../requirements/space/hci/record-target.mjs';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {openBrowser,resolveBrowserPath} from '../engine2/browser.mjs';
import {readReleaseBasis,applicationSubject} from '../engine2/business-release.mjs';
import {buildApplicationScaffold} from '../harness/application-scaffold-seeder.mjs';
import {fileHash,sha256} from './publication-record.mjs';
const id='aisep.desktop.publication',checkerHash=fileHash(new URL(import.meta.url));
const service='rdl/generated/business-service.mjs';
const requireMatch=ok=>{if(!ok)throw Error('Missing desktop publication observation');};
async function observe(scaffold,policy,add,approve,remove){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-readback-'));
  const cwd=path.join(root,'application'),data=path.join(root,'db');
  let child,browser;
  async function stop(){
    if(child?.pid&&child.exitCode===null&&!child.signalCode){
      const exited=once(child,'exit',{signal:AbortSignal.timeout(5000)});child.kill();await exited;
    }
  }
  try{
    for(const f of scaffold.files){
      const target=path.resolve(root,f.path);requireMatch(target.startsWith(root+path.sep));
      fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,f.bytes,{flag:'wx'});
    }
    const passwords=new Map();
    for(const [username,role] of [['writer',policy.writer],['reader',policy.writer],...(policy.reviewer?[['reviewer',policy.reviewer]]:[])]){
      const password='Desktop-'+randomUUID();passwords.set(username,password);
      const result=spawnSync(process.execPath,['manage.mjs','user','add','--username',username,'--password',password,'--roles',role,'--data-dir',data],
        {cwd,windowsHide:true,stdio:'ignore',timeout:8000});requireMatch(result.status===0);
    }
    browser=await openBrowser();const page=browser.session;await page.setViewport({width:1280,height:800});
    async function boot(){
      child=spawn(process.execPath,['server.mjs','--host','127.0.0.1','--port','0','--data-dir',data],{cwd,windowsHide:true,stdio:['ignore','pipe','ignore']});
      const stream=createInterface({input:child.stdout});
      try{const [line]=await once(stream,'line',{signal:AbortSignal.timeout(8000)});
        const {port}=JSON.parse(line);requireMatch(Number.isSafeInteger(port)&&port>0&&port<65536);
        await page.open('http://127.0.0.1:'+port);
      }finally{stream.close();}
    }
    async function until(expression){
      for(let i=0;i<100;i++){if(await page.eval(expression))return;await delay(50);}
      throw Error('Desktop action did not finish');
    }
    const waitList=()=>until(`!!document.querySelector('#lists .records') && !document.querySelector('#desk').hidden`);
    async function logout(){await page.click('#exit');await until(`!document.getElementById('sign').hidden`);}
    async function login(user){
      await until(`!!document.getElementById('login')?.onsubmit`);
      await page.fill('[name="username"]',user);await page.fill('[name="password"]',passwords.get(user));await page.click('#login button');await waitList();
    }
    const query=`[...document.querySelectorAll('.records .work-row')].map(row=>row.querySelector('.work-text p')?.textContent).sort()`;
    async function submit(operation,text,targetText){
      const label=JSON.stringify(operation.name);
      requireMatch(await page.eval(`(()=>{
        const roots=${text?"[document.querySelector('#forms')]":`[...document.querySelectorAll('.records .work-row')].filter(row=>row.querySelector('.work-text p')?.textContent===${JSON.stringify(targetText)})`};
        if(roots.length!==1)return false;
        const actions=[...roots[0].querySelectorAll('button')].filter(b=>b.textContent===${label});
        if(actions.length!==1)return false;actions[0].click();return true;
      })()`));
      if(text)for(const f of operation.inputFields.filter(f=>!f.id.endsWith('.id'))){
        const target=`dialog [name="${f.id}"]`;await page.fill(target,text);
      }
      await page.eval(`document.querySelector('dialog form').requestSubmit();true`);
      await until(`!document.querySelector('dialog[open]') && !document.getElementById('notice').hidden`);
      if(text)await until(`${query}.includes(${JSON.stringify(text)})`);
    }
    const checks=[];
    async function check(caseId,expected){
      await login('reader');const actual=await page.eval(query);await logout();
      const wanted=[...expected].sort();checks.push({caseId,expected:[wanted.length,...wanted],actual:[actual.length,...actual]});
    }
    const first='A01',second='B02',third='C03';
    await boot();await check('empty',[]);await login('writer');await submit(add,first);await submit(add,second);await logout();
    const visible=policy.visible?[first,second]:[];await check('pending',visible);
    if(policy.approve){
      await login('reviewer');requireMatch(JSON.stringify(await page.eval(query))===JSON.stringify([first,second]));
      await submit(approve,null,second);await logout();if(!policy.visible)visible.push(second);await check('approved',visible);
    }
    if(policy.reviewerPost){
      await login('reviewer');await submit(add,third);await logout();if(policy.reviewerPost==='direct')visible.push(third);
      await check('reviewer-post',visible);
    }
    if(policy.removal){
      // Confirm that the peer actually sees the chosen entry before checking
      // the absence of the control. Then verify the writer can really use it.
      await login('reader');const target=JSON.stringify(second),name=JSON.stringify(remove.name);
      const controls=await page.eval(`(()=>{
        const rows=[...document.querySelectorAll('.records .work-row')].filter(r=>r.querySelector('.work-text p')?.textContent===${target});
        return [rows.length,rows.flatMap(r=>[...r.querySelectorAll('button')]).filter(b=>b.textContent===${name}).length];
      })()`);
      checks.push({caseId:'peer-cannot-remove',expected:[1,0],actual:controls});await logout();
      await login('writer');await submit(remove,null,second);await until(`!${query}.includes(${target})`);
      requireMatch((await page.eval(query)).includes(first));await logout();
      const index=visible.indexOf(second);requireMatch(index>=0);visible.splice(index,1);await check('author-removed',visible);
    }
    await stop();await boot();await check('restart',visible);return checks;
  }finally{
    try{await browser?.close();}finally{
      await stop();
      if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('aisep-readback-'))fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
    }
  }
}
export function registeredPublicationChecker({projectDir,packageDirectory,profile,specification,record,priorFixture}){
  const {input,sha256:inputSha}=record,policy=input.authority?.publication;
  if(!policy?.writer||!policy.reviewer&&(!policy.removal||policy.approve||policy.reviewerPost)||policy.writer===policy.reviewer||!resolveBrowserPath())return null;
  const basis=readReleaseBasis(projectDir,input,inputSha);if(!basis?.requiredCases)return null;
  const scaffold=buildApplicationScaffold({profile,specification,developmentInput:input,priorFixture});
  const add=specification.model.actions.find(a=>a.id==='action.work.add0');
  const column=removedColumn(specification.model,specification.queryModule?.queries);
  const remove=column&&specification.model.actions.find(a=>a.id==='action.work.set0'+column);
  if(policy.removal&&!remove)return null;
  const approvals=specification.model.actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&a.allowedRoles.includes(policy.reviewer)&&a!==remove);
  if(!scaffold.prefilled||!add||!add.inputFields.some(f=>/^add0\.f\d+$/u.test(f.id))||
    add.inputFields.some(f=>f.valueType.kind!=='text')||policy.approve&&approvals.length!==1)return null;
  const expected=scaffold.files.filter(f=>f.path.startsWith('application/')||f.path===service).map(f=>({path:f.path,sha256:sha256(f.bytes)}));
  const unchanged=()=>expected.every(f=>fileHash(path.join(packageDirectory,'..',f.path))===f.sha256);
  if(!unchanged())return null;
  return {id,sha256:checkerHash,async run({binding,files}){
    requireMatch(binding.inputHash===input.inputHash&&binding.developmentInputSha256===inputSha&&files.length===expected.length-1&&
      files.every(f=>expected.some(e=>e.path===f.path&&f.sha256===e.sha256))&&unchanged());
    const subject=applicationSubject(basis,binding.projectId,expected);
    const checks=await observe(scaffold,policy,add,approvals[0],remove);requireMatch(unchanged());
    return {checkerId:id,checkerHash,developmentInputSha256:inputSha,serviceHash:expected.find(f=>f.path===service).sha256,
      checks:checks.map(c=>({...c,...subject,phase:'app',status:JSON.stringify(c.expected)===JSON.stringify(c.actual)?'passed':'failed'}))};
  }};
}
