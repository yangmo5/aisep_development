import {decisionReference,validDecisionReference,supportedScoringChoice} from '../knowledge/practices.mjs';
import {recognizedCommitment} from '../knowledge/decision-commitments.mjs';
import {canonicalHash} from '../requirements/identity.mjs';
// Preserve the exact wording + order a user saw. The assistant decides which
// open decisions to ask about, without inferring acceptance from a default.
export function questionGroup(kind,prefix,choices){
  const questions=new Map(Object.entries(choices).map(([key,[text,...options]])=>[key,{id:prefix+key,text,required:true,options:options.map(([id,label,text])=>({id,label,text}))}]));
  const select=keys=>{
    if(!Array.isArray(keys)||!keys.length||keys.length>4||new Set(keys).size!==keys.length||keys.some(k=>!questions.has(k)))return null;
    return keys.map(k=>structuredClone(questions.get(k)));
  };
  const matches=id=>typeof id==='string'&&id.startsWith(prefix)&&questions.has(id.slice(prefix.length));
  function resume(bundle,message){
    const q=bundle.knowledge?.find(q=>q.id==='knowledge.intake.questions');
    const {answerSourceId,entries}=q?.applicability??{};
    if(answerSourceId!==message.id||!Array.isArray(entries)||!entries.every(e=>matches(e.questionId)))return null;
    const asked=select(entries.map(e=>e.questionId.slice(prefix.length)));
    if(!asked||q.text!==asked.map(q=>q.text).join('\n'))return null;
    let offset=0;
    for(const {answerStart:start,answerEnd:end} of entries){
      if(start!==offset||!Number.isInteger(end)||end<=start||end>message.text.length||end<message.text.length&&message.text[end]!=='\n')return null;
      offset=end+1;
    }
    if(offset!==message.text.length+1)return null;
    return {kind,asked:q.text,original:bundle.userMessages[0].text,answer:message.text};
  }
  return {select,matches,resume};
}

// Authenticate the question and answer before selecting the final interaction.
const questionId=(kind,text,index)=>`${kind}-${index+1}-${canonicalHash(text).slice(0,12)}`;
export const isDesignedQuestion=id=>typeof id==='string'&&/^(?:flow|register|worksheet|workspace|summary|decision)-[1-4]-[0-9a-f]{12}$/.test(id);
const line=(s,max)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=max&&!/[\r\n\0]/.test(s);
export function designedQuestions(kind,list){
  if(!Array.isArray(list)||!list.length||list.length>4||new Set(list.map(q=>q?.text)).size!==list.length)return null;
  if(!list.every(q=>line(q?.text,240)&&Array.isArray(q.options)&&q.options.length>=2&&q.options.length<=4&&
    q.options.every(s=>line(s,80))&&new Set(q.options).size===q.options.length))return null;
  return list.map(({text,options},i)=>({id:questionId(kind,text,i),text,required:true,
    options:options.map((option,n)=>({id:'option-'+(n+1),label:option,text:option}))}));
}
export function resumeDesigned(kind,bundle,message){
  const q=bundle.knowledge?.find(k=>k.id==='knowledge.intake.questions');
  const {answerSourceId,entries}=q?.applicability??{};
  if(message.id!==answerSourceId||!Array.isArray(entries)||entries.length<1||entries.length>4||typeof q.text!=='string')return null;
  let qi=0,ai=0;
  for(const [i,e] of entries.entries()){
    const {answerStart,answerEnd,questionStart,questionEnd}=e;
    if(questionStart!==qi||answerStart!==ai||!Number.isInteger(questionEnd)||!Number.isInteger(answerEnd)||questionEnd<=qi||answerEnd<=ai||
       e.questionId!==questionId(kind,q.text.slice(qi,questionEnd),i)||
       i+1<entries.length&&(q.text[questionEnd]!=='\n'||message.text[answerEnd]!=='\n'))return null;
    qi=questionEnd+1;ai=answerEnd+1;
  }
  if(qi!==q.text.length+1||ai!==message.text.length+1)return null;
  return {kind,asked:q.text,original:bundle.userMessages[0].text,answer:message.text};
}

