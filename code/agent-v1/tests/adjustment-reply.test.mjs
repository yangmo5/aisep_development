import test from 'node:test';
import assert from 'node:assert/strict';
import {adjustmentReply} from '../ui/shared/conversation-content.js';

test('historical replies use the conversion adopted in each edition in either locale',()=>{
  const second={kind:'perUnit',name:'箱',size:'12'},third={kind:'perUnit',name:'盒',size:'6'};
  for(const [locale,phrase] of [['zh-CN',/这一版/],['en',/This version/]]){
    const previous=adjustmentReply(second,locale);
    assert.match(previous,phrase);assert.match(previous,/箱/);assert.match(previous,/12/);
    assert.match(adjustmentReply(third,locale),/盒/);assert.doesNotMatch(adjustmentReply(third,locale),/12/);
    assert.equal(adjustmentReply(second,locale),previous);
    for(const kind of ['group','reverseView','release','union','copyList','compareTargets','singlePrint','sum']){
      assert.match(adjustmentReply({kind,name:'晚场'},locale),phrase);
    }
    assert.equal(adjustmentReply({kind:'other'},locale),undefined);
  }
});
