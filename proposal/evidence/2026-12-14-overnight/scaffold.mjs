import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {read,code,dir} from './meter.mjs';
import {buildApplicationScaffold,seedApplicationScaffold} from '../../../code/agent-v1/server/harness/application-scaffold-seeder.mjs';
for(const run of process.argv.slice(2)){
 const meta=read((process.env.HANDOFF==='1'?'handoff-':'')+'release-'+run);assert.ok(meta.ok);const p=path.join(code,'data',meta.dataDir,'projects',meta.id);
 const developmentInput=JSON.parse(fs.readFileSync(path.join(p,'development/development-input.json')));
 const {bundle}=JSON.parse(fs.readFileSync(path.join(p,'dsl/requirement-space/requirements-release/versions',meta.baselineId+'.json')));
 const specification=bundle.packageV4.specification,profile=developmentInput.applicationProfile;
 const scaffold=buildApplicationScaffold({profile,specification,developmentInput});
 const workspaceDir=fs.mkdtempSync(path.join(code,'data','overnight-check-'));
 const seeded=seedApplicationScaffold({workspaceDir,scaffold,seedFile:(base,f,data)=>{const a=path.join(base,f);fs.mkdirSync(path.dirname(a),{recursive:true});fs.writeFileSync(a,data);}});
 const result=spawnSync(process.execPath,['tests/run-checks.mjs'],{cwd:workspaceDir,encoding:'utf8',timeout:30000});
 const summary={run,status:result.status,files:seeded.seeded.length,local:path.basename(workspaceDir),prefill:scaffold.prefilled,report:result.stdout.trim(),diagnostic:result.stderr.slice(-900)};
 console.log(run,summary.local,summary.status,summary.prefill??'no prefill',result.status?summary.diagnostic:summary.report.slice(-120));
 fs.writeFileSync(path.join(dir,(process.env.HANDOFF==='1'?'handoff-':process.env.LOCAL_CANDIDATE==='1'?'candidate-':'')+'scaffold-'+run+'.json'),JSON.stringify(summary,null,2)+'\n');
 if(result.status!==0)process.exitCode=1;
}
