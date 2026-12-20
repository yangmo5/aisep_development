import {read,put,has} from './base.mjs';
for(const [key,v] of Object.entries(JSON.parse(process.argv[2]))){const n=key+'-0.json',q=read('questions/'+n);if(q.questions.length!==v.length)throw Error('Question count '+key);if(!has('answered/'+n))put('answers/'+n,v)}
