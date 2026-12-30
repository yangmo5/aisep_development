// Observe a V1 pending order made by the old command in an isolated copy.
// No policy approval or Studio gate is inferred from this diagnostic.
import fs from 'node:fs';
import {previewChange} from '../../../../tmp/goal-20261230/evolution-v2/snapshot-browser/code/kernel/gen/change.mjs';
import {openKernel} from '../../../../tmp/goal-20261230/evolution-v2/snapshot-browser/code/kernel/runtime/runtime.mjs';
const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const candidate=`${root}/browser-studio/projects/p_20261229_77bed7/kernel/10217fd1-f1cd-4607-8d94-752d8ad40a86`;
const source=`${root}/migration-diagnostic.sqlite`,base=`${root}/browser-pending-base.sqlite`,copy=`${root}/browser-pending-preview.sqlite`;
if(fs.existsSync(base)||fs.existsSync(copy)) throw Error('Pending diagnostic exists');
fs.copyFileSync(source,base); fs.chmodSync(base,0o666);
const contract=JSON.parse(fs.readFileSync(`${candidate}/contract.json`,'utf8'));
const html=fs.readFileSync(`${candidate}/ui-before-alignment/ui/index.html`,'utf8');
const buyer={id:'q4-buyer',roles:['buyer']},supervisor={id:'q4-manager',roles:['supervisor']},warehouse={id:'q4-warehouse',roles:['warehouse']};
const now='2026-01-01T00:00:00.000Z';
const preview=previewChange({filename:base,candidate:{contract,html},actors:{buyer,supervisor,warehouse},preserveRows:true,now,copy});
const kernel=openKernel(contract,{filename:preview.filename,now});
const state=()=>({orders:kernel.query('listOrders',buyer),materials:kernel.query('listMaterials',warehouse)});
let result;
try {
  const migrated=state();
  const beforeApproval=kernel.command('registerArrival',warehouse,{id:3,receivedQuantity:7});
  const afterDenied=state();
  const approval=kernel.command('approveOrder',supervisor,{id:3});
  const afterApproval=state();
  const receipt=kernel.command('registerArrival',warehouse,{id:3,receivedQuantity:7});
  const afterReceipt=state();
  result={kind:'isolated pending legacy order observation; business policy remains unspecified',
    migrated,beforeApproval,afterDenied,approval,afterApproval,receipt,afterReceipt};
} finally {kernel.close();preview.discard();}
fs.writeFileSync('E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2/browser-pending-diagnostic.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
