import {validHandoff} from './keyed-handoff.mjs';
import {validPulse} from './pulse.mjs';
import {validTransfer} from './transfer.mjs';
import {validFlow} from './flow.mjs';
import {validWorkOrder} from './work-order.mjs';
import {validStrip} from './strip.mjs';
import {validSharing} from './sharing.mjs';
import {validGeometry} from './geometry.mjs';
import {validSchedule,scheduleRoles} from './schedule.mjs';
import {validGrading} from './fulfillment.mjs';
import {validDuty,validRoster} from './roster.mjs';
import {validMatrix} from './matrix.mjs';
import {validPath,validMeter,validReviewForm} from './measured-tools.mjs';
import {validFulfillment,validInputOrder} from './fulfillment.mjs';
import {validRegister} from './register.mjs';
import {validServiceOrders,validPlacement,validOccupancy} from './orders.mjs';
import {validCustody} from './custody.mjs';
import {validateSheet} from './worksheet.mjs';
// Native controls bind an authorized result and actions. A surface carries no trial state.
const label=value=>typeof value==='string'&&value.length<=48&&value.trim()===value&&value.length>0&&!/[\n\r\0]/.test(value);
export function validSurface(plan,model,domain='allocation'){
  if(domain==='interaction')return validInteraction(plan,model);
  if(domain!=='allocation')return false;
  if(!plan||typeof plan!=='object'||Array.isArray(plan))return false;
  const keys=['kind','resource','release'];
  if(!label(plan.resource)||typeof plan.release!=='boolean')return false;
  if(plan.kind==='grid'){
    keys.push('rows','columns','groups','subject','swap','locking','reverseView');
    if(['swap','locking','reverseView'].some(k=>plan[k]!==undefined&&typeof plan[k]!=='boolean')||plan.locking&&!plan.swap)return false;
    if(!label(plan.subject)||!Number.isInteger(plan.rows)||plan.rows<1||plan.rows>26||!Number.isInteger(plan.columns)||plan.columns<1||plan.columns>64||
      !Array.isArray(plan.groups)||!plan.groups.length||plan.groups.length>16||!plan.groups.every(label)||new Set(plan.groups).size!==plan.groups.length)return false;
  }else if(plan.kind==='interval'){
    if(plan.stepMinutes!==undefined&&(!Number.isSafeInteger(plan.stepMinutes)||plan.stepMinutes<1||plan.stepMinutes>1440))return false;
    if(plan.gapMinutes!==undefined&&(!Number.isInteger(plan.gapMinutes)||plan.gapMinutes<0||plan.gapMinutes>1440))return false;
    if(plan.capacity!==undefined&&(!Number.isInteger(plan.capacity)||plan.capacity<1||plan.capacity>64))return false;
    keys.push('gapMinutes','capacity','stepMinutes','secondary');if(plan.secondary!==undefined&&(!label(plan.secondary)||plan.secondary===plan.resource))return false;
  }else if(plan.kind==='clip'){
    keys.push('subject','union');if(!label(plan.subject)||typeof plan.union!=='boolean')return false;
  }else return false;
  if(!Object.keys(plan).every(k=>keys.includes(k)))return false;
  const actions=Array.isArray(model?.actions)?model.actions:[];
  return ['reserve',...(plan.release?['release']:[]),...(plan.swap?['swap','move']:[]),...(plan.locking?['lock','unlock']:[])].every(op=>actions.some(a=>a?.id===`action.allocation.${op}`));
}

