import {interaction,at,pathOf,between} from './interaction-kit.mjs';
import {int,str,input,col,compare,match,requireShape,label,read,when,update} from './process-kit.mjs';
const num=(id,name)=>col(id,name,'integer');
const noMatch=(op,keys)=>({not:{hasKey:match(pathOf('rows'),Object.fromEntries(keys.map(k=>[k,input(op,k)])))}});
const positive=(op,key)=>compare('gt',input(op,key),int(0));
export function ledgerDraft(text,design){
  const zh=/\p{Script=Han}/u.test(text),{kind,title}=design;
  if(kind==='sequence'){
    const plan={kind,title,item:label(design.item),group:label(design.group),copyList:design.copyList??false};
    requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)));
    const {tr,list,add,test,finish}=interaction(text,plan,zh?`按${plan.group}编排${plan.item}，重名条目分别保留备注。上下移动只影响当前清单。`:`Order ${plan.item} per ${plan.group}. Each occurrence retains its own notes and identity.`);
    list('rows',tr('清单版本','List versions'),[col('series',plan.group),col('batchId',tr('快照','Snapshot')),num('sequence',tr('版本','Revision')),col('ref',tr('条目标识','Occurrence')),num('ordinal',tr('序号','Position')),col('label',plan.item),col('note',tr('备注','Note'))]);
    add('entry',tr('保存顺序','Save order'),'rows',{checks:[positive('entry','sequence'),positive('entry','ordinal'),noMatch('entry',['batchId','ref']),noMatch('entry',['batchId','ordinal']),noMatch('entry',['series','sequence','ordinal'])],optional:['note']});
    const row={id:'a',series:'A',batchId:'1',sequence:1,ref:'e1',ordinal:1,label:'A',note:''};
    test('entry',row,s=>s.rows.push(row));test('entry',{...row,id:'b',ordinal:2});
    const another={...row,id:'c',ordinal:2,ref:'e2'};test('entry',another,s=>s.rows.push(another));
    return finish(tr('重名条目保持独立','Repeated titles are independent'));
  }
  if(kind==='standings'){
    const {points}=design;requireShape(Array.isArray(points)&&points.length===3&&points.every(x=>Number.isInteger(x)&&x>=0&&x<=100));
    const plan={kind,title,points,corrections:design.corrections??false};requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)));
    const {tr,list,add,command,id,test,finish}=interaction(text,plan,zh?`胜、平、负分别积 ${points.join('、')} 分，同分按净胜分排序。`:`Win, draw and loss give ${points.join(', ')} points. Score difference breaks ties.`);
    const scores=[num('left',tr('主队得分','Home score')),num('right',tr('客队得分','Away score'))];
    list('rows',tr('比赛','Games'),[col('home',tr('主队','Home')),col('away',tr('客队','Away')),...scores]);
    const valid=op=>scores.map(f=>compare('gte',input(op,f.id),int(0)));
    add('game',tr('记录比分','Add result'),'rows',{checks:[...valid('game'),{not:{compare:['eq',input('game','home'),input('game','away')]}}]});
    const game={id:'g',home:'A',away:'B',left:1,right:0};
    test('game',game,s=>s.rows.push(game));test('game',{...game,id:'g2',away:'A'});
    if(plan.corrections){
      const ref=at('rows',input('correct','id'));
      command('correct',tr('更正比分','Correct score'),[id,...scores],[{hasKey:ref},...valid('correct')],
        [update(ref,{left:input('correct','left'),right:input('correct','right')})]);
      test('correct',{id:'g',left:2,right:0},s=>s.rows[0].left=2);test('correct',{id:'g',left:-1,right:0});
    }
    return finish(tr('记录两支不同队伍的比赛','Keep results for distinct opponents'));
  }
  requireShape(kind==='elapsed');const plan={kind,title,breaks:design.breaks??false};requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)));
  const {tr,list,add,test,finish}=interaction(text,plan,zh?'按本地自然日拆分时间，跨过零点分别计入当天。结束必须晚于开始。':'Split local time at midnight. The end must follow the start.');
  list('rows',tr('起止记录','Intervals'),[col('parent',tr('所属时段','Parent interval')),num('start',tr('开始分钟','Start minute')),num('end',tr('结束分钟','End minute'))]);
  const duration=op=>[compare('lt',input(op,'start'),input(op,'end')),...['start','end'].map(k=>between(input(op,k),-1035593280,4223371679))];
  add('period',tr('登记时段','Log interval'),'rows',{defaults:{parent:str('')},checks:duration('period')});
  const example={id:'a',start:1400,end:1500};test('period',example,s=>s.rows.push({...example,parent:''}));test('period',{...example,id:'b',end:1390});
  if(plan.breaks){
    const value=k=>input('pause',k),p=at('rows',value('parent')),existing=fieldId=>({get:{record:{var:'period'},fieldId}});
    const active=[compare('eq',existing('parent'),value('parent')),compare('lt',existing('start'),value('end')),compare('lt',value('start'),existing('end'))];
    add('pause',tr('添加休息','Add break'),'rows',{checks:[...duration('pause'),when({hasKey:p},{and:[compare('eq',read(p,'parent'),str('')),compare('gte',value('start'),read(p,'start')),compare('lte',value('end'),read(p,'end'))]}),
      {not:{some:{from:{field:pathOf('rows')},as:'period',where:{and:active}}}}]});
    const rest={id:'c',start:1410,end:1440,parent:'a'};test('pause',rest,s=>s.rows.push(rest));test('pause',{...rest,id:'d'});
  }
  return finish(tr('记录有效区间并保留原始时段','Save valid intervals without losing original times'));
}
