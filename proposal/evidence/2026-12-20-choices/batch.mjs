import {join} from 'node:path';import {spawn} from 'node:child_process';import {dir,load} from './common.mjs';
const [phase,snapshot,dataset,mode,...keys]=process.argv.slice(2);
async function child(key){const tag=`${phase}-${key}`;const prior=phase.startsWith('answer')?phase.slice(6)+'-'+key:null;const args=[join(dir,'pair-run.mjs'),tag,key,snapshot,prior?'continue:'+prior:'live',prior?'reply-'+prior:'none',dataset,mode];const p=spawn(process.execPath,args,{stdio:'inherit'});await new Promise(resolve=>p.on('exit',code=>{if(code)process.exitCode=code;resolve()}));}
const run=async()=>{while(keys.length)await child(keys.shift())};await Promise.all([run(),run()]);
