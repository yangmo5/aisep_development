// Read-only projection of server decisions. An admitted attempt still needs
// its own verification result and a separate publication decision.
const words = {
  iterative_verified_delivery:['迭代交付，逐轮验证','Iterative verified delivery'],
  sequential_verified_delivery:['顺序交付，逐步验证','Sequential verified delivery'],
  stateful:['保存业务数据','persistent data'], roleControlled:['角色权限','role permissions'],
  independentScenarios:['独立验收场景','independent scenarios'],externalPlatformBindings:['外部平台','external platform'],
  singleOperation:['单项操作','single operation'],stateless:['无持久状态','stateless'],qualityObligations:['质量要求','quality requirements'],
  storage:['存储结构变化','Storage change'],behavior:['业务规则或其他变更','Business rules or other changes'],
  display:['核对显示标题','Check the displayed title'],rules:['检查受影响规则的正反例','Run positive and negative rule cases'],
  mapping:['明确字段映射和默认值','Define field mappings and defaults'],migration:['在副本上演练迁移','Rehearse migration on a copy'],
  restart:['重启后核对旧记录和权限','Recheck records and permissions after restart'],assembly:['组装','Assembly'],
  scenarios:['场景复验','Scenario checks'],publication:['发布检查','Publication checks'],
  definition_changed:['定义变化','definition changed'],task_added:['新增任务','new task'],
  consumed_artifact_changed:['使用的上游产物变化','input changed'],
  capable:['验证工具','Checker'],gates:['需求校验','Requirements'],policy:['执行权限','Permission'],resources:['运行资源','Resources'],
  PLAN:['任务计划与当前版本不匹配','Plan mismatch'],CAPABILITY:['验证工具缺失或版本变更','Checker missing or changed'],
  INPUT:['文件缺失、重复或内容有变','Missing, duplicate or changed files'],GATES:['需求校验未通过','Requirement checks failed'],
  VALIDATION:['文本输入校验与规格不符或无法核实','Text validation differs from the specification or could not be checked'],
  padded:['首尾空白','padded'],astral:['非基本平面字符','astral'],minimum:['下限','minimum'],maximum:['上限','maximum'],
  rejected:['被拒绝','rejected'],changed:['原值被修改','changed'],unavailable:['无法核实','unavailable'],
  POLICY:['当前运行无权启动验证','Run lacks permission'],RESOURCES:['验证环境不可用','Verification environment unavailable']
};
function executionReceipt(entry,zh){
  const tr=(cn,en)=>zh?cn:en;
  const attempt=tr(`第 ${entry.attempt} 次`,`Attempt ${entry.attempt}`);
  if(entry.unverified)return {title:attempt+' · '+tr('记录无法核实','Unverified record'),unverified:true};
  const label=entry.taskId==='application.certificate'?tr('核对应用凭据','Verify certificate'):
    entry.taskId==='development.publication'?tr('发布版本','Publish revision'):tr('独立检查','Independent check');
  const status=entry.reused?tr('已复用','Reused'):entry.recovered?tr('已恢复','Recovered'):
    ({passed:tr('通过','Passed'),running:tr('进行中','Running'),stale:tr('已过期','Stale'),blocked:tr('已阻止','Blocked'),
      pending:tr('待开始','Pending'),cancelled:tr('已取消','Cancelled'),failed:tr('失败','Failed')})[entry.status];
  const ms=Date.parse(entry.finishedAt)-Date.parse(entry.startedAt);
  const time=ms>=0&&!entry.reused&&!entry.recovered?(ms<1000?`${ms} ms`:`${(ms/1000).toFixed(2)} s`):'';
  return {title:[attempt,label,status,time].filter(Boolean).join(' · '),executor:entry.executor,reason:entry.reason,
    input:entry.inputsHash,output:entry.outputsHash,startedAt:entry.startedAt};
}
export function buildDecisions({current,taskPlan,taskExecutions=[],applicationDispatches=[],changePlan:change},locale) {
  if (current!==true || !taskPlan?.current) return null;
  const zh=locale==='zh-CN', label=key=>words[key]?.[zh?0:1] ?? key;
  const join=values=>values.filter(Boolean).join(' · ');
  const method=taskPlan.planning?.methodology;
  const attempts=applicationDispatches.map(row=>{
    const n=zh?`第 ${row.attempt} 次`:`Attempt ${row.attempt}`;
    if (row.unverified) return {title:join([n,zh?'记录无法核实':'Unverified record']),checks:[],unverified:true};
    const allowed=row.allowed===true, rejected=row.files.filter(file=>!file.accepted);
    const problems=new Set((row.reasons??[]).map(reason=>label(reason.code.replace(/^APPLICATION_DISPATCH_/,''))));
    if (rejected.length) problems.add(label('INPUT'));
    const adapter=row.adapter;
    const samples=adapter?.rows.filter(item=>!item.ok).map(item=>join([item.field,label(item.sample),label(item.result)]));
    const coverage=adapter && join([zh?'合法文本预检':'Admissible text',`${adapter.passed}/${adapter.rows.length}`,
      adapter.uncovered.length?`${zh?'未覆盖':'Uncovered'} ${adapter.uncovered.length}`:null]);
    return {allowed,title:join([n,allowed?(zh?'允许启动验证':'Admitted for verification'):(zh?'启动前拦截':'Blocked before verification'),
      `${row.files.length-rejected.length}/${row.files.length} ${zh?'份输入已核对':'inputs checked'}`]),
      problem:join([...problems,...rejected.map(file=>file.path)]),coverage,samples,
      checks:['gates','capable','policy','resources'].map(key=>({name:label(key),ok:row[key]===true}))};
  });
  const view={attempts,executions:taskExecutions.map(entry=>executionReceipt(entry,zh)),method:method?.selected?join([label(method.selected.id),...method.matchedSignals.map(label)]):'',
    title:zh?'本次工程计划':'Engineering plan',work:[]};
  if (!change) {
    view.work.push(zh?'按已采用的规格组装，运行独立检查，发布时核对产物。':'Assemble against the adopted specification, run independent checks and verify the published files.');
    return view;
  }
  if (change.kind==='unverified') {
    view.title+=zh?' · 上一版无法核实':' · Unverified baseline';
    view.caveat=zh?'请重新核对全部规则和数据兼容性，暂不能判断复用范围。':'Recheck all rules and storage compatibility before considering reuse.';
    return view;
  }
  view.title=join([view.title,change.previous.revision,change.kind==='display'?(zh?'仅标题变化':'Title only'):label(change.kind)]);
  for (const [key,name] of [['added',zh?'新增':'Add'],['retained',zh?'保留':'Keep'],['omitted',zh?'未发现需要新增':'Not indicated']]) {
    if (change[key].length) view.work.push(join([name,...change[key].map(label)]));
  }
  for (const [key,name] of [['added',zh?'新增字段':'Added fields'],['removed',zh?'删除字段':'Removed fields'],['changed',zh?'字段变化':'Changed fields']]) {
    if (change.fields[key]?.length) view.work.push(join([name,...change.fields[key]]));
  }
  if (change.databaseChanged) view.work.push(zh?'数据库契约变化':'Database contract changed');
  const impact=change.impact, causes=new Map();
  for (const {taskId,reason,predecessorId,artifactId} of impact.reasons) {
    if (!causes.has(taskId)) causes.set(taskId,[]);
    causes.get(taskId).push(join([label(reason),predecessorId,artifactId]));
  }
  view.impact={changed:impact.invalidatedTaskIds.map(id=>join([id,...(causes.get(id)??[])])),
    stable:impact.unaffectedTaskIds,removed:impact.removedTaskIds};
  view.caveat=zh?'任务定义未变时，仍需核实旧产物才能复用。所有必需的检查都保留。':'Unchanged tasks still require artifact verification before reuse. All required checks remain in force.';
  return view;
}
