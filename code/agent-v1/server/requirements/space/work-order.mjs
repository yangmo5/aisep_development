const label=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=48&&!/[\r\n\0]/u.test(s);
export const validWorkOrder=p=>p.kind==='workOrder'&&Object.keys(p).every(k=>['kind','owner','worker','cashier','part','labor','asset','issue','stages','approval'].includes(k))&&
 [p.owner,p.worker,p.cashier,p.part,p.labor,p.asset,p.issue].every(label)&&Array.isArray(p.stages)&&p.stages.length===4&&p.stages.every(label)&&new Set(p.stages).size===4&&typeof p.approval==='boolean';
export const workRoles=p=>[p.owner,p.worker,p.cashier].map((v,i,arr)=>['role.owner','role.worker','role.cashier'][arr.indexOf(v)]);
