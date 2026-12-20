import {audit} from './audit.mjs';
await audit('U2mA',async({get,fill,click,snap,reload})=>{
 for(const [level,attempts,successes]of [['1 室内无干扰',4,4],['2 门口有人经过',5,3],['3 楼下有车声',1,1]]){
 if(!await get('reg-save').isVisible())await click('reg-new');await fill({level,attempts,successes,accidentalExposures:0});await click('reg-save');await snap('level'+level[0]);}
 await reload();await snap('reopen')});
