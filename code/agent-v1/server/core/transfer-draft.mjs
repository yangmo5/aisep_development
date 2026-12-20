import {validTransfer} from '../requirements/space/transfer.mjs';
import {interaction,at,pathOf,choices} from './interaction-kit.mjs';
import {input,col,compare,read,when,insert,int,str,requireShape} from './process-kit.mjs';
const eq=(a,b)=>compare('eq',a,b),not=x=>({not:x}),present=x=>({nonBlank:x}),and=(...args)=>({and:args});
const table=pathOf('rows'),each=as=>({from:{field:table},as}),field=(v,fieldId)=>({get:{record:{var:v},fieldId}});
const role=i=>i===0?'role.owner':'role.r'+(i+1);
// A pair of short labels may share a suffix (e.g. A、B 两个库区).
// Restore only unambiguous labels, before role and journal identities exist.
// A later version must use the names stored on the original declaration.
export function namedSites(text,design){
  if(design?.locations?.length!==2||!Array.isArray(design.locations))return design;
  const matches=[...text.matchAll(/([A-Z甲乙丙丁戊己庚辛壬癸东西南北])\s*(?:、|和|与|及|\/|，|,)?\s*([A-Z甲乙丙丁戊己庚辛壬癸东西南北])\s*(?:两|二|2)\s*(?:个|处|座|家)\s*(库房|库区|仓库|仓点|分馆|门店|网点|车间|站点|地点|库|仓|店)/gu)];
  if(matches.length!==1)return design;
  const [,first,second,suffix]=matches[0];
  if(first===second||! /^(?:[A-Z]{2}|[甲乙丙丁戊己庚辛壬癸]{2}|南北|北南|东西|西东)$/u.test(first+second))return design;
  const locations=[first,second].map((name,i)=>design.locations[i]?.startsWith?.(name)?design.locations[i]:name+suffix);
  return {...design,locations};
}
export function transferDraft(text,{title,...plan}){
  requireShape(validTransfer(plan));
  const {locations,keys,inTransit}=plan;
  const ctx=interaction(text,{title,...plan},/\p{Script=Han}/u.test(text)?
   `按${keys.join('、')}区分库存，各地登记入库和调拨。${inTransit?'调出后由对方收货入账。':'调拨同时扣出和入账。'}保留时间和流水。`:
   `Track inventory by ${keys.join(', ')}. ${inTransit?'Dispatch to another site and receive there.':'Transfers debit and credit both sites at once.'} Keep a dated journal.`);
  const {tr,roles,id,list,command,finish}=ctx;
  roles.splice(0,1,...locations.map((name,i)=>({id:role(i),name})));
  const dims=keys.map((name,i)=>col('k'+(i+1),name)),units=col('units',tr('数量','Quantity'),'integer'),time=col('at',tr('时间','Time'),'integer');
  const target=col('to',tr('入库地点','Destination')),ref=col('ref',tr('关联流水','Shipment'));
  list('rows',tr('库存流水','Inventory journal'),[...dims,units,col('kind',tr('操作','Action')),col('from',tr('调出地点','Origin')),target,ref,time,col('actor',tr('经办人','Recorded by'))],roles.map(r=>r.id));
  const values=fn=>Object.fromEntries(dims.map(f=>[f.id,fn(f.id)]));
  const actor={actorId:true},blank=str('');
  for(const [i,name] of locations.entries()){
    const site=str(name),others=locations.filter(s=>s!==name);
    const def=(action,title,params,body)=>{
      const op=action+(i+1),v=k=>input(op,k),{checks,row}=body(v);
      command(op,title,[id,time,...params],[present(v('id')),not({hasKey:at('rows',v('id'))}),...checks],
       [insert(table,{id:v('id'),at:v('at'),actor,...row})],[role(i)]);
    };
    const full=v=>[...dims.map(f=>present(v(f.id))),compare('gt',v('units'),int(0))];
    def('stock',tr(name+'入库','Stock at '+name),[...dims,units],v=>({checks:full(v),row:{...values(v),units:v('units'),kind:str('stock'),from:blank,to:site,ref:blank}}));
    def('move',tr(name+'调出','Transfer from '+name),[...dims,units,target],v=>{
      // Only stock physically available at this origin can move. Receipt
      // events credit the destination and never debit the origin again.
      const get=k=>field('line',k),same=dims.map(f=>eq(get(f.id),v(f.id)));
      const total=(side,except)=>({sum:{map:{from:{filter:{...each('line'),where:and(...same,eq(get(side),site),not(eq(get('kind'),str(except))))}},as:'part',value:field('part','units')}}});
      const left={sub:[total('to','ship'),total('from','receive')]};
      return {checks:[...full(v),others.length===1?eq(v('to'),str(others[0])):choices(v('to'),others),compare('gte',left,v('units'))],
       row:{...values(v),units:v('units'),kind:str(inTransit?'ship':'move'),from:site,to:v('to'),ref:blank}};
    });
    if(inTransit)def('receive',tr(name+'收货','Receive at '+name),[ref],v=>{
      const original=at('rows',v('ref')),get=k=>read(original,k);
      const received={some:{...each('r'),where:and(eq(field('r','kind'),str('receive')),eq(field('r','ref'),v('ref')))}};
      return {checks:[present(v('ref')),when({hasKey:original},and(eq(get('kind'),str('ship')),eq(get('to'),site),not(eq(actor,get('actor'))),not(received)))],
       row:{...values(get),units:get('units'),kind:str('receive'),from:get('from'),to:site,ref:v('ref')}};
    });
  }
  const result=finish('Inventory'),scenarios=[];let serial=0;
  for(let i=0;i<locations.length;i++){
    const dest=(i+1)%locations.length,steps=[];
    const step=(site,cmd,payload,ok=true)=>{
      const op=cmd+(site+1),n=++serial,id='J'+n;
      steps.push({id:'step.transfer.s'+n,actionId:'action.interaction.'+op,actorRoles:[role(site)],actorId:'actor.site'+(site+1),
       input:Object.fromEntries(Object.entries({id,at:n,...payload}).map(([k,value])=>[op+'.'+k,value])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
      return id;
    };
    const item={...values(k=>'Sample '+k),units:4},move={...item,to:locations[dest]};
    step(i,'stock',item);step(i,'move',{...move,to:locations[i]},false);
    const ref=step(i,'move',move);step(i,'move',move,false);
    if(inTransit){step(i,'receive',{ref},false);step(dest,'receive',{ref});step(dest,'receive',{ref},false);}
    else step(dest,'move',{...item,to:locations[i]});
    scenarios.push({id:'scenario.transfer.s'+(i+1),name:tr(locations[i]+'入库和调拨',locations[i]+' intake and transfer'),steps});
  }
  result.draft.scenarios=scenarios;return result;
}
