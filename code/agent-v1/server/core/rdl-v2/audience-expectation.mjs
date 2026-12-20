// This is a source-side obligation. Do not infer it from proposed tables,
// sample trajectories, the recommendation or an unanswered alternative.
import {publicationDecision} from '../../../ui/shared/publication.js';

const publicNow=/公开发布|(?:立即|直接)(?:公开|可见)|所有.{0,8}都能(?:立即|直接)?看|\b(?:public immediately|immediately (?:visible|public)|everyone can see (?:it|them) immediately)\b/iu;
// One subject may govern both verbs, e.g. everyone can post and see all
// contributions immediately. Do not infer this from a bare public-facing noun.
const sharedActions=/(?:^|[。！？；，,;\n])\s*(?:任何[\p{Script=Han}]{0,14}人|每个人|所有人|大家)都(?:能|可以)(?:立即|直接)[\p{Script=Han}]{1,8}?(?:并|并且|和)(?:看到|看见|查看|浏览)(?:全部|所有)[\p{Script=Han}]{0,10}(?:[。！.\n]|$)/u;
const review=/审核|批准|审批|审查|通过后|待审|\b(?:approv\w+|review(?:ed)?)\b/iu;
const read=/可见|看得?到|看到|看不到|能看|查看|看见|才能读|只给|公开|\b(?:see|visible|read|public|visibility|view)\b/iu;
const after=/(?:审核|批准|审批|审查|通过)(?:通过)?(?:之)?后[^。！？\n]{0,25}(?:可见|看到|看见|查看|公开|能看|能读)|(?:visible|see|read|public|view)\b[^.!?\n]{0,65}\b(?:only )?after (?:\w+ ){0,3}(?:approv\w+|review\w*)\b|\b(?:only )?after (?:\w+ ){0,3}(?:approv\w+|review\w*)\b[^.!?\n]{0,55}\b(?:visible|see|read|public|view)\b/iu;
const own=/本人|自己|提交人|发布者|作者|\b(?:owner|author|submitter|own)\b/iu;
const unique=xs=>new Set(xs).size===1?xs[0]:undefined;
const participant=/^(?:[这那每某各一全]|所有|其他|每位|任何|可以|需要|未|已经|必须|只有|审核|通过|请|当|如果|公开|待审)|(?:可以|能够|必须|负责|需要|可以自行|只能|已|先|要|再|才能|能|可|需|将|后|由|请|在|的|让)$/u;
function sourceRole(text,re){
 return unique([...text.matchAll(re)].map(m=>m[1]).filter(name=>!participant.test(name)&&!/(?:以及|或者|还有|和|与|或|都)/u.test(name)));
}
const only=/仅|只(?:有|对)|\bonly\b/iu;

