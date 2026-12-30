// Direct diagnostic of the actual full-turn candidate on a copy of the V1
// synthetic SQLite database. This is not a Studio preview or adoption.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {previewChange} from '../../../../tmp/goal-20261230/evolution-v2/snapshot-browser/code/kernel/gen/change.mjs';
import {openKernel} from '../../../../tmp/goal-20261230/evolution-v2/snapshot-browser/code/kernel/runtime/runtime.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2';
const source=`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`;
const candidate=`${root}/browser-studio/projects/p_20261229_77bed7/kernel/10217fd1-f1cd-4607-8d94-752d8ad40a86`;
const base=`${root}/browser-diagnostic-base-v3.sqlite`, copy=`${root}/browser-diagnostic-preview-v3.sqlite`;
if(fs.existsSync(base)||fs.existsSync(copy)) throw Error('Diagnostic files already exist');
fs.copyFileSync(source,base); fs.chmodSync(base,0o666);
const contract=JSON.parse(fs.readFileSync(`${candidate}/contract.json`,'utf8'));
const html=fs.readFileSync(`${candidate}/ui-before-alignment/ui/index.html`,'utf8');
const buyer={id:'q4-buyer',roles:['buyer']}, supervisor={id:'q4-manager',roles:['supervisor']},
  warehouse={id:'q4-warehouse',roles:['warehouse']};
const now='2026-01-01T00:00:00.000Z';
const result={kind:'direct isolated candidate diagnosis on the real synthetic V1 data; no Studio preview or adoption',events:[]};
const event=(name,value)=>{result.events.push({name,value});return value;};
let preview,kernel;
const orders=()=>kernel.query('listOrders',buyer);
function allRows() {
  const db=new DatabaseSync(preview.filename,{readOnly:true});
  try {
    const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    return tables.map(({name})=>({name,rows:db.prepare(`SELECT * FROM "${name.replaceAll('"','""')}" ORDER BY rowid`).all()}));
  } finally {db.close();}
}
function stock(wanted) {
  const actual=event('readMaterials',kernel.query('listMaterials',warehouse));
  assert.equal(actual.status,'ok');
  assert.deepEqual(actual.rows.map(({_id,stockOnHand})=>({_id,stockOnHand})),
    [{_id:1,stockOnHand:wanted},{_id:2,stockOnHand:0}]);
}
try {
  preview=previewChange({filename:base,candidate:{contract,html},actors:{buyer,supervisor,warehouse},preserveRows:true,now,copy});
  result.migration={layoutChanged:preview.layoutChanged,preservedRows:preview.preservedRows,clearedRows:preview.clearedRows};
  kernel=openKernel(contract,{filename:preview.filename,now});
  stock(20);
  const initial=event('readOldOrders',orders());
  assert.equal(initial.rows.find(row=>row._id===2)?.status,'approved');
  assert.equal(initial.rows.find(row=>row._id===2)?.receivedQuantity,null);
  const created=event('createNewOrder',kernel.command('createOrder',buyer,
    {supplierName:'Q4 synthetic supplier',materialId:1,quantity:10}));
  assert.equal(created.status,'ok');
  const id=created.id;
  assert.equal(event('approveNewOrder',kernel.command('approveOrder',supervisor,{id})).status,'ok');
  stock(20);
  assert.equal(event('receiveSix',kernel.command('registerArrival',warehouse,{id,receivedQuantity:6})).status,'ok');
  stock(26);
  const before=event('orderBeforeOverReceipt',orders()), rowsBefore=allRows();
  const rejected=event('rejectFive',kernel.command('registerArrival',warehouse,{id,receivedQuantity:5}));
  assert.equal(rejected.status,'denied'); assert.equal(rejected.code,'GUARD');
  assert.deepEqual(allRows(),rowsBefore);
  event('databaseUnchangedAfterRejection',true);
  assert.deepEqual(event('orderAfterOverReceipt',orders()),before);
  stock(26);
  assert.equal(event('receiveFour',kernel.command('registerArrival',warehouse,{id,receivedQuantity:4})).status,'ok');
  stock(30);
  assert.equal(event('continueOldPostedOrder',kernel.command('registerArrival',warehouse,{id:2})).status,'ok');
  stock(30);
  assert.equal(event('rejectDuplicateOldArrival',kernel.command('registerArrival',warehouse,{id:2})).status,'denied');
  stock(30);
  event('finalOrders',orders());
  kernel.close(); kernel=undefined;
  kernel=openKernel(contract,{filename:preview.filename,now});
  event('reopenedDatabase',true);
  stock(30);
  result.passed=true;
} catch(error) {
  result.passed=false; result.failure={code:error.code??'ASSERTION',message:error.message};
} finally {
  kernel?.close(); preview?.discard();
  fs.writeFileSync(`${evidence}/browser-candidate-migration-v3.json`,JSON.stringify(result,null,2)+'\n');
}
console.log(JSON.stringify({passed:result.passed,migration:result.migration,
  events:result.events.map(({name,value})=>({name,status:value?.status,code:value?.code})),failure:result.failure}));
if(!result.passed) process.exitCode=1;
