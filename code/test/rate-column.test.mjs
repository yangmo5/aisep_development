import test from 'node:test';import assert from 'node:assert/strict';
import {parseRate,rateValue} from '../agent-v1/ui/shared/rate-column.js';
const base={fields:[{kind:'money',id:'f2',label:'售价'}],effects:[{kind:'download.csv'}]};
test('derived rates preserve meaning, never infer a rounding decision',()=>{
 const rate=parseRate('再加一列会员价，按原价九折，导出也带上。',base);
 assert.equal(rate.label,'会员价');assert.equal(rate.percent,90);assert.ok(rate.exported);assert.equal(rateValue(rate,3650),3285);assert.equal(rateValue(rate,0),0);assert.equal(rateValue(rate,105),null);
 assert.equal(rateValue({...rate,rounding:'nearest'},105),95);assert.equal(rateValue({...rate,rounding:'truncate'},105),94);
 assert.equal(rateValue(parseRate('加一列折后价，按原价八五折',base),100),85);
 assert.equal(rateValue(parseRate('Add a member price column at 75% of the original price',base),100),75);
 for(const text of ['别加会员价，按原价九折','加会员价九折，但必须消费满 200 元','加会员价九折并删除原价','加会员价九折，顺便清空旧记录','加会员价九折，非会员八折'])assert.equal(parseRate(text,base),null);
 assert.equal(parseRate('加一列会员价，按原价九折',{...base,fields:[...base.fields,...base.fields]}),null);
});

test('one existing rate may get an explicit rounding decision, without reinterpreting original terms',()=>{
 const rate=parseRate('再加一列会员价，按原价九折，导出也带上。',base);
 const applied={...base,effects:[...base.effects,{kind:'derive.rate',rate}]};
 assert.deepEqual(parseRate('会员价四舍五入到分。',applied),{...rate,rounding:'nearest'});
 assert.deepEqual(parseRate('会员价舍去不足一分',applied),{...rate,rounding:'truncate'});
 for(const text of ['别把会员价四舍五入到分','原价四舍五入到分','会员价四舍五入到分，改成八折'])assert.equal(parseRate(text,applied),null);
 assert.equal(parseRate('Add a member price at 90% of original price and include it in CSV. Round to nearest cent.',base)?.rounding,'nearest');
});
