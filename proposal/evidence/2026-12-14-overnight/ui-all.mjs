// Local-only regression. None of these scripts activates a paid model client.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const all=['expense-final','loan-final','receiving-final','repair-v1','content-v2','holdout-first','leave-first','proof-first','visitor-second'];
const groups=[['equality-ui'],['from-home'],['expense-ui',all[0]],['loan-ui',all[1]],['receiving-ui',all[2]],['workflows-ui'],['transfer-ui'],['edits-ui'],['find-record'],['samples-ui',...all],['collections-ui'],['compare'],['review-ui']];
const summary=[];
for(const [name,...args] of groups){
 if(process.argv.length>2&&!process.argv.includes(name))continue;
 const start=Date.now();const result=spawnSync(process.execPath,[path.join(import.meta.dirname,name+'.mjs'),...args],{encoding:'utf8',windowsHide:true,env:{...process.env,BOARD_RUN:'board-v2'}});
 const record={name,args,started:new Date(start).toISOString(),ms:Date.now()-start,status:result.status,output:result.stdout,errors:result.stderr};
 console.log(name,result.status,record.ms,result.status?record.errors.slice(-750):'');summary.push(record);
 fs.writeFileSync(path.join(import.meta.dirname,process.argv.length>2?'ui-retry.json':'ui-all.json'),JSON.stringify(summary,null,2)+'\n');
 if(result.status!==0)process.exitCode=1;
}
