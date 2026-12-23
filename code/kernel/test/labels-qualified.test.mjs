import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { term } from '../../agent-v1/ui/shared/kernel-vocabulary.js';
import { trialIdentity } from '../../agent-v1/ui/studio/kernel-trial.js';
import { ruleRows } from '../../agent-v1/ui/studio/kernel-understanding.js';
import { startTrial } from '../gen/change.mjs';
import { displayLabels } from '../gen/labels.mjs';
import { generateContract } from '../gen/pipeline.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { alice, example, now } from './example.mjs';

function withEnum() {
  const contract = example();
  contract.entities[0].fields.push({id:'channel',type:'enum',values:['manual','import.v2']});
  return validateContract(contract);
}

test('qualified keys match all public label groups, including enum literals with dots', () => {
  const labels = displayLabels(withEnum(), {
    'roles.member':'经办人',
    'entities.item':'登记项',
    'commands.create':'新建登记',
    'queries.own':'我的登记',
    'fields.item.qty':' 数量 ',
    'inputs.change.delta':'变动数量',
    'values.item.channel.import.v2':'第二版导入',
  });
  assert.deepEqual(labels,{
    roles:{member:'经办人'},
    entities:{item:'登记项'},
    commands:{create:'新建登记'},
    queries:{own:'我的登记'},
    fields:{'item.qty':'数量'},
    inputs:{'change.delta':'变动数量'},
    values:{'item.channel.import.v2':'第二版导入'},
  });
});

test('qualified keys still require exact own references and safe captions', () => {
  const proposed = Object.assign(Object.create({'roles.member':'继承的标签'}), {
    'roles.Member':'大小写不匹配',
    'roles.unknown':'不存在的角色',
    'commands.own':'查询编号',
    'invariants.bound':'内部约束',
    'fields.item._id':'系统编号',
    'inputs.create.active':'不存在的入参',
    'values.item.channel.import.v3':'不存在的枚举值',
    'entities.item':'<b>记录</b>',
    'commands.create':'  ',
    'commands.change':'改\n数量',
    'fields.item.qty':{text:'数量'},
    'values.item.channel.manual':'长'.repeat(41),
    'queries.own':'我的登记',
  });
  assert.deepEqual(displayLabels(withEnum(),proposed),{queries:{own:'我的登记'}});
  assert.equal(displayLabels(withEnum(),[proposed]),undefined);
});

test('nested and qualified keys disambiguate labels without reusing a key in another group', () => {
  const contract = example();
  contract.roles.push('create');
  contract.entities.push(
    {id:'entities',fields:[{id:'item',type:'text'},{id:'detail',type:'text'}]},
    {id:'change',fields:[{id:'delta',type:'integer'}]},
  );
  validateContract(contract);
  assert.equal(displayLabels(contract,{create:'同名','change.delta':'同名'}),undefined);
  assert.deepEqual(displayLabels(contract,{
    create:'同名',
    'change.delta':'同名',
    'roles.create':'登记角色',
    'commands.create':'扁平写入名',
    commands:{create:'嵌套写入名'},
    'fields.change.delta':'字段增量',
    'inputs.change.delta':'入参增量',
    'entities.item':'登记项',
    'entities.detail':'明细',
  }),{
    roles:{create:'登记角色'},
    entities:{item:'登记项'},
    commands:{create:'嵌套写入名'},
    fields:{'entities.detail':'明细','change.delta':'字段增量'},
    inputs:{'change.delta':'入参增量'},
  });
});

test('sparse revisions keep earlier valid labels and drop ids removed from the current contract', () => {
  const first = displayLabels(validateContract(example()),{
    'roles.member':'原经办人',
    'roles.viewer':'原查看人',
    'queries.own':'原查询',
    'entities.item':'原记录',
    'commands.create':'原动作',
  });
  const next = example();
  next.roles = ['member'];
  const amended = {'fields.item.qty':'总数','queries.own':'中间查询',commands:{create:'中间动作'}};
  const latest = {
    roles:{member:' '}, 'roles.member':'被嵌套键遮住', member:'被分组遮住',
    'queries.own':'当前查询', own:'裸键查询',
    'commands.create':'当前动作',
    'entities.item':null, item:'被分组遮住',
    'roles.viewer':'已移除角色',
  };
  assert.deepEqual(displayLabels(validateContract(next),first,amended,latest),{
    roles:{member:'原经办人'},
    queries:{own:'当前查询'},
    entities:{item:'原记录'},
    fields:{'item.qty':'总数'},
    commands:{create:'当前动作'},
  });
  assert.deepEqual(first.roles,{member:'原经办人',viewer:'原查看人'});
  assert.equal(first.queries.own,'原查询');
});

test('qualified labels reach Studio identity and project understanding while the guard still rejects', async t => {
  const contract = example();
  contract.queries[0].fields = ['_id','qty'];
  contract.scenarios = [{id:'initial',sources:['request'],steps:[
    {actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}},
  ]}];
  const labels = {'roles.member':'登记经办','entities.item':'登记项','commands.change':'调整数量',
    'fields.item.qty':'件数','inputs.change.delta':'调整量'};
  const spec = await generateContract({
    dir:dirname(tempFile(t)), text:contract.sources[0].text, now,
    ask:async (stage,_prompt,data) => {
      if (stage==='contract') return JSON.stringify({contract,labels});
      assert.equal(stage,'expectation');
      assert.doesNotMatch(JSON.stringify(data),/登记经办|调整数量|件数/);
      return JSON.stringify({
        actors:{a:{roles:['member']},b:{roles:['member']}},
        scenarios:[{id:'control',sources:['s1'],steps:[
          {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
          {actor:'a',command:'change',input:{id:1,delta:0},expect:{reject:'GUARD'}},
          {actor:'a',query:'own',expect:{rows:[{_id:1,qty:2}]}},
          {actor:'b',query:'own',expect:{rows:[]}},
        ]}],
      });
    },
  });
  assert.deepEqual(spec.contract,contract);
  assert.equal(spec.verification.aligned,true);

  const project = dirname(tempFile(t));
  const filename = join(project,'kernel','working.sqlite');
  mkdirSync(dirname(filename));
  {
    using kernel = openKernel(spec.contract,{filename,now});
    assert.deepEqual(kernel.command('create',alice,{qty:2}),{status:'ok',id:1});
    const before = kernel.query('own',alice,{}, {id:1});
    assert.deepEqual(kernel.command('change',alice,{id:1,delta:0}),{status:'denied',code:'GUARD',ruleId:'change'});
    assert.deepEqual(kernel.query('own',alice,{}, {id:1}),before);
  }
  startTrial(filename,{...spec,html:'<html></html>'});
  const trial = createKernelTrial(project,{modelClient:null});
  t.after(()=>trial.close());
  const {current,actors} = trial.view().kernel;
  const {id,roles:[role]} = actors.find(actor=>actor.id==='member-1');
  assert.equal(trialIdentity(term(current.labels,'roles',role,true,role),id,true),'登记经办甲');
  const action = ruleRows(current).find(row=>row.action==='调整数量');
  assert.equal(action?.roleName,'登记经办');
  assert.match(action.condition,/调整量/);
  assert.match(action.result,/件数/);
});
