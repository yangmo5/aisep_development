import {audit} from './audit.mjs';import {has} from './base.mjs';
if(!has('checks/E3mA/over.json'))await audit('E3mA',async({fill,click,snap,trial,log,reload})=>{
 await fill({partName:'绿萝',quantity:1,price:12});await click('job-stock');await fill({customer:'乙单位',asset:'楼梯口',issue:'绿萝两盆'});await click('job-register');await snap('order');log.before=(await trial()).worldHash;await fill({units:2});await click('job-issue');await snap('attempt');await reload();await snap('reopen');log.after=(await trial()).worldHash;
},'over');
