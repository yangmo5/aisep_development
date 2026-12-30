// Isolated comparison with only this continuation's command-context change
// reversed. No source, real project, model, or private configuration is used.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const root='E:/AISEP_New', target=`${root}/tmp/goal-20261230/evolution-v4/q6-role-before-command-scope`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v4/q6-role-before-command-scope.txt`;
if (fs.existsSync(target) || fs.existsSync(evidence)) throw Error('Comparison already exists');
fs.mkdirSync(`${target}/code`,{recursive:true});
fs.cpSync(`${root}/code/kernel`,`${target}/code/kernel`,{recursive:true,filter:source=>
  !source.split(/[\\/]/u).some(part=>part==='node_modules' || /^\.env(?:\.|$)/u.test(part))});
fs.mkdirSync(`${target}/code/server/core`,{recursive:true});
const source=fs.readFileSync(`${root}/code/server/core/kernel-preservation.mjs`,'utf8');
const current=`        isDeepStrictEqual(evidenceContexts.get(e)?.actor, step.actor) &&
        isDeepStrictEqual(evidenceContexts.get(e)?.context, context ?? outcomeContext(scenario, i)) &&`;
const prior=`        (!step.query || (isDeepStrictEqual(evidenceContexts.get(e)?.actor, step.actor) &&
          isDeepStrictEqual(evidenceContexts.get(e)?.context, context ?? outcomeContext(scenario, i)))) &&`;
if (source.split(current).length!==2) throw Error('Command comparison anchor changed');
fs.writeFileSync(`${target}/code/server/core/kernel-preservation.mjs`,source.replace(current,prior));
const run=spawnSync(process.execPath,['--test','--test-concurrency=1','--test-reporter=spec',
  'code/kernel/test/role-preservation.test.mjs'],{cwd:target,encoding:'utf8'});
fs.writeFileSync(evidence,`${run.stdout}${run.stderr}`,{flag:'wx'});
console.log(JSON.stringify({exit:run.status,signal:run.signal,evidence:path.basename(evidence)}));
if (run.status!==0) process.exitCode=1;
