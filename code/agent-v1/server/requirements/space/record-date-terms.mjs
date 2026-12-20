// Calendar language shared by intake and source-only checks. These terms
// describe a decision about one record, not a repeating daily measurement.
const dayLimit=/(?:第|满)\s*(\d{1,5})\s*天(?:当天|之?后)?\s*(?:就|才|即|方)?(?:可以|允许|可|能)\s*([\p{Script=Han}]{1,15})/gu;
export const dayTransitions=text=>[...text.matchAll(dayLimit)];
export function firstDayCounts(text){
  const yes=/(?:当天|当日|首日)\s*(?:算作?|计为?|为|是)?\s*第?\s*(?:1|一)\s*天|(?:当天|当日|首日)(?:计入|算入)/u.test(text);
  const no=/(?:当天|当日|首日)不(?:计|算)|(?:次日|第二天|隔天)(?:开始|起|计|算|为|是)/u.test(text);
  return yes&&no?'ambiguous':yes?true:no?false:null;
}
export const hasRecordDayGate=text=>/日期|首日|次日|当天|当日/u.test(text)&&dayTransitions(text).length>0;
