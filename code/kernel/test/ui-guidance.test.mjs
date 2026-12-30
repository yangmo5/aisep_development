import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { designInstructions } from '../gen/design.mjs';
import { generateContract } from '../gen/pipeline.mjs';
import { editableDraft } from '../gen/thin.mjs';
import { thinPrompt } from '../gen/thin-prompt.mjs';
import { changePrompt, contractPrompt, uiInteractionGuidance, uiPrompt, uiVisualGuidance, viewBindings } from '../gen/prompts.mjs';
import { planGuidance } from '../gen/route-turn.mjs';
import { viewDirection } from '../gen/view-design.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { formatUiGuidance } from '../gen/guidance-prompt.mjs';
import { selectUiPattern } from '../../server/knowledge/ui-pattern-library.mjs';
import { assembleGuidancePack, summarizeGuidancePack } from '../../server/knowledge/guidance-pack.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example } from './example.mjs';

test('the removable visual passage puts the task first and keeps local authorization rules outside it', () => {
  assert.equal(uiPrompt.split(uiVisualGuidance).length, 2);
  assert.match(uiVisualGuidance, /首屏.*操作/);
  assert.match(uiVisualGuidance, /构图.*配色/);
  assert.match(uiVisualGuidance, /标题.*重复|重复.*标题/);
  assert.match(uiVisualGuidance, /高度.*工作区/);
  assert.match(uiVisualGuidance, /下一步.*已结束的操作/u);
  assert.match(uiVisualGuidance, /缺失的结果.*占位/u);
  assert.match(uiVisualGuidance, /各身份.*首屏/u);
  assert.match(uiVisualGuidance, /同一任务.*只读身份.*骨架/u);
  assert.match(uiVisualGuidance, /button\.primary.*主要动作.*其余动作降低强调/u);
  assert.match(uiVisualGuidance, /一个任务标题.*面包屑.*路径栏.*重复标题/u);
  assert.match(uiVisualGuidance, /卡片套表格.*统计徽章.*重复表格/u);
  assert.match(uiVisualGuidance, /处理者视角.*可办理状态.*对应动作/u);
  assert.match(uiVisualGuidance, /旧记录的数值.*历史文案.*通用条件/u);
  assert.match(uiVisualGuidance, /新作.*明确重排/u);
  assert.match(uiVisualGuidance, /main\.aisep-sheet.*\.aisep-entry-grid.*\.aisep-field.*\.aisep-grow/u);
  assert.match(uiVisualGuidance, /对照多条记录.*\.aisep-scroll > table\.aisep-records.*thead.*scope="col"/u);
  assert.match(uiVisualGuidance, /\.aisep-number.*\.aisep-state.*\.aisep-pill.*状态文字/u);
  assert.match(uiVisualGuidance, /单列正文.*列表.*少量关键值.*工作区/u);
  assert.doesNotMatch(uiPrompt, /各身份沿用相同布局/u);
  const local = uiPrompt.replace(uiVisualGuidance, '');
  assert.match(local, /身份.*状态.*图形.*对应.*授权.*缺值.*省略/);
  assert.match(local, /正文.*顺序.*操作能力/);
  assert.match(local, /data-aisep-rule/);
  assert.match(local, /已可见.*成功条/);
  assert.match(local, /无法读到.*回执/);
  assert.match(local, /回读失败.*重试读取.*重复提交/);
  assert.match(local, /失败保留输入/);
});

test('the design flow describes alternatives, and rendered styles follow the host CSP', () => {
  assert.match(designInstructions, /允许的操作、可替代操作和条件结果/u);
  assert.match(designInstructions, /只有契约规定先后时才写顺序/u);
  assert.match(designInstructions, /正例.*人名.*一侧.*数值.*必须.*边界值/u);
  assert.match(designInstructions, /layout.*各身份.*对照多条记录.*字段可比/u);
  assert.match(uiPrompt, /head.*<style>.*状态.*class.*data-/u);
  assert.match(uiPrompt, /style 属性.*动态插入样式块/u);
  assert.match(planGuidance, /inspectView.*独立界面工作/u);
  assert.match(planGuidance, /纯界面请求.*inspectView.*不能.*契约.*ruleEdits/u);
  assert.match(planGuidance, /单纯回答.*turn\.reply.*改规则.*ruleEdits/u);
});

