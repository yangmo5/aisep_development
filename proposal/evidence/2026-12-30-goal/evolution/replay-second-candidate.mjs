// Offline countercheck of the second archived candidate. Expectations below are
// hand-authored from the user's two synthetic requests, not candidate results.
// The initial rows model an already-posted old order; this is not a migration test.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { replay, testContract } from '../../../../tmp/goal-20261230/evolution/snapshot-v2/code/kernel/runtime/replay.mjs';

const root = resolve('tmp/goal-20261230/evolution');
const evidence = resolve('proposal/evidence/2026-12-30-goal/evolution');
const file = resolve(root, 'studio-v2/projects/p_20261229_77bed7/kernel/2cf1765e-97bf-4f59-a98c-78a0f7375fbc/contract.json');
const contract = JSON.parse(readFileSync(file, 'utf8'));
const when = '2026-01-01T00:00:00.000Z';
const sys = (_id, _createdBy) => ({ _id, _rev:1, _createdAt:when, _createdBy });
const buyer = {id:'buyer', roles:['buyer']};
const manager = {id:'manager', roles:['supervisor']};
const warehouse = {id:'warehouse', roles:['warehouse']};
const stock = value => ({actor:warehouse, query:'listMaterials', input:{}, expect:{status:'ok', rows:[
  {_id:1, name:'合成物料甲', stockOnHand:value},
  {_id:2, name:'合成物料乙', stockOnHand:0},
]}});
const receive = (id, quantity) => ({actor:warehouse, command:'receiveStock', input:{id,quantity}, expect:{status:'ok',id}});
const rejected = (id, quantity) => ({actor:warehouse, command:'receiveStock', input:{id,quantity},
  expect:{status:'denied',code:'GUARD',ruleId:'receiveStock'}});
const plan = {
  sources:[
    {id:'first',text:'我们小公司想做个采购和库存管理工具，采购员下单，主管批准后按订购量入库，仓库登记到货。'},
    {id:'change',text:'采购单批了先别加库存，仓库实收多少才入多少。新单允许分批收，不能超收。已经入过账的旧单照旧，不要再加一次。'},
  ],
  scenarios:[{
    id:'manualSourceBasedControl', sources:['first','change'],
    initial:{
      material:[{...sys(1,'warehouse'),name:'合成物料甲',stockOnHand:20},
        {...sys(2,'warehouse'),name:'合成物料乙',stockOnHand:0}],
      purchaseOrder:[{...sys(1,'buyer'),supplierName:'合成供应商',materialId:1,quantity:10,
        status:'approved',receivedQuantity:0,stockPosted:true}],
    },
    steps:[
      stock(20),
      {actor:buyer,command:'createOrder',input:{supplierName:'合成供应商',materialId:1,quantity:10},expect:{status:'ok',id:2}},
      {actor:manager,command:'approveOrder',input:{id:2},expect:{status:'ok',id:2}},
      stock(20),
      receive(2,6), stock(26),
      rejected(2,5), stock(26),
      receive(2,4), stock(30),
      {actor:warehouse,command:'registerArrival',input:{id:1},expect:{status:'ok',id:1}}, stock(30),
      {actor:warehouse,command:'registerArrival',input:{id:1},expect:{status:'denied',code:'GUARD',ruleId:'registerArrival'}}, stock(30),
    ],
  }],
};
const overlay = testContract(contract, plan);
const report = replay(overlay, overlay.scenarios, {now:when});
const result = {kind:'offline, synthetic, source-based countercheck',
  limitations:['Uses an explicitly synthetic already-posted initial row; no real database migration or UI is tested.',
    'This control exercises one possible interface mapping and does not replace the failed independent plan.'],
  passed:report.passed, scenarios:report.scenarios};
writeFileSync(resolve(evidence,'second-candidate-offline-control.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({passed:report.passed,steps:report.scenarios[0].steps.length,
  failed:report.scenarios[0].steps.flatMap((step,i)=>step.passed?[]:[{step:i+1,...step}])}));
if (!report.passed) process.exitCode=1;
