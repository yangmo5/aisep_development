import assert from 'node:assert/strict';
import {test} from 'node:test';
import {studioLanguage,withLanguage} from '../ui/studio/language.js';

test('Studio honors explicit English or Chinese, then saved setting, then browser preference',()=>{
  assert.equal(studioLanguage('?lang=en','zh-CN','zh-Hans'),'en');
  assert.equal(studioLanguage('?lang=zh-CN','en','de'),'zh-CN');
  assert.equal(studioLanguage('?lang=fr','zh-CN','en'),'zh-CN');
  assert.equal(studioLanguage('','en','zh-CN'),'en');
  assert.equal(studioLanguage('',null,'zh-Hans'),'zh-CN');
  assert.equal(studioLanguage('',null,'en-US'),'en');
});
test('changing language preserves the selected project, tab, review scope, route and anchor',()=>{
  const original='http://127.0.0.1:4330/?project=p1&tab=app&review=scope&lang=en#detail';
  const next=withLanguage(original,'zh-CN');
  assert.equal(next,original.replace('lang=en','lang=zh-CN'));
  assert.equal(withLanguage(next,'en'),original);
  assert.throws(()=>withLanguage(next,'fr'));
});
