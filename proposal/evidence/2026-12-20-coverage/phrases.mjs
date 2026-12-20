import {outcomeClaims} from '../../../code/agent-v1/server/requirements/space/hci/outcome-claims.mjs';
import {load,save} from './common.mjs';
const text=load('../2026-12-19-orchestrated/rerun-unified-print').text;
const key=process.argv[2];const results=[];
for(const [other,edit] of [['每单最多5页。','上限改为8页。'],['每单最多5页。','VIP不限页数。'],['每单最多5页。','超5页每页1元。'],['每单最多5页。','最低改到6页。'],['每单最多5页。','改成最多8页。'],['每单最多5页。','现在改成不限页数。'],['每单最多5页。','取消限制。'],['每单最多5页。','每单最多8页，只有老订单继续按5页。'],['每单最多5页。','之前的都不算了。'],['同一笔订单不能重复取走。','现在可以重复取走。'],['每单至少4页，不能超过5页。'],['每单限定4-5页。'],['每单至少4页最多5页。'],['每单4至5页。'],['每单最多5页但必须先付款。'],['每单最多 5 页并要求店长复核。'],['每人每天，最多5页。'],['每单不能超过5页。'],['同时每单最多5页。'],['每单最多5页，最少4页。'],['每单最多5页，超过5页需要主管审核。'],['仅VIP每单最多5页。'],['每单最多5页或最多8页。'],['只允许店员取走，游客不能取走。'],['店长审核后方可取走。'],['当天取走的单子不再修改。'],['取走后给客户发短信。'],['取走后自动发送收据。'],['保留历史记录30天。'],['只对本人的订单生效。'],['打折后每页1元。'],['每单最多5页；当月累计不得超过20页。'],['每单不得超过 3.5 页。'],['每笔订单限5页。'],['如果客户是会员，每单最多8页。'],['每单上限为5页。'],['建议每单最多5页。'],['每单最多5页吗？'],['每单不超过5页，不能提前取走。']]){
 const sources=[{id:'s1',kind:'user_stated',text:text+other}];if(edit)sources.push({id:'s2',kind:'feedback',text:edit});
 const c=outcomeClaims(sources);const row=[other+(edit?'> '+edit:''), ...c.map(x=> x.kind==='unverifiedClause'?'?'+x.quote:`${x.kind}${x.uncertain?'?':''} ${x.condition.samples} ${x.condition.rate??''}`)];results.push(row);console.log(row.join(' | '))
}
save(key,results)
