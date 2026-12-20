import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord, readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial, updatePrototypeTrial, readPrototypeDetail} from '../server/requirements/space/hci/prototype-trials.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {displayRequest} from '../ui/shared/linked-display.js';
import {suggestProcessReview} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readLatestReleaseSuggestion} from '../server/requirements/space/hci/release-workbench.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';

function runTrial(dir, body, target = {}) {
  const trial = readPrototypeTrial(dir, target);
  return updatePrototypeTrial(dir, target, {
    version: trial.version,
    expectedRevision: trial.revision,
    roleId: trial.roleId,
    ...(trial.participants?.length ? {participant: trial.participant} : {}),
    requestId: randomUUID(),
    ...body,
  });
}

function switchParticipant(dir, roleId, participant, target = {}) {
  return runTrial(dir, {kind: 'role', roleId, participant}, target);
}

function runCommand(dir, op, values, target = {}) {
  const actionId = op.startsWith('action.') ? op : `action.work.${op}`;
  const short = actionId.split('.').at(-1);
  return runTrial(dir, {
    kind: 'command',
    actionId,
    input: Object.fromEntries(Object.entries(values).map(([k, v]) => [k.includes('.') ? k : `${short}.${k}`, v])),
  }, target);
}

test('non-message-board collaboration: proposal voting enforces forbidSelfParent, uniquePerAuthor, ownerOnly toggle, and direct release', t => {
  const text = '做一个团队改进建议箱，成员可以提建议、评论和投票支持，不能给自己投票，每人每条建议只能投一次，可以撤回投票，仅自己可标记关闭自己的建议。';
  const plan = {
    title: '团队改进建议箱',
    summary: '成员提交建议、互相评论并投票支持，不能自投且每人每条建议限投一次可撤回。',
    roles: ['成员'],
    trackAuthor: true,
    records: [
      {
        name: '建议',
        fields: [{label: '建议内容', kind: 'text', required: true}],
        read: ['成员'],
        add: {label: '提出建议', roles: ['成员']},
        flags: [{label: '已关闭', set: '关闭建议', clear: '重新打开', roles: ['成员'], ownerOnly: true}],
      },
      {
        name: '评论',
        parent: '建议',
        fields: [{label: '评论内容', kind: 'text', required: true}],
        read: ['成员'],
        add: {label: '发表评论', roles: ['成员']},
        flags: [],
      },
      {
        name: '投票',
        parent: '建议',
        fields: [],
        read: ['成员'],
        add: {label: '投票支持', roles: ['成员']},
        flags: [{label: '已撤回', set: '撤回投票', clear: '重新投票', roles: ['成员'], ownerOnly: true}],
        forbidSelfParent: true,
        uniquePerAuthor: true,
      },
    ],
  };

  const {draft, meta} = compileWorkspace(text, plan);
  const checked = validateDraft(draft, {inputText: text});
  assert.ok(checked.valid, JSON.stringify(checked.diagnostics));
  const {space} = compileDraft(draft);
  const dir = createTempDir('collab-voting-');
  t.after(() => removeTempDir(dir));
  createSpaceRecord(dir, space);

  const initialTrial = readPrototypeTrial(dir);
  assert.equal(initialTrial.flowCheck.status, 'passed', JSON.stringify(initialTrial.flowCheck));
  assert.ok(initialTrial.participants?.length >= 2, 'Expected >=2 switchable participants');

  // Actor 1 creates a proposal
  const p1 = runCommand(dir, 'add0', {id: 'prop-1', f1: '优化会议纪要流程'});
  assert.equal(p1.last.status, 'allowed');

  // Actor 1 cannot vote for own proposal
  const beforeSelf = readPrototypeTrial(dir);
  const selfVote = runCommand(dir, 'add2', {id: 'vote-self', parentId: 'prop-1'});
  assert.equal(selfVote.last.status, 'denied');
  assert.equal(selfVote.worldHash, beforeSelf.worldHash);

  // Switch to Actor 2: can comment, can vote once, cannot vote twice
  switchParticipant(dir, 'role.r1', 2);
  assert.equal(runCommand(dir, 'add1', {id: 'c-1', parentId: 'prop-1', f1: '支持这个方案'}).last.status, 'allowed');
  assert.equal(runCommand(dir, 'add2', {id: 'vote-1', parentId: 'prop-1'}).last.status, 'allowed');

  const beforeDup = readPrototypeTrial(dir);
  const dupVote = runCommand(dir, 'add2', {id: 'vote-2', parentId: 'prop-1'});
  assert.equal(dupVote.last.status, 'denied');
  assert.equal(dupVote.worldHash, beforeDup.worldHash);

  // Actor 2 cannot close Actor 1's proposal (ownerOnly)
  const beforeClose = readPrototypeTrial(dir);
  const foreignClose = runCommand(dir, 'set0flag1', {id: 'prop-1'});
  assert.equal(foreignClose.last.status, 'denied');
  assert.equal(foreignClose.worldHash, beforeClose.worldHash);

  // Switch back to Actor 1: cannot withdraw Actor 2's vote, CAN close own proposal
  switchParticipant(dir, 'role.r1', 1);
  const foreignWithdraw = runCommand(dir, 'set2flag1', {id: 'vote-1'});
  assert.equal(foreignWithdraw.last.status, 'denied');
  assert.equal(runCommand(dir, 'set0flag1', {id: 'prop-1'}).last.status, 'allowed');

  // Switch back to Actor 2: withdraw vote, then re-vote succeeds, then duplicate again fails
  switchParticipant(dir, 'role.r1', 2);
  assert.equal(runCommand(dir, 'set2flag1', {id: 'vote-1'}).last.status, 'allowed');
  assert.equal(runCommand(dir, 'add2', {id: 'vote-3', parentId: 'prop-1'}).last.status, 'allowed');
  assert.equal(runCommand(dir, 'add2', {id: 'vote-4', parentId: 'prop-1'}).last.status, 'denied');

  // Direct release compilation & full V3 release handoff (0 model calls)
  const review = suggestProcessReview(dir, {workingRevision: initialTrial.working.revision, workingHash: initialTrial.working.hash});
  assert.equal(review.ok, true);
  const stored = readLatestReleaseSuggestion(dir, review.working);
  assert.ok(stored?.contract?.acceptance?.length >= 3);
});

