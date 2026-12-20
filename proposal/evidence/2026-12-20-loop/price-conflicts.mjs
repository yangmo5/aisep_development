import {outcomeClaims} from '../../../code/agent-v1/server/requirements/space/hci/outcome-claims.mjs';
import {load,save} from './common.mjs';
const initial=load('change-cases').items[0].first,edit='每半小时改收15元，已结别动，未结按原价';
const cases=[
 [edit+'，新单也按原价。'],[edit+'，新单收20元。'],[edit,'以后按原价收费。'],
 ['每半小时改收15元，已结的不保留原价，未结按原价。'],['每半小时改收15元，已结不用保持原样，未结按新价。'],[edit],
 ['每半小时改收15元，已结过的账别动，未结清的按新价。'],['每半小时改收15元','已结不变，未结按原价。']
];
const measured=cases.map(changes=>{
 const claims=outcomeClaims([{id:'initial',kind:'user_stated',text:initial},...changes.map((text,i)=>({id:'edit'+i,kind:'feedback',text}))]);
 const check=k=>{const c=claims.find(x=>x.kind===k);return c?(c.uncertain?'uncertain':'resolved'):'absent'};
 return {changes:changes.join(' / '),price:check('timeCharge'),previous:check('timeChargeHistory')};
});save(process.argv[2],measured);console.table(measured);
