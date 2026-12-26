import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {createMeter} from './meter.mjs';
import {generateCandidate,generateUi} from '../../../code/kernel/gen/pipeline.mjs';
import {displayLabels} from '../../../code/kernel/gen/labels.mjs';
import {resolveModelConfig,loadEnvFile} from '../../../code/agent-v1/server/model.mjs';
const root=import.meta.dirname,arch=join(root,'../2026-12-22-understanding-first/studio');
const get=f=>JSON.parse(readFileSync(f,'utf8'));
const [flag,kind,effort,run]=process.argv.slice(2);
if(flag!=='--live'||!['contract','ui'].includes(kind)||!['high','low'].includes(effort)||!/^[a-z0-9-]+$/.test(run))throw Error('node effort.mjs --live contract|ui low|high run');
const config=resolveModelConfig(loadEnvFile(resolve(root,'../../../code/.env'),{...process.env}));if(config.model!=='deepseek-flash'||!config.apiKey)throw Error('DeepSeek Flash required');
const dir=join(root,run);mkdirSync(dir);const meter=createMeter(dir),call=meter.forLevel(kind==='ui'?'table-tennis':'09-points');
const save=(file,value)=>writeFileSync(join(dir,file),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const ask=async (stage,instruction,data,retry=0,options={})=>{
 if(stage==='intake')return readFileSync(join(root,'baseline/05/raw/01.txt'),'utf8');
 if(stage!==kind)throw Error('Unexpected '+stage);
 const digest=createHash('sha256').update(JSON.stringify({instruction,data})).digest('hex');
 save('input-'+retry+'.json',{digest,stage,instruction,data});
 console.log(stage,effort,retry,digest);
 return call(stage,instruction,data,retry,{...options,effort});
};
const start=performance.now();let status={};
try{
 if(kind==='contract'){
  const {text}=get(join(root,'cases.json')).find(c=>c.id==='05');
  const result=await generateCandidate({ask,text,intake:true,dir,now:'2026-01-01T00:00:00.000Z',conversation:true});
  status={valid:result.report?.passed,gaps:result.contract?.gaps,attempts:result.attempts,design:result.design};
 }else{
  const contract=get(join(arch,'contract.json')),design=get(join(arch,'design.json')),labels=displayLabels(contract,get(join(arch,'raw/03.txt')).labels),{brief}=get(join(arch,'request.json'));
  const {attempts,controls,title}=await generateUi({ask,dir,contract,design,labels,brief});status={valid:true,attempts,controls,title};
 }
}catch(e){status={valid:false,error:e.code||e.name,failure:e.failure};}
const result={kind,effort,status,ms:Math.round(performance.now()-start),usage:meter.summary()};save('result.json',result);console.log(result);
