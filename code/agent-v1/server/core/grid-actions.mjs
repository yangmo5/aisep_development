'use strict';
import {col,fields,input,int,match,read,update,unique,compare,when,requireShape} from './process-kit.mjs';

// Two positions form one operation. The caller supplies the identities and
// coordinates it saw. Both sides must still be active in the same session.
export function gridActions(plan,text,actions,{key,role,entityId,tr}){
  const requested=/互换|交换|对调|调换|换座|换位|\b(?:swaps?|swapping|exchanges?|switch places)\b/iu.test(text);
  const lock=/锁定|锁住|锁座|锁位|\block(?:s|ed|ing)?\b/iu.test(text);
  if(!plan.swap&&!requested&&!lock&&!plan.locking)return;
  requireShape(requested===!!plan.swap&&lock===!!plan.locking&&plan.swap&&plan.rows*plan.columns>1,'Confirm how positions change');
  const conditions=text.replace(/锁(?:定|住)[^，。\n]{0,6}不能(?:互换|调换|交换|换位|换座)/gu,'');
  requireShape(!/只能同|仅(?:限|可)|只允许|审批|批准|审核|同意|随机|批量|自动(?:分配|排座)|跨场|禁止|不(?:用|要|能|可|允许|支持|需要)(?:再)?(?:互换|锁定|交换|调换|换座|换位)|\b(?:only|approval|consent|random|bulk|automatically|no|not|never|without|cannot|don't)\b/iu.test(conditions),'A restricted exchange needs fuller analysis');
  const eq=(a,b)=>compare('eq',a,b),and=(...items)=>({and:items}),not=e=>({not:e});
  const bool=value=>({literal:{type:'bool',value}});
  const number=(id,cn,en)=>col(id,tr(cn,en),'integer');
  const source=[col('id',tr('记录编号','Entry')),number('row','原排','Row'),number('column','原列','Column')];
  const target=[number('toRow','目标排','Destination row'),number('toColumn','目标列','Destination column')];
  const other=col('other',tr('另一条记录','Other entry'));
  const live=(ref,row,column,locked=false)=>when(and({hasKey:ref},unique(key,ref.key)),and(
    not(read(ref,'cancelled')),eq(read(ref,'row'),row),eq(read(ref,'column'),column),
    ...(plan.locking?[eq(read(ref,'locked'),bool(locked))]:[])));
  const action=(op,name,cols,guard,effect)=>actions.push({id:'action.allocation.'+op,name,entityId,allowedRoles:[role],inputFields:fields(op,cols),guard,effects:[effect],
    notices:[{status:'denied',condition:null,message:tr('位置已变更或已锁定，请刷新后重新选择。','The position changed or is locked. Refresh and select again.')} ]});
  if(plan.locking)for(const op of ['lock','unlock']){
    const ref=match(key,{id:input(op,'id')}),on=op==='lock';
    action(op,on?tr('锁定位置','Lock position'):tr('解锁位置','Unlock position'),source,
      live(ref,input(op,'row'),input(op,'column'),!on),update(ref,{locked:bool(on)}));
  }
  for(const op of ['swap','move']){
    const v=id=>input(op,id),a=match(key,{id:v('id')}),b=match(key,{id:v('other')});
    const here=live(a,v('row'),v('column'));
    const dest={row:v('toRow'),column:v('toColumn')};
    const field=id=>({get:{record:{var:'entry'},fieldId:id}});
    if(op==='move'){
      const within=(id,n)=>and(compare('gte',v(id),int(1)),compare('lte',v(id),int(n)));
      const taken={some:{from:{field:key},as:'entry',where:and(not(field('cancelled')),eq(field('group'),read(a,'group')),eq(field('row'),dest.row),eq(field('column'),dest.column))}};
      action(op,tr('移到空位','Move to vacancy'),[...source,...target],when(here,and(within('toRow',plan.rows),within('toColumn',plan.columns),not(taken))),update(a,dest));
    }else{
      const both=and(here,live(b,dest.row,dest.column),not(eq(v('id'),v('other'))));
      const replace=id=>({if:[eq(field('id'),v('id')),dest[id],{if:[eq(field('id'),v('other')),v(id),field(id)]}]});
      const value={update:{record:{var:'entry'},fields:{row:replace('row'),column:replace('column')}}};
      action(op,tr('互换位置','Swap positions'),[...source,other,...target],when(both,eq(read(a,'group'),read(b,'group'))),
        {fieldId:key,expr:{map:{from:{field:key},as:'entry',value}}});
    }
  }
}
