import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {code,dir,digest,measuredAdapter,read} from './meter.mjs';
const compact=process.argv.includes('--compact'),single=process.argv.includes('--single');
const run=single?'direct-list-single':compact?'direct-list-compact':'direct-list',original=read('additional').list;
const requirement=read('list-v1').request;
if(requirement!==original.request)throw Error('Different source');
const prompt=single?requirement+'\n交付为当前空目录下的 index.html，可用电脑 Chrome 单独离线打开。请一次写入文件，避免长命令。验收由外部独立执行，不需要自己做检查，写完即结束。':requirement+'\n\n交付格式：在当前空目录只生成一份可在电脑 Chrome 双击打开的独立离线 index.html。不要依赖联网服务、外部资源或安装步骤。只在当前工作目录操作，不用启动服务器。'+(compact?'保持实现精简，避免超长的 PowerShell 命令。把整个文件控制在 8000 个字符以内，直接写入文件即可。':'');
const {adapter,stats}=measuredAdapter(run,{cap:single?5:8,tokens:single?72000:compact?93000:70000,wall:500000});
const base=fs.mkdtempSync(path.join(code,'data','overnight-direct-'));
const workspaceDir=path.join(base,'workspace'),homeDir=path.join(base,'home');
fs.mkdirSync(workspaceDir);fs.mkdirSync(homeDir);
const record={run,started:Date.now(),prompt,requirement,acceptance:original.expected,stats,workspace:path.basename(base)};
try{
 const result=await adapter.run({workspaceDir,homeDir,sessionId:randomUUID(),prompt});
 record.finishReason=result.finishReason;
 const out=fs.readFileSync(path.join(workspaceDir,'index.html'));
 record.bytes=out.length;record.sha256=digest(out);
 fs.writeFileSync(path.join(dir,single?'list-direct-single.html':compact?'list-direct-compact.html':'list-direct.html'),out,{flag:'wx'});
}catch(e){record.error=e.code??e.name;process.exitCode=1;}
finally{record.elapsedMs=Date.now()-record.started;fs.writeFileSync(path.join(dir,run+'.json'),JSON.stringify(record,null,2)+'\n');console.log(record.stats,record.error,record.elapsedMs);}
