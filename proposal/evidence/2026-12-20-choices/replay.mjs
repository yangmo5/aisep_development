import {load,save,dir} from './common.mjs';import {spawnSync} from 'node:child_process';import {join} from 'node:path';
const [snap,tag,...keys]=process.argv.slice(2);
for(const k of keys){
 const init=load('fresh-'+k),hasQ=!!init.turns[0].questions,source='fresh-'+k,answer=hasQ?'answerfresh-'+k:null;
 const record='original-'+k;
 if(tag==='edge'&&hasQ)save(record,{source,answer,calls:[...init.calls,...load(answer).calls]});
 const run=spawnSync(process.execPath,[join(dir,'pair-run.mjs'),tag+'-'+k,k,snap,hasQ?record:source,hasQ?'reply-'+source:'none','holdout','unified'],{stdio:'inherit'});if(run.status)process.exitCode=1;
}
