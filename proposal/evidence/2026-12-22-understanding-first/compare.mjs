// Explicit live invocation only. The meter records the raw reply and cost before any interpretation.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createMeter} from '../../../code/kernel/gen/usage.mjs';
import {resolveModelConfig,loadEnvFile} from '../../../code/agent-v1/server/model.mjs';
const root=import.meta.dirname;
const read=file=>readFileSync(join(root,file),'utf8');
const [flag,variant,run]=process.argv.slice(2);
if(flag!=='--live' || !['A','B','C','D','E'].includes(variant) || !/^[a-z0-9-]+$/.test(run??'')) throw Error('Usage: node compare.mjs --live A|B|C|D|E unique-run');
const cfg=resolveModelConfig(loadEnvFile(resolve(root,'../../../code/.env'),{...process.env}));
if(cfg.model!=='deepseek-flash' || !cfg.apiKey) throw Error('DeepSeek Flash unavailable');
const prompt=read(`prompt-${variant}.txt`);
const cases=JSON.parse(read('cases.json'));
const dir=join(root,run);mkdirSync(dir);
writeFileSync(join(dir,'batch.json'),JSON.stringify({variant,inputs:cases.map(({id,text})=>({id,text})),prompt},null,2));
const meter=createMeter(dir);
for(const {id,text} of cases) {
  try {const raw=await meter.forLevel(id)('intake',prompt,{text});
    const v=JSON.parse(raw); console.log(variant,id,v.ready??'-',v.decisions?.length,v.brief?.length??0,meter.summary().knownTokens);
  } catch(err){console.log(variant,id,err.code??err.name); if(meter.summary().stopped) break;}
}
writeFileSync(join(dir,'usage.json'),JSON.stringify(meter.summary(),null,2));
