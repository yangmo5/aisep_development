import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {canStartCollection} from '../../../code/agent-v1/server/core/collection-intake.mjs';
import {canStartProcess} from '../../../code/agent-v1/server/core/process-intake.mjs';
import {canStartActivity,requiresActivityAnalysis} from '../../../code/agent-v1/server/core/activity-intake.mjs';
export const f=n=>path.join(import.meta.dirname,n),sha=x=>createHash('sha256').update(x).digest('hex'),read=n=>JSON.parse(fs.readFileSync(f(n),'utf8').replace(/^\uFEFF/,'')),write=(n,x)=>fs.writeFileSync(f(n),JSON.stringify(x,null,2)+'\n');
export const cases=read('cases.json');
export function route(b){return canStartProcess(b)?'process':canStartActivity(b)?'activity':!requiresActivityAnalysis(b.text)&&canStartCollection(b)?'collection':'full';}
export const snapshot=()=>({cases:sha(fs.readFileSync(f('cases.json'))),checks:sha(fs.readFileSync(f('checks.md'))),routes:Object.fromEntries(Object.entries(cases).map(([key,text])=>[key,route({text,quickPrototype:true,intent:'requirements'})]))});
if(process.argv[1]===import.meta.filename){const data=snapshot();if(!fs.existsSync(f('locked.json')))write('locked.json',{when:new Date().toISOString(),data});for(const [k,r] of Object.entries(data.routes))console.log(k,r,cases[k]);}
