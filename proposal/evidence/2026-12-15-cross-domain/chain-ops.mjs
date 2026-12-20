import assert from 'node:assert/strict';
export const day='2026-10-12',t=str=>day+'T'+str,at=str=>Date.parse(t(str)+':00+08:00')/60000;
export const A='SH-20261012-001',B='SH-20261012-002',C='SH-20261012-003',D='SH-20261012-004',E='SH-20261012-005';
export const data={customer:'李女士',phone:'13800001234',item:'豆豆',type:'犬',address:'江湾路8号',date:day,from:'10:00',until:'11:00',service:'单独火化'};
export const booking={...data,day:'20261012',tail:'1234',start:at('10:00'),end:at('11:00'),extras:'',memo:'',confirmed:false};delete booking.date;delete booking.from;delete booking.until;
export const credential=(id,item='豆豆')=>({order:id,item,tail:'1234',tag:'K-'+id.slice(-1)});
export const proof=(id,label='G-001')=>({customer:'李女士',order:id,tail:'1234',label,grams:800,mode:'pickup',signature:'李女士',recipient:'',tracking:''});
export const due='超过 7 天改为超过 5 天，现有未交接单也适用。',suffix='前台在待交接列表能按主人电话后四位搜索，尾号相同的单都要能看到。';
export function actions(p,save){
 const f=k=>p.getByTestId('sv-'+k),root=f('view'),click=key=>f(key).click(),field=k=>root.locator(`[name="${k}"]`);
 const fill=async values=>{for(const [k,v] of Object.entries(values)){const node=field(k);if(['kind','mode','reference'].includes(k))await node.selectOption(v);else await node.fill(String(v));}};
 const panel=async key=>{if(!(await f(key).evaluate(n=>n.open)))await f(key).locator('summary').click();};
 const choose=async id=>{await click('tab-all');await click('select-'+id);assert.equal(await root.locator('.sv-code').textContent(),id);};
 const book=async(expected,amend={},dup=false)=>{if(await f('new').count())await click('new');await fill({...data,...amend});const s=await save(dup?'confirm':'book');assert.equal(s.rows.at(-1).id,expected);assert.equal(s.rows.at(-1).status,'booked');return s;};
 const verify=async(id,name='豆豆')=>{const cred=credential(id,name);await fill({checkOrder:id,checkItem:cred.item,checkTail:cred.tail,checkTag:cred.tag});return save('check');};
 const slot=async(id,asset,start='11:00',end='15:00')=>fill({storeAsset:asset,storeStart:t(start),storeEnd:t(end),tag:credential(id).tag});
 const work=async(asset,start='15:00',end='16:00')=>fill({planAsset:asset,planStart:t(start),planEnd:t(end)});
 const collect=async id=>{await choose(id);for(const op of ['depart','arrive','collect','deliver'])await save('travel-'+op);};
 const money=async(kind,amount,reason)=>{await panel('ledger');await fill({kind,...(kind==='reverse'?{reference:amount}:{amount}),moneyWhy:reason});return save('money');};
 const assign=async(id,person)=>{await choose(id);await fill({person});return save('assign');};
 const finish=async(label='G-001',position='待交接架 B-2')=>{await fill({label,weight:'0.80',position});return save('finish');};
 return {f,root,click,field,fill,panel,choose,book,verify,slot,work,collect,money,assign,finish};
}
