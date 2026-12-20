import {test} from 'node:test';
import assert from 'node:assert/strict';
import {displayRequest} from '../agent-v1/ui/shared/linked-display.js';
import * as rules from '../agent-v1/ui/shared/linked-display.js';
const trial={mode:'role',linkedRecords:{tables:[{},{}]},businessRules:[{kind:'charge',actionId:'confirm',fee:5}]};
test('a fee and an expiry are a single change regardless of clause order',()=>{
 for(const text of ['登记后3小时就失效，服务费改成8元，旧单不动。','新单服务费改为 8 元，旧单不动。登记满 3 小时就作废。']){
  assert.equal(displayRequest(text,trial),'transaction');
  assert.deepEqual(rules.transactionRequest(text,trial),{kind:'transaction',actionId:'confirm',fee:8,label:'服务费',start:'登记',minutes:180});
 }
});
test('a partial match never edits a rule, nor does an ambiguous or retroactive price',()=>{
 assert.equal(typeof rules.transactionRequest,'function');
 for(const text of ['只有开封后4小时才作废','不要开封满4小时作废','如果开封后4小时作废','只对会员的服务费改为8元','服务费改为8元，再禁止用户打印','服务费改成8元，全部旧单重算','服务费改成9元还是8元？','为什么服务费改成8元','改成八个','服务费调到 8 元，登记满 3 小时作废，主管例外'])assert.equal(rules.transactionRequest(text,trial),null,text);
 assert.equal(rules.transactionRequest('服务费调到8元',{...trial,businessRules:[...trial.businessRules,{kind:'charge',actionId:'another',fee:4}]}),null);
});
test('the displayed charge follows the actual expression order and mandatory guard only',async()=>{
 const {transactionFacts}=await import('../agent-v1/server/core/transaction-change.mjs');
 const amount={op:'arithmetic',operator:'multiply',left:{op:'get',fieldId:'price'},right:{op:'get',fieldId:'count'}};
 const base={op:'literal',value:6,valueType:{kind:'integer',unit:'CNY'}};
 const formula={op:'arithmetic',operator:'add',left:base,right:amount};
 const append={fieldId:'bills',value:{op:'concat',left:{op:'field',id:'bills'},right:{op:'list',items:[{fields:{charge:formula}}]}}};
 const a={id:'submit',name:'结算',inputFields:[],effects:[append]};
 const queries=[{columns:[{id:'charge',name:'应付'},{id:'price',name:'单价'},{id:'count',name:'份数'}]}];
 const facts=()=>transactionFacts({actions:[a]},queries);
 assert.equal(facts()[0].fee,6);assert.deepEqual(facts()[0].tokens.slice(0,3),[{name:'单价'},' × ',{name:'份数'}]);
 base.value=12;assert.equal(facts()[0].fee,12);formula.operator='subtract';assert.deepEqual(facts(),[]);
});
