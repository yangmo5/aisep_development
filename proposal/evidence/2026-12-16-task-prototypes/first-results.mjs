import {archive,file} from './fixtures.mjs';
import {writeFileSync} from 'node:fs';
import {verify} from './lock.mjs';
const lock=verify();const opened=archive('preflight'),actual=archive('blind-check');
const results=opened.results.map(({id,firstMessage},i)=>{
 const records=[archive('blind-first-'+id),...(id==='numeric'?[]:[archive('blind-first-'+id+'-answers')])];
 const requests=records.flatMap(a=>a.requests);
 return {id,firstMessage,lockVerified:records.every(r=>r.lock===lock&&r.lockAfter===lock),calls:requests.length,tokens:requests.reduce((n,q)=>n+(q.usage?.total_tokens??0),0),turns:records.map(r=>({id:r.id,questions:r.questions?.length??0,ms:r.serverRoundTripMs,usableMs:r.usableMs,status:r.turn.status,stopped:r.stopped??false})),
  score:['core-only','failed','censored'][i],passed:[true,false,false][i],allRequirements:false,finding:[
  'Two distinct rows persisted and filtered. Older date sorted first, rendered as 198 days overdue. Only the broad elapsed-time distinction passes. A last-event date was treated as a due date; the 90-day interpretation and quick update are not implemented.',
  'The estimate is a required editable input. There is no calculation or threshold. The generated write scenario passes without covering the main task.',
  'The model tried a register with invalid nested uniqueness, no actual count fraction and no distinct volunteer binding. It entered the full workflow, which was stopped before spending a fourth call. Not completed within the declared budget.'
  ][i]};});
writeFileSync(file('first-results.json'),JSON.stringify({at:new Date().toISOString(),lock,source:'live, three cases, user-like answers to asked questions',target:2,core:results.filter(r=>r.passed).length,allRequirements:0,results},null,2)+'\n',{flag:'wx'});
console.table(results.map(({id,score,lockVerified,calls,tokens})=>({id,score,lockVerified,calls,tokens})));
