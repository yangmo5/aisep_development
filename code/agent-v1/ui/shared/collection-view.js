// A display request can only read the current personal list. Other business changes
// continue through the normal requirement workflow, even when they mention a chart.
const visual=/(?:可视化|数据图|图表|统计图|条形图|条状图|棒图|柱(?:状|形)图|折线图|曲线图|趋势图|雷达图|散点图|气泡图|热力图|瀑布图|箱线图|环形图|饼(?:状)?图|直方图|面积图|时间轴|日历视图|矩阵图|象限图|树状图|排行榜|仪表盘|\b(?:charts?|plots?|graphs?|histogram|heat\s?map|timeline|calendar view|dashboard|visuali[sz]ation)\b)/giu;
const negative=/(?:不用|不要|不加|别|不需要|不做|无需|取消|不想|禁止|不显示|不支持|去掉|不提供|不含|\b(?:no|without|do not|don't|not|remove)\b)[^,，。;；.!?！？\n]{0,14}$/iu;
export function visualRequest(text){
 if(typeof text!=='string')return false;
 return [...text.matchAll(visual)].some(m=>!negative.test(text.slice(0,m.index))&&!/^(?:不用|不要|不需要|取消|不做)/u.test(text.slice(m.index+m[0].length)));
}
export function viewChange(text){
 if(!visualRequest(text)||text.length>600)return false;
 if(/权限|管理员|用户|访客|角色|登录|仅限|只有|本人|审批|规则|必填|不能|必须|唯一|提醒|同步|删除|清空|保存|导[入出]|下载|上传|编辑|写入|计算|表单|字段|跳转|详情页?|链接|点击|发送|通知|邮件|收费|付款|审批|[加增添].{0,7}(?:列|项|行|记录)|\b(?:edit|owner|admin|user|guest|permission|role|delete|write|column|field|update|save|open|link|navigate|click|send|email|notify|download|export|import|remind|allow|must|only|require)\w*\b/iu.test(text))return false;
 // A second independent intent belongs to the complete feedback path.
 return !/(?:顺便|并且|同时|另外|此外|还要|还得|以及|\band also\b)/iu.test(text);
}
export function displayColumns(plan){
 return [...plan.fields,...(plan.calculation?[{...plan.calculation,id:'result'}]:[]),
  ...(plan.states.length?[{id:'status',label:'Status',kind:'choice',options:plan.states}]:[])];
}
export function displayRows(columns,rows){
 return rows.map(row=>Object.fromEntries(columns.map(({id,kind,scale})=>[id,
  kind==='money'?row[id]/100:kind==='decimal'?row[id]/10**scale:row[id]])));
}
