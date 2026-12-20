// The progress panel is a read-only projection. Actions still go through the
// existing session, which re-reads the project and checks the pinned version.
export function progressSnapshot({lifecycle:l,events=[],observedRun,currentDeployment,now=Date.now(),busy,url,lifecycleStale,loading}){
  const d=l?.development||{}, ex=l?.execution||{},publication=d.publication?.published;
  const run=ex.activeRun||ex.latestRun;
  const live=observedRun&&(!run||run.id===observedRun.id||!ex.activeRun)?observedRun:null;
  const id=live?.id??run?.id;
  const rows=events.filter(e=>e.runId===id);
  const first=rows.find(e=>e.type==='run_started'),last=rows.findLast(e=>e.type==='run_finished');
  const currentRun=id===run?.id?run:null;
  const start=Date.parse(currentRun?.startedAt||first?.time||first?.at||first?.timestamp),end=Date.parse(currentRun?.endedAt||last?.time||last?.at||last?.timestamp);
  const status=last?.payload?.status||live?.status||currentRun?.status;
  const active=['queued','running','starting','waiting_user','blocked'].includes(status);
  const elapsed=Number.isFinite(start)?Math.max(0,(Number.isFinite(end)?end:active?now:start)-start):0;
  const latest=d.publication?.latest;
  const matching=Boolean(d.current&&id&&publication?.runId===id&&publication?.source?.inputHash===d.inputHash&&
    publication?.revision===l?.preview?.revision&&publication?.buildHash===l?.preview?.buildHash&&publication?.status==='published');
  const evidence=matching?(d.requirementEvidence||[]).filter(e=>e.binding?.inputHash===d.inputHash&&e.binding.runId===id&&
    ['projectId','attempt','revision','buildHash','planHash'].every(k=>e.binding[k]===publication[k])):[];
  const completed=evidence.filter(e=>e.generated?.status==='passed').length;
  const failed=evidence.filter(e=>e.generated?.status==='failed').length;
  const seen=type=>rows.some(e=>e.type===type)||(ex.steps||[]).some(e=>e.runId===id&&e.kind===type);
  const checking=seen('harness_checking')||seen('rdl_checks');
  const built=seen('application_compiled')||checking||matching;
  const accepted=!!(matching&&l?.delivery?.confirmed);
  const error=rows.findLast(e=>e.type==='error')?.payload??(id&&latest?.runId===id?latest.reasons?.[0]:null)??currentDeployment?.reasons?.[0];
  const other=ex.busy&&ex.busyProjectId&&ex.busyProjectId!==l?.projectId;
  let phase='preparing';
  if(busy==='deploy'||currentDeployment?.status==='starting')phase='deploying';
  else if(status==='waiting_user')phase='question';
  else if(status==='blocked')phase='blocked';
  else if(active)phase=checking?'checking':seen('harness_attempt_started')||built?'building':'preparing';
  else if(status==='completed'&&!matching&&(lifecycleStale||loading))phase='syncing';
  else if(id&&d.current===false)phase='changed';
  else if(status==='stopped')phase='stopped';
  else if(status==='failed'||failed||id&&latest?.runId===id&&latest?.status==='blocked')phase='failed';
  else if(other)phase='waiting';
  else if(matching&&currentDeployment?.status==='running'&&url&&l.permittedActions?.openSystem)phase='running';
  else if(matching&&currentDeployment?.status==='failed')phase='deployFailed';
  else if(matching&&currentDeployment&&l.permittedActions?.deploy)phase='ready';
  else if(matching)phase='published';
  else if(!id&&d.current)phase='prepared';
  else if(!id&&!d.current)phase='empty';
  else if(!active&&status==='completed')phase='review';
  return {phase,active,elapsed,start,accepted,completed,failed,observed:evidence.length,matching,
    revision:matching?publication.revision:null,planned:!!d.plan?.current||built,built,checking,
    verified:matching&&publication.applicationCertified===true,local:seen('application_compiled')&&(matching?publication.executor==='local':!rows.some(e=>e.type==='harness_attempt_started'&&e.payload?.executor==='deepseek')),
    errorCode:phase==='deployFailed'?currentDeployment.reasons?.[0]?.code:error?.code,
    error:phase==='deployFailed'?currentDeployment.reasons?.[0]?.message??error?.message:error?.message??error?.code};
}

export function progressText(phase,zh){
  const messages={
    preparing:['正在整理工程计划','核对你确认的版本与当前需求。','Preparing the plan','Checking the approved version against the current requirements.'],
    syncing:['正在核对生成结果','正在读取本次检查与发布记录。','Checking the build result','Reading checks and publication records for this run.'],
    prepared:['工程计划已就绪','可按已确认的需求开始生成。','Ready to build','Start from the requirements you approved.'],
    building:['正在生成应用','生成界面、业务服务与独立数据库。','Building the application','Preparing the interface, business service and database.'],
    checking:['正在验证应用','在独立环境中执行检查，完成后才能部署。','Checking the application','Running independent checks before deployment.'],
    published:['已发布，等待部署条件就绪','可查看版本和检查结果。','Published, waiting for deployment','Review this version and its checks.'],
    ready:['应用已生成','可以在这台电脑上部署。试用记录不会带入正式库。','Ready to deploy','Deploy on this computer. Trial records stay separate.'],
    deploying:['正在启动应用','正在连接数据库并检查服务。请保持页面打开。','Starting the application','Connecting the database and checking the service.'],
    running:['应用正在运行','在新窗口打开，用应用账号登录。','Application running','Open a new window and sign in with an application account.'],
    question:['等待你的回答','请在对话中回答本次工程问题。','Waiting for your input','Answer the question in the conversation.'],
    waiting:['正在等待其他项目完成','当前操作会在工程资源可用后恢复。','Another project is busy','Actions will return when the other project finishes.'],
    changed:['需求已经更新','返回原型核对本轮变更，再生成新版。','Requirements changed','Review the updated prototype before generating a new version.'],
    failed:['本次生成未通过','查看未通过的检查，处理原因后再试。','Build unsuccessful','Review the failed checks before retrying.'],
    stopped:['本次生成已停止','可查看已有记录，准备好后重新开始。','Build stopped','Review the run and restart when ready.'],
    blocked:['工程暂时无法继续','请查看执行记录中的原因。','Build paused','Open the run record to see what needs attention.'],
    review:['工程执行已结束','还没有本次运行可部署的版本。','Run finished','No deployable publication is available for this run.'],
    deployFailed:['应用启动失败','可以查看原因并重试部署。','Application did not start','Review the issue and retry deployment.'],
    empty:['等待确认需求','先在右侧试用原型，再选择生成应用。','Waiting for approval','Try the prototype before generating the application.']
  };
  return (messages[phase]||messages.empty).slice(zh?0:2,zh?2:4);
}