test('shared page instructions separate submission receipts from confirmed final outcomes', () => {
  assert.ok(uiPrompt.includes(uiInteractionGuidance));
  assert.match(uiInteractionGuidance, /授权读回.*等待处理.*已提交，等待处理.*状态未知.*只确认提交/u);
  assert.match(uiInteractionGuidance, /只有读回证实.*已生效.*才显示已发布、已完成或终态成功提示/u);
});

test('a creator is stored even when no read path returns the creator field', t => {
  const contract = example();
  const filename = tempFile(t);
  contract.queries[0].fields = ['_id', 'qty'];
  contract.queries.push({ ...contract.queries[0], id: 'overview', roles: ['viewer'], where: true });
  const viewer = { id: 'v', roles: ['viewer'] };
  {
    using kernel = openKernel(contract, { filename });
    assert.deepEqual(kernel.command('create', alice, { qty: 4 }), { status: 'ok', id: 1 });
    assert.deepEqual(kernel.command('create', bob, { qty: 4 }), { status: 'ok', id: 2 });
    assert.deepEqual(kernel.query('overview', viewer), { status: 'ok', rows: [{ _id: 1, qty: 4 }, { _id: 2, qty: 4 }] });
    assert.deepEqual(kernel.query('own', alice), { status: 'ok', rows: [{ _id: 1, qty: 4 }] });
    assert.equal(kernel.query('own', viewer).code, 'ROLE');
  }
  using db = new DatabaseSync(filename, { readOnly: true });
  const rows = db.prepare('SELECT _id, _createdBy FROM item ORDER BY _id').all();
  assert.deepEqual(rows.map(row => [row._id, row._createdBy]), [[1, alice.id], [2, bob.id]]);
});

test('authoring preserves absolute non-retention requirements as gaps and UI copy stays scoped to actual reads', () => {
  const local = uiPrompt.replace(uiVisualGuidance, '');
  for (const text of [designInstructions, local]) {
    assert.match(text, /新增记录.*保存创建者编号 _createdBy/);
    assert.match(text, /查询未返回.*只说明/);
    assert.match(text, /角色.*行条件.*字段/);
    assert.match(text, /不留存.*不可追踪/);
  }
  assert.match(designInstructions, /明确要求.*原话.*gaps.*未实现/);
  for (const prompt of [thinPrompt, contractPrompt, changePrompt]) assert.ok(prompt.includes(designInstructions));
  assert.match(local, /旧.*不得承诺/);
  assert.match(local, /仅.*隐去身份.*自由填写.*必要时.*自填内容.*暴露身份.*其他场景不加/);
  assert.doesNotMatch(uiVisualGuidance, /_createdBy|匿名|追踪|gaps/);
});

test('both authoring paths keep a declared non-retention gap verbatim and skip page generation', async t => {
  const contract = example();
  const condition = 'Never store the identity of the person who enters a quantity.';
  const text = `Record quantities. ${condition}`;
  contract.sources[0].text = text;
  contract.queries[0].fields = ['_id', 'qty'];
  contract.gaps = [{ text: condition, sources: ['request'] }];
  contract.scenarios = [{ id: 'first', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 4 }, expect: { status: 'ok', id: 1 } },
  ] }];
  for (const authoring of ['rdl', 'thin']) {
    const calls = [];
    const result = await generateContract({ authoring, text, dir: dirname(tempFile(t)), parallelUi: {},
      ask: async (stage, prompt) => {
        calls.push(stage);
        assert.ok(prompt.includes(designInstructions));
        return JSON.stringify(authoring === 'thin' ? editableDraft({ contract }) : { contract });
      },
    });
    assert.deepEqual(calls, ['contract']);
    assert.deepEqual(result.contract.gaps.map(gap => gap.text), [condition]);
    assert.equal(result.page, undefined);
  }
});

