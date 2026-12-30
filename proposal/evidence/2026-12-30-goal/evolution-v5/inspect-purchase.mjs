// Read-only inspection of synthetic archived acceptance material; no model call.
import {readFileSync,writeFileSync} from 'node:fs';
import {version} from '../../../../code/kernel/gen/change.mjs';
const root='E:/AISEP_New/tmp/goal-20261230/evolution-v4/archive';
const previous=version(`${root}/working.sqlite`);
const candidate=JSON.parse(readFileSync(`${root}/candidate.json`,'utf8'));
const old=previous.contract.scenarios.find(scene=>scene.id==='mainFlow');
const related=candidate.verification.scenarios.filter(scene=>candidate.verification.passedIds.includes(scene.id));
const report={old,otherOld:previous.contract.scenarios.filter(scene=>scene.id!=='mainFlow'),related,originals:JSON.parse(readFileSync(`${root}/sources.json`,'utf8')).sources};
writeFileSync('E:/AISEP_New/tmp/goal-20261230/evolution-v5/purchase-scenarios.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({oldSteps:old?.steps.length,related:related.map(scene=>({id:scene.id,steps:scene.steps.length}))}));
