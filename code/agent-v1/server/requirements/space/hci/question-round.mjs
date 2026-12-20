// User-facing limits apply to a single clarification round, never to the source ledger.
export const questionLimit=4;
const wording=value=>value?.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
export function selectGaps(gaps){
  const seen=new Set();
  return gaps.filter(g=>{
    if(g.required===false)return false;
    const key=wording(g.question??g.questionSummary) || g.id;
    if(seen.has(key))return false;
    seen.add(key);return true;
  }).slice(0,questionLimit);
}

// The next analysis can consult unanswered questions, never as asserted facts.
export function questionRound(questions,analysis,image){
  const ordered=questions.filter(q=>q.required!==false);
  const seen=new Set(),visible=[];
  for(const q of ordered){
    const key=wording(q.text);
    if(q.id!==image?.id && !seen.has(key) && visible.length<questionLimit-(image?1:0)){
      visible.push(q);seen.add(key);
    }
  }
  const ids=new Set(visible.map(q=>q.id)),remaining=new Map();
  for(const {id,text} of [...ordered,...(analysis?.gaps??[]).filter(g=>g.required!==false).map(g=>({id:g.id,text:g.question}))]){
    if(!ids.has(id)&&typeof text==='string'&&text.trim()&&!seen.has(wording(text)))remaining.set(id,text);
  }
  if(image)visible.push(image);
  const deferredQuestions=[...new Set(remaining.values())];
  return {questions:visible,...(deferredQuestions.length?{deferredQuestions}:{})};
}

// A translation is display metadata only. Bind to canonical option IDs and keep authority fields out.
export function validChineseCopy(copy,options){
  const exact=(obj,keys)=>obj && Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
  const text=(value,max)=>typeof value==='string' && value.trim() && value.length<=max && !value.includes('\0');
  return (exact(copy,['question','options'])||exact(copy,['question','options','suggestion'])&&text(copy.suggestion,220)) && text(copy.question,1000) && Array.isArray(copy.options) && Array.isArray(options)
    && copy.options.length===options.length && options.every(o=>typeof o?.id==='string' && copy.options.some(v=>exact(v,['id','label','text'])&&v.id===o.id&&text(v.label,80)&&text(v.text,500)));
}
export const translationGuidance='Put the best-supported business choice first. Add suggestion (a short English sentence explaining the specific benefit of option one, at most 220 characters) to each question. For Chinese source text, also provide zhCN on each question as {question:"Chinese question",suggestion:"Chinese benefit of choice one",options:[{id:"same option ID",label:"short Chinese label",text:"one sentence explaining the consequence in Chinese"}]}. This is display copy only. Keep the original fields in English. ';
export function withSuggestion(q){
  if(!q||!Object.hasOwn(q,'suggestion'))return q;
  const {suggestion,...rest}=q;
  if(Object.hasOwn(rest,'recommendation')||!q.options?.[0]?.id||typeof suggestion!=='string'||!suggestion.trim()||suggestion.length>220||/[\r\n\0]/u.test(suggestion))throw Object.assign(Error('Invalid first-option explanation.'),{code:'FEEDBACK_CLARIFICATION_INVALID',status:400});
  return {...rest,recommendation:{optionId:q.options[0].id,kind:'ai',reason:suggestion.trim()}};
}
export function separateCopy(questions){
  if(!Array.isArray(questions))return {questions};
  const questionTranslations=[];
  const canonical=questions.map(q=>{
    if(q&&Object.hasOwn(q,'recommendation'))throw Object.assign(Error('Advice provenance is assigned locally.'),{code:'FEEDBACK_CLARIFICATION_INVALID',status:400});
    q=withSuggestion(q);
    if(!q || !Object.hasOwn(q,'zhCN'))return q;
    const {zhCN,...rest}=q;
    if(!validChineseCopy(zhCN,q.options))throw Object.assign(Error('Question translations must match the original option IDs.'),{code:'FEEDBACK_CLARIFICATION_INVALID',status:400});
    questionTranslations.push({id:q.id,zhCN});return rest;
  });
  return {questions:canonical,...(questionTranslations.length?{questionTranslations}:{})};
}
