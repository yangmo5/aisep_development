// Verbatim source spans only. Nothing here can inspect candidate guards,
// sample outcomes, generated summaries or trial records.
import {canonicalHash} from '../../identity.mjs';

const span=({id:sourceId,kind:origin,start=0,text})=>({sourceId,origin,start,end:start+text.length});
export function fact(source,kind,condition,uncertain=false,parts=[]){
  const basis=span(source),quote=source.text;
  const spans=[...new Set(parts.filter(Boolean))].map(span);
  return {id:canonicalHash([basis,quote,kind,condition,spans]).slice(0,24),kind,...basis,quote,
    ...(spans.length?{spans}:{}),decision:'specified',condition,...(uncertain?{uncertain:true}:{})};
}

// Keep conditionals and exceptions together, including their antecedents.
// Offsets always index the original JS string (including supplementary characters).
const sentenceEnd=/[；;。！!？?\n]+|\.(?=\s|$)/gu;
const separator=/[，,]+|并且|而且|且|\band\s+(?=(?:must|shall|cannot|only)\b)/giu;
const hypothetical=/^(?:举例|例如|比如|假设|建议|可以考虑|是否|要不要|可选|e\.g\.|for example|perhaps|should we)|不是规则|仅供参考|待定$/iu;
const scoped=/如果|一旦|若|除非|但是|但(?!是)|不过|除了|针对|仅对|限定于|专享|限于|除此|例外|除外|特批|VIP|当(?!天|日|前|场)[^，,。；]{1,20}时(?!间|长)|会员|\b(?:if|unless|except|exempt|provided that)\b/iu;
const aggregate=/每(?:人|位|天|日|周|月|年|小时|组)|累计|合计|总计|同一(?:用户|人)|每个用户/u;
function split(text,separator,start=0){
  const result=[];let pos=0;
  for(const m of [...text.matchAll(separator),{index:text.length,0:''}]){
    const raw=text.slice(pos,m.index);
    if(raw.trim())result.push({text:raw.trim(),start:start+pos+raw.length-raw.trimStart().length,after:m[0]});
    pos=m.index+m[0].length;
  }
  return result;
}
// Every recognizer gets the same asserted text, never the unfiltered message.
// Spans must still refer to the original source, not to this reading view.
export function sourcePolicy(source){
  const {id,kind,text}=source,parts=[];
  let withdrawn=false;
  for(const sentence of split(text,sentenceEnd)){
    if(/[?？]/u.test(sentence.after))continue;
    // “预约，间隔15分钟清扫，提前离场是否释放待定” still names a
    // topic for a later answer, but does not decide either alternative.
    if(sentence.text.endsWith('待定'))sentence.text=sentence.text.replace(/(^|[，,])([^，,]+)是否[^，,]*待定$/u,(_,sep,topic)=>
      signals(topic)||/\d/u.test(topic)?'':sep+topic);
    if(hypothetical.test(sentence.text)){
      if(kind==='feedback'&&/不是规则|仅供参考/u.test(sentence.text))withdrawn=true;
      continue;
    }
    const conditional=scoped.test(sentence.text),grouped=aggregate.test(sentence.text);
    const keepScope=conditional||grouped&&!signals(sentence.text.split(/[，,]/u)[0]);
    for(const part of keepScope?[sentence]:split(sentence.text,separator,sentence.start)){
      if(hypothetical.test(part.text))break;
      parts.push({id,kind,text:part.text,start:part.start,conditional,grouped});
    }
  }
  // Preserve answer boundaries for rules such as early departure vs. cleaning.
  const view=parts.map((p,i)=>{
    const prev=parts[i-1];
    return (!prev?'':text.slice(prev.start+prev.text.length,p.start).includes('\n')?'\n':'，')+p.text;
  }).join('');
  return {source,text:view,parts,withdrawn};
}

export const assertedSources = messages => messages.filter(s =>
  ['user_stated','user_answer','user_confirmed','feedback'].includes(s?.kind) &&
  s.confirmed !== false && s.role !== 'assistant' && typeof s.text === 'string' && s.text.trim()).map(sourcePolicy);

