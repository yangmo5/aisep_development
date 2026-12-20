import {measureUsage} from '../shared/meter-usage.js';
import {businessDay} from '../shared/orders.js';
import {deskControls} from './desk-controls.js';
function units(value,digits){
  const [a,b='']=value.split('.');if(!/^\d+(?:\.\d+)?$/.test(value)||b.length>digits)return NaN;
  const n=Number(a+b.padEnd(digits,'0'));return Number.isSafeInteger(n)&&n<=1e12?n:NaN;
}
const displayDate=day=>new Date(day*86400000).toISOString().slice(0,10);
export function createMeterView(options){
  const {tr,el,act,mark,box,head,note,start,today,whole,reset}=deskControls(options,'meter');
  function render(data,busy,error){
    const {title,root,plan:p,saved,change,keepView,tabs,form,write,warn,feedback,fact}=start(data,busy,error);
    const {rows}=data.surface,current=rows.find(row=>row.id===saved.id)??rows.at(-1),fresh=!current||saved.adding;
    const money=n=>(n/100).toFixed(2)+' '+p.currency,measure=n=>n+' '+p.unit;
    const bar=box('bar',el('h2','sv-title',title));root.append(bar);feedback();
    if(fresh){
      const {field,val,clear}=form('new');
      const save=()=>{
        const name=val('name'),base=whole(val('base')),interval=whole(val('interval',p.interval));
        if(!name||!(base>=0&&base<=1e9&&interval>0&&interval<=1e9))return warn(tr('请填写名称、非负整数起点和正整数间隔。','Enter a name, a non-negative whole baseline and a positive whole interval.'));
        const id=crypto.randomUUID();write('asset',{id,name,base,interval},tr('已创建，可以登记第一笔。','Created. Record your first reading.'),()=>{clear();keepView({id,adding:false,service:false});});
      };
      root.append(box('section',head(tr('新增','New ')+p.asset),box('form',field('name',tr('名称','Name')),field('base',p.maintenance+tr('基准',' baseline')+' · '+p.unit,'whole'),field('interval',p.maintenance+tr('间隔',' interval')+' · '+p.unit,'whole',p.interval)),box('actions',current?act('back',tr('返回','Back'),()=>change({adding:false})):null,act('create',tr('保存','Save'),save,true))));
      return root;
    }
    const select=mark(el('select','sv-input'),'choose');select.setAttribute('aria-label',p.asset);select.style.width='auto';
    for(const row of rows)select.add(new Option(row.name,row.id));select.value=current.id;select.onchange=()=>change({id:select.value});
    bar.append(select,act('new',tr('新增','New ')+p.asset,()=>change({adding:true})));
    const {entries,work,amount,distance,base,remaining,latest}=measureUsage(data.surface,current),service=saved.service===true;
    const due=remaining===null?'—':remaining<0?tr('逾期 ','Overdue ')+measure(-remaining):measure(remaining);
    const summary=mark(box('facts',fact(tr('最新读数','Latest'),latest===undefined?'—':measure(latest)),fact(tr('距下次','Until next ')+p.maintenance,due)),'summary');
    if(p.totals)summary.append(fact(tr('累计','Total ')+p.event,money(amount)),fact(tr('累计增量','Since first reading'),measure(distance)));
    root.append(box('section',summary,note(`${p.maintenance} · ${base} + ${current.interval} = ${measure(base+current.interval)}`)),
      tabs([['usage',p.event,!service,()=>change({service:false})],['service',p.maintenance,service,()=>change({service:true})]]));
    const {field,val,clear}=form(current.id+':'+service),date=today();
    const fields=box('form',field('day',tr('日期','Date'),'date',date),field('reading',tr('当前读数','Reading')+' · '+p.unit,'whole'),
      service?field('name',tr('项目','Service')):field('volume',tr('用量','Quantity')+' · '+p.quantity),field('amount',tr('实付','Payment')+' · '+p.currency));
    const submit=()=>{
      const reading=whole(val('reading')),amount=units(val('amount'),2),volume=units(val('volume'),3),name=val('name'),issues=[];
      if(!businessDay(val('day',date)))issues.push(tr('请选择有效日期','Enter a valid date'));
      if(!(reading>=0&&reading<=1e9))issues.push(tr('读数需要非负整数','Use a non-negative whole reading'));
      else if(service&&!(reading>=base&&reading<=latest))issues.push(tr('保养读数必须在周期起点和最新读数之间','Service reading must fall between the baseline and latest reading'));
      else if(!service&&reading<=latest)issues.push(tr(`读数必须大于上一笔 ${latest}`,`Reading must exceed ${latest}`));
      if(service&&!name)issues.push(tr('请填写项目','Name the service'));
      if(!service&&!(volume>0))issues.push(tr('用量须大于 0，最多三位小数','Use a positive quantity with up to three decimal places'));
      if(!(service?amount>=0:amount>0))issues.push(tr(service?'费用不能小于 0，最多两位小数':'实付须大于 0，最多两位小数',service?'Enter a non-negative cost':'Enter a positive payment with up to two decimal places'));
      if(issues.length)return warn(issues.join(' · '));
      write(service?'service':'log',{id:crypto.randomUUID(),asset:current.id,day:Date.parse(val('day',date)+'T00:00:00Z')/86400000,reading,amount,...(service?{name}:{volume})},tr('已保存，汇总已更新。','Saved. Totals updated.'),clear);
    };
    const button=act('save',tr('登记','Add ')+(service?p.maintenance:p.event),submit,true);
    root.append(box('section',fields,box('actions',note(service?tr('保存后以这次读数为新基准。','This becomes the new baseline.'):tr('首笔为基线。之后每笔用实付除以相邻读数差。','First entry is the baseline. Divide later payments by usage.')),button)));
    const history=service?work:entries;
    if(history.length){const list=mark(box('section',head(tr('已保存','Saved')+' · '+history.length)),'history');
      for(const [i,r]of [...history.entries()].reverse()){
        const row=mark(box('bar',box('stack',el('strong','',measure(r.reading)),note(displayDate(r.day))),
          box('stack',el('strong','',money(r.amount)),note(service?r.name:r.volume/1000+' '+p.quantity))),'line'+i);
        if(!service){row.append(box('stack',el('strong','',r.rate?r.rate+' '+p.currency+'/'+p.unit:tr('起始基线','Baseline')),note(r.distance?tr('分段 ','Interval ')+measure(r.distance):'—')));
          if(p.remove)row.append(act('remove'+i,tr('删除','Delete'),()=>{
            if(i===entries.length-1&&work.length&&!(entries[i-1]?.reading>=base))return warn(tr('请先保留能覆盖已登记保养的读数。','Keep a reading covering the latest service.'));
            if(confirm(tr(`删除 ${measure(r.reading)} 这笔记录并重算后续分段？`,`Delete the ${measure(r.reading)} entry and recalculate?`)))write('remove',{id:r.id},tr('已删除并重新计算。','Deleted and recalculated.'));
          }));
        }list.append(row);
      }root.append(list);
    }
    return root;
  }
  return {render,reset};
}
