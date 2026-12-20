import {audit} from './audit.mjs';
import {has} from './base.mjs';
for (const count of [4,5]) {
 const tag='gate-'+count;if(has('checks/U2mA/'+tag+'.json'))continue;
 await audit('U2mA',async({fill,click,snap,reload,get,log,trial})=>{
 const entry=async (level,attempts,successes)=>{if(!await get('reg-save').isVisible())await click('reg-new');await fill({level,attempts,successes,accidentalExposures:0});await click('reg-save')};
 await entry('1 室内无干扰',count,count);await snap('first');log.startHash=(await trial()).worldHash;
 await click('reg-move');await snap('decided');log.promotedHash=(await trial()).worldHash;
 if(count===5){await entry('2 门口有人经过',5,3);await snap('second');await entry('3 楼下有车声',1,1);await snap('third')}
 await reload();await snap('reopen');},tag);
}