test('workspace rule evolution adds forbidSelfParent + uniquePerAuthor + cancel flag while preserving existing messages and replies', async t => {
  const initialText = '我想做一个轻量的留言板软件。';
  const initialPlan = {
    title: '轻量留言板',
    summary: '用户发布留言、回复并点赞。',
    roles: ['用户'],
    trackAuthor: true,
    records: [
      {
        name: '留言',
        fields: [{label: '留言内容', kind: 'text', required: true}],
        read: ['用户'],
        add: {label: '发布留言', roles: ['用户']},
        flags: [],
      },
      {
        name: '回复',
        parent: '留言',
        fields: [{label: '回复内容', kind: 'text', required: true}],
        read: ['用户'],
        add: {label: '回复留言', roles: ['用户']},
        flags: [],
      },
      {
        name: '点赞',
        parent: '留言',
        fields: [],
        read: ['用户'],
        add: {label: '点赞', roles: ['用户']},
        flags: [],
      },
    ],
  };

  const {draft} = compileWorkspace(initialText, initialPlan);
  const {space} = compileDraft(draft);
  const dir = createTempDir('collab-evolve-');
  t.after(() => removeTempDir(dir));
  createSpaceRecord(dir, space);

  // User 1 posts a message; User 2 replies
  assert.equal(runCommand(dir, 'add0', {id: 'msg-1', f1: '周五有人打羽毛球吗？'}).last.status, 'allowed');
  switchParticipant(dir, 'role.r1', 2);
  assert.equal(runCommand(dir, 'add1', {id: 'rep-1', parentId: 'msg-1', f1: '我参加！'}).last.status, 'allowed');

  const feedback = '我希望用户不能给自己的留言点赞，同时每个用户对同一条留言只能点赞一次，可以取消点赞。';
  const current = readPrototypeTrial(dir);
  assert.equal(displayRequest(feedback, current), 'rules');

  const fakeModelClient = {
    async chat() {
      return {
        content: JSON.stringify({
          rules: [
            {op: 'setChildRules', queryId: 'query.work.q2', forbidSelfParent: true, uniquePerAuthor: true},
            {op: 'addFlag', queryId: 'query.work.q2', label: '已取消', set: '取消点赞', clear: '重新点赞', ownerOnly: true},
          ],
        }),
        usage: {prompt_tokens: 100, completion_tokens: 50, total_tokens: 150},
      };
    },
  };

  const preview = await changeLinkedDisplay(dir, {
    mode: 'preview',
    text: feedback,
    working: {revision: current.working.revision, hash: current.working.hash},
  }, {projectId: 'proj-test', modelClient: fakeModelClient});

  assert.equal(preview.rule.kind, 'rules');
  assert.equal(preview.checks.status, 'passed');

  // Preview copy must preserve existing message + reply!
  const previewTarget = {comparison: preview.comparison, side: 'new'};
  const previewTrial = readPrototypeTrial(dir, previewTarget);
  assert.equal(previewTrial.linkedRecords.tables[0].rows.length, 1);
  assert.equal(previewTrial.linkedRecords.tables[0].rows[0].f1, '周五有人打羽毛球吗？');

  // Adopt change
  await changeLinkedDisplay(dir, {
    mode: 'adopt',
    working: {revision: current.working.revision, hash: current.working.hash},
    receipt: preview.receipt,
    text: feedback,
    requestId: 'adopt-' + randomUUID(),
  }, {projectId: 'proj-test', modelClient: fakeModelClient});

  const adopted = readPrototypeTrial(dir);
  assert.equal(adopted.flowCheck.status, 'passed');
  assert.equal(adopted.linkedRecords.tables[0].rows[0].f1, '周五有人打羽毛球吗？');
  const detail = readPrototypeDetail(dir, {}, {
    table: 'query.work.q0',
    key: JSON.stringify('msg-1'),
    revision: String(adopted.revision),
    version: adopted.version,
  });
  assert.equal(detail.related[0].rows.length, 1);
  assert.equal(detail.related[0].rows[0].f1, '我参加！');

  // Actor 2 can like once, cannot like twice, can cancel, and Actor 1 cannot like own message
  assert.equal(runCommand(dir, 'add2', {id: 'like-1', parentId: 'msg-1'}).last.status, 'allowed');
  assert.equal(runCommand(dir, 'add2', {id: 'like-2', parentId: 'msg-1'}).last.status, 'denied');
  assert.equal(runCommand(dir, 'set2flag1', {id: 'like-1'}).last.status, 'allowed');
  assert.equal(runCommand(dir, 'add2', {id: 'like-3', parentId: 'msg-1'}).last.status, 'allowed');

  switchParticipant(dir, 'role.r1', 1);
  assert.equal(runCommand(dir, 'add2', {id: 'like-self', parentId: 'msg-1'}).last.status, 'denied');
});

