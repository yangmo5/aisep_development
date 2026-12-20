import {interaction,choices,pathOf} from './interaction-kit.mjs';
import {col,input,compare,match,int,requireShape,label} from './process-kit.mjs';

// Versioned imports are immutable. Exact text identity is scoped to one batch
// and input side. A print run preserves duplicates and keys rows by ordinal.
export function sheetDraft(text,design){
  const {kind}=design,cards=kind==='cards',money=kind==='reconcile';
  requireShape(cards||money||kind==='merge');
  const plan={...design,key:label(design.key),...(money?{left:label(design.left),right:label(design.right),exportDifferences:design.exportDifferences??false}:
    cards?{perPage:design.perPage,value:label(design.value),singlePrint:design.singlePrint??false}:{value:label(design.value),addOnly:design.addOnly??false})};
  const zh=/\p{Script=Han}/u.test(text),message=money?
    (zh?`按${plan.key}原文匹配两张表，保留前导零、双方原值和差额。`:`Match both sheets by exact ${plan.key}, keeping leading zeros, sources and differences.`):
    cards?(zh?`按名单顺序每张 A4 排 ${plan.perPage} 份，重名保留，${plan.key}不能为空。`:`Print ${plan.perPage} per A4 page in input order. Keep duplicate names. ${plan.key} is required.`):
    (zh?`按${plan.key}合并，逐项选择冲突的${plan.value}，采用前不会改动旧表。`:`Merge by ${plan.key}. Resolve conflicts before saving a new version.`);
  const {tr,list,add,test,finish}=interaction(text,plan,message);
  list('rows',tr('导入明细','Imports'),[col('batchId',tr('批次','Batch')),col('side',tr('来源','Source')),col('ordinal',tr('原行序','Row number'),'integer'),
    col('token',plan.key),col('value',money?tr('原金额','Original amount'):plan.value),col('amount',tr('最小金额单位','Minor units'),'integer')]);
  const v=k=>input('line',k),unique=key=>({not:{hasKey:match(pathOf('rows'),{batchId:v('batchId'),side:v('side'),[key]:v(key)})}});
  add('line',tr('导入行','Import row'),'rows',{optional:cards?['value']:[],checks:[choices(v('side'),money?['left','right']:['left']),
    compare('gt',v('ordinal'),int(0)),unique('ordinal'),...(!cards?[unique('token')]:[]),...(!money?[compare('eq',v('amount'),int(0))]:[])]});
  const first={id:'line-1',batchId:'v1',side:'left',ordinal:1,token:'01',value:money?'5.00':'A',amount:money?500:0};
  test('line',first,s=>s.rows.push(first));test('line',{...first,id:'line-2'});
  const other={...first,id:'line-3',ordinal:2,token:cards?'01':'1'};test('line',other,s=>s.rows.push(other));
  return finish(tr('逐行验证后整批保存','Validate all rows before saving the batch'));
}
