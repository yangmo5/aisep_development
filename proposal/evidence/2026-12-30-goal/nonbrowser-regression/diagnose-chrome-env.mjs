// A/B Chrome startup only: every profile and every HOME is newly isolated.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const mode=process.argv[2];
if (!['missing-default','empty-default','prepared-paths'].includes(mode)) throw new Error('Use missing-default, empty-default or prepared-paths');
if (process.argv[3] === '--child') {
  const code=resolve(import.meta.dirname,'../../../../code');
  const {chromium}=createRequire(join(code,'package.json'))('playwright');
  const trace=process.argv.includes('--trace');
  const tree=()=>readdirSync(process.env.HOME,{recursive:true,withFileTypes:true})
    .filter(item=>item.isDirectory()).map(item=>join(item.parentPath,item.name).slice(process.env.HOME.length+1)).sort();
  const results=[];
  for (let i=0;i<(trace?3:12);i++) {
    try {
      const browser=await chromium.launch({headless:true,
        executablePath:process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined});
      try {
        const page=await browser.newPage(); await page.goto('data:text/html,<p>isolated</p>');
        if (await page.textContent('p')!=='isolated') throw new Error('PAGE_MISMATCH');
      } finally { await browser.close(); }
      results.push('ok');
    } catch (error) {
      const text=String(error);
      results.push(/non-default data directory/u.test(text)?'NON_DEFAULT_REJECTED'
        : /Target page, context or browser has been closed/u.test(text)?'BROWSER_CLOSED':'OTHER_ERROR');
    }
    if (trace) console.log(JSON.stringify({attempt:i+1,result:results.at(-1),homeDirectories:tree()}));
  }
  console.log(JSON.stringify({mode,results,passed:results.filter(x=>x==='ok').length,attempts:results.length}));
  process.exitCode=results.every(x=>x==='ok')?0:1;
} else {
  const root=mkdtempSync(join(realpathSync.native(tmpdir()),'aisep-r7-chrome-'));
  const home=join(root,'home'), temp=join(root,'tmp'); mkdirSync(home); mkdirSync(temp);
  if (mode==='empty-default') mkdirSync(join(home,'Google','Chrome','User Data'),{recursive:true});
  if (mode==='prepared-paths') {
    mkdirSync(join(home,'AppData','Local'),{recursive:true});
    mkdirSync(join(home,'AppData','LocalLow'),{recursive:true});
  }
  const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT']
    .filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:temp,TMP:temp});
  const result=spawnSync(process.execPath,[import.meta.filename,mode,'--child',...(process.argv.includes('--trace')?['--trace']:[])],
    {cwd:resolve(import.meta.dirname,'../../../../code'),env,encoding:'utf8',timeout:120000});
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  if (result.error) console.error(result.error.code || 'SPAWN_FAILED');
  process.exitCode=result.status ?? 1;
}
