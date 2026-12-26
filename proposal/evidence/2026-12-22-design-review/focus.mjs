// Post-hoc design experiment on the same archived drafts. Keep predictions out of every request.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createMeter} from './meter.mjs';
import {productReviewContext} from '../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import {loadEnvFile,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
const root=import.meta.dirname;
const [flag,run,source,selected,instruction='focus.txt']=process.argv.slice(2);
if(flag!=='--live'||![run,source,instruction].every(n=>/^[a-z0-9-]+(?:\.txt)?$/.test(n)))throw Error('node focus.mjs --live run source ids [prompt-file]');
const cfg=resolveModelConfig(loadEnvFile(resolve(root,'../../../code/.env'),{...process.env}));if(!cfg.apiKey||cfg.model!=='deepseek-flash')throw Error('DeepSeek Flash required');
const read=f=>readFileSync(join(root,f),'utf8');const get=f=>JSON.parse(read(f));const save=(f,v)=>writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const wanted=selected.split(',');const cases=get(source+'/batch.json').cases.filter(c=>selected==='all'||wanted.includes(c.id)).sort((a,b)=>wanted.indexOf(a.id)-wanted.indexOf(b.id));
const dir=join(root,run);mkdirSync(dir);const prompt=read(instruction).trim();save(join(dir,'batch.json'),{source,cases,prompt});
for(const {id,text} of cases){
 const draft=get(`${source}/${id}/result.json`).draft ?? read(`${source}/${id}/product-draft.md`);const dest=join(dir,id);mkdirSync(dest);const meter=createMeter(dest);const ask=meter.forLevel(id);const data={text,draft,...productReviewContext(text)};save(join(dest,'input-1.json'),{data});
 try{const raw=await ask('productReview',prompt,data);const result=JSON.parse(raw);save(join(dest,'result.json'),result);console.log(id,meter.summary().knownTokens,result.decisions?.length);}
 catch(e){save(join(dest,'result.json'),{error:e.code??e.name});console.log(id,e.code??e.name);}
 save(join(dest,'cost.json'),meter.summary());
}
