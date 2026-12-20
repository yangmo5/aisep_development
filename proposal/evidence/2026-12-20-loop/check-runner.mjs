import {testTrial} from './test-trial.mjs';
await testTrial(async({act,as,rows,get,seen,restore})=>{
 await as(1);await act('create',{id:'aa',name:'测试',content:'例',room:'A'});seen('aa');await as(2);seen();await as(1);await act('submit',{filingId:'aa'});await as(2);seen('aa');await restore();
});
