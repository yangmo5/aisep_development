import {canonicalHash} from '../../identity.mjs';
import {sameWorkItem,removalRequest,explicitInteractionLimit,personInteraction,matchesInteractionUnit,hasCalendarLimit,unrepresentedRepetition} from '../../../../ui/shared/workspace-rules.js';
import {publicationDecision,publicationQuestion} from '../../../../ui/shared/publication.js';
import {compileWorkspaceExpr,forbidSelfParentExpr,uniquePerAuthorExpr,flagActionConfig} from '../../../core/workspace-rules.mjs';
import {wantsUniqueNumber,numberGuard} from '../../../core/business-number.mjs';
import {required} from './record-target.mjs';

// Extract only outcomes supported by verbatim sources. No guard, sample output,
// suggested design or trial observation is available to this function.
export function deriveClaims({messages=[],decisions=[],sourceLedger}={}){
  const claims=[];let publication;
  const supplied=messages.length?messages:(sourceLedger?.clauses??[]);
  const admissible=s=>!s?.kind||['user_stated','user_answer','user_confirmed','feedback','imported'].includes(s.kind);
  const user=supplied.filter(s=>admissible(s)&&s?.kind!=='imported'&&s?.role!=='assistant'&&s?.confirmed!==false);
  const instructions=user.map(s=>s?.text??s).join('\n');
  // A reference does not grant new permissions. Use an attachment when it is
  // the only input or was designated as the requirement. Explicit text wins.
  const useMaterial=!user.length||/(?:按(?:照)?|依据|遵循|见|根据)(?:上传的|这份)?(?:附件|文档|需求书)|以(?:附件|文档)为准|\b(?:follow|use) the attachment/iu.test(instructions)&&
    !/仅供参考|(?:不用|无需|不需要|忽略|不采用)(?:按|参考|使用)?(?:附件|文档|需求书)|资料为例|reference only/iu.test(instructions);
  const inputs=useMaterial?[...supplied.filter(s=>s?.kind==='imported'),...user]:user;
  let pending;
  for(const [i,m] of [...inputs,...decisions].entries()){
    const text=typeof m==='string'?m:m?.text;
    if(typeof text!=='string'||!text||!admissible(m)||m?.role==='assistant'||m?.confirmed===false)continue;
    const sourceId=m.id??`utterance.${canonicalHash(text).slice(0,16)}`;
    const origin=i>=inputs.length||m?.kind==='user_answer'||/^source\.user\.intakeAnswers(?:\.|$)/u.test(sourceId)?'answer':m?.kind??'user_stated';
    const add=(kind,quote,props={})=>{
      const start=text.indexOf(quote);if(start<0||!quote)return;
      const end=start+quote.length,id=canonicalHash([sourceId,start,end,kind,quote]).slice(0,24);
      if(!claims.some(c=>c.id===id))claims.push({id,kind,sourceId,origin,quote,start,end,decision:'specified',...props});
    };
    const rule=(origin==='answer'&&pending?publicationDecision(pending+'\n'+text,publication):null)??publicationDecision(text,publication);
    pending=rule?.alsoPost||rule?.type==='open'||rule?.type==='reviewerOpen'?text:null;
    if(rule?.type==='immediate'){
      publication=rule;add('immediate',rule.answer??text,{...rule,...(rule.answer?{origin:'answer'}:{})});
    }else if(rule?.type==='review'){
      publication=rule;
      const quote=rule.postQuote?text.split(rule.postQuote)[0].trim():text;
      if(!rule.postAnswer||text.includes(rule.postQuote))for(const kind of ['hiddenBefore','visibleAfter'])add(kind,rule.answer??quote,{...rule,...(rule.answer?{origin:'answer'}:{}),negative:kind==='hiddenBefore'});
      if(rule.alsoPost)add('reviewerTime',rule.postQuote,{...rule,decision:'open',choiceId:'reviewer-posts',neededNow:true,changesOutcome:true});
      if(rule.direct||rule.reviewedPost)add(rule.direct?'direct':'reviewedPost',rule.postAnswer??rule.postQuote,{...rule,exception:true});
    }else if(rule?.type==='reviewerOpen'&&publication?.type==='review'){
      add('reviewerTime',text,{...rule,decision:'open',choiceId:'reviewer-posts',neededNow:true,changesOutcome:true});
    }else if(['direct','reviewedPost'].includes(rule?.type)&&publication?.type==='review'&&rule.reviewer===publication.reviewer&&
             (!rule.author||rule.author===publication.author)&&(!rule.item||!publication.item||rule.item===publication.item)){
      publication={...publication,[rule.type]:true};
      add(rule.type,rule.answer??text,{...publication,exception:true,...(rule.answer?{origin:'answer'}:{})});
    }else if(rule?.type==='open'&&!publication){
      publication=rule;add('publishTime',text,{...rule,decision:'open',choiceId:'publish-time',neededNow:true,changesOutcome:true});
    }else if(/^(?:立即可见|直接可见|发出后立即可见|发布后立即可见)[。!！]?$/u.test(text.trim()))publication={type:'immediate'};
    // A trailing exception changes the decision. Never turn a fragment of
    // a compound instruction into approval for a different object.
    const deletion=removalRequest(text);
    if(deletion)add('owner',text,{negative:true,removal:true,item:deletion.item});
    const partialLimit=unrepresentedRepetition(text);
    for(const clause of text.split(/[。；;，,\n]/u).map(s=>s.trim()).filter(Boolean)){
      const interaction=/(?:投票|投一票|投一次|点赞|评价|评分|自评|评自己|表决|打分|报名|推荐|回复|评论|\b(?:vote|review|endorse|like|rate|reply|comment|register|sign up)\b)/iu.test(clause);
      const negative={negative:true,...(origin!=='imported'&&clause.length<=55?{description:clause}:{})};
      if(interaction&&/(?:不能|不可|禁止|不得|不许).{0,7}(?:自己|本人)|\b(?:cannot|may not|must not)\b.{0,24}\bown\b/iu.test(clause))add('self',clause,negative);
      const scoped=personInteraction(clause);
      if(!partialLimit&&scoped)add('duplicate',clause,{...negative,...scoped,scope:'parent'});
      else if(!partialLimit&&interaction&&!hasCalendarLimit(clause)&&!/每次|每轮|每场|不再|取消限制|不限|多次/u.test(clause)&&
         /(?:每人|每位|每个用户|同一人).{0,26}(?:一次|1次|一票)|\bonce per (?:person|user)\b/iu.test(clause))add('duplicate',clause,{...negative,scope:limitScope(clause)});
      // A past action modifying a reader ('the person who closed it') is
      // not a restriction on who can execute that action.
      const readers=/^(?:只有|仅限|仅|只允许)(?:发起人|作者|本人|创建者|提交人)(?:和|与|、).{1,16}的[\p{Script=Han}]{1,8}(?:可以|可|能)(?:查看|看到|看见|浏览)$/u.test(clause);
      if(!readers&&/(?:只有|仅限|仅|只允许)(?:发起人|作者|本人|创建者|提交人).{0,12}(?:关闭|结束|结单|完成|撤回|取消)|\bonly (?:the )?(?:author|creator|owner)\b.{0,15}\b(?:close|finish|end)\b/iu.test(clause))add('owner',clause,negative);
      if(wantsUniqueNumber(clause))add('uniqueNumber',clause);
      const min=clause.match(/^起送(?:额|金额|门槛|价)?(?:调到|设为|调为|改为|改到|为)?\s*(\d{1,8})\s*元?$/u);
      if(min)add('minimum',clause,{limit:Number(min[1]),description:`起送金额至少 ${min[1]} 元`});
      if(/雨天.{0,5}免运费/u.test(clause))add('waiver',clause);
    }
    // Accepted, single-purpose edits supersede only the same action. The
    // sources and snapshots still hold the complete original instructions.
    if(origin==='feedback'&&explicitInteractionLimit(text)){
      const change=claims.find(c=>c.sourceId===sourceId&&c.kind==='duplicate');
      const verb=change&&(change.verb??interactionVerb(change.quote));
      if(verb)for(let j=claims.length-1;j>=0;j--){
        const c=claims[j];
        if(c.sourceId!==sourceId&&c.kind==='duplicate'&&(c.verb??interactionVerb(c.quote))===verb)claims.splice(j,1);
      }
    }
  }
  return claims.filter(c=>c.decision!=='open'||(c.kind==='reviewerTime'?publication?.type==='review'&&!publication.direct&&!publication.reviewedPost:publication?.type==='open'));
}
export const claimBasis=claims=>claims.map(({id,sourceId,start,end,kind,origin,spans})=>({id,sourceId,start,end,kind,origin,...(spans?{spans}:{})}));
export function chooseQuestions(claims){
  const result=new Map();
  for(const c of claims)if(c.decision==='open'&&c.changesOutcome&&c.neededNow&&!result.has(c.choiceId)){
    const question=publicationQuestion(c.quote,c);if(question)result.set(c.choiceId,question);
  }
  return [...result.values()].slice(0,4);
}
const one=items=>items.length===1?items[0]:null;
function matches(model,action,expr){
  const terms=new Set(required(action.guard).map(n=>canonicalHash(n)));
  return required(compileWorkspaceExpr(model,action,expr)).every(n=>terms.has(canonicalHash(n)));
}
function limitScope(clause){
  return /整场|全场|整个(?:活动|比赛|评选)|总共|合计|总计|\b(?:overall|in total|across all)\b/iu.test(clause)?'workspace':'parent';
}
// Match each requested interaction separately. A parent noun, another rule,
// or the fact that only one child exists is never evidence for the verb.
function interactionVerb(text){
  const word=text.toLowerCase().match(/投票|投一票|投一次|点赞|评价|自评|评自己|评分|表决|打分|报名|推荐|回复|评论|\b(?:vote|review|endorse|like|rate|reply|comment|register|sign up)\b/u)?.[0];
  return word?.replace(/投(?:一票|一次)/u,'投票').replace(/评自己|自评/u,'评价').replace(/\s+/gu,'');
}
export function namedInteraction(children,claim){
  const normalize=text=>text.toLowerCase().replace(/投(?:一票|一次)/gu,'投票').replace(/评自己|自评/gu,'评价').replace(/\s+/gu,'');
  const words=normalize(claim.quote);
  const verb=claim.verb??interactionVerb(claim.quote);
  if(!verb)return null;
  const live=children.filter(c=>{
    const label=normalize(c.label??'');
    if(/^(?:取消|撤销|撤回|查看|浏览|统计|删除|修改|关闭|拒绝|cancel|remove|delete|view|list|count)/u.test(label)||/(?:人数|数量|次数|记录数|明细|名单|列表|统计|详情)$/u.test(label))return false;
    return label.includes(verb)||normalize(c.name??'')===verb&&/^(?:添加|新增|提交|创建|发布|add|submit|post|create)/u.test(label);
  });
  const exact=live.filter(c=>[c.name,c.label].some(label=>label&&normalize(label).includes(verb)&&words.includes(normalize(label))));
  return one(exact.length?exact:live);
}
export function interactionTarget(model,claim){
  if(!matchesInteractionUnit(model.entities.find(e=>e.id==='entity.work.r0')?.name,claim))return null;
  const children=model.actions.filter(a=>/^action\.work\.add[1-9]\d*$/u.test(a.id)).map(a=>({
    name:model.entities.find(e=>e.id===a.entityId)?.name,label:a.name,action:a}));
  return namedInteraction(children,claim)?.action??null;
}
// Only take a whole-unit amount from an unambiguous, single-input record.
// A field expressed in cents or a computed total needs its own conversion.
export function minimumInput(model){
  const action=one(model.actions.filter(a=>a.id==='action.collection.add'));
  const field=one(action?.inputFields??[]);
  return field?.valueType.kind==='integer'&&/^(?:订单|商品)?(?:金额|总额)[（(]元[）)]$/u.test(field.name)?{action,field}:null;
}
export function matchesOwnerAction(claim,action){
  if(claim.removal)return sameWorkItem(claim.item,action.name.match(/^(?:删除|(?:delete|remove) )(.+)$/iu)?.[1]);
  const verb=claim.quote.match(/关闭|结束|撤回|取消|结单|完成|\b(?:finish|close|end)\b/iu)?.[0];
  return !!verb&&action.name.toLowerCase().includes(verb.toLowerCase());
}
function guardBinding(model,c){
  const {actions}=model;
  if(c.kind==='minimum'){
    const target=minimumInput(model);
    return !!target&&required(target.action.guard).some(n=>n.op==='compare'&&n.operator==='gte'&&n.left.op==='field'&&
      n.left.id===target.field.id&&n.right.op==='literal'&&n.right.value===c.limit);
  }
  if(c.kind==='uniqueNumber'){
    const ops=actions.filter(a=>/^action\.(?:collection\.(?:add|edit)|work\.add0)$/u.test(a.id));
    return ops.length>0&&ops.every(a=>{
      const op=a.id.split('.').at(-1),key=one(a.inputFields.filter(f=>/(?:编号|单号|编码|\b(?:number|code))$/iu.test(f.name)));
      return !!key&&matches(model,a,numberGuard(a.effects[0].fieldId,op,key.id.split('.').at(-1),op==='edit'?'rowId':null));
    });
  }
  if(c.kind==='owner'){
    const a=one(actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&matchesOwnerAction(c,a)));if(!a)return false;
    const id=a.id.slice('action.work.set0'.length);
    const guard=flagActionConfig({index:0,source:'field.work.rows0',column:{id},on:'toggle',allowed:a.allowedRoles,ownerOnly:true,initial:false})[0].action.guard.and.at(-1);
    return matches(model,a,guard);
  }
  if(!['self','duplicate'].includes(c.kind))return false;
  const a=interactionTarget(model,c);
  if(!a)return false;
  const op=a.id.split('.').at(-1),insert=a.effects[0].value?.right?.items?.[0]?.fields;
  const flag=Object.keys(insert??{}).find(k=>/^flag\d+$/u.test(k)&&(insert[k].value===true||actions.some(b=>b.id===`action.work.reset${op.slice(3)}${k}`)));
  return matches(model,a,c.kind==='self'?forbidSelfParentExpr(op):uniquePerAuthorExpr(a.effects[0].fieldId,op,flag?{id:flag,initial:insert[flag].value}:null,c.scope));
}
export function bindClaims({claims,candidate}){
  return claims.map(c=>{
    let bound=false;
    try{bound=guardBinding(candidate.model,c);}catch{/* An unfamiliar expression stays unbound. */}
    return {id:c.id,kind:c.kind,bound};
  });
}
