import {spawnSync} from 'node:child_process';import {join} from 'node:path';import {dir} from './common.mjs';import {verify} from './verify.mjs';
const [tag='final',version=tag]=process.argv.slice(2);verify(version);
const run=(name,...keys)=>{const c=spawnSync(process.execPath,[join(dir,name+'.mjs'),tag+'-'+name,'all',...keys],{stdio:'inherit'});if(c.status)process.exitCode=1};
run('desktop','answerscope-K1','answerscope-L2');run('advanced','edge-N3','retry-M2','edge-N4','edge-N2');run('live-desktop','answerwords-S2','answerwords-N1','answerwords-N4');run('cards','words-N1','words-S2','words-N4','words-M2','scope-K1','scope-L2');verify(version);