test('a target input uses the row key even when its name matches a business field', () => {
  const contract = example();
  contract.commands[1].input[0].id = contract.commands[1].target.by = 'qty';
  contract.queries.push({ ...contract.queries[0], id: 'summary', fields: ['qty'] });
  const bindings = viewBindings(contract).split('\n');
  assert.match(bindings.find(line => line.includes("query('summary'")), /未投影 _id/);
  assert.doesNotMatch(bindings.find(line => line.includes("query('own'")), /未投影/);
  assert.match(bindings.find(line => line.includes("command('change'")), /input\.qty.*row\._id/);
  assert.match(uiPrompt, /同名业务字段.*常量.*ids/);
});

test('only readable targets with no additional inputs get the direct-action guidance', () => {
  const contract = example();
  const rowAdvice = () => viewDirection({ contract }).practices.find(p => p.id === 'record-action')?.use;
  assert.match(rowAdvice(), /补填/);
  const op = contract.commands[1];
  op.input = op.input.slice(0, 1);
  op.guard = true;
  op.effects[0].set.qty = ['add', ['row', 'qty'], 1];
  assert.match(rowAdvice(), /直接操作/);
  contract.queries[0].roles = ['viewer'];
  assert.equal(rowAdvice(), undefined);
  contract.queries[0].roles = ['member'];
  contract.queries[0].fields = ['qty'];
  assert.equal(rowAdvice(), undefined);
});

test('the shipped and documented desktop style sheets are byte-identical', () => {
  assert.deepEqual(readFileSync(new URL('../client/aisep-base.css', import.meta.url)),
    readFileSync(new URL('../../docs/ui/reference/aisep-base.css', import.meta.url)));
});

test('the shared design brief requires discoverable mouse and keyboard actions in both authoring paths', () => {
  assert.match(designInstructions, /入口.*可见.*鼠标单击.*键盘.*长按.*震动/);
  for (const prompt of [thinPrompt, contractPrompt]) assert.ok(prompt.includes(designInstructions));
  assert.doesNotMatch(uiPrompt, /长按|震动/);
});

