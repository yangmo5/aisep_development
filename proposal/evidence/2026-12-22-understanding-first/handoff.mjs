// Replay the *same* collected first call both ways. Use the current authoring,
// runtime and independent checks, never send the rubric or a target contract.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createMeter} from '../../../code/kernel/gen/usage.mjs';
import {generateTurn,generateUi} from '../../../code/kernel/gen/pipeline.mjs';
import {loadEnvFile,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
const [mode,group,id,arm]=process.argv.slice(2);
const root=import.meta.dirname;
if(mode!=='--live' || !/^[cd]1$/.test(group) || !/^\d{2}$/.test(id) || !['retained','omitted'].includes(arm)) throw Error('Need --live c1|d1 case-id retained|omitted');
const cfg=resolveModelConfig(loadEnvFile(resolve(root,'../../../code/.env'),{...process.env}));
if(cfg.model!=='deepseek-flash'||!cfg.apiKey)throw Error('DeepSeek Flash unavailable');
const json=file=>JSON.parse(readFileSync(join(root,file),'utf8'));
const {text}=json(group+'/batch.json').inputs.find(input=>input.id===id);
const intake=json(`${group}/raw/${id}.txt`);
if(intake.decisions?.length || !intake.brief) throw Error('Only unambiguous direct cases in this comparison');
const dir=join(root,`${group}-${id}-${arm}`);mkdirSync(dir);
const meter=createMeter(dir),send=meter.forLevel(id);
const ask=(stage,prompt,data,retry)=>{
  if(stage==='intake')return JSON.stringify(arm==='retained'?intake:{ready:true,evidence:intake.evidence});
  if(meter.summary().calls>=6) throw Object.assign(new Error('comparison limit'),{code:'LIMIT'});
  if((stage==='contract'||stage==='ui')&&(data.brief!==undefined)!==(arm==='retained')) throw Error('unexpected handoff');
  if(stage==='expectation' && (data.brief||JSON.stringify(data).includes(intake.brief)))throw Error('leaked draft');
  return send(stage,prompt,data,retry);
};
let result={arm,id,group,first:'archived',subsequent:'live'};
try{
  const spec=await generateTurn({text,dir,ask,conversation:true});
  result.checks={aligned:spec.verification?.aligned,passed:spec.verification?.passed,total:spec.verification?.total};
  if(!spec.contract||spec.contract.gaps.length) throw Object.assign(new Error(),{code:'NO_CONTRACT'});
  const page=await generateUi({...spec,dir,ask});
  result.ui=page.attempts;
}catch(error){result.failed=error.code??error.message;process.exitCode=1;}
result.usage=meter.summary();
writeFileSync(join(dir,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
