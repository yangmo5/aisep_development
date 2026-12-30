// Direct, isolated migration and kernel diagnostic. This does not publish,
// adopt or bypass the coordinated Studio preview/preservation gate.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { previewChange } from '../../../../code/kernel/gen/change.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const out='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2/real-migration-flow.json';
const source=`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`;
const base=`${root}/business-diagnostic-base.sqlite`,copy=`${root}/business-diagnostic-preview.sqlite`;
if(fs.existsSync(base) || fs.existsSync(copy)) throw Error('Diagnostic paths already exist');
fs.copyFileSync(source,base); fs.chmodSync(base,0o666);
const contract=JSON.parse(fs.readFileSync(`${root}/candidate/contract.json`,'utf8'));
const html=fs.readFileSync(`${root}/candidate/ui-before-alignment/ui/index.html`,'utf8');
const buyer={id:'q4-buyer',roles:['buyer']};
const supervisor={id:'q4-manager',roles:['supervisor']};
const warehouse={id:'q4-warehouse',roles:['warehouse']};
const when='2026-01-01T00:00:00.000Z';
const results={kind:'isolated direct kernel and real V1 migration diagnostic; no Studio preview or adoption',
  source:'frozen V1 synthetic trial database',events:[]};
let preview,kernel;
const event=(name,value)=>{results.events.push({name,value});return value;};
const material=()=>kernel.query('listMaterials',warehouse);
const orders=()=>kernel.query('listOrders',buyer);
function checkStock(value) {
  const actual=event('readMaterials',material());
  assert.equal(actual.status,'ok');
  assert.deepEqual(actual.rows.map(({_id,stockOnHand})=>({_id,stockOnHand})),
    [{_id:1,stockOnHand:value},{_id:2,stockOnHand:0}]);
}
try {
  preview=previewChange({filename:base,candidate:{contract,html},actors:{buyer,supervisor,warehouse},
    preserveRows:true,now:when,copy});
  results.migration={layoutChanged:preview.layoutChanged,preservedRows:preview.preservedRows,clearedRows:preview.clearedRows};
  kernel=openKernel(contract,{filename:preview.filename,now:when});
  checkStock(20);
  const old=event('readOldOrders',orders());
  assert.equal(old.rows.find(row=>row._id===2)?.status,'approved');
  const created=event('createNewOrder',kernel.command('createOrder',buyer,
    {supplierName:'Q4 synthetic supplier',materialId:1,quantity:10}));
  assert.equal(created.status,'ok');
  const id=created.id;
  assert.equal(event('approveNewOrder',kernel.command('approveOrder',supervisor,{id})).status,'ok');
  checkStock(20);
  assert.equal(event('receiveSix',kernel.command('receiveStock',warehouse,{id,quantity:6})).status,'ok');
  checkStock(26);
  const beforeDenial=event('orderBeforeOverReceipt',orders());
  assert.equal(event('rejectFive',kernel.command('receiveStock',warehouse,{id,quantity:5})).status,'denied');
  const afterDenial=event('orderAfterOverReceipt',orders());
  assert.deepEqual(afterDenial,beforeDenial);
  checkStock(26);
  assert.equal(event('receiveFour',kernel.command('receiveStock',warehouse,{id,quantity:4})).status,'ok');
  checkStock(30);
  assert.equal(event('continueOldPostedOrder',kernel.command('registerArrival',warehouse,{id:2})).status,'ok');
  checkStock(30);
  assert.equal(event('rejectDuplicateOldArrival',kernel.command('registerArrival',warehouse,{id:2})).status,'denied');
  checkStock(30);
  event('finalOrders',orders());
  kernel.close(); kernel=undefined;
  kernel=openKernel(contract,{filename:preview.filename,now:when});
  checkStock(30);
  results.passed=true;
} catch(error) {
  results.passed=false; results.failure={code:error.code??'ASSERTION',message:error.message};
} finally {
  kernel?.close(); preview?.discard();
  fs.writeFileSync(out,JSON.stringify(results,null,2)+'\n');
}
console.log(JSON.stringify({passed:results.passed,migration:results.migration,
  events:results.events.map(({name,value})=>({name,status:value?.status,code:value?.code})),failure:results.failure}));
if(!results.passed) process.exitCode=1;
