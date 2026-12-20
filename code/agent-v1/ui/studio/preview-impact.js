// A declaration describes what was edited. A comparison describes ONE real
// input the user just tried. Neither substitutes for independent checks.
export function comparisonText(pair,tr){
  if(!pair)return '';
  const {original,preview,value}=pair;
  if(original==='allowed'&&preview==='allowed'&&value){
    const amount=`${value.original} → ${value.preview}`;
    return tr(`同一笔 · ${value.label}：${amount}`,`Same entry · ${value.label}: ${amount}`);
  }
  if(original==='denied'&&preview==='allowed')return tr('这一步原来不能办，现在可以。','Previously blocked, now allowed.');
  if(original==='allowed'&&preview==='denied')return tr('这一步原来可以办，现在被拦下了。','Previously allowed, now blocked.');
  if(original==='denied'&&preview==='denied')return tr('这一步原版和副本都拦下了。','Blocked in both versions.');
  return '';
}

function describeEdit(edit,tr){
  const name=edit.name;
  if(edit.access&&edit.alsoChanged)return tr(`「${name}」的权限和规则都有变化。`,`Both access and rules changed for “${name}”.`);
  if(edit.access)return tr(`「${name}」的权限有变化。`,`Access to “${name}” changed.`);
  if(edit.kind==='condition'){
    if(edit.change==='removed')return tr(`副本里去掉了「${name}」这条检查。`,`Removed this check in the preview: “${name}”.`);
    return tr(`副本里的规则：${name}。`,`Preview rule: ${name}.`);
  }
  if(edit.change==='added')return tr(`副本里新增了「${name}」。`,`Added “${name}” to the preview.`);
  if(edit.change==='removed')return tr(`副本里移除了「${name}」。`,`Removed “${name}” from the preview.`);
  return tr(`我在副本里改了「${name}」。`,`I changed “${name}” in the preview.`);
}

export function previewChangeText({impact,checks},tr){
  const edits=impact?.edits??[];
  const main=edits.find(e=>e.access)??edits.find(e=>e.change==='removed')??edits[0];
  const failed=checks.businessStatus==='failed';
  const intro=main?describeEdit(main,tr):tr('副本已打开，原版没变。','The preview is open. The original is unchanged.');
  const lines=edits.filter(e=>e!==main).map(edit=>describeEdit(edit,tr));
  if(failed)lines.unshift(intro);
  if(checks.businessStatus==='unmeasured')lines.push(tr('还有要求暂未核实。','Some requirements are still unchecked.'));
  return {message:failed?tr('副本里有操作和你的要求不符，原版没变。','A preview result differs from your request. The original is unchanged.'):intro,lines};
}
