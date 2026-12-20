import {isolatedReadback} from './isolated-readback.mjs';
// A separate probe uses different values from the generated trajectory and
// compares the sender and two recipients after every critical decision.
export function checkHandoffReadback(resolved,execute,identity){
  const plan=resolved.space.presentation.surface;
  const report={id:'trial.handoff.readback',independent:true,status:'failed',steps:[],name:/\p{Script=Han}/u.test(resolved.space.title)?'按码办理与不同领取人的可见范围':'Single use and recipient visibility'};
  const {run,read}=isolatedReadback(resolved,execute,report);
  const sender={roleId:'role.owner',number:1},one={roleId:'role.receiver',number:1},two={...one,number:2};
  const fields=Object.fromEntries(plan.fields.map((f,i)=>['f'+(i+1),'Line '+(i+1)]));
  const first={id:'one',code:'00761',...fields},other={id:'two',code:'761',...fields};
  const pending={...first,claimant:''},waiting={...other,claimant:''},receipt={...first,claimant:identity(one.roleId,one.number)};
  try{
    if(run(sender,'register','issue',first,'allowed')&&run(sender,'duplicate','issue',{...first,id:'third'},'denied')&&
       run(sender,'similar','issue',other,'allowed')&&read(one,'private',[])&&read(sender,'before',[pending,waiting])&&
       run(one,'wrong','redeem',{code:'0761'},'denied')&&run(one,'accept','redeem',{code:first.code},'allowed')&&
       read(one,'receipt',[receipt])&&read(two,'isolated',[])&&run(two,'repeat','redeem',{code:first.code},'denied')&&
       read(sender,'after',[receipt,waiting]))report.status='passed';
  }catch{report.reason='execution';}
  return report;
}