test('same entity/role structure with different tasks selects different advisory layouts without forced lockShell', () => {
  const readingContract = {
    version: 'rdl-k/1',
    roles: ['author', 'reader'],
    entities: [{ id: 'note', fields: [{ id: 'body', type: 'text', required: true }] }],
    commands: [
      { id: 'postNote', roles: ['author', 'reader'], input: [{ id: 'body', type: 'text', required: true }], guard: true, effects: [{ op: 'insert', entity: 'note' }] },
      { id: 'deleteOwnNote', roles: ['author', 'reader'], target: { entity: 'note', by: 'id' }, input: [{ id: 'id', type: 'ref(note)', required: true }], guard: true, effects: [{ op: 'delete', entity: 'note' }] },
    ],
    queries: [{ id: 'listNotes', roles: ['author', 'reader'], entity: 'note', fields: ['_id', 'body'] }],
  };
  const reviewContract = {
    version: 'rdl-k/1',
    roles: ['requester', 'reviewer'],
    entities: [{
      id: 'submission',
      fields: [
        { id: 'summary', type: 'text', required: true },
        { id: 'status', type: 'enum', values: ['pending', 'approved', 'rejected'], default: 'pending' },
      ],
    }],
    commands: [
      { id: 'submitItem', roles: ['requester'], input: [{ id: 'summary', type: 'text', required: true }], guard: true, effects: [{ op: 'insert', entity: 'submission' }] },
      { id: 'approveItem', roles: ['reviewer'], target: { entity: 'submission', by: 'id' }, input: [{ id: 'id', type: 'ref(submission)', required: true }], guard: ['eq', ['row', 'status'], 'pending'], effects: [{ op: 'update', entity: 'submission' }] },
      { id: 'rejectItem', roles: ['reviewer'], target: { entity: 'submission', by: 'id' }, input: [{ id: 'id', type: 'ref(submission)', required: true }], guard: ['eq', ['row', 'status'], 'pending'], effects: [{ op: 'update', entity: 'submission' }] },
    ],
    queries: [{ id: 'listSubmissions', roles: ['requester', 'reviewer'], entity: 'submission', fields: ['_id', 'summary', 'status'] }],
  };
  const liveScoreContract = {
    version: 'rdl-k/1',
    roles: ['scorer', 'spectator'],
    entities: [{
      id: 'match',
      fields: [
        { id: 'leftPoints', type: 'integer', default: 0 },
        { id: 'rightPoints', type: 'integer', default: 0 },
        { id: 'status', type: 'enum', values: ['live', 'finished'], default: 'live' },
      ],
    }],
    commands: [
      { id: 'scoreLeft', roles: ['scorer'], target: { entity: 'match', by: 'id' }, input: [{ id: 'id', type: 'ref(match)', required: true }], guard: true, effects: [{ op: 'update', entity: 'match' }] },
      { id: 'scoreRight', roles: ['scorer'], target: { entity: 'match', by: 'id' }, input: [{ id: 'id', type: 'ref(match)', required: true }], guard: true, effects: [{ op: 'update', entity: 'match' }] },
      { id: 'newMatch', roles: ['scorer'], input: [], guard: true, effects: [{ op: 'insert', entity: 'match' }] },
    ],
    queries: [{ id: 'listMatches', roles: ['scorer', 'spectator'], entity: 'match', fields: ['_id', 'leftPoints', 'rightPoints', 'status'] }],
  };

  const reading = selectUiPattern({ text: '团队内部共享发布动态并阅读内容，每人可删自己的记录。', contract: readingContract });
  const review = selectUiPattern({ text: '集中审批工作台：申请人提交单据，审核人批量审批通过或驳回。', contract: reviewContract });
  const scoring = selectUiPattern({ text: '双人实时计分台，观众查看比分，裁判一键加分并重开新局。', contract: liveScoreContract });

  assert.equal(reading.lockShell, false, 'unrequested style must not force lockShell');
  assert.equal(review.lockShell, false, 'unrequested style must not force lockShell');
  assert.equal(scoring.lockShell, false, 'unrequested style must not force lockShell');
  assert.equal(reading.layoutMode, 'suggested');
  assert.equal(review.layoutMode, 'suggested');
  assert.equal(scoring.layoutMode, 'suggested');

  assert.notEqual(reading.patternId, review.patternId, 'same 2-role 1-entity structure with different tasks must select different layout references');
  assert.equal(reading.navigation, 'single');
  assert.equal(review.patternId, 'role-workflow-review');
  assert.equal(review.navigation, 'sidebar');
  assert.equal(scoring.patternId, 'live-interactive-console');
  assert.equal(scoring.createPlacement, 'inline-console');

  const pack = assembleGuidancePack({ text: '团队内部共享发布动态并阅读内容。', spec: { number: 1, contract: readingContract } });
  assert.equal(pack.slices.uiHints.lockShell, false);
  assert.equal(pack.slices.uiHints.canonicalViews, undefined);
  assert.equal(pack.slices.uiHints.layoutMode, 'suggested');
  assert.equal(summarizeGuidancePack(pack).lockShell, false);
  assert.doesNotMatch(formatUiGuidance(pack), /锁定壳层基准/u);
  assert.match(formatUiGuidance(pack), /建议布局参考|参考壳层基准/u);
});

test('adding a participant role to the same task does not arbitrarily flip visual style', () => {
  const singleRoleContract = {
    version: 'rdl-k/1',
    roles: ['member'],
    entities: [{ id: 'entry', fields: [{ id: 'content', type: 'text', required: true }] }],
    commands: [{ id: 'createEntry', roles: ['member'], input: [{ id: 'content', type: 'text', required: true }], guard: true, effects: [{ op: 'insert', entity: 'entry' }] }],
    queries: [{ id: 'listEntries', roles: ['member'], entity: 'entry', fields: ['_id', 'content'] }],
  };
  const twoRoleContract = {
    ...singleRoleContract,
    roles: ['member', 'viewer'],
    queries: [{ id: 'listEntries', roles: ['member', 'viewer'], entity: 'entry', fields: ['_id', 'content'] }],
  };

  const before = selectUiPattern({ text: '团队共享记录本，发布和浏览记录。', contract: singleRoleContract });
  const after = selectUiPattern({ text: '团队共享记录本，发布和浏览记录，新增只读访客角色。', contract: twoRoleContract });
  assert.equal(after.patternId, before.patternId);
  assert.equal(after.navigation, before.navigation);
  assert.equal(after.themePreset, before.themePreset);
  assert.equal(after.accent, before.accent);
  assert.equal(after.density, before.density);
  assert.equal(after.radius, before.radius);
});
