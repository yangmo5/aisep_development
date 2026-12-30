// Continue the isolated mechanical preview using the pending order created by V1.
// No Studio verification, adoption, or approval is simulated here.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { previewChange } from '../../../../tmp/goal-20261230/evolution-v2/snapshot/code/kernel/gen/change.mjs';
import { openKernel } from '../../../../tmp/goal-20261230/evolution-v2/snapshot/code/kernel/runtime/runtime.mjs';
const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const contract=JSON.parse(fs.readFileSync(`${root}/candidate/contract.json`,'utf8'));
const html=fs.readFileSync(`${root}/candidate/ui-before-alignment/ui/index.html`,'utf8');
const buyer={id:'q4-buyer',roles:['buyer']}, supervisor={id:'q4-manager',roles:['supervisor']}, warehouse={id:'q4-warehouse',roles:['warehouse']};
const when='2026-01-01T00:00:00.000Z';
const preview=previewChange({filename:`${root}/migration-diagnostic.sqlite`,candidate:{contract,html},
  actors:{buyer,supervisor,warehouse},preserveRows:true,now:when,copy:`${root}/pending-preview.sqlite`});
const state=()=>{
  const db=new DatabaseSync(preview.filename,{readOnly:true});
  try{return {material:db.prepare('SELECT _id,stockOnHand FROM material ORDER BY _id').all(),
    pending:db.prepare('SELECT _id,status,receivedQuantity,stockPosted FROM purchaseOrder WHERE _id=3').get()};}
  finally{db.close();}
};
try {
  const kernel=openKernel(contract,{filename:preview.filename,now:when});
  let result;
  try {
    const migrated=state();
    const beforeApprovalArrival=kernel.command('registerArrival',warehouse,{id:3});
    const beforeApprovalReceive=kernel.command('receiveStock',warehouse,{id:3,quantity:7});
    const afterDenials=state();
    const approval=kernel.command('approveOrder',supervisor,{id:3});
    const afterApproval=state();
    const receipt=kernel.command('receiveStock',warehouse,{id:3,quantity:7});
    const afterReceipt=state();
    result={migrated,beforeApprovalArrival,beforeApprovalReceive,afterDenials,approval,afterApproval,receipt,afterReceipt};
  } finally {kernel.close();}
  fs.writeFileSync('E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2/pending-diagnostic.json',JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result));
} finally {preview.discard();}
