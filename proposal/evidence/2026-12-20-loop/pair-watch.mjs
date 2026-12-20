import {load,dir} from './common.mjs';import {existsSync} from 'node:fs';import {join} from 'node:path';
const names=process.argv.slice(2),items=load('pair6').items;
for(const item of items){
 if(names.length&&!names.includes(item.key))continue;
 console.log(item.key+' '+item.first,item.facts.map(f=>f.answer));
 for(const p of ['pu','pi']){
  const has=k=>existsSync(join(dir,k+'.json')),key=item.key;
  const n=p+'-'+key;if(!has(n))continue;const r=load(n);const q=r.turns[0]?.questions??[];
  const j=has(p+'-q'+key)?load(p+'-q'+key):r;
  console.log(p,j.space??j.turns.at(-1)?.status??j.error??'...',j.combined?.calls,j.combined?.tokens,Math.round(j.combined?.ms/1000)||'...',j.failure?.error??'', j.businessCheck??'');
  for(const a of q)console.log(' ·',a.text,a.recommendation?.kind,a.options?.map(z=>z.label).join(' | '));
  if(j.actions)console.log(j.actions.map(a=>a.join(':')).join(' | '));
 }
}
