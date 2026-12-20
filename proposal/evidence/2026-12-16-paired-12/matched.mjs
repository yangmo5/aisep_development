import {has,read,file,now,put,line,ids,order} from './base.mjs';import {pair} from './run.mjs';import {spawn} from 'node:child_process';import {setTimeout as delay} from 'node:timers/promises';import fs from 'node:fs';
const jobs=new Set();const keys=fs.readdirSync(file('start')).map(f=>f.slice(0,3));
while(!ids.every(id=>['A','D'].every(s=>has('runs/'+id+'n'+s+'.json'))&&['A','D'].every(s=>has('runs/'+pair(id).main+s+'.json')))){
 for(const id of ids){if(jobs.size>=2)break;if(!['A','D'].every(s=>has('runs/'+id+'n'+s+'.json'))||has('start/'+id+'mA.json')||jobs.has(id))continue;const r=pair(id);if(r.same)continue;const log=fs.openSync(file('main-'+id+'.log'),'a');const child=spawn(process.execPath,[file('run.mjs'),'--live',id+'m'],{stdio:['ignore',log,log],windowsHide:true});jobs.add(id);console.log(now(),id+'m');child.once('exit',n=>{jobs.delete(id);fs.closeSync(log);console.log(id,'exit',n)})}await delay(4000)
}
