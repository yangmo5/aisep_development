import {load,save,dir} from './common.mjs';
import {readdirSync,existsSync} from 'node:fs';import {join} from 'node:path';
const [tag]=process.argv.slice(2),files=readdirSync(dir),result={at:new Date().toISOString(),unpriced:[],development:[],authoring:[],products:[],diagnostic:[],unknown:[]};
for(const name of files.filter(s=>s.endsWith('.json'))){
 const n=name.slice(0,-5);let v;try{v=load(n)}catch{continue}
 if(/^(?:neon|carbon)\d+[a-z]?$/u.test(n)){
  const x={name:n,model:v.model,seconds:v.seconds,status:v.status??'unknown',continued:!!v.continued,tokens:v.status==='SUCCESS'?v.usage?.total_tokens??null:null};
  (/^carbon(?:9|10|11|12|20|21)[a-z]?$/u.test(n)?result.authoring:result.development).push(x);if(!x.tokens)result.unknown.push(n);continue;
 }
 if(n==='sealed')result.authoring.push({name:n,model:v.model,seconds:v.elapsedMs/1000,status:v.failure??'SUCCESS',tokens:v.tokens??null});
 if(!Array.isArray(v?.calls)||!v.liveCalls)continue;
 const x={tag:n,key:v.key,model:v.model,calls:v.liveCalls,known:0,errors:0,pendingOrUnknown:0,ms:0,finished:!!(v.finished||v.ms!==undefined)};
 for(const c of v.calls){if(c.sourceHash)continue;if(c.tokens)x.known+=c.tokens;else x.pendingOrUnknown++;if(c.error)x.errors++;x.ms+=c.ms??0;}
 if(x.pendingOrUnknown)result.unknown.push(n);(/^gate\d+[a-z]?$/u.test(n)?result.diagnostic:result.products).push(x);
}
const sum=(a,k)=>a.reduce((n,v)=>n+(v[k]??0),0);
const groups=[['product',result.products],['diagnostic',result.diagnostic],['authoring',result.authoring],['discussion and review',result.development]];
result.totals=groups.map(([name,items])=>({name,attempts:['product','diagnostic'].includes(name)?sum(items,'calls'):items.length,known:sum(items,'tokens')+sum(items,'known'),unknown:items.filter(i=>i.tokens===null||i.pendingOrUnknown).length,continued:items.filter(i=>i.continued).length,ms:sum(items,'ms')+Math.round(sum(items,'seconds')*1000)}));
result.notes='Cumulative tool-reported usage, not billable costs. Continued Gemini conversations might include prior tokens. Missing reports and deadlines are unknown, not zero. No token usage imputed to local trials.';
console.table(result.totals);console.log('unknown',result.unknown);console.table(result.products.map(({model,...x})=>x));if(tag)save(tag,result);
