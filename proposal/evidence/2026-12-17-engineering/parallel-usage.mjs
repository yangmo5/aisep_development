// The browser drives both installations. No synthetic approval is used outside this test copy.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {once} from 'node:events';
const [suffix,profile,port='4367']=process.argv.slice(2),base=import.meta.dirname;assert.match(suffix,/^[a-z]+$/);assert.match(profile,/^\d+$/);
const clinic='p_20261216_9c0f43',reader='p_20261216_541567';
const run=async(file,...args)=>{console.log(new Date().toISOString(),file,args);const child=spawn(process.execPath,[path.join(base,file),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});const [status]=await once(child,'exit');assert.equal(status,0,file)};
const read=f=>JSON.parse(fs.readFileSync(path.join(base,f)));
const wait=async (tag,prop)=>{for(let i=0;i<600;i++){
 const name=tag+'/walk.json';if(fs.existsSync(path.join(base,name))){const receipt=read(name);if(receipt.failure)throw Error(receipt.failure.slice(0,120));if(receipt[prop])return receipt;}
 await new Promise(r=>setTimeout(r,800));
}throw Error(tag+' did not reach '+prop)};
await wait('clinic-'+suffix,'opened');
const mark=tag=>fs.writeFileSync(path.resolve('tmp/profile-study-'+profile),tag);
mark(suffix+'-timing');await run('timing.mjs',suffix+'-timing','9c0f43',port);mark('');
await run('clinic.mjs',suffix,'clinic-business-'+suffix);
const sibling=run('walk.cjs','read-'+suffix,reader,'--live');sibling.catch(()=>{});
await wait('read-'+suffix,'runId');
const zip='download-busy-'+suffix;await run('download.cjs',suffix,clinic,zip,'zh-CN','1280',port);await sibling;
const download=read(zip+'/result.json'),receipt=read('read-'+suffix+'/walk.json'),runDir=path.resolve('code/data/studio-engineering-1217'+suffix,'projects',reader,'runs',receipt.runId);
const job=JSON.parse(fs.readFileSync(path.join(runDir,'run.json')));
const events=fs.readFileSync(path.join(runDir,'events.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
const overlap={begin:download.begin,end:download.end,ok:download.ok,run:receipt.runId,started:job.startedAt??events[0].at,finished:job.endedAt??job.finishedAt??events.at(-1).at};
console.log('download timing',overlap);fs.writeFileSync(path.join(base,'overlap-'+suffix+'.json'),JSON.stringify(overlap,null,2),{flag:'wx'});
await run('personal.mjs',suffix,'personal-'+suffix);
await run('change.cjs','clinic-change-'+suffix,port);await run('previous.mjs',suffix,'clinic-'+suffix,'old-'+suffix);
await run('clinic.mjs',suffix,'previous-business-'+suffix,'read');
await run('walk.cjs','clinic-next-'+suffix,clinic,'--live','--change');
await run('clinic.mjs',suffix,'clinic-v2-business-'+suffix,'second');