export function validPortion(plan){
  if(plan.kind!=='scale'||plan.splitTotal!==true||plan.compareTargets!==false||!Number.isInteger(plan.digits)||plan.digits<0||plan.digits>6)return false;
  if(!Object.hasOwn(plan,'perUnit'))return true;
  const u=plan.perUnit;
  return !!u&&label(u.name)&&Object.keys(u).length===2&&typeof u.size==='string'&&/^\d{1,10}(?:\.\d{1,6})?$/u.test(u.size)&&Number(u.size)>0&&Number(u.size)<9007199254;
}
// Removed intermediate steps can still occur on records made under a prior version.
export function validSequence(plan){
  const {states,original=states,item,reopen,reason}=plan;
  return label(item)&&typeof reason==='boolean'&&Number.isSafeInteger(reopen)&&reopen>=-1&&(!reason||reopen!==0)&&
    Array.isArray(states)&&states.length>=2&&Array.isArray(original)&&original.length<=12&&original.every(label)&&
    new Set(original).size===original.length&&states[0]===original[0]&&states.at(-1)===original.at(-1)&&
    states.every((s,i)=>i===0||original.indexOf(s)>original.indexOf(states[i-1]));
}
function validInteraction(plan,model){
  if(!plan||typeof plan!=='object'||Array.isArray(plan))return false;
  const only=keys=>Object.keys(plan).every(k=>k==='kind'||keys.includes(k));
  const flags=keys=>keys.every(key=>typeof plan[key]==='boolean');
  const commands=(...names)=>names.every(name=>model.actions?.some(op=>op.id==='action.interaction.'+name));
  if(plan.kind==='sharedDraft')return only(['item','writer','people','sharing','confirm','teamEdit'])&&[plan.item,plan.writer].every(label)&&
    Number.isInteger(plan.people)&&plan.people>=2&&plan.people<=8&&flags(['confirm','teamEdit'])&&commands('create','edit')&&
    (plan.sharing==='save'&&!plan.confirm||plan.sharing==='submit'&&!plan.teamEdit&&commands('submit','confirm'));
  if(plan.kind==='sequenceFlow')return only(['states','original','item','reopen','reason'])&&validSequence(plan)&&commands('create','advance','reopen');
  if(plan.kind==='stockFlow')return only(['item','order','hold'])&&flags(['hold'])&&label(plan.item)&&label(plan.order)&&commands('stock','book','cancel','collect');
  if(plan.kind==='partsLoan')return only(['item','single'])&&flags(['single'])&&label(plan.item)&&commands('lend','back');
  if(plan.kind==='pairedNotes')return only(['item','writer','editor','early'])&&flags(['early'])&&[plan.item,plan.editor,plan.writer].every(label)&&commands('register','first','second');
  if(plan.kind==='handoff')return validHandoff(plan)&&commands('issue','redeem')&&model.actions.length===2;
  if(plan.kind==='pulse')return validPulse(plan)&&commands(plan.save?'save':'play')&&model.actions.length===1;
  if(plan.kind==='transfer')return validTransfer(plan)&&plan.locations.every((_,i)=>commands('stock'+(i+1),'move'+(i+1))&&commands('receive'+(i+1))===!!plan.inTransit);
  if(plan.kind==='flow')return validFlow(plan)&&commands('create',...plan.steps.map((s,i)=>'move'+(i+1)))&&(!plan.groups||commands('openGroup','post'));
  if(plan.kind==='reviewForm')return validReviewForm(plan)&&commands('register','save','submit','approve','return')&&commands('claim')===!plan.direct&&commands('revise')===!!plan.recheck&&commands('annotate')===!!plan.fieldNotes;
  if(plan.kind==='meter')return validMeter(plan)&&commands('asset','log','service')&&commands('remove')===plan.remove;
  if(plan.kind==='workOrder')return validWorkOrder(plan)&&commands('register','stock','issue','labor','return','finish','pay','deliver','cancel')&&commands('accept')===plan.approval;
  if(plan.kind==='strip')return validStrip(plan)&&commands('board','block','layout','edit','remove');
  if(plan.kind==='sharing')return validSharing(plan)&&commands('book','member','part','expense','remove','removeMember','disable')&&commands('void')===!!plan.void;
  if(plan.kind==='schedule')return validSchedule(plan)&&commands('create')&&(plan.session?commands('join','leave','confirm'):
    commands('pay')&&scheduleRoles(plan).workers.every(w=>commands('issue'+w.suffix,'finish'+w.suffix))&&commands('assign')===(plan.billing.dispatch==='later')&&commands('cancel')===plan.billing.cancel);
  if(plan.kind==='roster'&&plan.mode==='duty')return validDuty(plan)&&commands('create','enroll','take','submit','approve','return','deactivate')&&commands('absent')===!!plan.absence&&commands('offer','accept','decline')===plan.transfer&&commands('conflict')===(plan.transfer&&plan.conflicts);
  if(plan.kind==='roster')return validRoster(plan)&&commands('create','open','lock','cancel','verify','join','leave')&&['request','consent','approve'].every(k=>commands(k)===plan.swap);
  if(plan.kind==='matrix')return validMatrix(plan)&&commands('board','color','stroke');
  if(plan.kind==='path'&&plan.mode)return validGeometry(plan)&&commands('board','point','move','undo','remove','rename')&&
    (plan.mode==='route'?commands('end','start','join','moveEnd','removeEnd'):commands('cursor')===!!plan.cursor);
  if(plan.kind==='path')return validPath(plan)&&commands('board','point','move','undo');
  if(plan.kind==='fulfillment'&&plan.mode==='grading')return validGrading(plan)&&commands('book','weigh','grade','ship','pay','cancel');
  if(plan.kind==='fulfillment'&&plan.mode==='inputs')return validInputOrder(plan)&&commands('order','confirm','start','finish','deliver','pay','receive','remove')&&commands('threshold')===plan.thresholds&&commands('cancel')===plan.cancel;
  if(plan.kind==='fulfillment')return validFulfillment(plan)&&commands('order','confirm','ship','pay','batch','start','finish')&&commands('cancel')===plan.cancel;
  if(plan.kind==='register')return validRegister(plan)&&commands('create')&&commands('attempt')===!!plan.progression&&commands('log')===!!plan.log&&commands('touch')===!!plan.elapsed?.action&&
    (plan.signals??[]).every((s,i)=>commands('threshold'+(i+1))===!!s.adjustable)&&commands('stage')===!!plan.move?.length&&['comment','edit','remove','archive'].every(k=>commands(k)===!!plan[k]?.length);
  if(plan.kind==='occupancy')return validOccupancy(plan)&&commands('book','arrive','extra','settle')&&commands('clean')===plan.turnover&&commands('maintenance')===plan.maintenance;
  if(plan.kind==='placement')return validPlacement(plan)&&commands('create','batch','move')&&commands('edit')===plan.editable&&commands('freeze')===plan.freeze;
  if(plan.kind==='serviceOrders')return validServiceOrders(plan)&&commands('line','register','advance','collect')&&commands('close')===plan.lock&&commands('cancel')===plan.cancel;
  if(plan.kind==='custody')return validCustody(plan)&&commands('book','assign','travel','blockStorage','blockStation','store','plan','check','resolve','begin','finish','handover','cancel','contact','interrupt','resume')&&
    commands('verify')===(plan.verifier==='supervisor')&&commands('money')===plan.finance&&commands('refund')===plan.finance;
  if(plan.kind==='claim')return only(['item','author','worker','prefix','levels','area','edition','detail','decision','weights'])&&plan.decision==='keep'&&
    [plan.item,plan.author,plan.worker,plan.area,plan.detail,plan.edition].every(label)&&/^[A-Za-z]{1,10}$/.test(plan.prefix)&&Array.isArray(plan.levels)&&plan.levels.length>=2&&plan.levels.length<=8&&plan.levels.every(label)&&new Set(plan.levels).size===plan.levels.length&&
    (plan.weights===undefined||Array.isArray(plan.weights)&&plan.weights.length===plan.levels.length&&plan.weights.every(n=>Number.isSafeInteger(n)&&n>=0))&&commands('report','claim','submit','review');
  if(plan.kind==='observations')return only(['item','author','manager','reviewer','group','segment','unit','decision','closeIntake'])&&plan.decision==='reject'&&[plan.item,plan.author,plan.manager,plan.reviewer,plan.group,plan.segment,plan.unit].every(label)&&flags(['closeIntake'])&&commands('group','observe','verify')&&commands('close')===plan.closeIntake;
  if(plan.kind==='worksheet')return validateSheet(plan)&&commands('run','edit')&&commands('switch')===!!(plan.sum||plan.roundUp)&&commands('credit')===!!plan.deduct&&commands('remove')===!!(plan.compare||plan.journal?.remove)&&commands('increment')===!!plan.increment;
  if(plan.kind==='nest')return only(['item','unit','spacing','locking','snap'])&&label(plan.item)&&label(plan.unit)&&flags(['locking'])&&['touch','gap'].includes(plan.spacing)&&
    (plan.snap===undefined||Number.isSafeInteger(plan.snap)&&plan.snap>0)&&commands('board','piece','place','discard')&&commands('lock')===plan.locking;
  if(plan.kind==='editions')return only(['item','restoreDraft'])&&label(plan.item)&&flags(['restoreDraft'])&&commands('draft','publish')&&commands('fork')===plan.restoreDraft;
  if(plan.kind==='blindScore')return only(['item','judges','reviewAbove'])&&label(plan.item)&&plan.judges===2&&(plan.reviewAbove===undefined||Number.isSafeInteger(plan.reviewAbove)&&plan.reviewAbove>=0)&&commands('register','first','second');
  if(plan.kind==='split')return only(['item','source','unit','returnPack'])&&[plan.source,plan.item,plan.unit].every(label)&&flags(['returnPack'])&&commands('lot','pack')&&commands('restore')===plan.returnPack;
  if(plan.kind==='assemble')return only(['item','parts','disassemble'])&&label(plan.item)&&flags(['disassemble'])&&Array.isArray(plan.parts)&&plan.parts.length>=1&&plan.parts.length<=10&&plan.parts.every(p=>label(p?.name)&&Number.isSafeInteger(p.units)&&p.units>0)&&commands('stock','build')&&commands('unbuild')===plan.disassemble;
  if(plan.kind==='elapsed')return only(['breaks'])&&flags(['breaks'])&&commands('period')&&commands('pause')===plan.breaks;
  if(plan.kind==='standings')return only(['points','corrections'])&&flags(['corrections'])&&Array.isArray(plan.points)&&plan.points.length===3&&plan.points.every(x=>Number.isInteger(x)&&x>=0&&x<=100)&&commands('game')&&commands('correct')===plan.corrections;
  if(plan.kind==='sequence')return only(['item','group','copyList'])&&flags(['copyList'])&&label(plan.item)&&label(plan.group)&&commands('entry');
  if(['apportion','scale'].includes(plan.kind)){
    const labels=['item','unit','basis'];
    if(plan.splitTotal)return validPortion(plan)&&labels.every(k=>label(plan[k]))&&only([...labels,'compareTargets','splitTotal','digits','perUnit'])&&commands('part');
    const options=plan.kind==='apportion'?['sortAmounts','lastFirst']:['compareTargets'];
    return labels.every(k=>label(plan[k]))&&only([...labels,...options])&&flags(options)&&commands('part')&&(plan.kind!=='apportion'||commands('settle'));
  }
  if(['reconcile','merge','cards'].includes(plan.kind)){
    if(!commands('line')||!label(plan.key))return false;
    if(plan.kind==='reconcile')return only(['key','left','right','exportDifferences'])&&label(plan.left)&&label(plan.right)&&plan.left!==plan.right&&flags(['exportDifferences']);
    if(!label(plan.value))return false;
    return plan.kind==='merge'?only(['key','value','addOnly'])&&flags(['addOnly']):
      only(['key','value','perPage','singlePrint'])&&[2,4,6,8,10,12].includes(plan.perPage)&&flags(['singlePrint']);
  }
  if(plan.kind==='compare')return only(['swap'])&&flags(['swap'])&&commands('pair');
  if(plan.kind==='markup'){
    const options=['versions','hideResolved','colorFilter','groupResolved'];
    return only([...options,'limit'])&&flags(options)&&(!Object.hasOwn(plan,'limit')||Number.isSafeInteger(plan.limit)&&plan.limit>0&&plan.limit<=500)&&commands('source','mark','status','archive','confirm');
  }
  return false;
}