test('workspace rule evolution addChild appends like entity with forbidSelfParent + uniquePerAuthor + cancel flag on 2-table workspace', async t => {
  const {draft} = compileWorkspace('轻量的留言板软件，支持发表留言和回复', {
    title: '轻量留言板',
    summary: '支持发表留言及查看回复。',
    roles: ['访客'],
    records: [
      {name: '留言', fields: [{label: '标题', kind: 'text', required: true}, {label: '内容', kind: 'text', required: true}], read: ['访客'], add: {label: '发表留言', roles: ['访客']}, flags: []},
      {name: '回复', parent: '留言', fields: [{label: '回复内容', kind: 'text', required: true}], read: ['访客'], add: {label: '发表回复', roles: ['访客']}, flags: []},
    ],
  });
  const {space} = compileDraft(draft);
  const dir = createTempDir('evo-addchild-');
  t.after(() => removeTempDir(dir));
  createSpaceRecord(dir, space);

  assert.equal(runCommand(dir, 'add0', {id: 'msg-1', f1: '测试', f2: '第一条留言'}).last.status, 'allowed');
  const current = readPrototypeTrial(dir);
  const fakeModel = {
    async chat() {
      return {
        content: JSON.stringify({
          rules: [{
            op: 'addChild', name: '点赞', fields: [], addLabel: '点赞',
            forbidSelfParent: true, uniquePerAuthor: true,
            flags: [{label: '已取消', set: '取消点赞', clear: '重新点赞', ownerOnly: true}],
          }],
        }),
        usage: {prompt_tokens: 90, completion_tokens: 40, total_tokens: 130},
      };
    },
  };
  const feedback = '我希望用户不能给自己的留言点赞，同时每个用户对同一条留言只能点赞一次，可以取消点赞。';
  const preview = await changeLinkedDisplay(dir, {
    mode: 'preview', text: feedback, working: {revision: current.working.revision, hash: current.working.hash},
  }, {projectId: 'proj-addchild', modelClient: fakeModel});
  assert.equal(preview.rule.kind, 'rules');
  await changeLinkedDisplay(dir, {
    mode: 'adopt', working: {revision: current.working.revision, hash: current.working.hash},
    receipt: preview.receipt, text: feedback, requestId: 'adopt-' + randomUUID(),
  }, {projectId: 'proj-addchild', modelClient: fakeModel});

  const adopted = readPrototypeTrial(dir);
  assert.equal(adopted.linkedRecords.tables[0].rows.length, 1);
  assert.equal(runCommand(dir, 'add0', {id: 'msg-2', f1: '新帖', f2: '测试作者绑定'}).last.status, 'allowed');
  const afterMsg2 = readPrototypeTrial(dir);
  const detail2 = readPrototypeDetail(dir, {}, {
    table: 'query.work.q0',
    key: JSON.stringify('msg-2'),
    revision: String(afterMsg2.revision),
    version: afterMsg2.version,
  });
  const likeRel = detail2.related.find(r => r.queryId === 'query.work.q2');
  assert.ok(likeRel, '点赞 related child table must appear in readPrototypeDetail');
  assert.ok(likeRel.links.some(l => l.actionId === 'action.work.set2flag1'), '点赞 cancel flag link must appear');
  const selfLike = runCommand(dir, 'add2', {id: 'lk-self', parentId: 'msg-2'});
  assert.equal(selfLike.last.status, 'denied');
  assert.match(selfLike.last.notices?.[0] ?? '', /不能对自己创建的记录执行此操作/u);
  switchParticipant(dir, 'role.r1', 2);
  assert.equal(runCommand(dir, 'add2', {id: 'lk-1', parentId: 'msg-2'}).last.status, 'allowed');
  const dupLike = runCommand(dir, 'add2', {id: 'lk-dup', parentId: 'msg-2'});
  assert.equal(dupLike.last.status, 'denied');
  assert.match(dupLike.last.notices?.[0] ?? '', /每人对同一条记录只能操作一次/u);
  assert.equal(runCommand(dir, 'set2flag1', {id: 'lk-1'}).last.status, 'allowed');
  assert.equal(runCommand(dir, 'add2', {id: 'lk-2', parentId: 'msg-2'}).last.status, 'allowed');
  const postTrial = readPrototypeTrial(dir);
  const review = suggestProcessReview(dir, {workingRevision: postTrial.working.revision, workingHash: postTrial.working.hash});
  assert.equal(review.ok, true);
});
