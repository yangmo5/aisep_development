import test from 'node:test';
import assert from 'node:assert/strict';
import {boardDraft} from './business-board-fixture.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {readReleaseReview} from '../server/requirements/space/hci/release-workbench.mjs';
import {readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import * as release from '../ui/space/requirements-release.js';
for(const locale of ['zh-CN','en'])test('the release reads actual row permissions and inherited visibility in '+locale,async t=>{
 const dir=createTempDir('row-scope-');t.after(()=>removeTempDir(dir));await boardDraft(dir,{version:2});
 const state=readReleaseReview(dir),{queryModule}=buildCandidates(readSpaceRecord(dir).space).candidates.find(c=>c.valid);
 const [top,child]=queryModule.queries.map(q=>release.describeRowScope(q,state,locale));
 for(const scope of [top,child]){
   assert.doesNotMatch(scope,/\{|\}|flag1|hasRole|true|parentId|actorId|rows0|query\./);
   assert.match(scope,locale==='zh-CN'?/老师/:/Teacher|老师/i);
   assert.match(scope,locale==='zh-CN'?/已通过/:/approved|已通过/i);
   assert.match(scope,locale==='zh-CN'?/本人|自己/:/you|own/i);
 }
 assert.match(child,locale==='zh-CN'?/所选留言/:/selected/i);
 assert.doesNotMatch(top,/所选|selected/i);
});
const bool=value=>({op:'literal',value});
const role=roleId=>({op:'hasRole',roleId});
const state={names:{one:'管理员',two:'负责人',three:'会计'}};
test('nested or in an and group keeps grouping and false is never expanded to all records',()=>{
 const visibility={op:'all',args:[role('one'),{op:'any',args:[role('two'),role('three')]}]};
 const text=release.describeRowScope({visibility,predicate:bool(true)},state,'zh-CN');
 assert.match(text,/管理员.*且.*[（(].*负责人.*或.*会计[）)]/);
 assert.match(release.describeRowScope({visibility:bool(false)},state,'zh-CN'),/不可见|没有.*可见/);
 assert.match(release.describeRowScope({visibility:bool(true)},state,'zh-CN'),/全部记录/);
});
test('an unsupported expression remains explicitly unresolved instead of a partial access statement',()=>{
 const entry={visibility:{op:'any',args:[role('one'),{op:'unsupported'}]},predicate:bool(true)};
 assert.equal(release.describeRowScope(entry,state,'zh-CN'),null);
});
test('boolean data values, always-true alternatives and nested groups keep their actual meaning',()=>{
 const scope=(visibility,predicate)=>release.describeRowScope({visibility,predicate},state,'zh-CN');
 assert.equal(scope({op:'compare',operator:'eq',left:{op:'field',id:'one'},right:bool(true)}),'管理员 = 是');
 assert.equal(scope({op:'any',args:[role('one'),bool(true)]}),'全部记录');
 assert.equal(scope({op:'all',args:[role('one'),bool(false)]}),'没有可见记录');
 assert.match(scope({op:'all',args:[{op:'any',args:[role('one'),role('two')]}]},role('three')),/（.*管理员.*或.*负责人）.*且.*会计/);
 assert.equal(scope({op:'not',arg:bool(true)}),'没有可见记录');
});
