// The fast approval form has exactly two routes. A third, uncovered equality
// case needs a decision from the requester before the rule can be compiled.
export const equalityQuestion={id:'approval-equality',required:true,
  text:'What happens when a request equals the threshold exactly?',options:[
    {id:'review',label:'Require approval at the threshold',text:'Requests exactly at the threshold require approval.'},
    {id:'direct',label:'Skip approval at the threshold',text:'Requests exactly at the threshold take the lower route without approval.'},
  ]};
const numeric=/(\d+(?:\.\d{1,2})?)\s*(元|人|件|份|套|台|张|本|页|次|天|小时|箱|个|CNY\b|yuan\b|people\b|copies\b|units\b)/giu;
const upper=/(?:^|[^不未没非])(?:超过|大于|多于|高于|严格大于|(?<![=<])>|\b(?:above|more than|greater than|over))\s*$/iu;
const lower=/(?:^|[^不未没非])(?:低于|小于|少于|未满|不满|(?<![=>])<|\b(?:below|under|less than))\s*$/iu;
export function strictBoundary(text){
  const limits=[...text.matchAll(numeric)];
  if(!limits.length||limits.length>2 || /[万亿%％]|负\s*\d|\d\s*[.,]\s*\d{3}\b/u.test(text))return null;
  const [first]=limits;
  if(limits.some(m=>Number(m[1])!==Number(first[1])||m[2].toLowerCase()!==first[2].toLowerCase()))return null;
  const before=m=>text.slice(0,m.index).trimEnd();
  const after=m=>text.slice(m.index+m[0].length).split(/[，。；;,.!\n]/u)[0];
  const high=limits.find(m=>upper.test(before(m)));
  const smaller=m=>lower.test(before(m))||/(?:不超过|不高于|小于等于|至多|<=|at most|up to)\s*$/iu.test(before(m));
  if(limits.some(m=>smaller(m)&&/审批|审核|复核|批准|\bapprov/iu.test(after(m))&&!/免|不需|无需|不用|不必|without|skip|does not/iu.test(after(m))))return 'unsupported';
  if(!high||!/审批|审核|复核|批准|\bapprov/iu.test(after(high))||/免|不需|无需|不用|不得|禁止|without|skip|does not/iu.test(after(high)))return null;
  const other=limits.find(m=>m!==high);
  if(other && lower.test(before(other)) && !/(?:等于|恰好|正好|刚好|相等|含本数|equal|exactly)/iu.test(text))return 'gap';
  if(other && /(?:不超过|不高于|小于等于|至多|<=|at most|up to)\s*$/iu.test(before(other)))return 'exclusive';
  if(!other && /否则|其余|其他情况|otherwise/iu.test(text))return 'exclusive';
  return null;
}

// Only the two frozen answers can select this route. A custom answer, new
// material or any other question goes through the ordinary full analysis.
export function equalityAnswer(bundle){
  const messages=bundle?.userMessages??[];
  if(messages.length!==2||messages[0].id!=='source.user.1'||messages[1].id!=='source.user.intakeAnswers'||
     bundle.userMaterials?.length||bundle.imageEvidence?.length||bundle.profile||strictBoundary(messages[0].text)!=='gap')return null;
  const paired=bundle.knowledge?.find(s=>s.id==='knowledge.intake.questions' && s.text===equalityQuestion.text);
  if(paired?.applicability?.answerSourceId!==messages[1].id || paired.applicability.entries?.length!==1 ||
     paired.applicability.entries[0].questionId!==equalityQuestion.id)return null;
  const selected=equalityQuestion.options.find(o=>o.text===messages[1].text);
  return selected?{reviewEqual:selected.id==='review',original:messages[0].text,answer:messages[1].text}:null;
}