// A signal keeps the original words in view. It never proves a requirement,
// fails an action, triggers a question or authorizes a change.
const modal=/必须|务必|要求|(?:^|[^无不])需(?!求)|不能|不可|不得|不许|不允许|禁止|严禁|不准|别让|无法|无权|不再|只(?:能|有|限|允许|对)|仅(?:能|限|可|允许|由|对)|(?:才|方)(?:能|可|允许)|例外|除外|特批/iu;
const numeric=/至少|至多|最少|最多|超过|少于|低于|高于|上限|下限|限[制定每为]|不限|恰好|正整数|大于|小于|等于|[<>≤≥]\s*\d|倍数|[奇偶]数|(?:每|同一).{0,10}(?:限|一次|\d+次)|\d+\s*[^\d\s]?(?:以上|以下|起步)|(?:保留|有效期).{0,6}\d+\s*[天日月年]/u;
const dependent=/(?:后|时)(?:自动|立即|由|给|向)|(?:后|前)(?:要|需)|^自动|^(?:在|由).{1,10}(?:后|前)(?:才|方)|(?:都|全部)不算了/u;
const english=/\b(?:must|shall|cannot|can't|may not|never|only|at least|at most|no more than|requires?|required|prohibited|not allowed|limit(?:ed)? to|max(?:imum)?|min(?:imum)?|up to)\b/iu;
const signals=text=>modal.test(text)||numeric.test(text)||dependent.test(text)||english.test(text);
export const quantityGate=/(?:至少|满|不少于)\s*(\d{1,7})\s*([件份箱张页个瓶包台本套人])\s*(?:才|方)(?:可以|允许|可|能)\s*([\p{Script=Han}]{1,15})/gu;
export function sameGate(text,match,condition){
  if(!match||!condition||match.index+match[0].length!==text.length)return false;
  const calendar=condition.days!==undefined,action=match[calendar?2:3];
  return !signals(text.slice(0,match.index))&&!/^(?:由|仅|限|让)|必须|还要|并|才可/u.test(action)&&
    action===condition.action&&Number(match[1])===(condition.days??condition.limit)&&(calendar||match[2]===condition.unit);
}
function accountedFor(text,byKind){
  const day=byKind.get('calendarBoundary');
  if(byKind.has('unitRate')&&/^(?:系统|软件)?自动(?:计算|算)(?:出)?(?:应收)?金额$/u.test(text))return true;
  if(day){
    const early=/^(?:不|没|未)到期的?(?:不允许|不能|不可|不得|别让)(.+)$|^(?:不允许|不能|不可|不得)提前(.+)$/u.exec(text);
    const verb=early?.[1]??early?.[2];
    if(verb&&(verb===day.action||verb==='标'&&day.action.startsWith('标')))return true;
    if(/^(?:不允许|不能|不得)(?:手动|自行)(?:输入|填写)天数$/u.test(text))return true;
    // A vague wait-for-days goal may have been specified by a later answer.
    if(/^[^，。；]{0,30}(?:满|够)天数才(?:能|可)[\p{Script=Han}]{1,4}$/u.test(text)&&!modal.test(text.split('天数')[0]))return true;
  }
  if(byKind.get('unitRate')?.stages&&/^(?:不能|不允许|不得|禁止)跳步$/u.test(text))return true;
  if(byKind.get('timeCharge')?.recorded&&/^(?:必须|需要)记录实际(?:开始|离场|结束|入场|到场|离开)时间(?:和实际(?:结束|离开|离场)时间)?$/u.test(text))return true;
  return byKind.has('releaseWindow')&&/^(?:提前离开|提前离场)?(?:不能|不得|不允许)(?:自动|提前|立即|马上)*释放(?:剩余|原)?(?:预约|时段)?$/u.test(text);
}
export function remainingFacts(parts,recognized,existing){
  const known=new Map(recognized.map(c=>[c.kind,c.condition]));
  return parts.filter(p=>{
    if(p.used)return false;
    if(p.unresolved||p.conditional)return true;
    if(!signals(p.text))return false;
    if(p.grouped)return true;
    if(existing.some(c=>c.decision==='specified'&&c.sourceId===p.id&&c.start===p.start&&c.quote===p.text))return false;
    return !accountedFor(p.text,known);
  }).map(p=>fact(p,'unverifiedClause',{quote:p.text},true));
}
