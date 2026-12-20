// Synthetic design probe. One teacher and two different students in an isolated trial.
// Expected observations come from the quoted business rule, independently of the generated scenarios.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {realpathSync} from 'node:fs';
import {compileWorkspace} from '../../../code/agent-v1/server/core/workspace-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir,TMP_ROOT} from '../../../code/agent-v1/tests/helpers.mjs';

const requirement='学生发布留言。老师审核通过前其他同学看不到，通过后其他同学能看到。';
const student='role.r1', teacher='role.r2';
const expected={before:{list:['C'],detail:[]},after:{list:['C','T'],detail:['T']}};
function build(listLimit,detailLimit,separateReviewer){
  const roles=['学生','老师'];
  const {draft}=compileWorkspace(requirement,{title:'班级留言板',summary:requirement,trackAuthor:true,roles,records:[
    {name:'留言',read:roles,add:{label:'发布留言',roles:['学生']},fields:[{label:'内容',kind:'text',required:true}],flags:[{label:'已通过',set:'审核通过',roles:['老师']}]}
  ]});
  // Supply the read contracts ourselves. No model or automatic interpretation is tested here.
  const base=draft.queries[0], approved={fieldId:'flag1',equals:true};
  draft.queries=[{...base,allowedRoles:[student],...(listLimit?{filters:[approved]}:{})},
    {...base,id:'query.work.detail',name:'查看留言',allowedRoles:[student],filters:[{fieldId:'id',inputFieldId:'detail.id'},...(detailLimit?[approved]:[])]},
    {...base,id:'query.work.inbox',name:'老师审核',allowedRoles:[teacher]}];
  // Second series changes only the actor on the built-in review step. Business commands and queries are identical.
  const sample=draft.scenarios.find(s=>s.id==='scenario.work.start').steps;
  const review=sample.find(s=>s.actionId==='action.work.set0flag1');
  assert.equal(sample[0].actorId,review.actorId);
  if(separateReviewer) review.actorId='actor.teacher';
  const {space,diagnostics}=compileDraft(draft);
  assert.ok(space,JSON.stringify(diagnostics));
  return space;
}
function exercise(listLimit,detailLimit,separateReviewer){
  const dir=createTempDir('class-visibility-');
  try{
    createSpaceRecord(dir,build(listLimit,detailLimit,separateReviewer));
    const read=()=>readPrototypeTrial(dir);
    const first=read();
    function step(body){
      const {version,roleId,revision,participant,worldHash}=read();
      const result=updatePrototypeTrial(dir,{},{version,roleId,participant,expectedRevision:revision,requestId:randomUUID(),...body});
      assert.equal(result.roleId,body.roleId??roleId);
      assert.equal(result.participant,body.participant??participant);
      if(body.kind==='role'||body.kind==='query') assert.equal(result.worldHash,worldHash);
      if(body.kind!=='role'){
        assert.equal(result.last?.operationId,body.queryId??body.actionId);
        assert.equal(result.last.status,'allowed',JSON.stringify(result.last));
        if(body.kind==='command') assert.notEqual(result.worldHash,worldHash);
      }
      return result;
    }
    const as=(roleId,participant)=>step({kind:'role',roleId,participant});
    const command=(op,values)=>step({kind:'command',actionId:`action.work.${op}`,input:Object.fromEntries(Object.entries(values).map(([key,value])=>[`${op}.${key}`,value]))});
    const query=(name,input={})=>step({kind:'query',queryId:`query.work.${name}`,input}).last.rows;
    const ids=rows=>rows.map(row=>row.id).sort();
    const checkTeacher=(approved)=>{
      as(teacher,1);
      const rows=query('inbox');
      assert.deepEqual(ids(rows),['C','T','U']);
      assert.deepEqual(ids(rows.filter(row=>row.flag1)),approved);
    };
    function checkStudent(){
      as(student,2);
      const list=ids(query('q0'));
      const detail=ids(query('detail',{'detail.id':'T'}));
      assert.ok(list.includes('C'),'Missing visible list control');
      assert.deepEqual(ids(query('detail',{'detail.id':'C'})),['C'],'Missing visible detail control');
      return {list,detail};
    }
    as(student,1);
    for(const id of ['C','T','U'])command('add0',{id,f1:'同一条示例文字'});
    checkTeacher([]);
    command('set0flag1',{id:'C'});
    checkTeacher(['C']);
    const before=checkStudent();
    checkTeacher(['C']);
    command('set0flag1',{id:'T'});
    checkTeacher(['C','T']);
    const after=checkStudent();
    const mismatches=[];
    for(const [when,actual] of Object.entries({before,after})) for(const key of ['list','detail']){
      if(JSON.stringify(actual[key])!==JSON.stringify(expected[when][key]))mismatches.push(`${when}.${key}`);
    }
    return {listLimit,detailLimit,flowCheck:first.flowCheck,before,after,mismatches};
  }finally{
    const target=realpathSync(dir);
    assert.equal(path.dirname(target),realpathSync(TMP_ROOT));
    assert.match(path.basename(target),/^class-visibility-[a-zA-Z0-9]+$/);
    removeTempDir(target);
  }
}
const runSeries=separateReviewer=>[[true,true],[true,false],[false,true],[false,false]].map(([list,detail])=>exercise(list,detail,separateReviewer));
const results=runSeries(false), separateReviewer=runSeries(true);
assert.deepEqual(results.map(({flowCheck,...observed})=>observed),separateReviewer.map(({flowCheck,...observed})=>observed));
assert.deepEqual(results.map(r=>r.mismatches),[[],['before.detail'],['before.list','after.list'],['before.list','before.detail','after.list']]);
console.log(JSON.stringify({requirement,scope:'hand-built drafts and native trial queries, no live model, UI, user project or generated application',author:[student,1],reader:[student,2],reviewer:[teacher,1],records:{C:'approved control',T:'same target before and after approval',U:'stays pending'},expected,results,separateReviewer},null,2));
