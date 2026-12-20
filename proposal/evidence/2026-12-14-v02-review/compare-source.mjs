// Optional read-only comparison. Supply the path of the earlier agent-v1 directory.
// Do not traverse either project store, generated apps, caches, or the paper baseline.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
if (!process.argv[2]) throw Error('Provide the reference agent-v1 folder.');
const old = path.resolve(process.argv[2]);
const current = fileURLToPath(new URL('../../../code/agent-v1/',import.meta.url));
const digest = data => createHash('sha256').update(data).digest('hex');
const fileHash = file => digest(fs.readFileSync(file));
function collect(base, section) {
  const entries = new Map();
  function visit(dir, prefix='') {
    for (const file of fs.readdirSync(dir,{withFileTypes:true})) {
      const name=prefix+file.name,child=path.join(dir,file.name);
      if(file.isDirectory() && !['vendor','third_party','.tmp','node_modules'].includes(file.name)) visit(child, name+'/');
      if(file.isFile() && /\.(?:[cm]?js|css|html)$/.test(name)) entries.set(name,digest(fs.readFileSync(child,'utf8').replaceAll('\r\n','\n')));
    }
  }
  visit(path.join(base,section));
  return entries;
}
function compare(section) {
  const left=collect(old,section),right=collect(current,section);
  const common=[...left.keys()].filter(k=>right.has(k));
  const unchanged=common.filter(k=>left.get(k)===right.get(k));
  const oldOnly=[...left.keys()].filter(k=>!right.has(k));
  const newOnly=[...right.keys()].filter(k=>!left.has(k)).sort();
  const oldOnlyByArea={};
  for(const key of oldOnly){const area=key.includes('/')?key.split('/')[0]:'root';oldOnlyByArea[area]=(oldOnlyByArea[area]??0)+1;}
  const hashes=Object.fromEntries(['server/requirements/value-language-v2.mjs','server/engine2/development-task-plan.mjs',
    'server/requirements/space/agents/workflow/knowledge.mjs','ui/space/prototype-trials.js'].filter(id=>id.startsWith(section+'/'))
    .map(id=>{const k=id.slice(section.length+1);return [k,{old:left.get(k),current:right.get(k)}];}));
  return {old:left.size,current:right.size,samePath:common.length,unchanged:unchanged.length,changed:common.length-unchanged.length,
    oldOnly:oldOnly.length,oldOnlyByArea,newOnly,hashes};
}
const testNames=base=>fs.readdirSync(path.join(base,'tests'),{withFileTypes:true}).filter(e=>e.isFile() && e.name.endsWith('.test.mjs')).map(e=>e.name);
const referenceTests=testNames(old),currentTests=testNames(current);
const pipe=path.join(old,'../experiments/galaxy-paper-pipeline-2026-11-29');
const pipeline=path.join(pipe,'PIPELINE-DATA.json'),manifest=path.join(pipe,'input-manifest.json');
const data=JSON.parse(fs.readFileSync(pipeline));
const {validation}=data.freshApp;
const adopted=JSON.parse(fs.readFileSync(manifest)).adoptedTarget;
assert.equal(adopted.objects,data.handoff.appInput.objects);
assert.equal(adopted.tasks,data.handoff.appInput.tasks);
const report={schema:'aisep-source-comparison/1',scope:'same relative path, source text after CRLF normalization, excluding vendor, third_party, .tmp, node_modules',
  server:compare('server'),ui:compare('ui'),rilc:compare('rilc'),
  topLevelAgentTestFiles:{old:referenceTests.length,current:currentTests.length,samePath:currentTests.filter(k=>referenceTests.includes(k)).length,
    referencePlanTestSha256:fileHash(path.join(old,'tests/development-task-plan.test.mjs'))},
  galaxy:{source:'experiments/galaxy-paper-pipeline-2026-11-29',pipelineSha256:fileHash(pipeline),inputManifestSha256:fileHash(manifest),
    generated:data.prior.generatedStages,adopted,replaced:data.handoff.adoptedBaselineReplacesPriorGeneratedOutputForAppInput,
    selfTests:validation.generatedSelfTests.counts,behavior:validation.behavioralProbeCounts,
    failures:validation.checks.filter(c=>c.status==='failed').map(c=>c.id),notRun:validation.checks.filter(c=>c.status==='not-run').map(c=>c.id)}};
process.stdout.write(JSON.stringify(report,null,2)+'\n');
