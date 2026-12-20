// A bearer code is a business lookup on a single record. It is never a
// replacement for sign-in or the permission to use the receiving action.
const label=value=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=48&&!/[\n\r\0]/u.test(value);
const keys=['kind','roles','fields','code','item','issue','redeem','pending','done'];
export function validHandoff(plan){
  return plan?.kind==='handoff'&&Object.keys(plan).every(k=>keys.includes(k))&&
    Array.isArray(plan.roles)&&plan.roles.length===2&&plan.roles.every(label)&&plan.roles[0]!==plan.roles[1]&&
    Array.isArray(plan.fields)&&plan.fields.length>=1&&plan.fields.length<=8&&plan.fields.every(label)&&
    new Set([...plan.fields,plan.code]).size===plan.fields.length+1&&
    keys.slice(3).every(key=>label(plan[key]))&&plan.pending!==plan.done&&plan.issue!==plan.redeem;
}