// A before/after pair can also narrow a shared view. The repeated verb is
// taken from the two clauses, independent of the record or industry name.
function narrowing(text){
 const clauses=text.split(/[。！？；，,;\n.]+/u);
 const start=clauses.find(s=>/前(?:全员|所有人|大家|全体.{1,5}?)(?:都)?(?:可见|能看|可看|能查)/u.test(s));
 if(!start)return;
 const end=clauses.find(s=>/后(?:仅|只有|只对)/u.test(s)&&read.test(s));
 if(!end)return;
 const kind='restricted-visibility';
 const parts=end.match(/^(.+?)后(?:仅|只有|只对)(?:提交人|提交者|本人|作者|自己)(?:和|与|、)(?:所有|全体)?([\p{Script=Han}]{1,8}?)(?:都)?(?:可见|能看|可以看|可查)/u);
 if(!parts||/[?？]|除非|例外|除了|除外|如果/u.test(text))return {kind,ambiguous:true};
 const reviewer=parts[2],event=parts[1].startsWith(reviewer)?parts[1].slice(reviewer.length):parts[1];
 if(!event||!start.includes(event+'前'))return {kind,ambiguous:true};
 const handlerOnly=text.includes('实际'+event+'的'+reviewer);
 const whole=text.includes('所有'+reviewer)||text.includes('全体'+reviewer);
 if(handlerOnly&&whole)return {kind,ambiguous:true};
 return {kind,before:true,after:false,ownerBefore:true,ownerAfter:true,reviewer,event,
   ...(handlerOnly||whole?{otherReviewer:whole}:{}),...(repeat.test(text)?{rejectRepeat:true}:{})};
}
const repeat=/不(?:能|得|可)重复|禁止重复|\b(?:cannot|can't|no) (?:repeat|re-?approve|approve twice)/iu;

export function audienceExpectation(text){
 if(typeof text!=='string')return;
 const publication=text.match(/(?:^|[。；;\n])(?:只允许|只有|仅允许)([\p{Script=Han}]{1,8}?)(?:可以|能)?(?:发布|发表|新增|录入)[\p{Script=Han}]{0,8}[，,。；;]\s*([\p{Script=Han}]{1,8}?)(?:只能|仅可)(?:阅读|查看|浏览)[。！.]?$/u);
 if(publication){
  const [,author,reader]=publication;
  if(review.test(text)||author===reader)return {kind:'reader-visibility',ambiguous:true};
  return {kind:'reader-visibility',author,reader,clauses:publication[0].split(/[，,。；;\n！.]/u).map(x=>x.trim()).filter(Boolean)};
 }
 const restriction=narrowing(text);
 if(restriction)return restriction;
 const policy=publicationDecision(text);
 if(policy?.reviewAction||policy?.type==='open'||policy?.alsoPost||policy?.direct||policy?.reviewedPost)return;
 const reviewed=policy?.type==='review'||review.test(text)&&read.test(text)&&after.test(text);
 const immediate=policy?.type==='immediate'||(publicNow.test(text)||sharedActions.test(text))&&!review.test(text);
 if(!reviewed&&!immediate){
  if(review.test(text)&&read.test(text))return {kind:'reviewed-visibility',ambiguous:true};
  return;
 }
 const kind=reviewed?'reviewed-visibility':'immediate-visibility';
 // Leave compound, negative and exceptional policies to the full workflow.
 if(/[?？]|除非|例外|除了|除外|仅限|仅当|如果|不得公开|禁止公开|不公开|不可见.{0,3}除|无需审核|不需要审核|不必审核|仍(?:然)?看不到|\b(?:unless|except|never|without approval)\b/iu.test(text)||reviewed&&immediate)return {kind,ambiguous:true};
 const limits=text.split(/[。！？；，,;\n.]+/u).filter(s=>only.test(s)&&read.test(s)&&!after.test(s)&&!/(?:之后|通过后|after)/iu.test(s));
 if(immediate&&(/(?:看到|看见|查看|浏览)(?:全部|所有)?(?:自己|本人|自己的|个人)|(?:仅|只|不能|不可|不得|禁止).{0,9}(?:看|浏览|可见)|(?:无法|不允许).{0,6}(?:发布|提交|发言)/u.test(text)||limits.length))return {kind,ambiguous:true};
 if(reviewed&&new Set(limits).size>1)return {kind,ambiguous:true};
 const [before]=limits;
 if(reviewed&&/(?:和|与|、).{1,8}(?:都|均|也)(?:能|可以|可)?(?:发|提交|上传)|也(?:能|可以|可)(?:发|提交|上传)|(?:自己|本人|作者).{0,4}(?:不能看|看不到|不可见)|(?:通过|审核)后.{0,12}(?:不能看|看不到|不可见)|(?:cannot|can.t|not) (?:see|view|read) .{0,25}after/iu.test(text))return {kind,ambiguous:true};
 const reviewer=sourceRole(text,/(?:^|[。！？；，,;\n])\s*([\p{Script=Han}]{1,8}?)(?:审核|审批|批准|审查|通过)(?:通过)?后/gu);
 const author=reviewed?sourceRole(text,/(?:^|[。！？；，,;\n])\s*([\p{Script=Han}]{1,8}?)(?:提交|发布|上传)/gu):undefined;
 // A creator mentioned before “only” is the subject, not an allowed reader.
 // Reject unsupported rosters instead of silently substituting the reviewer.
 const approver=policy?.reviewer??reviewer;
 let ownerBefore;
 if(reviewed&&before){
  const list=before.match(/(?:仅(?:对|向)?|只有|只对)(.+?)(?:都)?(?:可见|(?:能看|看得到|可以查看|可以看|能查看)(?:待审[\p{Script=Han}]{0,10})?)$/u);
  if(list){
   const names=list[1].split(/和|与|、/u);
   const owners=names.filter(name=>/^(本人|自己|提交人|提交者|发布者|作者)$/u.test(name));
   if(!approver||!names.includes(approver)||names.length!==owners.length+1||owners.length>1)return {kind,ambiguous:true};
   ownerBefore=owners.length===1;
  }else if(/^only\b/iu.test(before.trim()))ownerBefore=own.test(before);
  else return {kind,ambiguous:true};
 }
 // An identified peer or a matched submitter/sole-reader clause can bind
 // the author. An arbitrary prefix before a verb is insufficient.
 const explicit=reviewed&&before?.match(/^([\p{Script=Han}]{1,8}?)(?:提交|发布|上传)的[^，。；\n]{1,15}?(?:仅|只有)([\p{Script=Han}]{1,8}?)(?:可见|能看)$/u);
 const namedReader=immediate&&sourceRole(text,/(?:^|[。！？；，,;\n])\s*(?:提交后|发布后)?所有([\p{Script=Han}]{1,8}?)都能(?:立即|直接)?(?:看到|查看|看见)/gu);
 const writer=policy?.author??(explicit&&explicit[1]===author&&explicit[2]===reviewer?author:undefined)??(author&&['其他','其余','全体'].some(prefix=>text.includes(prefix+author))?author:undefined);
 return {kind,before:!reviewed,after:true,ownerAfter:true,...(before?{ownerBefore}:{}),...(writer?{author:writer}:{}),...(namedReader?{namedReader}:{}),...(approver?{reviewer:approver}:{}),
  ...(repeat.test(text)?{rejectRepeat:true}:{})};
}

// Only a submitted answer with an explicit, unambiguous owner boundary can
// supply a hint. The actual declaration still has to pass the independent trial.
export function selectedAudienceHint(decision){
 if(!decision||decision.round===2||decision.answer?.includes('\n'))return '';
 const full=audienceExpectation(decision.original+'\n'+decision.answer);
 const selected=audienceExpectation(decision.answer);
 if(selected?.kind!=='reviewed-visibility'||selected.ambiguous||selected.ownerBefore===undefined||
    !selected.reviewer||full?.ambiguous||full?.kind!==selected.kind||full.ownerBefore!==selected.ownerBefore||
    full.reviewer!==selected.reviewer||audienceExpectation(decision.original))return '';
 const boundary={pendingCreatorCanRead:selected.ownerBefore,pendingPeerCanRead:false,reviewerCanRead:true,approvedPeerCanRead:true};
 return `\nApply these explicit visibility outcomes from the selected answer: ${JSON.stringify(boundary)}. Storing authorship does not require granting visibility.authorField. Grant it only if the creator can read pending rows. Preserve other requested actions and exceptions.`;
}

// Resolve display names after role references have become immutable IDs. The
// source must name both parties and the candidate must have disjoint duties.
export function bindAudienceLabels(text,draft,rules){
 const source=audienceExpectation(text);
 if(!source?.author||!source.reviewer||source.ambiguous||source.author===source.reviewer||
    /hasRole\s*\(/u.test(JSON.stringify(rules))||draft.roles?.length!==2||draft.queries?.length!==1||draft.roles.some(r=>!/^([A-Za-z][A-Za-z _-]*)$/.test(r.name)||text.includes(r.name)))return;
 const viewer=unique(draft.queries[0].audience?.wholeRoles??[]);
 const insert=draft.actions.filter(a=>a.effects.some(e=>e.expr.appendRecord));
 if(insert.length!==1||!viewer)return;
 const writer=unique(insert[0].allowedRoles);
 if(!writer||writer===viewer||!draft.actions.every(a=>unique(a.allowedRoles)===(a===insert[0]?writer:viewer)))return;
 const labels=draft.roles.map(r=>({id:r.id,from:r.name,to:r.id===writer?source.author:source.reviewer}));
 // Update only schema-declared references in the editable specification.
 // Do not substitute strings inside sample data, expressions or user text.
 const rename=value=>labels.find(item=>item.from===value)?.to??value;
 for(const [i,role] of draft.roles.entries())role.name=labels[i].to;
 rules.roles=rules.roles.map(rename);
 for(const t of rules.tables){
  if(t.read)t.read=t.read.map(rename);
  if(t.visibility?.wholeRoles)t.visibility.wholeRoles=t.visibility.wholeRoles.map(rename);
  for(const group of t.visibility?.roleWhen??[])group.roles=group.roles.map(rename);
 }
 for(const action of rules.actions)if(action.roles)action.roles=action.roles.map(rename);
 for(const scenario of rules.examples)for(const step of scenario.steps)if(step.role)step.role=rename(step.role);
 return labels;
}

// A short follow-up normally omits the unchanged before-state. Bind only to
// the event and participant already established by the original request.
function changedHandlerScope(active,text){
 if(active?.kind!=='restricted-visibility'||active.ambiguous||!active.event||!active.reviewer)return;
 const {event,reviewer}=active;
 if(!text.includes(event+'后')||!read.test(text))return;
 const unknown={kind:active.kind,ambiguous:true};
 const parts=text.split(/[，,。；;\n]/u).map(s=>s.trim()).filter(Boolean);
 if(parts.length===0||parts.slice(1).some(s=>!/^(?:已有.{1,8}也照此执行|其余(?:规则)?不变)$/u.test(s)))return unknown;
 const clause=parts[0].replace(/^(?:改为|改成|调整为)/u,'');
 const match=clause.match(/^(.+?)后(?:仅|只有|只对)(?:提交人|提交者|发起人|本人|作者|申请人|报修人)(?:和|与|、)(.+?)(?:均|都)?(?:可见|能看|可以查看|可查看)$/u);
 if(!match||match[1]!==event)return unknown;
 const group=match[2];
 if(group===`实际${event}的${reviewer}`||group===`实际${event}${reviewer}`)return {...active,otherReviewer:false};
 if(group===`所有${reviewer}`||group===`全体${reviewer}`)return {...active,otherReviewer:true};
 return unknown;
}

export function trialAudience(space){
 if(space.id!=='space.llm.rules')return;
 let active;
 for(const source of space.sources??[]){
  if(!['user_stated','user_answer','feedback'].includes(source.kind))continue;
  const stated=audienceExpectation(source.text)??(source.kind==='feedback'?changedHandlerScope(active,source.text):undefined);
  if(!stated)continue;
  // A change to pending access does not implicitly remove a prior one-shot guard.
  active=active?.kind===stated.kind&&!active.ambiguous&&!stated.ambiguous?{...active,...stated}:stated;
 }
 return active;
}

// Recognize only standalone clauses actually exercised by the observation.
// A compound clause (e.g. approval AND a quota) stays in the generic report.
export function probedClause(quote,expected,action){
 if(!quote||!expected||!action||expected.ambiguous)return false;
 if(expected.kind==='reader-visibility')return expected.clauses.includes(quote);
 if(expected.rejectRepeat&&['不能重复','不可重复','不得重复','禁止重复'].some(prefix=>
    quote===prefix+action||action.endsWith('通过')&&quote===prefix+'通过'))return true;
 if(expected.event&&expected.reviewer&&quote===`只有${expected.reviewer}可以${expected.event}`)return true;
 if(expected.kind!=='reviewed-visibility'||!expected.reviewer)return false;
 const prefix=/^(?:待审时|审核前)(?:改为)?(?:仅|只有)(?:(?:本人|提交人|自己)(?:和|与))?([\p{Script=Han}]{1,8}?)(?:可见|能看|看得到)$/u.exec(quote);
 if(prefix&&prefix[1]===expected.reviewer&&expected.ownerBefore!==undefined)return true;
 return expected.author&&['审核','通过','审核通过'].some(v=>quote===`${expected.reviewer}${v}后其他${expected.author}才能看到`);
}

