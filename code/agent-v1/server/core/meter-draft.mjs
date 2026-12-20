import {validMeter} from '../requirements/space/measured-tools.mjs';
import {interaction,at,pathOf,between} from './interaction-kit.mjs';
import {col,input,compare,read,when,update,int,requireShape} from './process-kit.mjs';
const eq=(a,b)=>compare('eq',a,b),not=x=>({not:x}),n=(k,v)=>col(k,v,'integer');
const entry=k=>({get:{record:{var:'sample'},fieldId:k}});
const any=(asset,...checks)=>({some:{from:{field:pathOf('logs')},as:'sample',where:{and:[eq(entry('asset'),asset),...checks]}}});
export function meterDraft(text,{title,...plan}){
 requireShape(validMeter(plan));
 const {id,tr,list,command,add,test,finish}=interaction(text,{title,...plan},/\p{Script=Han}/u.test(text)?
   `每个${plan.asset}独立计数。第一笔${plan.event}为基线，此后用当次实付除以相邻读数差，保留 ${plan.digits} 位。${plan.maintenance}更新周期起点。`:
   `Track each ${plan.asset} separately. Divide current cost by the difference from the previous reading after the first baseline. ${plan.maintenance} resets the service interval.`);
 const base=n('base',tr('周期起点','Service baseline')),interval=n('interval',tr('间隔','Interval')),name=col('name',tr('名称','Name'));
 const link=col('asset',plan.asset),day=n('day',tr('日期','Date')),reading=n('reading',tr('读数','Reading')),amount=n('amount',tr('金额（分）','Cost in cents'));
 list('rows',plan.asset,[name,base,interval]);list('logs',plan.event,[link,day,reading,n('volume',tr('用量（千分单位）','Quantity (thousandths)')),amount]);
 list('services',plan.maintenance,[link,day,reading,name,amount]);
 add('asset',tr('新增','Add ')+plan.asset,'rows',{checks:[between(input('asset','base'),0,1e9),between(input('asset','interval'),1,1e9)]});
 const v=k=>input('log',k),a=v('asset'),actual=v('reading'),meter=at('rows',a);
 const date=op=>between(input(op,'day'),-719162,2932896);
 add('log',tr('登记','Record ')+plan.event,'logs',{checks:[date('log'),between(actual,0,1e9),between(v('volume'),1,1e12),between(v('amount'),1,1e12),
  {hasKey:meter},not(any(a,compare('gte',entry('reading'),actual)))]});
 const s=k=>input('service',k),target=at('rows',s('asset'));
 add('service',tr('登记','Record ')+plan.maintenance,'services',{checks:[date('service'),between(s('amount'),0,1e12),
   when({hasKey:target},compare('gte',s('reading'),read(target,'base'))),
   not({some:{from:{field:pathOf('services')},as:'sample',where:{and:[eq(entry('asset'),s('asset')),compare('gt',entry('reading'),s('reading'))]}}}),
   any(s('asset'),compare('gte',entry('reading'),s('reading')))]});
 if(plan.remove){
   const key=input('remove','id'),ref=at('logs',key),which=read(ref,'asset');
   const field=k=>({get:{record:{var:'done'},fieldId:k}});
   const orphan={some:{from:{field:pathOf('services')},as:'done',where:{and:[eq(field('asset'),which),
    not(any(which,not(eq(entry('id'),key)),compare('gte',entry('reading'),field('reading'))))]}}};
   command('remove',tr('删除记录','Remove reading'),[id],[when({hasKey:ref},not(orphan))],
    [{fieldId:pathOf('logs'),expr:{filter:{from:{field:pathOf('logs')},as:'sample',where:not(eq(entry('id'),key))}}}]);
 }
 const sample={id:'A',name:'A',base:0,interval:plan.interval};test('asset',sample,s=>s.rows.push(sample));
 const line={id:'1',asset:'A',day:20000,reading:123,amount:400,volume:2500};test('log',line,s=>s.logs.push(line));test('log',{...line,id:'2'});
 const next={...line,id:'2',reading:456};test('log',next,s=>s.logs.push(next));
 const service={id:'1',asset:'A',name:'A',day:20000,reading:450,amount:1200};test('service',service,s=>s.services.push(service));
 if(plan.remove){test('remove',{id:'2'});test('remove',{id:'1'},s=>s.logs.shift());}
 return finish(tr('独立读数、递增校验和周期更新','Independent readings and service intervals'));
}
