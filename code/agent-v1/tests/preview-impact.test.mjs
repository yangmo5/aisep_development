import test from 'node:test';
import assert from 'node:assert/strict';
import {previewChangeText,comparisonText} from '../ui/studio/preview-impact.js';
import {ruleEdits} from '../server/core/composable-change.mjs';
const zh=(a,b)=>a,en=(a,b)=>b;
const facts=(edits,status='unmeasured')=>({impact:{edits},checks:{businessStatus:status},rule:{nextRules:{summary:'not proof'}}});

test('compiled differences name a removed check without reporting model prose as a measured result',()=>{
 const max={id:'cap',text:'每人每周最多两次',condition:{op:'x'}};
 const drop={id:'gap',text:'不得连晚',condition:{op:'y'}};
 const job={id:'fill',name:'登记',allowedRoles:['admin'],effects:[]};
 const base={actions:[job],queries:[],entities:[],constraints:[drop,max]};
 const next={...base,actions:[{...job,sourceRefs:['different']}],constraints:[max]};
 const edits=ruleEdits(base,next);
 assert.deepEqual(edits,[{kind:'condition',change:'removed',name:'不得连晚'}]);
 const msg=previewChangeText(facts(edits),zh);
 assert.match(msg.message,/去掉.*不得连晚/);assert.doesNotMatch(msg.message,/已核对|not proof|每人每周/);
 assert.match(previewChangeText(facts(edits),en).message,/removed/i);
 const missed=ruleEdits(base,{...next,actions:[{...job,allowedRoles:['user']} ]});
 assert.match(previewChangeText(facts(missed),zh).message,/身份|权限/);
 assert.match(previewChangeText(facts(missed,'failed'),zh).message,/不符/);
});

test('preview observations identify the two sides in either language, never imply approval',()=>{
 const say=(original,preview,value,locale=zh)=>comparisonText({original,preview,value},locale);
 assert.match(say('allowed','allowed',{label:'费用（元）',original:40,preview:50}),/费用（元）.*40.*→.*50/);
 assert.match(say('denied','allowed'),/原来.*不能.*现在.*可以/);
 assert.match(say('denied','denied'),/都.*拦/);
 assert.match(say('allowed','denied',null,en),/allowed.*blocked/i);
 assert.equal(comparisonText(null,zh),'');
});

test('permission order is immaterial; report a simultaneous edit of logic and access as both',()=>{
 const item={id:'x',name:'出货',allowedRoles:['A','B'],effects:[{unit:2}]};
 const make=over=>({actions:[{...item,...over}],constraints:[],queries:[]});
 assert.deepEqual(ruleEdits(make(),make({allowedRoles:['B','A']})),[]);
 const both=ruleEdits(make(),make({allowedRoles:['A'],effects:[{unit:4}]}));
 assert.match(previewChangeText(facts(both),zh).message,/权限.*规则|规则.*权限/);
});
