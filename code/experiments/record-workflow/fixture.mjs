// A disposable requirements project. Keep all field names, translations and business
// choices in this fixture, outside the trial service and the Studio renderer.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Store, writeJsonAtomic} from '../../agent-v1/server/store.mjs';
import {createSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {DISPLAY_TRANSLATIONS_SCHEMA} from '../../agent-v1/server/requirements/space/drafting/draft-language.mjs';

// Frozen v2.1 p_20261210_dd89a4 r3 space with events removed. The experiment
// and default regression suite must also work in a checkout without local data/.
const archive=new URL('./warehouse-r3.json',import.meta.url);
const reasons=[
  ['This ID already exists. Choose a different ID.','该编号已存在，请更换编号。'],
  ['Choose two different warehouses.','调出仓和调入仓不能相同，请更换仓库。'],
  ['Enter a positive quantity.','请填写大于 0 的调拨数量。'],
  ['Check the source warehouse, SKU and available stock.','调出仓无可用记录或库存不足，请核对仓库、商品和数量。'],
  ['Insufficient available stock. Replenish the source and retry this approved request.','调出仓可用库存不足。单据仍为已批准，补足库存后可重试。'],
  ['Only approved requests can be posted. Check the current status.','只能过账已批准的调拨单，请检查是否待批或已过账。'],
  ['Enter an approval rationale.','请填写审批意见。'],
  ['Enter a posting rationale.','请填写过账说明。'],
  ['Only pending requests can be approved.','只能批准待审批的调拨单。'],
];
const labelMap={...Object.fromEntries(reasons),
  'Warehouse transfers':'仓库调拨','Transfer requests':'调拨单','Available stock':'可用库存',
  'Warehouse clerk':'仓管员','Warehouse supervisor':'仓库主管','Warehouse':'仓库','SKU':'商品编码',
  'Set or overwrite stock balance':'登记库存','Submit transfer request':'提交调拨单','Approve transfer request':'批准调拨',
  'Post transfer':'过账','Approval rationale':'审批意见','Posting rationale':'过账说明','Transfer ID':'调拨单号',
  'Source warehouse':'调出仓','Destination warehouse':'调入仓','Quantity':'数量','Status':'状态',
  'Available stock balance':'可用数量','Approval actor':'审批人','Posting actor':'过账人',
  'Transfer requests by status':'按状态查单','Pending transfer requests':'待审批的调拨单','Transfer status':'调拨状态',
  pending:'待审批',approved:'已批准',posted:'已过账',
  'Only posting moves stock.':'过账后库存才会变化。',
};
const request='Warehouse clerks and supervisors may list all transfer requests. Only warehouse clerks may list available balances by warehouse and SKU. Use simulated initial stock of 300 units of SKU-01 in A, with no entry in B.';
const trueTest=()=>({op:'literal',valueType:{kind:'bool'},value:true});

export function workflowSpace({balances=true}={}) {
  const space=JSON.parse(fs.readFileSync(archive,'utf8'));
  const {model}=space.base;
  const [clerk,supervisor]=model.roles.map(r=>r.id);
  const [stock,submit,approve,post]=model.actions;
  // The sample supplies messages on the same guard expressions. Studio only renders
  // the notices returned by the native command for the active trial identity.
  const denied=(action,condition,index)=>({status:'denied',condition:{op:'if',condition:{op:'hasRole',roleId:action.allowedRoles[0]},
    then:structuredClone(condition),else:{op:'literal',valueType:{kind:'bool'},value:false}},
    message:{op:'literal',valueType:{kind:'text'},value:reasons[index][0]}});
  const not=arg=>({op:'not',arg});
  submit.notices=submit.guard.args.map((arg,i)=>denied(submit,not(arg),i));
  const postCheck=post.guard.args[1];
  const approved={...postCheck,then:postCheck.then.args[0]};
  post.notices=[denied(post,not(post.guard.args[0]),7),denied(post,not(approved),5)];
  if(balances)post.notices.push(denied(post,{op:'if',condition:approved,then:not(postCheck.then.args[1]),else:postCheck.else},4));
  approve.notices=[denied(approve,not(approve.guard.args[0]),6),denied(approve,{op:'if',condition:approve.guard.args[1],
    then:not(approve.guard.args[2]),else:trueTest()},8)];
  const source='source.practice.readback';
  const stockField=stock.effects[0].fieldId, rowsField=submit.effects[0].fieldId;
  space.id='space.practice.stock-transfer';
  space.title='Warehouse transfers';
  space.scope.description='Only posting moves stock.';
  space.presentation.approvalThreshold={submitId:submit.id,approveId:approve.id,quantityId:submit.inputFields.at(-1).id,unit:'piece'};
  space.sources.push({id:source,kind:'illustrative_policy',text:balances?request:request.replace('Only warehouse clerks may list available balances by warehouse and SKU. ',''),clauseIds:[]});
  space.scope.sourceIds.push(source);
  const all={...structuredClone(model.queries[1]),id:'query.transfer.all',name:'Transfer requests',sourceRefs:[source],
    inputFields:[],predicate:trueTest(),allowedRoles:[clerk,supervisor],businessKey:structuredClone(model.queries[0].businessKey)};
  model.queries.push(all);
  space.presentation.queryLabels[all.id]={...space.presentation.queryLabels[model.queries[0].id],approvalActor:'Approval actor',
    approvalRationale:'Approval rationale',postingActor:'Posting actor',postingRationale:'Posting rationale'};
  if(balances){
    const type=model.entities[0].fields[0].valueType;
    const fields=Object.fromEntries(type.elementType.fields.map(({id})=>[id,{op:'get',record:{op:'variable',name:'row'},fieldId:id}]));
    const balance={id:'query.stock.all',name:'Available stock',sourceRefs:[source],inputFields:[],allowedRoles:[clerk],
      source:{op:'field',id:stockField},rowVariable:'row',visibility:trueTest(),predicate:trueTest(),
      projection:{op:'record',valueType:type.elementType,fields},resultType:type,orderBy:[],window:{offsetInputId:null,limitInputId:null},
      businessKey:{scope:'stockBalance',columns:['warehouse','sku']}};
    model.queries.push(balance);
    space.presentation.queryLabels[balance.id]={warehouse:'Warehouse',sku:'SKU',availableBalance:'Available stock balance'};
  }
  const initial={[stockField]:[{warehouse:'A',sku:'SKU-01',availableBalance:300}],[rowsField]:[]};
  const example=(action,values,n)=>({id:`step.transfer.example${n}`,label:action.name,kind:'action',actionId:action.id,
    entityId:action.entityId,actorRolesByAction:'auto',actorId:n===2?'supervisor.1':'clerk.1',
    input:Object.fromEntries(action.inputFields.map((field,i)=>[field.id,values[i]])),expect:{status:'allowed'}});
  space.trajectories.unshift({id:'scenario.transfer.handoff',name:'Review and post a transfer',description:'Illustrative role handoff',initial:{values:initial},
    steps:[example(submit,['TR-001','A','B','SKU-01',100],1),example(approve,['TR-001','Reviewed'],2),example(post,['TR-001','Received'],3)]});
  return space;
}

export function createPractice(store,options) {
  const project=store.createProject({title:'仓库调拨 · 试用'});
  const directory=store.projectDir(project.id);
  const {space}=createSpaceRecord(directory,workflowSpace(options));
  writeJsonAtomic(path.join(directory,'dsl-display-translations.json'),{schema:DISPLAY_TRANSLATIONS_SCHEMA,locale:'zh-CN',
    entries:Object.entries(labelMap).map(([text,translation])=>({text,translation}))});
  fs.writeFileSync(path.join(directory,'requirements.md'),[space.sources[0].text,space.sources[2].text,'## Additional illustrative policy',space.sources.at(-1).text].join('\n\n')+'\n');
  return project.id;
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    if(!process.argv[2])fs.mkdirSync(new URL('../../data/',import.meta.url),{recursive:true});
    const dataRoot=path.resolve(process.argv[2] || fs.mkdtempSync(new URL('../../data/studio-transfers-',import.meta.url)));
    const store=new Store({dataRoot});
    const project=createPractice(store);
    // Give a new user a live comparison at the approval boundary. These are
    // normal simulated submissions. Reset still goes back to an empty list.
    const directory=store.projectDir(project);
    let trial=readPrototypeTrial(directory,{});
    for(const count of [99,100]){
      const {create,examples}=trial.recordBoard;
      const cmd=trial.commands.find(c=>c.id===create.actionId);
      const input={...examples[cmd.id],[create.inputId]:`T-${count}`,[cmd.inputs.at(-1).id]:count};
      trial=updatePrototypeTrial(directory,{}, {kind:'command',roleId:trial.roleId,version:trial.version,
        working:trial.working,expectedRevision:trial.revision,requestId:`sample-${count}`,actionId:cmd.id,input});
      if(trial.last?.status!=='allowed')throw Error(`Could not submit ${count} units`);
    }
    console.log(JSON.stringify({dataRoot,project,working:trial.working,revision:trial.revision,
      rows:trial.recordBoard.rows,stock:trial.recordBoard.related[0].rows},null,2));
  }catch(e){console.error(e.message,e.diagnostics?.slice(0,5)??e.stack);process.exitCode=1;}
}
