// Small, fully specified presentation edits can run offline. Require every
// clause to be accounted for before offering a local preview.
const colors={蓝:'blue',蓝色:'blue',青绿:'teal',青绿色:'teal',绿色:'teal',紫色:'violet',紫:'violet',琥珀色:'amber',粉色:'rose',
  blue:'blue',teal:'teal',green:'teal',purple:'violet',violet:'violet',amber:'amber',rose:'rose'};
export function flowDisplayChange(text,plan){
  if(plan?.kind!=='flow'||typeof text!=='string')return;
  const clauses=text.normalize('NFKC').trim().replace(/[.。!！]+$/u,'').toLowerCase().split(/(?:[,，。;；、\n]|并且|然后|\band\b)/iu);
  const changes={};
  for(let s of clauses){
    s=s.trim().replace(/^(?:请|帮我|please\s+|并)/u,'').trim();
    if(!s)return;
    const color=s.replace(/^(?:把)?(?:(?:原型|页面|界面|整体|主色|主题|主题色|颜色)(?:的主色|的颜色)?)?(?:改成|换成|改为|换为|用|设为|使用|调成)|^(?:change (?:the )?(?:theme|color) to |use |switch to )/u,'').trim();
    if(Object.hasOwn(colors,color)&&!changes.accent)changes.accent=colors[color];
    else if(/^(?:(?:给|在)?(?:当前)?(?:对话|会话|消息|列表|看板|记录|页面|原型|界面)(?:里|中|上)?)?(?:新增|添加|增加|加上|加|支持|启用|打开|取消|关闭|移除|去掉|隐藏)(?:一个|个)?(?:按关键词|关键词)?搜索(?:框|功能)?$|^(?:add|enable|remove|disable|hide) (?:a |the )?search(?: box)?(?: for this (?:list|conversation))?$/u.test(s)&&changes.search==null)
      changes.search=!/取消|关闭|移除|去掉|隐藏|remove|disable|hide/iu.test(s);
    else if(plan.layout==='thread'&&/^(?:改成|改为|使用|用|按|switch to |use )?\s*(?:ctrl\s*\+\s*)?(?:enter|回车)\s*(?:键)?(?:发送|发送消息|to send)$/u.test(s)&&!changes.submitKey)
      changes.submitKey=s.includes('ctrl')?'ctrlEnter':'enter';
    else if(plan.layout!=='thread'&&/^(?:(?:按状态|把列表|把看板)?(?:改成|换成|改为|切换到|用|使用)|switch to |use )(?:状态)?(?:看板|列表|board|list)(?:布局|视图|显示)?$/u.test(s)&&!changes.layout)
      changes.layout=/看板|board/u.test(s)?'board':'inbox';
    else return;
  }
  if(!Object.keys(changes).length)return;
  return {kind:'flow',queryId:'query.interaction.rows',changes};
}
