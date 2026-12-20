import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {collectionSnapshot} from '../requirements/space/hci/prototype-trials.mjs';
import {browserBusinessService} from '../harness/application-scaffold-seeder.mjs';
import {currentEvolutionSpace,assertEvolution} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {buildCandidates} from '../requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../requirements/space/hci/projection.mjs';
import {collectionPresentation} from './collection-presentation.mjs';

const asset=name=>fs.readFileSync(new URL(`../../ui/studio/${name}`,import.meta.url),'utf8');
export function exportCollection(directory,projectId,{working,locale,includeRecords,worldHash}) {
  const space=currentEvolutionSpace(directory,working);
  const candidate=chooseWorkingCandidate(buildCandidates(space),space);
  const plan=collectionPresentation(directory,space,candidate);
  assertEvolution(plan && ['zh-CN','en'].includes(locale),'COLLECTION_UNAVAILABLE','Only a current single-user collection can be downloaded.');
  const {specification,source}=browserBusinessService(candidate);
  const bundle={specification,plan,locale,key:`aisep.local.${projectId}.${working.hash}`};
  if(includeRecords===true) {
    bundle.initial=collectionSnapshot(directory,worldHash);
    // A new copy must never pick up edits saved in another downloaded file.
    bundle.key+=`.copy.${randomUUID()}`;
  }
  const data=JSON.stringify(bundle).replaceAll('<','\\u003c');
  const view=(asset('../shared/record-search.js')+'\n'+asset('../shared/collection-batch.js')+'\n'+asset('../shared/calculation.js')+'\n'+asset('../shared/rate-column.js')+'\n'+asset('prototype-effects.js')+'\n'+asset('collection-prototype.js').replace(/^(?:import |export \{).*$/gmu,'')).replace(/^export function /gmu,'function ');
  const html=`<!doctype html><html lang="${locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AISEP</title><style>
body{background:#f5f7fc;color:#17233b;margin:0;padding:clamp(12px,4vw,52px);font:14px/1.5 system-ui,sans-serif}
main,footer{max-width:860px;margin:auto;container:business-prototype / inline-size}footer{text-align:center;color:#576682;margin-top:18px;font-size:13px}
footer select{margin-left:12px;min-height:32px;font:inherit;border:1px solid #d6deec;border-radius:6px;padding:4px 8px;background:white;color:#334769}
${asset('collection-prototype.css')}
</style><main id="app"></main><footer><span></span><select id="offline-language"><option value="zh-CN" lang="zh-CN">中文</option><option value="en" lang="en">English</option></select></footer><script type="module">
const bundle=${data};
${source}
${view}
${asset('collection-local.js')}
</script></html>`;
  return {working,html,recordCount:bundle.initial?.['field.collection.rows'].length??0};
}
