const delivery=process.argv.includes('--delivery'),lockName=delivery?'delivery-lock':'final-lock';
// Re-run the desktop acceptance scripts one at a time with disposable fixture
// output. Existing JSON, screenshots and Studio projects are never overwritten.
import {mkdtempSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {verify} from './lock.mjs';
import {file} from './fixtures.mjs';
const tests=['synthetic-browser','attention-browser','group-browser','question-browser','copy-browser','stale-browser','record-browser','amend-browser','required-browser','fresh-replay','legacy-shelves','legacy-browser'];
const dir=mkdtempSync(join(tmpdir(),'aisep-release-scripts-'));
const fixture=new URL('./fixtures.mjs',import.meta.url).href;
writeFileSync(join(dir,'fixtures.mjs'),`export * from ${JSON.stringify(fixture)};
import {writeFileSync} from 'node:fs';import {join} from 'node:path';
export const file=name=>join(import.meta.dirname,name);
export const save=(id,value)=>writeFileSync(file(id+'.json'),JSON.stringify(value,null,2)+'\\n');\n`);
const report={source:'Desktop Chrome with local model fixtures, archived designs or temporary copies. Output redirected to a separate directory. No approval or new generation.',started:new Date().toISOString(),lock:verify(lockName),tests:[]};
const name=process.argv[2]??'release-suite';if(!/^release-suite(?:-\d+)?$/.test(name)||existsSync(file(name+'.json')))throw Error('Use a fresh release-suite-N report name');
const save=()=>writeFileSync(file(name+'.json'),JSON.stringify(report,null,2)+'\n');
for(const id of tests){
 const start=Date.now(),code=readFileSync(file(id+'.mjs'),'utf8'),testFile=join(dir,id+'.mjs');
 const legacy='../2026-12-16-studio-workspace/replay.mjs';
 writeFileSync(testFile,code.replace(legacy,new URL(legacy,import.meta.url).href));
 const result=spawnSync(process.execPath,[testFile],{windowsHide:true,encoding:'utf8',timeout:150000});
 const receipt=join(dir,id+'.json'),data=existsSync(receipt)?JSON.parse(readFileSync(receipt,'utf8')):{};
 const passed=result.status===0&&existsSync(receipt)&&data.ok!==false&&!data.error&&!data.errors?.length;
 const entry={id,scriptSHA256:createHash('sha256').update(code).digest('hex'),passed,ms:Date.now()-start,exit:result.status,checks:data.checks??[],error:passed?null:(data.error||result.error?.message||result.stderr.slice(-1400)||'No receipt')};
 report.tests.push(entry);save();console.log(id,entry.passed,entry.ms,entry.checks.length,entry.error??'');
}
report.lockAfter=verify(lockName);report.finished=new Date().toISOString();report.passed=report.tests.filter(t=>t.passed).length;save();if(report.passed!==tests.length)process.exitCode=1;
