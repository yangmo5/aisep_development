import fs from 'node:fs';
import path from 'node:path';
import {read,dir,code} from './meter.mjs';
import {runRdlDevelopmentChecks} from '../../../code/agent-v1/server/engine2/hard-checks.mjs';
const prefix=process.env.HANDOFF==='1'?'handoff-':process.env.LOCAL_CANDIDATE==='1'?'candidate-':'';
for(const run of process.argv.slice(2)){
 const meta=read((process.env.HANDOFF==='1'?'handoff-':'')+'release-'+run),seeded=read(prefix+'scaffold-'+run),projectDir=path.join(code,'data',meta.dataDir,'projects',meta.id),projectMeta=JSON.parse(fs.readFileSync(path.join(projectDir,'project.json'))),workspaceDir=path.join(code,'data',seeded.local);
 const start=Date.now(),report=runRdlDevelopmentChecks({projectDir,projectMeta,workspaceDir,writeEvidence:false});
 const data={run,workspace:seeded.local,ok:report.ok,milliseconds:Date.now()-start,checks:report.checks.map(({id,level,message})=>({id,level,message}))};
 fs.writeFileSync(path.join(dir,prefix+'independent-'+run+'.json'),JSON.stringify(data,null,2)+'\n');console.log(run,report.ok,data.milliseconds,JSON.stringify(data.checks.filter(c=>c.level==='fail')).slice(0,730));
 if(!report.ok)process.exitCode=1;
}
