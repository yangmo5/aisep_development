import {publicationDecision} from './publication.js';
import {flowDisplayChange} from './flow-display.js';
import {viewChange,visualRequest} from './collection-view.js';
import {sameWorkItem,removalRequest,explicitInteractionLimit,capacityRequest,quantityEvidence,designRequest} from './workspace-rules.js';
// A named count must identify the parent query and exactly one related list.
// A different entity or a qualifier such as "approved" needs full analysis.
export function namedCount(text,data){
  const count=text.trim().match(/^(?:请)?(?:在|给)?(.+?)(?:列表|清单|每行)(?:中|里|上)?(?:显示|展示|列出)(?:各自的|对应的|关联的|相关的)?(.+?)(?:的)?(?:数量|总数|条数|个数)[。.！!]?$/u);
  if(!count)return undefined;
  const [table]=data.linkedRecords.tables;
  const byName=(id,term)=>{const name=data.queries.find(q=>q.id===id)?.name;return name===term||term.length>=2&&name?.endsWith(term);};
  if(!byName(table.queryId,count[1]))return null;
  const hits=table.related.filter(c=>!c.scoped&&byName(c.queryId,count[2]));
  return hits.length===1?hits[0].queryId:null;
}
// Classify a presentation change for preview. This never authorizes a write.
// The service resolves exact bindings against the current trial and rechecks on adoption.
// Recognize the *shape* of a follow-up. The model still proposes the noun,
// fields and role bindings, and the user reviews the candidate before adoption.
export function relatedEntryRequest(text,data){
  const relation=text.match(/每(?:个|条|一项|项|张|本|笔|份|次|场|门|件|位|名)([^，。！？\n]{1,16}?)(?:下(?:面)?|里面|里|中)(?:也|可以|都能|都|能|允许|要|想|可|再|支持|给它)*(?:写|记录|登记|回复|评论|提交|新建|追加|添加|增加|填)/u)
    ??text.match(/\b(?:add|record|write|comment|post|reply|attach)\b.{0,48}\b(?:under|on|to|for|in) (?:each|every) ([a-z][a-z -]*?)\s*(?=,|\.|$)/iu);
  if(!relation)return undefined;
  // Only one-level additions have a native binding. If another target or
  // condition is explicit, leave the complete sentence for full analysis.
  const root=data?.queries?.find(q=>q.id==='query.work.q0')?.name;
  if(root&&!root.toLowerCase().includes(relation[1].trim().toLowerCase()))return false;
  if(quantityEvidence(text)||/[?？]|不(?:要|能|可|允许|需要|用)|无[需须]|禁止|移除|删除|多层|嵌套|导[入出]|批量|可见|能看|查看|只看|审核|审批|每天|每日|每月|每周|限\s*[\d一二三四五六七八九十]|\b(?:not|never|without|disable|delete|remove|nested|export|import|visible|visibility|private|approval|daily|limit|except|unless)\b/iu.test(text))return false;
  return true;
}
// A structural change must use the same preview, refresh and adoption path.
const workingCopyKinds=new Set(['capacity','design','visual','flow','transaction','repeat','rules','activity','composable']);
export const isWorkingCopyChange=kind=>workingCopyKinds.has(kind);
export function displayRequest(text,data){
  if(data?.mode==='role'&&(data?.activity||data?.composableRules===true)&&typeof text==='string'&&text.trim()){
    const trimmed=text.trim();
    const isQuestion=/^(?:请问|能否解释|为什么|怎么理解|是否|哪个|谁|什么|如何理解|我想了解|怎么用|如何使用)/u.test(trimmed)||/[?？]\s*$/u.test(trimmed);
    const isAdoption=/^(?:我(?:确认|决定)?\s*)?采用(?:(?:本轮|当前|这个|该)?(?:的)?(?:修改|变更|方案))?[。！!\s]*$/u.test(trimmed);
    if(!isQuestion&&!isAdoption&&!(data.composableRules&&/^(?:what|why|who|how|when|where|explain|describe|show me|tell me|apply|approve|accept)\b/iu.test(trimmed)))return data.composableRules?'composable':'activity';
    return null;
  }
  if(data?.mode==='role'&&data.businessRules?.some(r=>r.kind==='handoff')&&typeof text==='string'&&
    /(?:失败|故障|failed|failure)/iu.test(text)&&/(?:原因|理由|reason|cause)/iu.test(text)&&
    /(?:预留|余量|预存|reserve|margin)/iu.test(text)&&/(?:次|retry|retries|repeat|attempt)/iu.test(text)&&
    /(?:同意|确认|批准|approval|approve|consent|confirm)/iu.test(text))return 'repeat';
  if(data?.mode==='role'&&transactionRequest(text,data))return 'transaction';
  if(data?.mode==='role'&&data.surface?.plan?.kind==='flow')return flowDisplayChange(text,data.surface.plan)?.kind??null;
  const tables=data?.linkedRecords?.tables;
  if(data?.mode!=='role'||tables?.length!==1||typeof text!=='string'||!text.trim())return null;
  const [table]=tables;
  if(table.parent||table.hierarchy)return null;
  const policy=publicationDecision(text,data.businessCheck?.publication);
  if(table.queryId==='query.work.q0'&&policy&&(policy.type==='review'||policy.type==='immediate'||['direct','reviewedPost'].includes(policy.type)&&data.businessCheck?.publication))return 'rules';
  const removal=removalRequest(text);
  if(removal&&table.queryId==='query.work.q0'){
    const noun=data.queries?.find(q=>q.id===table.queryId)?.name?.toLowerCase();
    return sameWorkItem(noun,removal.item)?'rules':null;
  }
  if(/删除|\b(?:delete|remove)\b/iu.test(text))return null;
  if(table.queryId==='query.work.q0'&&explicitInteractionLimit(text))return 'rules';
  const relation=table.queryId==='query.work.q0'?relatedEntryRequest(text,data):undefined;
  if(relation!==undefined)return relation?'rules':null;
  if(capacityRequest(text,data))return 'capacity';
  if(quantityEvidence(text))return null;
  if(table.queryId==='query.work.q0'&&visualRequest(text))return viewChange(text)?'visual':null;
  if(designRequest(text,data))return 'design';
  if(table.queryId==='query.work.q0'&&!/(?:[?？]|不要|不需要|不添加|不用|不支持|除外|旧的删|每天|删除历史|批量|导入|导出|\b(?:except|delete old|per day|export|import)\b)/iu.test(text)&&
    (/(?:不能给自己|自己不能|禁止给自己|不可给自己|不能给本人|每人.*只能.*一次|每个用户.*只能.*一次|同一.*只能.*一次|不可重复|不能重复|仅限本人|只能.*自己的?|取消|撤回|收回|(?:(?:加|新增|增加|支持|允许|添加).{0,10}(?:置顶|加精|收藏|标记|举报|隐藏|评论|回复|点赞|投票))|\b(?:cannot (?:like|vote|endorse) own|forbid self|once per user|only once|owner.?only|withdraw|cancel|unlike)\b)/iu.test(text))&&
    !/默认.{0,8}(?:看|显示|列出)|只(?:看|能看|允许看)|禁止.{0,5}(?:看|查|浏览)|不可见/iu.test(text))return 'rules';
  if(/分组|group(?:ed)? by/iu.test(text))return null;
  const q=data.queries?.find(item=>item.id===table.queryId);
  if(!q||/自己的|本人|删除|修改内容|编辑|新增|写入|导出|登录|审批|\b(?:delete|edit|create|export|update)\b/iu.test(text))return null;
  if(data.roles.length>1&&q.columns.some(f=>f.type==='bool'&&table.columns.includes(f.id))){
    if(/只能(?:看|查|浏览|见)|禁止.{0,5}(?:看|查|浏览)|不得.{0,5}(?:看|查|浏览)|不允许.{0,5}(?:看|查|浏览)|不可见|无权|\b(?:can only (?:view|see)|must not see|cannot view|may only see)\b/iu.test(text)){
      if(!data.roles.some(r=>r.name&&text.toLowerCase().includes(r.name.toLowerCase())))return null;
      return 'visibility';
    }
    if(/默认.{0,8}(?:看|显示|展示|列出|筛选)|\b(?:by default|default (?:view|filter))\b/iu.test(text))return 'filter';
  }
  if(/禁止|不得|不能|只能|不允许|不要|不再|权限|自己的|本人|\b(?:cannot|never|own|permission)\b/iu.test(text))return null;
  const measure=/数量|总数|条数|个数|多少|计数|\b(?:counts?|number of|how many)\b/iu;
  if(table.related?.length&&measure.test(text)){
    // A request to sort by another attribute is a separate obligation.
    const order=text.match(/(?:按(?:照)?|sort by )([^，。,.]+?)(?:排序|排列|升序|降序|从多到少|从少到多|$)/iu);
    if(order&&!measure.test(order[1]))return null;
    return namedCount(text,data)===null?null:'count';
  }
  if(/卡片|换成列表|改[成为]列表|\b(?:cards|list view)\b/iu.test(text))return 'layout';
  return null;
}
export function displayTable(table,data,rule){
  const filter=rule?.filters?.find(r=>r.roleId===data.roleId)??rule;
  if(filter?.kind!=='filter'||filter.queryId!==table.queryId||filter.roleId!==data.roleId||data.mode!=='role'||
     typeof filter.value!=='boolean'||!table.columns.includes(filter.column))return table;
  return {...table,rows:table.rows.filter(row=>row[filter.column]===filter.value)};
}
// A local edit must account for the whole request. Price and time are bound to
// one executable write. Unmatched clauses go to requirements analysis together.
export function transactionRequest(text,trial){
 if(typeof text!=='string'||!trial?.businessRules)return null;
 const writes=trial.businessRules.filter(r=>r.kind==='charge');
 if(writes.length!==1)return null;
 const rule={kind:'transaction',actionId:writes[0].actionId};
 const parts=text.normalize('NFKC').replace(/[^\S\n]+/gu,'').split(/[，,。;；!！\n]|并且|同时/u).filter(Boolean);
 let previous;
 for(const part of parts){
  if(/^(?:旧单|老单|历史(?:单据|记录)|原有订单)(?:不变|不动|保持不变|不改|照旧)$/u.test(part))continue;
  if(/^(?:请)?(?:如果|不要|禁止|不应|只对|只有|仅|为什么|不能|能否|是否|建议|假如|暂不|只限)/u.test(part))return null;
  const fee=part.match(/^(?:请)?(?:以后)?(?:把|将)?(?:新订单|新单|订单|每笔|每单|每)?(?:的)?([\p{Script=Han}]{1,8}费)(?:也)?(?:调到|调为|改成|改到|改为|涨到|涨至|调整到|调整为|降至|降到|设为)(\d{1,7})元$/u);
  if(fee&&rule.fee==null&&!/^(?:为什么|能否|不要|不|如果|别|是否|取消|原来)/u.test(fee[1])){
   rule.fee=Number(fee[2]);rule.label=fee[1].replace(/^(?:新单的?|订单的?|每笔|每单|将|把)/u,'');continue;
  }
  const age=part.match(/^(?:[\p{Script=Han}]{1,6}说)?(?:请)?(?:以后|今后|改为|改成|新单)?(?:从)?(?:([\p{Script=Han}]{1,4})(?=开封|开瓶))?(开封|开瓶|启用|领取|登记|下单|发放|签发|激活|创建|入库|出库|提交)(?:之后|后|已)?(?:满|达到)?(\d{1,5})(小时|分钟)(?:后|时)?(?:就|即|自动)?(?:作废|失效|过期|不能再用|不得使用|不能使用|不能确认|不可用)$/u);
  if(age&&!rule.start){
   if(age[1]){if(/不|仅|只|别|若|假如|如果|例外/u.test(age[1]))return null;rule.subject=age[1];}
   rule.start=age[2];rule.minutes=Number(age[3])*(age[4]==='小时'?60:1);continue;
  }
  const prior=part.match(/^(?:别按|不再按)(\d+)(小时|分钟)$/u);
  if(prior&&!previous){previous=Number(prior[1])*(prior[2]==='小时'?60:1);continue;}
  return null;
 }
 if(previous&&(!rule.start||previous===rule.minutes))return null;
 if(rule.minutes!=null&&(!rule.minutes||rule.minutes>525600))return null;
 if(rule.fee==null&&!rule.start)return null;
 return rule;
}
