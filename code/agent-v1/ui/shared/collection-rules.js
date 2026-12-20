// The actual rule is validated and compiled on the server. This only selects
// the edit operation for an already installed, editable personal list.
export function collectionRuleRequest(text,plan){
  if(!plan?.edit)return false;
  return /(?:不(?:能|得|可)超过|不得高于|上限|下限|默认(?:值|先|隐藏|不显示)|开关|正整数|不能大于|小于等于|大于等于|初始值|开始算|增加(?:两个|多个)|(?:新增|还要填|加上|加个|加一).{1,18}(?:和|、|以及)|\b(?:at most|at least|must not exceed|cannot exceed|no more than|no greater than|upper bound|positive integers?|toggle|switch|initial value|default(?:s to)?|add .+ and .+)\b)/iu.test(text);
}
export function describeCollectionRules(change,labels,zh){
  const t=(cn,en)=>zh?cn:en,name=id=>labels[id]??id,notes=[];
  for(const f of change.extra){
    const detail=f.kind==='bool'?t('默认关闭','off by default'):f.kind==='integer'?t('必填整数，旧记录待补','whole number required, blank on older records'):t('选填','optional');
    notes.push(t(`新增「${f.label}」 · ${detail}`,`Add ${f.label} · ${detail}`));
  }
  for(const [id,rule] of Object.entries(change.rules)){
    const details=[];
    if(rule.initial!==undefined)details.push(t(`新增时预填 ${rule.initial}`,`starts at ${rule.initial}`));
    if(rule.min!==undefined)details.push(t(`最小 ${rule.min}`,`minimum ${rule.min}`));
    if(rule.max!==undefined)details.push(t(`最大 ${rule.max}`,`maximum ${rule.max}`));
    if(rule.atMost)details.push(t(`不能超过${name(rule.atMost)}`,`cannot exceed ${name(rule.atMost)}`));
    if(details.length)notes.push(name(id)+' · '+details.join(t('，',', ')));
  }
  if(change.hideWhen)notes.push(t(`默认隐藏已${name(change.hideWhen)}的记录，可切回全部，查看权限不变。`,`Hide rows marked ${name(change.hideWhen)} by default. All rows are still available.`));
  return notes;
}
