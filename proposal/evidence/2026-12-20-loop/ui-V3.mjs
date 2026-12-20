import {tasks} from './drive-linked.mjs';import assert from 'node:assert/strict';
await tasks({V3:async({act,button,proto,page,row,rows,send,start,add,shot,trial,step,fill})=>{
 const role=label=>act(()=>proto.getByRole('combobox',{name:'试用身份'}).selectOption({label}),label);
 await start('发战书',{arena:'青松台',minutes:25});await send('too short','denied');await shot('rejected');await fill({minutes:30});await send('post');await add('发战书',{arena:'青松台',minutes:45});
 const visible=async(label,n)=>{await row('45').waitFor();await page.waitForFunction(c=>document.querySelectorAll('button.lr-row').length===c,n);const v=await shot(label);assert.equal(await rows.count(),n);assert.equal(await row('30').count(),n-1);if(v.includes('trial.actor.'))(step.rawActors??=[]).push(label)};
 const open=async label=>{const r=row('30');const quick=r.locator('..').locator('.lr-shortcut').filter({hasText:label});if(await quick.count())await quick.click();else{await r.click();await button(label).click()}};
 await visible('first',2);await role('棋手 乙');await visible('second',2);await open('应战并封盘');await send('accept');if(await button('← 返回列表').count())await button('← 返回列表').click();await visible('closed-b',1);
 await role('棋手 甲');await visible('closed-a',1);await role('裁判');await visible('judge',2);await open('确认开赛');await send('start');if(await button('← 返回列表').count())await button('← 返回列表').click();await visible('open-judge',2);await role('棋手 甲');await visible('open-a',2);await role('棋手 乙');await visible('open-b',2);
}});
