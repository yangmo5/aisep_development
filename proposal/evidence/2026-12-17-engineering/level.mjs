import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='first']=process.argv.slice(2),id='p_20261216_77ee60';
await verify({suffix,id,tag,width:1280,empty:mode==='first',async check({step,login,world,shot,out}){
 const p=await login('role.r1'),reg=k=>p.getByTestId('reg-'+k),field=k=>p.locator('#lists [name="'+k+'"]'),rows=()=>world()['field.interaction.rows'];
 const fill=async(n,k)=>{for(const [key,v] of Object.entries({attempts:n,successes:k,accidentalExposures:3}))await field(key).fill(String(v))};
 const post=async(k)=>{const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/')),reg(k).click()]);await p.waitForLoadState('networkidle');return r.status()};
 await fill(4,5);const before=world();await reg('save').click();await reg('notice').waitFor();assert.deepEqual(world(),before);step('成功次数超过总次数被拒绝');
 await fill(4,4);assert.equal(await post('save'),200);await reg('move').waitFor();await shot(p,'four');const prior=world();const result=await post('move');await p.reload();await reg('view').waitFor();out.gate={n:4,k:4,status:result,stage:rows()[0].stage};await shot(p,'after-four');step('4/4 是否允许标记达标',{...out.gate});assert.notEqual(result,200,'Four attempts cannot pass the minimum of five.');assert.deepEqual(world(),prior);
}});
