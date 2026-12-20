// The verified question establishes where the answer came from. It does not
// decide whether the completed task needs dated records or an estimator.
const duration=/(?:已用|使用|间隔|经过|累计)?天数|elapsed days|days (?:used|elapsed|in use)/iu;
const entered=/(?:手动(?:填写|输入|录入)?|自己填|手填|人工录入|自行填|\bmanually\b|\bby hand\b)/iu;
const estimate=/(?:估重|估值|估算(?:值|量|结果)?|预估(?:值|量)?|估计(?:量|结果)?|estimate(?:d)?(?: value| weight)?)/iu;
const calculation=/(?:自动(?:试算|计算|算出|换算)|[\p{L}\d)]\s*(?:乘以?|除以|×|÷|\*)\s*[\p{L}\d(]|\b(?:times|multiplied by|divided by|automatically calculate|calculate automatically)\b)/iu;
// Counting qualifying rows is a query, even when the request spells it as a division.
const countShare=/(?:数|数量)\s*(?:除以|÷|\/)\s*(?:(?:全部|所有|全体|当前筛选|筛选后)(?:已?登记|记录|条目|已?注册|户数|人数|成员|名单|订单|行数)|总(?:记录|条目|行)数)|\b(?:count|number) of .{1,42} divided by (?:all|the total|filtered)\b(?=.{0,24}\b(?:rows|records|entries|members|households)\b)/iu;
const dated=/(?:上次|上回|最近一次|最后一次|距今|距离.{0,8}日期|从.{0,10}日期|since (?:the )?(?:last|previous)|from (?:the )?(?:last|previous)).{0,42}(?:\d+\s*(?:天|日|days?)|已过|距今|过期|elapsed days|days since|today)|(?:满|超过|至少|after|at least|more than)\s*\d+\s*(?:天|days?).{0,30}(?:日期|上次|date|since)/iu;
const editDate=/(?:点|标记|一键).{0,20}(?:今天|当日)|(?:mark|click|set).{0,24}today/iu;
const alternate=/(?:代录|代填|代为登记|代他人|替别人|替他人|on behalf of|for another person)/iu;
const self=/(?:本人|自己|实际操作人)(?:亲自)?(?:登记|记录|填写|录入)|(?:自己|本人)操作.{0,6}(?:登记|记录)|(?:log|record) (?:only )?(?:my|their|one's) own/iu;
export function answerNeeds(text){
 const clauses=text.normalize('NFKC').split(/[，,。；;\n]/u).filter(c=>!/(?:不需要|不要|不必|不用|无需|不允许|不能|不支持|do not|don't|no need|without)/iu.test(c));
 const manualDays=clauses.some(c=>duration.test(c)&&entered.test(c));
 const manualEstimate=clauses.some(c=>estimate.test(c)&&entered.test(c)&&!calculation.test(c)&&!duration.test(c));
 const update=clauses.some(c=>editDate.test(c));
 const elapsed=update||dated.test(clauses.join(' '));
 return {manualDays,manualEstimate,elapsed,update,share:clauses.some(c=>countShare.test(c)),
  calculated:clauses.some(c=>calculation.test(c.replace(countShare,''))),
  proxy:clauses.some(c=>alternate.test(c)),self:clauses.some(c=>self.test(c)&&/每次|每笔|当天|每天|事件|操作|\b(?:event|visit|activity|shift)s?\b/iu.test(c))};
}
export function checkAnswerNeeds(text,tool){
 const needs=answerNeeds(text),sheet=tool.kind==='worksheet';
 const missing=[];
 if(needs.elapsed&&!tool.elapsed)missing.push('elapsed');
 if(needs.update&&!tool.elapsed?.action)missing.push('update-date');
 if(needs.manualDays&&!(sheet?tool.inputs:tool.fields)?.some(f=>duration.test(f.label)))missing.push('entered-duration');
 if(needs.manualEstimate&&!(sheet?tool.inputs:tool.fields)?.some(f=>estimate.test(f.label)))missing.push('entered-estimate');
 if(needs.share&&!tool.share)missing.push('share');
 if(needs.calculated&&!sheet&&!tool.calculation)missing.push('calculation');
 if(needs.proxy&&!tool.log?.performer)missing.push('performer');
 if(needs.self&&(!tool.log||tool.log.performer))missing.push('self-log');
 if(missing.length)throw Object.assign(Error('Required operations are missing from the design.'),{missingOperations:missing});
}
