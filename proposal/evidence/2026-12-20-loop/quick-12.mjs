import {load,dir} from './common.mjs';
import {existsSync} from 'node:fs';import {join} from 'node:path';
const [prefix='blind',set='blind12']=process.argv.slice(2);
for(const {key,first,facts} of load(set).items){
 const names=['-'+key,'-q'+key].map(s=>prefix+s).filter(n=>existsSync(join(dir,n+'.json')));if(!names.length)continue;
 const {space,guide,surface,flow,businessCheck,combined,calls,turns,error,failure}=load(names.at(-1)),turn=turns.at(-1);
 console.log('\n'+key,first, space??turn?.status,surface??'',flow??'',businessCheck??'','总量',combined?.calls,combined?.tokens,Math.ceil((combined?.ms??0)/1000)+'s');
 if(error||failure)console.log(error,failure,turn?.code);
 if(turn?.questions?.length)console.log('问',turn.questions.map(q=>[q.text,q.options?.[0]??q.choices?.[0]]),'可答',facts.map(x=>x.answer));
 else if(guide)console.log(guide.rows.map(r=>r.label+' '+r.text).join('；'));
 else console.log(turn?.code,calls.map(c=>[c.error,c.content?.slice(0,65)]));
}
