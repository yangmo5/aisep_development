// Direct kernel diagnostic on copies of the archived synthetic V1 database.
// This is not a Studio preview, gate bypass for publication, or user approval.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual} from 'node:util';
import {previewChange} from '../../../../code/kernel/gen/change.mjs';
import {openKernel} from '../../../../code/kernel/runtime/runtime.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v4';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v4';
const name=process.argv[2] ?? 'q6-migration-diagnostic';
if (!/^q6-migration-[a-z0-9-]+$/u.test(name)) throw Error('Invalid isolated diagnostic name');
const dir=`${root}/${name}`, source=`${root}/archive/working.sqlite`;
const candidate=`${root}/archive/candidate.json`, earlier='E:/AISEP_New/tmp/goal-20261230/evolution-v3/archive/candidate';
if (fs.existsSync(dir)) throw Error('Diagnostic already exists');
fs.mkdirSync(dir,{recursive:true});
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sourceHash=hash(source),candidateHash=hash(candidate);
const contract=read(candidate).contract;
assert.ok(isDeepStrictEqual(contract,read(`${earlier}/contract.json`)));
const html=fs.readFileSync(`${earlier}/ui-before-alignment/ui/index.html`,'utf8');
const base=`${dir}/baseline-copy.sqlite`,copy=`${dir}/candidate-diagnostic.sqlite`;
fs.copyFileSync(source,base,fs.constants.COPYFILE_EXCL);
const buyer={id:'q6-buyer',roles:['buyer']}, supervisor={id:'q6-supervisor',roles:['supervisor']},
  warehouse={id:'q6-warehouse',roles:['warehouse']};
const now='2026-01-01T00:00:00.000Z';
const result={kind:'direct isolated synthetic V1 migration diagnosis; no Studio preview, model call or user approval',
  events:[],baselineSha256:sourceHash,candidateSha256:candidateHash,retainedDirectory:dir};
let kernel,preview;
const event=(name,value)=>{result.events.push({name,value});return value;};
const stocks=()=>kernel.query('listMaterials',warehouse).rows.map(({_id,stockOnHand})=>({_id,stockOnHand}));
const expectStocks=value=>assert.deepEqual(stocks(),[{_id:1,stockOnHand:value},{_id:2,stockOnHand:0}]);
function stateDigest() {
  using db=new DatabaseSync(preview.filename,{readOnly:true});
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const rows=tables.map(({name})=>({name,rows:db.prepare(`SELECT * FROM "${name.replaceAll('"','""')}" ORDER BY rowid`).all()}));
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
try {
  preview=previewChange({filename:base,candidate:{contract,html},actors:{buyer,supervisor,warehouse},preserveRows:true,now,copy});
  result.migration={preservedRows:preview.preservedRows,clearedRows:preview.clearedRows,layoutChanged:preview.layoutChanged};
  kernel=openKernel(contract,{filename:preview.filename,now});
  expectStocks(20); event('initialStock',20);
  assert.equal(kernel.query('listOrders',buyer).rows.find(row=>row._id===2)?.status,'approved');
  const newOrder=kernel.command('createOrder',buyer,{supplierName:'synthetic supplier',materialId:1,quantity:10});
  assert.equal(newOrder.status,'ok');
  const id=newOrder.id;
  assert.equal(kernel.command('approveOrder',supervisor,{id}).status,'ok');
  expectStocks(20); event('afterApproval',20);
  const before=stateDigest(),missing=kernel.command('registerArrival',warehouse,{id});
  assert.ok(['denied','invalid'].includes(missing.status)); assert.equal(stateDigest(),before);
  event('newOrderMissingQuantity',{status:missing.status,code:missing.code,unchanged:true});
  assert.equal(kernel.command('registerArrival',warehouse,{id,receivedQuantity:6}).status,'ok');
  expectStocks(26); event('afterSix',26);
  const beforeOver=stateDigest(),over=kernel.command('registerArrival',warehouse,{id,receivedQuantity:5});
  assert.ok(['denied','invalid'].includes(over.status)); assert.equal(stateDigest(),beforeOver);
  expectStocks(26); event('overReceiptFive',{status:over.status,code:over.code,unchanged:true,stock:26});
  assert.equal(kernel.command('registerArrival',warehouse,{id,receivedQuantity:4}).status,'ok');
  expectStocks(30); event('afterFour',30);
  const old=kernel.command('registerArrival',warehouse,{id:2});
  assert.equal(old.status,'ok'); expectStocks(30); event('oldPostedOrderArrival',{status:old.status,stock:30});
  const beforeRepeat=stateDigest(),repeat=kernel.command('registerArrival',warehouse,{id:2});
  assert.ok(['denied','invalid'].includes(repeat.status)); assert.equal(stateDigest(),beforeRepeat);
  expectStocks(30); event('oldOrderDuplicate',{status:repeat.status,code:repeat.code,unchanged:true,stock:30});
  kernel.close(); kernel=openKernel(contract,{filename:preview.filename,now});
  expectStocks(30); event('reopenedStock',30); event('otherMaterialStock',0);
  result.passed=true;
} catch (error) {
  result.passed=false; result.failure={code:error.code ?? 'ASSERTION',message:error.message};
  process.exitCode=1;
} finally {
  kernel?.close();
  result.originalHashesUnchanged=sourceHash===hash(source) && candidateHash===hash(candidate);
  fs.writeFileSync(`${evidence}/${name}.json`,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
}
console.log(JSON.stringify(result));
