import {read,file,has,put,now} from './base.mjs';import fs from 'node:fs';
for(const n of fs.readdirSync(file('questions'),{withFileTypes:false})){if(has('answered/'+n))continue;const q=read('questions/'+n);console.log(n,q.at,q.questions.map(q=>q.text));console.log(read('sealed.json').cases.find(c=>c.id===n.slice(0,2)).facts)}
