// Open a separate browser profile with this runtime's protected test account.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const config = JSON.parse(readFileSync(path.join(root,'runtime.json'),'utf8'));
const label = process.argv.find(arg=>arg.startsWith('--role='))?.slice(7);
const check = process.argv.includes('--check');
if (!config.demoAccounts?.some(item=>item.label===label)) throw new Error('Unknown test account.');
const file = path.join(root,'credentials',`${label}.dpapi`);
if (!existsSync(file)) throw new Error('The protected test account is unavailable.');
const env = Object.fromEntries(['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA',
  'APPDATA','PATH','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
const powershell = path.join(env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
const decoded = spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
  path.join(root,'tools','credentials.ps1'),'-Mode','read','-Path',file],
  {cwd:root,env,encoding:'utf8',windowsHide:true,timeout:30000});
if (decoded.status !== 0) throw new Error('Cannot unlock the test account for this Windows user.');
let credential;
try { credential=JSON.parse(decoded.stdout); } catch { throw new Error('Protected credential is invalid.'); }
decoded.stdout='';
if (typeof credential.login !== 'string' || typeof credential.password !== 'string') throw new Error('Protected credential is invalid.');
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
if (!existsSync(chrome)) throw new Error('Google Chrome is unavailable.');
const browserDir=path.join(root,'browser',`${check ? 'check-' : ''}${label}${check ? `-${Date.now()}` : ''}`);
mkdirSync(browserDir,{recursive:true});
const {chromium}=createRequire(path.join(root,'source','code','package.json'))('playwright');
const context=await chromium.launchPersistentContext(browserDir,{executablePath:chrome,headless:check,env,
  args:['--no-first-run','--disable-background-networking','--disable-sync'],viewport:{width:1280,height:800}});
try {
  const page=context.pages()[0] ?? await context.newPage();
  await page.goto(`http://127.0.0.1:${config.nativePort ?? 4398}/`,{waitUntil:'domcontentloaded',timeout:15000});
  const login=page.locator('input[name="login"]');
  if (await login.count()) {
    await login.fill(credential.login);
    await page.locator('input[name="password"]').fill(credential.password);
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/api/login') && r.request().method()==='POST'),
      page.locator('form button[type="submit"]').click(),
    ]);
    if (!response.ok()) throw new Error('Login was rejected.');
  }
  await page.waitForFunction(()=>!document.querySelector('input[name="password"]'),null,{timeout:15000});
  if (check) {
    const result=await page.evaluate(async()=>({me:(await fetch('/api/me')).ok,caps:(await fetch('/api/caps')).ok}));
    if (!result.me || !result.caps) throw new Error('Authenticated checks failed.');
    console.log(`${label}: protected pre-login check passed.`);
    await context.close();
  } else {
    console.log('Test account signed in. Close this browser window when finished.');
    await new Promise(resolve=>context.once('close',resolve));
  }
} catch (error) {
  await context.close();
  throw new Error(`Pre-login failed: ${error.message}`);
}
