// Narrow, high-confidence mismatches in otherwise valid declarations. A failed
// match returns to the existing full analysis with the entire original request.
// No industry, business name or expected numeric result is used for routing.
export function preserveOperations(text,plan){
 if(!plan||!['serviceOrders','schedule','roster','path','fulfillment'].includes(plan.kind))return;
 const clauses=String(text).normalize('NFKC').split(/[。；;\n！？]/u);
 const asks=pattern=>clauses.some(line=>{
  const at=line.search(pattern);if(at<0)return false;
  return !/(?:不需要|无需|不做|不涉及|不用|不必|without|no need (?:to|for)|do not (?:need|use)).{0,10}$/iu.test(line.slice(0,at));
 });
 // This should never be interpreted as a user declining to proceed.
 const unsupported=()=>{throw Error('Requested operation requires the complete requirements workflow');};
 if(['serviceOrders','schedule'].includes(plan.kind)){
  if(asks(/只(?:能|可)?(?:查|看|查看|看到|访问).{0,8}(?:本人|自己|分配给)|only.{0,28}(?:read|view|see).{0,16}(?:own|assigned)/iu))unsupported();
  if(asks(/(?:报价|总价|定价).{0,19}(?:乘|每.{0,5}\d|按.{1,9}计算)|(?:向上取整|向下取整|round (?:up|down)).{0,24}(?:用量|损耗|每米|比例|配色|备料)|calculate (?:the )?(?:price|quote).{0,22}(?:width|length|area)/iu))unsupported();
  if(plan.kind==='serviceOrders'&&asks(/预占|预留(?:原料|库存|物料)|领料|扣(?:减)?(?:库存|库)|(?:(?:人员|人手|设备|车辆|安装师).{0,12}(?:重叠|冲突|撞期))|(?:reserve|deduct|consume).{0,15}(?:stock|inventory|supplies)/iu))unsupported();
 }
 if(plan.kind==='fulfillment'&&plan.mode!=='grading'&&asks(/(?:毛重.{0,10}皮重|皮重.{0,10}净重)|(?:gross.{0,24}tare|tare.{0,24}net weight)/iu))unsupported();
 if(plan.kind==='roster'&&plan.mode!=='duty'&&asks(/(?:同一|相同).{0,8}时段.{0,14}(?:认领|接|兼任|不能|不得)|(?:完成说明|转交).{0,18}(?:复核|接受|拒绝)|(?:same time slot|overlapping shifts).{0,16}(?:task|conflict)|submit.{0,16}(?:work|completion).{0,16}(?:review|approve)/iu))unsupported();
 if(plan.kind==='path'){
  if(plan.mode!=='profile'&&asks(/累计爬升|绝对坡度|elevation profile|cumulative ascent/iu))unsupported();
  if(plan.mode!=='route'&&asks(/(?:路线|全程|route|total length).{0,60}(?:上限|超过|超限|limit|threshold)/iu))unsupported();
  const snap=text.match(/(?:吸附(?:到|间距)?|snap(?: to)?)[\s为]*(\d+(?:\.\d+)?)\s*(?:[厘毫]?米|mm|cm|m)|([0-9]+(?:\.\d+)?)\s*(?:[厘毫]?米|mm|cm|m)(?:网格)?吸附/iu);
  const step=/(?:半米(?:网格)?吸附|吸附到半米|half[- ](?:meter|metre|unit) grid)/iu.test(text)?0.5:Number(snap?.[1]??snap?.[2]);
  if(plan.mode!=='profile'&&step>0&&step*(plan.scale??1)!==1)unsupported();
 }
}