// Unified intake writes the displayed question in the user's language. Build
// the canonical shape again so no arbitrary option IDs or unseen answers enter
// this path. Classic workflow questions keep their English source contract.
export function checkedDesignCard(list){
  if(!Array.isArray(list)||!isDesignedQuestion(list[0]?.id))return null;
  const kind=list[0].id.split('-')[0];
  const card=designedQuestions(kind,list.map(q=>({text:q?.text,options:Array.isArray(q?.options)?q.options.map(o=>o?.label):null})));
  if(card&&kind==='decision'){
    for(const [i,q] of list.entries()){
      if(!validRecommendation(q.recommendation,q.options))return null;
      card[i].recommendation=q.recommendation;
    }
  }
  return card&&canonicalHash(list)===canonicalHash(card)?card:null;
}

// Bind display advice to the frozen first option. It never becomes an answer.
export function validRecommendation(r,options){
  if(!r||typeof r!=='object'||!line(r.reason,220)||!options?.[0]?.id||r.optionId!==options[0].id)return false;
  if(r.kind==='ai')return Object.keys(r).length===3;
  return r.kind==='practice'&&Object.keys(r).length===5&&validDecisionReference(r.practice,r.basis)&&
    (legacyRecommendationOption(r.basis,options[0].text)||recognizedCommitment(r.basis,options[0].text));
}
// This is the wording accepted when earlier cards were saved. It also retains
// the earlier review schedule, which must not create a call to re-rank a card.
export function legacyRecommendationOption(basis,text){
  if(basis==='game-winning-score')return supportedScoringChoice(text);
  const hints={
    'preserve-existing':/(?:按|保持|沿用|维持|保留|不改变|不变|执行|锁定|收取).{0,10}(?:原价|原有|原定|原先|原来|原约定|旧价|下单|预订时|约定价|旧标准|原标准)|保价|不追溯|(?:原价|旧价|老价|下单价|约定价格).{0,5}(?:不变|结算)|\b(?:original|agreed|existing|old|booking[- ]time) (?:terms|rate|price)|grandfather/iu,
    'release-hold':/释放|解除.*占用|release/iu,
    'keep-draft':/保留.*(?:草稿|输入|改动)|(?:keep|retain).*draft/iu,
    'historical-roster':/当时|原名单|原成员|original (?:members|roster)/iu,
    'prevent-double-use':/只.{0,4}一次|不可重复|拒绝重复|only once|reject duplicate/iu,
    'preserve-input':/保留.*(?:填写|输入|内容)|(?:keep|retain).*input/iu,
  };
  return Object.hasOwn(hints,basis)&&hints[basis].test(text)&&!/(?:不保留|不沿用|不保价|不按原|不要保留|do not keep)/iu.test(text);
}

export function practiceRecommendation(question,{text,practice,basis,reason},entries){
  const first=question.options[0];
  if(!first?.id||!line(reason,220))return;
  const ref=decisionReference({text,question:question.text,option:first.text,practice,basis},entries);
  if(ref)return {kind:'practice',basis,practice:ref,optionId:first.id,reason};
}

export function decisionQuestions(list,entries=[],text){
  const questions=designedQuestions('decision',list);
  if(!questions||!list.every(q=>line(q.reason,220)))return null;
  // A radio button submits the displayed answer as-is. Placeholders are
  // incomplete, unlike an explicit policy to set a value per record.
  const placeholder=/(?:我(?:将|再)?(?:填写|输入|指定)的(?:天数|时长|数值|金额|数量)|[＿_]{2,}|[XxNn?？]\s*(?:天|小时|元)|\b(?:tbd|fill in the blank|your number here)\b)/u;
  if(questions.some(q=>q.options.some(o=>placeholder.test(o.text))))return null;
  return questions.map((q,i)=>{
    const {reason,practice,basis}=list[i];
    const recommendation=practiceRecommendation(q,{text,practice,basis,reason},entries)??
      practiceRecommendation(q,{text,practice:basis,basis:practice,reason},entries)??
      {kind:'ai',optionId:q.options[0].id,reason};
    return {...q,recommendation};
  });
}
