import {interaction,pathOf,at} from './interaction-kit.mjs';
import {requireShape,col,compare,read,when,input,str,match,update,insert} from './process-kit.mjs';
import {validHandoff} from '../requirements/space/keyed-handoff.mjs';
import {previewIdentity} from '../requirements/space/hci/trial-flow.mjs';
const owner='role.owner',receiver='role.receiver';
export const handoffGuide=`Use {"tool":{"kind":"handoff","title":"...","item":"what is issued","code":"user-entered business code label","roles":["issuer","recipient"],"issue":"register verb","redeem":"claim verb","pending":"initial status","done":"final status","fields":["item name or description","location if relevant"]}} for registration with a unique manually entered business code followed by ONE use of the code to collect or redeem. Use exactly two roles in order and one or more ordinary text fields (excluding code). Record codes as text including leading zeros. Issuers can see all entries. Each recipient sees only what they have redeemed, never open codes. Incorrect and already used codes cannot be redeemed. No appointment, account secrets, expiration, payment, extra checks or other stages. A redemption by code is never a public inbox or a processing service. Both actors use separate signed-in roles. Return unsupported for identity checks, anonymous access, codes generated automatically or extra business stages.`;
// A routing hint is insufficient evidence that an ordinary shared list can
// replace a bearer-code action. Preserve the whole request on mismatches.
export function requestsRedemption(text){
  return /取件码|领取码|兑换码|核销码|凭码|输(?:入)?码|\b(?:redemption|pickup|collection|claim) code\b/iu.test(text)&&
    /核销|取件|领取|取走|领走|兑换|\b(?:redeem|collect|claim|pick up)\b/iu.test(text);
}
export function keyedHandoffDraft(text,design){
  const {title,...plan}=design;requireShape(validHandoff(plan));
  const [staff,recipient]=plan.roles;
  requireShape(requestsRedemption(text)&&!/尾号|后四位|本人|身份|实名|验证码|验证收件人|匿名|免登|不用登录|无需登录|游客|归还|作废|撤销|退回|发码器|自动.{0,6}(?:发|生|建).{0,6}码|时效|有效期|过期|截止|付费|付款|收费|缴费|押金|支付|\b(?:identity|verify|last four|anonymous|guest|expires?|expiry|payment|refund|return|automatically)\b/iu.test(text),'Requires additional redemption rules');
  const zh=/\p{Script=Han}/u.test(text);
  const description=zh?`${staff}登记${plan.item}和唯一${plan.code}。${recipient}凭码${plan.redeem}，只能查看本人已办理的记录。错误或已用的码不能再用。`:
    `${staff} registers each ${plan.item} with a unique ${plan.code}. ${recipient} can redeem once and see only their own receipts. Incorrect and used codes are refused.`;
  const {id,tr,roles,list,command,test,finish}=interaction(text,design,description);
  roles[0].name=staff;roles.push({id:receiver,name:recipient});
  const code=col('code',plan.code),fields=plan.fields.map((name,i)=>col('f'+(i+1),name)),params=[id,code,...fields];
  list('rows',plan.item,[code,...fields,col('claimant',recipient)],[owner,receiver]);
  const get=k=>input('issue',k),byCode=code=>match(pathOf('rows'),{code});
  command('issue',plan.issue,params,[...params.map(c=>({nonBlank:get(c.id)})),
    {not:{hasKey:at('rows',get('id'))}},{not:{hasKey:byCode(get('code'))}}],
    [insert(pathOf('rows'),{...Object.fromEntries(params.map(c=>[c.id,get(c.id)])),claimant:str('')})],[owner]);
  const target=byCode(input('redeem','code'));
  command('redeem',plan.redeem,[code],[{nonBlank:input('redeem','code')},when({hasKey:target},compare('eq',read(target,'claimant'),str('')))],
    [update(target,{claimant:{actorId:true}})],[receiver]);
  const sample={id:'first',code:'0008',...Object.fromEntries(fields.map((f,i)=>[f.id,`A${i+1}`]))};
  const actor=previewIdentity(receiver,1);
  test('issue',sample,s=>s.rows.push({...sample,claimant:''}));
  test('issue',{...sample,id:'other'});
  test('redeem',{code:'8'},null,[receiver],actor);
  test('redeem',{code:sample.code},s=>{s.rows[0].claimant=actor},[receiver],actor);
  test('redeem',{code:sample.code},null,[receiver],previewIdentity(receiver,2));
  const built=finish(tr('登记、按码办理、拦截错误及重复使用','Register, redeem once and refuse missing or repeated codes'));
  built.draft.queries[0].audience={actorFields:['claimant'],wholeRoles:[owner]};
  return built;
}
