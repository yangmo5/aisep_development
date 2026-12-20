// A form followed by a directed graph. Each edge is a separately guarded
// native action. A short path to every edge supplies executable examples,
// including alternatives and loops whose source has already been visited.
import {action,col,compare,draftFor,exampleText,ground,input,insert,int,label,match,query,read,requireNamedFields,requireShape,step,str,table,unique,update,when} from './process-kit.mjs';

export function isWorkflow(text){
  return /提交|登记|发起|申请|报修|工单|\b(?:file|submit|open|create|request)\w*\b/iu.test(text) &&
    /(?:只(?:能)?对|须先|先由|经.{1,10}后|已.{1,6}的).{1,14}(?:办理|登记|操作|处理|确认|领取|取货)|(?:提交|发起).{0,15}(?:预约|申请).{0,50}(?:拒绝|确认)|接单|受理|审核|审批|退回|驳回|完工|完结|验收|签收|领取|跟进|交接|派单|复核|发布|确认.{0,6}(?:解决|完成)|\b(?:review|approve|accept|reject|decline|assign|publish|resolve|inspect|complete|close|return|dispatch|fulfill|hand over|mark (?:it )?ready)\w*\b/iu.test(text) &&
    !/\d|金额|按天|统计|库存|余额|余量|归还|提醒|推送|导入|提醒|自动|税|同时|扣减|本人|各自|私有|不得查看|不可见|选填|最多|字数|时限|期限|逾期|定时|同步|匹配|超时|费用|数量上限|限额|\b(?:balance|daily|statistics|inventory|private|due within|optional|automatic|timeout|deadline|aggregate|monthly|threshold|stock)\b/iu.test(text);
}
export function compileWorkflow(text,plan){
  const {record,submit,transitions,fields}=plan,zh=/\p{Script=Han}/u.test(text);
  requireShape(isWorkflow(text)&&Array.isArray(fields)&&fields.length>0&&fields.length<=8&&Array.isArray(transitions)&&transitions.length>0&&transitions.length<=8);
  const roleNames=new Set(),signatures=new Set(),names=new Set(),dates=[],columns=[];
  const initial=label(submit.state);
  for(const edge of [submit,...transitions]){
    const role=label(edge.role);
    requireShape(ground(text,role)&&typeof edge.quote==='string'&&edge.quote.trim().length>1&&text.includes(edge.quote.trim()),'each action needs a source quote');
    roleNames.add(role);
    const signature=JSON.stringify([edge.from,role,label(edge.name)]);
    requireShape(!signatures.has(signature),'ambiguous action');signatures.add(signature);
  }
  requireShape(roleNames.size>=2 && roleNames.size<=6,'workflow roles');
  const roles=[...roleNames].map((name,i)=>({name,id:`role.process.r${i+1}`}));
  const actor=name=>roles.find(r=>r.name===name.trim()).id;
  const entity='entity.process',rows='field.process.requests',queryId='query.process.requests';
  const key=col('requestId',zh?'单号':'Request ID');
  const field=(f,detail)=>{
    const name=label(f.name),type=f.type??'text';
    requireShape(!names.has(name)&&['text','date','integer'].includes(type)&&(!detail||type==='text'),'unique field names and supported types');
    names.add(name);
    const column=col('f'+(columns.length+1),name,type==='integer'?'integer':'text');
    columns.push(column);
    if(type==='date')dates.push(column.id);
    return {column,example:type==='integer'?1:type==='date'?'2026-06-15':exampleText(f.example,zh)};
  };
  requireNamedFields(text,fields.concat(transitions.flatMap(edge=>edge.fields??[])));
  const form=fields.map(f=>field(f,false));
  const detail=/原因|理由|说明|\b(?:reason|explanation)\b/iu;
  const link=/链接|网址|\b(?:link|url)\b/iu;
  const newLink=/新(?:的)?(?:稿件|版本|草稿)?(?:链接|网址)|\b(?:new|different|replacement) (?:draft )?(?:link|url)\b/iu;
  const edges=transitions.map((e,i)=>{
    const from=label(e.from),to=label(e.to);
    requireShape(from!==to && (e.fields==null||Array.isArray(e.fields)&&e.fields.length<=2),'workflow edge');
    const inputs=(e.fields??[]).map(f=>field(f,true));
    // A detail on an unrelated action cannot satisfy this transition's source quote.
    if(detail.test(e.quote))requireShape(inputs.some(f=>detail.test(f.column.name)),'missing transition detail');
    let replacement;
    if(newLink.test(e.quote)){
      const originals=form.filter(f=>link.test(f.column.name)),updates=inputs.filter(f=>link.test(f.column.name));
      requireShape(originals.length===1&&updates.length===1,'unbound replacement link');
      replacement={original:originals[0].column.id,next:updates[0].column.id};
    }
    return {op:`move${i+1}`,name:e.name,role:actor(e.role),from,to,fields:inputs,replacement};
  });
  requireShape(!newLink.test(text)||edges.some(edge=>edge.replacement),'missing replacement step');
  const paths=new Map([[initial,[]]]);
  for(const [state,path] of paths)for(const edge of edges)if(edge.from===state&&!paths.has(edge.to))paths.set(edge.to,[...path,edge]);
  requireShape(edges.every(e=>paths.has(e.from))&&[...paths.keys()].some(state=>!edges.some(e=>e.from===state)),'unreachable operation or no terminal state');
  requireShape(!/退回|拒绝|驳回|\b(?:decline|reject)\w*/iu.test(text)||edges.some(e=>/退回|拒绝|驳回|重修|返修|\b(?:decline|reject|return)\w*/iu.test(e.name+' '+e.to)),'missing alternative');
  requireShape(!detail.test(text)||edges.some(e=>e.fields.some(f=>detail.test(f.column.name))),'missing required notes');
  const ref=op=>match(rows,{requestId:input(op,'requestId')});
  const base={requestId:input('submit','requestId'),status:str(initial)};
  const checks=[{nonBlank:base.requestId},{not:{hasKey:ref('submit')}}];
  for(const {column:c} of form){
    base[c.id]=input('submit',c.id);
    checks.push(c.type==='integer'?compare('gt',base[c.id],int(0)):{nonBlank:base[c.id]});
  }
  for(const edge of edges)for(const {column} of edge.fields)base[column.id]=str('');
  const actions=[action('submit',submit.name,entity,actor(submit.role),[key,...form.map(f=>f.column)],{and:checks},[insert(rows,base)],
    zh?'请使用新单号，填齐必填项，数量须为正整数。':'Use a new ID, fill required fields and enter positive quantities.')];
  for(const {op,name,role,from,to,fields,replacement} of edges){
    const record=ref(op),changed={status:str(to)},conditions=[compare('eq',read(record,'status'),str(from))];
    for(const {column:{id}} of fields){changed[id]=input(op,id);conditions.push({nonBlank:changed[id]});}
    if(replacement)for(const prior of [replacement.original,replacement.next]){
      conditions.push({not:compare('eq',changed[replacement.next],read(record,prior))});
    }
    const required=fields.map(f=>f.column.name).join(zh?'、':', ');
    actions.push(action(op,name,entity,role,[key,...fields.map(f=>f.column)],when(unique(rows,record.key),{and:conditions}),[update(record,changed)],
      replacement?(zh?'请在退回后提交与原稿和上次修订不同的链接。':'After a return, provide a link different from the original and last revision.'):
      zh?`仅「${from}」可办理。${required?'请填写'+required+'。':''}`:`Requires ${from}.${required?' Complete '+required+'.':''}`));
  }
  const values=(requestId,list)=>({requestId,...Object.fromEntries(list.map(({column,example})=>[column.id,example]))});
  const scenarios=[],covered=new Set();
  const routes=edges.map(e=>[...paths.get(e.from),e]).sort((a,b)=>b.length-a.length);
  for(const route of routes){
    if(route.every(e=>covered.has(e.op)))continue;
    const index=scenarios.length+1,requestId=`W-${String(index).padStart(3,'0')}`;
    const steps=[step('submit',values(requestId,form),undefined,`.path${index}`)];
    for(const move of route){
      steps.push(step(move.op,values(requestId,move.fields),undefined,`.path${index}`));
      covered.add(move.op);
    }
    scenarios.push({id:`scenario.process.workflow${index}`,name:route.map(e=>e.name).join(' → '),steps});
  }
  requireShape(scenarios.length<=5 && scenarios.every(s=>s.steps.length<=8),'workflow too large');
  const summary=zh?`${roleNames.size} 个角色，${edges.length} 种后续操作。选择单据查看下一步。`:
    `${roleNames.size} roles, ${edges.length} actions after submission. Select a record to continue.`;
  return draftFor(text,plan,{summary,roles,actions,
    entities:[{id:entity,name:label(record),fields:[table(rows,record,[key,...columns,col('status',zh?'状态':'Status')])]}],
    queries:[query(queryId,record,rows,entity,roles.map(r=>r.id),['requestId'])],presentation:{recordForm:{queryId,money:[],dates}},
    scenarios});
}
