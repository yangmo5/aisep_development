// Mechanical diagnostics only: use frozen candidate and V1 synthetic trial DB.
// These direct kernel calls do not constitute coordinated verification or approval.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { replay, testContract } from '../../../../tmp/goal-20261230/evolution-v2/snapshot/code/kernel/runtime/replay.mjs';
import { openKernel } from '../../../../tmp/goal-20261230/evolution-v2/snapshot/code/kernel/runtime/runtime.mjs';
import { previewChange, version } from '../../../../tmp/goal-20261230/evolution-v2/snapshot/code/kernel/gen/change.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const contract=read(`${root}/candidate/contract.json`);
const plan=read(`${root}/candidate/expectations.json`);
const old=read(`${root}/baseline/projects/p_20261229_77bed7/kernel/33569614-15db-46e3-b0a8-f6f76ce9f9e2/contract.json`);
const report=replay(testContract(contract,plan),plan.scenarios,{now:plan.now});
const failures=report.scenarios.flatMap(s=>s.steps.flatMap((step,i)=>step.passed?[]:[{scenario:s.id,step:i+1,...step}]));
const archived=read(`${root}/candidate/comparison.json`);
const buyer={id:'q4-buyer',roles:['buyer']};
const supervisor={id:'q4-manager',roles:['supervisor']};
const warehouse={id:'q4-warehouse',roles:['warehouse']};
const actors={buyer,supervisor,warehouse};
const when='2026-01-01T00:00:00.000Z';
const from=`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`;
const working=`${root}/migration-diagnostic.sqlite`;
if(fs.existsSync(working)) throw Error('Diagnostic copy already exists');
fs.copyFileSync(from,working); fs.chmodSync(working,0o666);
const readState=file=>{
  const db=new DatabaseSync(file,{readOnly:true});
  try { return {materials:db.prepare('SELECT _id,name,stockOnHand FROM material ORDER BY _id').all(),
    orders:db.prepare('SELECT * FROM purchaseOrder ORDER BY _id').all()}; } finally { db.close(); }
};
const before=readState(working);
const oldVersion=version(working);
let pending;
{
  const kernel=openKernel(old,{filename:working,now:when});
  try { pending=kernel.command('createOrder',buyer,{supplierName:'Q4 synthetic pending',materialId:1,quantity:7}); }
  finally {kernel.close();}
}
const afterOldCreate=readState(working);
const html=fs.readFileSync(`${root}/candidate/ui-before-alignment/ui/index.html`,'utf8');
let diagnostic;
try {
  const preview=previewChange({filename:working,candidate:{contract,html},actors,preserveRows:true,now:when,
    copy:`${root}/migration-preview.sqlite`});
  try {
    const migrated=readState(preview.filename);
    let approve,oldArrival,afterCommands;
    const kernel=openKernel(contract,{filename:preview.filename,now:when});
    try {
      approve=kernel.command('approveOrder',supervisor,{id:pending.id});
      oldArrival=kernel.command('registerArrival',warehouse,{id:2});
    } finally {kernel.close();}
    afterCommands=readState(preview.filename);
    diagnostic={layoutChanged:preview.layoutChanged,preservedRows:preview.preservedRows,clearedRows:preview.clearedRows,
      migrated,approve,oldArrival,afterCommands};
  } finally {preview.discard();}
} catch(error) {diagnostic={error:{code:error.code,message:error.message}};}
const output={kind:'offline archive replay and direct isolated migration diagnostic; not a production gate or user approval',
  archived:{aligned:archived.aligned,disagreements:archived.disagreements.map(({scenario,step,command,query,expected,actual})=>({scenario,step,command,query,expected,actual}))},
  replay:{passed:report.passed,failed:failures}, oldVersion:oldVersion.number, before,pending,afterOldCreate,diagnostic};
fs.writeFileSync(path.join(evidence,'archive-and-migration.json'),JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify({archivePassed:report.passed,failures:failures.map(({scenario,step})=>({scenario,step})),
  oldOrders:before.orders.map(({_id,status})=>({_id,status})),pending,diagnostic}));
