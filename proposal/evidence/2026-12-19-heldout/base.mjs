import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {resolveDeepSeekConfig,publicDeepSeekConfig} from '../../../tmp/loop19/heldout-product/code/agent-v1/server/harness/deepseek-adapter.mjs';
export const here=import.meta.dirname, file=(...s)=>path.join(here,...s),root=path.resolve(here,'../../../'),data=path.join(root,'tmp/loop19/heldout-data'),now=()=>new Date().toISOString(),sha=s=>createHash('sha256').update(s).digest('hex'),hash=p=>sha(fs.readFileSync(p));
export const read=n=>JSON.parse(fs.readFileSync(file(n),'utf8').replace(/^\ufeff/,'')),has=n=>fs.existsSync(file(n));
export function put(n,v){fs.mkdirSync(path.dirname(file(n)),{recursive:true});fs.writeFileSync(file(n),typeof v==='string'?v:JSON.stringify(v,null,2)+'\n',{flag:'wx'});}
export function line(n,v){fs.mkdirSync(path.dirname(file(n)),{recursive:true});fs.appendFileSync(file(n),JSON.stringify({at:now(),...v})+'\n')}
export const limits={initial:{tokens:320000,ms:210000,calls:10},change:{tokens:240000,ms:160000,calls:8},repair:{tokens:300000,ms:300000,calls:16}};
export const families={P:'个人工具与计算',R:'跨角色业务',L:'关联数据与变更',I:'交互与效果'},ids=Object.keys(families).flatMap(k=>[1,2,3].map(i=>k+i));
export const order=id=>ids.indexOf(id)%2?['D','A']:['A','D'];
export const rules=`在一台电脑上试用的中文交互原型，浏览器刷新后能继续，支持用自己的数据操作。需要多个人时可在本机切换试用身份，不需外部接入。只在当前空白工作目录内创建独立可运行的 index.html（含内联 CSS、JS，本机浏览器存储），由我用普通静态服务器打开。不要读写其他目录，不访问网络，不使用外部依赖，不启动服务。先直接写出可运行的紧凑单文件，尽量减少工具往返，完成后简短回复。若确实需要用户决定，可用询问用户工具一次提至多四问，其他自行合理决定。`;
export const follow=`在工作目录内直接修改已有的 index.html，仍用同一浏览器存储，保留既有记录和未提及的行为。无需联网、外部依赖或启动服务，只操作当前目录，完成后简短回复。`;
export function studio(dir){return readStudioConfig({overrides:{port:0,dataDir:dir}})}
export function sdk(ms){const {options:{env}}=studio(data);assert.ok(!env.AISEP_DSH_BASE_URL||env.AISEP_DSH_BASE_URL.replace(/\/$/,'')==='https://api.deepseek.com/anthropic');return resolveDeepSeekConfig({env:{...env,AISEP_GENERATION_EXECUTOR:'deepseek',AISEP_DSH_EFFORT:'high',AISEP_DSH_TASK_TIMEOUT_MS:String(ms),AISEP_DSH_MAX_REPAIRS:'0',AISEP_DSH_INIT_TIMEOUT_MS:'90000'}})}
const chrome=process.env.CHROME_PATH;
export const launch=()=>createRequire(import.meta.url)('playwright').chromium.launch({executablePath:chrome,headless:true});
const product=path.join(root,'tmp/loop19/heldout-product');
function files(){let f={};for(const part of ['agent-v1/server','agent-v1/ui','agent-v1/prompts','agent-v1/skills','agent-v1/runtime-dependencies','agent-v1/rilc','lib','skills','project_knowledge','software_engineering_templates','public']){const dir=path.join(product,'code',part);for(const ent of fs.readdirSync(dir,{recursive:true,withFileTypes:true})){if(!ent.isFile()||ent.name.startsWith('.env'))continue;const full=path.join(ent.parentPath,ent.name);f[path.relative(product,full).replaceAll('\\','/')]=hash(full)}}for(const s of ['code/studio-config.mjs','code/studio.mjs','code/package.json','code/server.mjs'])f[s]=hash(path.join(product,s));return f}
const digest=f=>sha(JSON.stringify(Object.entries(f).sort()));
export function check(full=false){const lock=read('driver-lock.json');assert.equal(lock.code,digest(files()));for(const [p,h] of Object.entries(lock.scripts))assert.equal(hash(file(p)),h,p);if(full)assert.deepEqual(envInfo(),lock.env);return lock.code}
function envInfo(){const config=sdk(limits.initial.ms),d=publicDeepSeekConfig(config);assert.ok(d.available&&d.configured&&d.enabled);const require=createRequire(import.meta.url);const {summary}=studio(data);delete summary.dataRoot;const {enabled,available,configured,model,reasoningEffort,runtimeVersion}=d;return {summary,d:{enabled,available,configured,model,reasoningEffort,runtimeVersion},exe:hash(config.command),asar:hash(path.join(path.dirname(config.command),'resources','app.asar')),node:process.version,nodeHash:hash(process.execPath),platform:process.platform,arch:process.arch,playwright:require('playwright/package.json').version,chrome:hash(chrome),tz:Intl.DateTimeFormat().resolvedOptions().timeZone}}
if(process.argv[2]==='--freeze'){
 const entries=files(),b=await launch(),version=b.version();await b.close();const scripts=Object.fromEntries(['base.mjs','draw.py','direct.mjs','studio.mjs','run.mjs','change.mjs','protocol.md','../../../code/experiments/business-understanding/score.mjs'].map(n=>[n,hash(file(n))]));
 const lock={at:now(),code:digest(entries),count:Object.keys(entries).length,entries,scripts,env:envInfo(),version,limits,order:ids.map(id=>[id,order(id)]),rules,follow,model:'deepseek-flash / deepseek-v4-flash, high. Actual backend equivalence unknown.'};assert.equal(lock.code,read('lock.json').code);put('driver-lock.json',lock);console.log(lock.at,lock.code,lock.version,lock.count,lock.env.d.runtimeVersion);
}
