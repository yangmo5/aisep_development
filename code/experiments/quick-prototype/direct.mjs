// Explicit opt-in. A new private directory and one isolated DSH session per task.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID, createHash} from 'node:crypto';
import {runDshDirect} from '../tier0-oneagent-vs-dsh-2026-12-12/dsh-call.mjs';
if (!process.argv.includes('--live')) throw Error('Use --live to run the paid model baseline.');
const root = fs.mkdtempSync(path.resolve(import.meta.dirname,'../../data/quick-direct-'));
const tasks = JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'cases.json'),'utf8'));
console.log(root);
for (const {id,text} of tasks) {
  const workspaceDir = path.join(root,id);
  const prompt = `${text}\n\n交付一个能在浏览器直接试用的中文原型。请把可离线使用的全部实现写到当前空目录里的 index.html 一个文件中，使用浏览器本地持久化，不调用外部服务，不安装依赖，不需要提问。`;
  const options = {effort:'low',wallMs:240000,maxTokens:200000};
  try {
    const {ok,observed,initializeEcho,usageSummary,wallMs,finishReason,toolCalls,promptSha256,terminationConfirmed} = await runDshDirect({prompt,
      workspaceDir,homeDir:path.join(root,`${id}-home`),sessionId:randomUUID(),...options});
    const file=path.join(workspaceDir,'index.html');
    const output={id,prompt,options,ok,observed,initializeEcho,usageSummary,wallMs,finishReason,toolCalls,promptSha256,terminationConfirmed,
      sha256:fs.existsSync(file)?createHash('sha256').update(fs.readFileSync(file)).digest('hex'):null};
    fs.writeFileSync(path.join(root,`${id}.json`),JSON.stringify(output,null,2));
    console.log(JSON.stringify({...output,prompt:undefined}));
  } catch(error) {const failure={id,prompt,options,code:error.code??error.name,detail:error.code==='DSH_TOKEN_LIMIT'?error.message:null}; fs.writeFileSync(path.join(root,`${id}.json`),JSON.stringify(failure,null,2)); console.log(id,failure.code,failure.detail); if(!error.code?.startsWith('DSH_')) break;}
}

