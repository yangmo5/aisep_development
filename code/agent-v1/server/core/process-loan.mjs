// Quantity changes are effects of transitions on a specific application. The
// resource ID and amount always come from the stored row, never a second form.
import {action,col,compare,draftFor,ground,input,insert,int,label,match,query,read,requireShape,step,str,table,unique,update,when} from './process-kit.mjs';

export function isLoan(text){
  return /借出|出借|\b(?:issue|lend|check[ -]?out)\w*\b/iu.test(text) && /归还|返还|\b(?:return|check[ -]?in)\w*\b/iu.test(text) &&
    /库存|可用|余量|\b(?:balance|availability|available|stock)\b/iu.test(text) && /登记|注册|\b(?:add|register)\w*\b/iu.test(text) &&
    !/分批|分次|部分归还|逾期|罚款|预约|预扣|押金|损坏|报废|期限|日期|序列号|审批|到期|\d|(?:提交|申请)(?:后|时)?(?:立刻|立即|即|就|自动)?(?:扣|减|占|锁)|\b(?:partial|deposit|overdue|due date|reserve on|approv\w*|fine)\b/iu.test(text);
}
export function compileLoan(text,plan){
  const {resource,record,register,submit,issue,receive}=plan;
  const zh=/\p{Script=Han}/u.test(text);
  const owner=label(register.role),applicant=label(submit.role);
  requireShape(isLoan(text)&&owner!==applicant&&issue.role===owner&&receive.role===owner&&[owner,applicant].every(r=>ground(text,r)),'loan actors');
  requireShape(new Set([submit.pending,issue.state,receive.state].map(label)).size===3,'loan states');
  const manager='role.process.owner',requester='role.process.requester',roles=[{id:manager,name:owner},{id:requester,name:applicant}];
  const all=[manager,requester],entity='entity.process',items='field.process.items',requests='field.process.requests',queryId='query.process.requests';
  const requestId=col('requestId',zh?'借用单号':'Loan ID'),itemId=col('itemId',label(plan.itemId));
  const itemColumns=[itemId,col('itemName',label(plan.itemName)),col('available',label(plan.available),'integer')];
  const form=[requestId,itemId,col('borrower',label(plan.borrower)),col('quantity',label(plan.quantity),'integer')];
  const entry=(op,cols)=>Object.fromEntries(cols.map(c=>[c.id,input(op,c.id)]));
  const item=entry('register',itemColumns),application=entry('submit',form);
  const nonBlank=value=>({nonBlank:value});
  const actions=[
    action('register',register.name,entity,manager,itemColumns,{and:[nonBlank(item.itemId),nonBlank(item.itemName),compare('gte',item.available,int(0)),
      {not:{hasKey:match(items,{itemId:item.itemId})}}]},[insert(items,item)],
      zh?'请填写名称、未使用的编号和非负可用数量。':'Enter a name, an unused ID and nonnegative availability.'),
    action('submit',submit.name,entity,requester,form,{and:[nonBlank(application.requestId),nonBlank(application.borrower),compare('gt',application.quantity,int(0)),
      {not:{hasKey:match(requests,{requestId:application.requestId})}},{hasKey:match(items,{itemId:application.itemId})}]},
      [insert(requests,{...application,status:str(submit.pending)})],
      zh?'请选择已登记的项目，填写借用人、新单号和大于零的数量。':'Select a registered item and enter a borrower, new reference and positive quantity.'),
  ];
  function move(op,cmd,prior,outbound){
    const request=match(requests,{requestId:input(op,'requestId')});
    const resource=match(items,{itemId:read(request,'itemId')});
    const available=read(resource,'available'),quantity=read(request,'quantity');
    const check=compare('eq',read(request,'status'),str(prior));
    const hasStock=outbound?compare('gte',available,quantity):compare('gt',quantity,int(0));
    actions.push(action(op,cmd.name,entity,manager,[requestId],when(unique(requests,request.key),when(check,when({hasKey:resource},hasStock))),
      [update(request,{status:str(cmd.state)}),update(resource,{available:{[outbound?'sub':'add']:[available,quantity]}})],
      outbound?(zh?'请检查可用数量。只能借出待处理且余量充足的单据。':'Check the remaining quantity and issue only pending loans with sufficient stock.'):
        (zh?'只有已借出的单据可以归还一次。':'Only issued loans can be returned once.')));
  }
  move('issue',issue,submit.pending,true);move('return',receive,issue.state,false);
  const sample={itemId:'A-001',itemName:zh?`示例${resource}`:`Sample ${resource}`,available:5};
  const order={requestId:'L-001',itemId:sample.itemId,borrower:zh?'林溪':'Alex',quantity:2},ref={requestId:order.requestId};
  const steps=[step('register',sample),step('submit',order),step('issue',ref),step('return',ref),step('return',ref,{status:'denied',worldUnchanged:true},'.again')];
  return draftFor(text,plan,{
    summary:zh?`${applicant}提交后不扣数量，${owner}确认借出时扣减，归还时加回。`:`${applicant} requests do not reserve stock. ${owner} issues and returns adjust availability.`,
    roles,actions,entities:[{id:entity,name:label(record),fields:[table(items,label(resource),itemColumns),table(requests,record,[...form,col('status',zh?'状态':'Status')])]}],
    queries:[query(queryId,record,requests,entity,all,['requestId']),query('query.process.items',resource,items,entity,all,['itemId'])],
    presentation:{recordForm:{queryId,money:[],dates:[]}},
    scenarios:[{id:'scenario.process.loan',name:zh?'登记、借出和归还':'Register, issue and return',steps}],
  });
}
