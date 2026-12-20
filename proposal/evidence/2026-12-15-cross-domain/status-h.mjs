import {read,file}from'./shared.mjs';import fs from'node:fs';
for(const arm of (process.argv[2]??'initial,locked').split(','))for(const key of (process.argv[3]??read('candidate.json').pairs.map(p=>p.key).join(',')).split(',')){
 const name=(s)=>`${arm}/${key}-${s}.json`,path=fs.existsSync(file(name('answer')))?name('answer'):name('0');if(!fs.existsSync(file(path)))continue;const r=read(path);if(!r.end){console.log(arm,key,r.stage,r.events.length,'...');continue;}
 console.log(arm,key,r.stage,r.status,r.error??r.cut??'',r.total,r.readyMs??'-',r.failure?.slice(0,110)??'',r.questions?.map(q=>q.id)?.join(','),r.surface?.kind??'');
 if(process.argv[4]==='screen'||r.status==='prototype'&&process.argv[4]==='protos')console.log((r.screen??'').slice(-680));
}
