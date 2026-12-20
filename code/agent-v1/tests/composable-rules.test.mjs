import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileRuleExpression} from '../server/core/rule-expression.mjs';
import {compileComposableRules,sameRepairContract} from '../server/core/composable-draft.mjs';
import {auditCoverage} from '../server/core/coverage-audit.mjs';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord, mutateSpaceRecord, readSpaceRecord, spaceDir} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial, updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {proposeComposableChange,currentComposableRules} from '../server/core/composable-change.mjs';
import {clockField,clockLabel} from '../ui/studio/prototype-fields.js';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {buildInitialIntake, initialIntakeSources} from '../server/requirements/space/hci/initial-intake.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function mountRulesTrial(t, text, rulesSpec) {
  const {draft, meta} = compileComposableRules(text, rulesSpec);
  const checked = validateDraft(draft, {inputText: text});
  assert.ok(checked.valid, JSON.stringify(checked.diagnostics));
  const {space, diagnostics} = compileDraft(draft);
  assert.deepEqual(diagnostics, []);
  const gate = validateCompiledSpace(space);
  assert.ok(gate.ok, JSON.stringify(gate.diagnostics));

  const dir = createTempDir('composable-rules-');
  t.after(() => removeTempDir(dir));
  createSpaceRecord(dir, space);
  const read = () => readPrototypeTrial(dir);
  const op = body => {
    const {version, revision} = read();
    return updatePrototypeTrial(dir, {}, {version, expectedRevision: revision, requestId: randomUUID(), ...body});
  };
  const run = (key, input) => op({
    kind: 'command',
    actionId: `action.rules.${key}`,
    input: Object.fromEntries(Object.entries(input).map(([k, v]) => [`rules.${key}.${k}`, v])),
  });
  return {dir, space, meta, read, op, run};
}

function recordInstalledTurn(dir, draftHash, rulesSpec) {
  const convPath = path.join(spaceDir(dir), 'conversation.json');
  fs.mkdirSync(path.dirname(convPath), {recursive: true});
  fs.writeFileSync(convPath, JSON.stringify({
    schema: 'aisep-requirements-conversation/1',
    turns: [{
      requestId: 'req.install',
      status: 'prototype',
      result: {draftHash, meta: {rules: rulesSpec}},
    }],
  }), 'utf8');
  mutateSpaceRecord(dir, {}, space => {
    if (!space.events.some(e => e.kind === 'space_draft_installed')) {
      space.events.push({id: 'event.install.test', kind: 'space_draft_installed', atRevision: space.revision, draftHash});
    }
  });
}

// ---------------------------------------------------------------------------
// 1. Practice room booking + actual-usage checkout (half-hour ceil, 5-min gap)
// ---------------------------------------------------------------------------
const practiceRoomText = '我想做个共享琴房的小工具，能约时间，离开时结账。按实际使用时长，每半小时 20 元，不足半小时算半小时，给下一个人留 5 分钟打扫，打扫不计费。提前离场也保留时段到原预约结束，再开始清扫。';
const makePracticeRoomRules = (ratePerHalfHour = 20) => ({
  title: '共享琴房预约结账',
  summary: '预约琴房时段并防止含清扫间隔的冲突，离场时按实际使用分钟每半小时进位计费。',
  tables: [{
    key: 'bookings',
    label: '预约',
    fields: [
      {key: 'room', label: '琴房', type: 'text'},
      {key: 'day', label: '日期', type: 'text'},
      {key: 'startMin', label: '开始（分钟）', type: 'integer'},
      {key: 'endMin', label: '结束（分钟）', type: 'integer'},
      {key: 'actualMin', label: '实际分钟', type: 'integer', default: 0},
      {key: 'fee', label: '费用（元）', type: 'integer', default: 0},
      {key: 'settled', label: '已结账', type: 'bool', default: false},
    ],
  }],
  actions: [
    {
      key: 'reserve',
      label: '预约',
      inputs: [
        {key: 'id', label: '编号', type: 'text'},
        {key: 'room', label: '琴房', type: 'text'},
        {key: 'day', label: '日期', type: 'text'},
        {key: 'startMin', label: '开始（分钟）', type: 'integer', min: 0},
        {key: 'endMin', label: '结束（分钟）', type: 'integer', min: 1},
      ],
      checks: [
        {when: 'startMin < endMin && endMin <= 1440', message: '结束时间须晚于开始时间。'},
        {when: '!exists(bookings, b => b.room == room && b.day == day && b.startMin < endMin + 5 && startMin < b.endMin + 5)', message: '时段冲突或未留足 5 分钟清扫间隔。'},
      ],
      effects: [{
        op: 'insert', table: 'bookings',
        values: {id: 'id', room: 'room', day: 'day', startMin: 'startMin', endMin: 'endMin'},
      }],
    },
    {
      key: 'checkout',
      label: '离场结账',
      inputs: [
        {key: 'bookingId', label: '预约单', type: 'text', ref: 'bookings'},
        {key: 'actualMin', label: '实际使用（分钟）', type: 'integer', min: 1},
      ],
      checks: [
        {when: '!find(bookings, b => b.id == bookingId).settled', message: '该预约已结账，不能重复结算。'},
      ],
      effects: [{
        op: 'update', table: 'bookings',
        where: 'id == bookingId',
        set: {actualMin: 'actualMin', fee: `divCeil(actualMin, 30) * ${ratePerHalfHour}`, settled: true},
      }],
    },
  ],
  examples: [{
    name: '预约冲突与离场计费',
    steps: [
      {action: 'reserve', input: {id: 'b1', room: 'A', day: '2026-12-19', startMin: 840, endMin: 871}, expect: 'allowed'},
      {action: 'reserve', input: {id: 'b2', room: 'A', day: '2026-12-19', startMin: 875, endMin: 905}, expect: 'denied'},
      {action: 'checkout', input: {bookingId: 'b1', actualMin: 31}, expect: 'allowed'},
    ],
  }],
});

test('practice room: conflict gap, actual-usage checkout, early departure preserves slot, double checkout denied, rate revision preserves settled fee', async t => {
  const rulesV1 = makePracticeRoomRules(20);
  const {dir, read, run} = mountRulesTrial(t, practiceRoomText, rulesV1);

  // Gap check: A 14:00-14:31 (840-871), reject A 14:35 (875), allow B 14:35, allow A 14:36 (876)
  assert.equal(run('reserve', {id: 'a1', room: 'A', day: '2026-12-19', startMin: 840, endMin: 871}).last.status, 'allowed');
  const beforeConflict = read().worldHash;
  const rejected = run('reserve', {id: 'a2', room: 'A', day: '2026-12-19', startMin: 875, endMin: 905});
  assert.equal(rejected.last.status, 'denied');
  assert.equal(read().worldHash, beforeConflict);
  assert.equal(run('reserve', {id: 'b1', room: 'B', day: '2026-12-19', startMin: 875, endMin: 905}).last.status, 'allowed');
  assert.equal(run('reserve', {id: 'a3', room: 'A', day: '2026-12-19', startMin: 876, endMin: 966}).last.status, 'allowed');

  // 90-min reservation settled with 30 min -> 20, another with 31 min -> 40
  assert.equal(run('reserve', {id: 's1', room: 'C', day: '2026-12-19', startMin: 600, endMin: 690}).last.status, 'allowed');
  assert.equal(run('checkout', {bookingId: 's1', actualMin: 30}).last.status, 'allowed');
  assert.equal(run('checkout', {bookingId: 'a3', actualMin: 31}).last.status, 'allowed');
  // Early checkout does NOT release original reserved slot unless explicitly requested
  const earlyAttempt = run('reserve', {id: 'earlyConflict', room: 'C', day: '2026-12-19', startMin: 650, endMin: 680});
  assert.equal(earlyAttempt.last.status, 'denied');
  // Double checkout denied without mutation
  const beforeDouble = read().worldHash;
  const dbl = run('checkout', {bookingId: 's1', actualMin: 60});
  assert.equal(dbl.last.status, 'denied');
  assert.equal(read().worldHash, beforeDouble);

  const bookingsTable = read().linkedRecords.tables.find(tb => tb.queryId === 'query.rules.bookings');
  assert.equal(bookingsTable.rows.find(r => r.id === 's1').fee, 20);
  assert.equal(bookingsTable.rows.find(r => r.id === 'a3').fee, 40);
  // Single-row checkout binds directly as a row action link on bookings
  assert.ok(bookingsTable.links.some(l => l.actionId === 'action.rules.checkout' && l.inputId === 'rules.checkout.bookingId'));

  // Co-sourced understanding distinguishes declared example replay from independent verification
  const trial = read();
  assert.equal(trial.flowCheck.scenarios[0].independent, false);
  const guide = projectUnderstanding(trial, trial.working, {locale: 'zh-CN'});
  assert.ok(guide.rows.length > 0);
  assert.equal(trial.businessCheck.status,'passed');
  assert.ok(guide.rows.some(r=>r.label==='已核对'&&r.text.includes('31 分钟收 40 元')));
  assert.ok(!guide.more.some(line=>line.includes('尚未独立核对')));

  // Follow-up preview & adopt: change rate to 30 per half hour, settled fee stays 20 while new checkout uses 30
  const spaceRec = readSpaceRecord(dir).space;
  const rulesV2 = makePracticeRoomRules(30);
  const modelClient = {chat: async () => ({content: JSON.stringify({rules: rulesV2})})};
  // Use proposeComposableChange directly if conversation draftHash isn't set as event
  const proposed = proposeComposableChange(spaceRec, {
    text: '新结账改为每半小时 30 元，已结账保持不变。',
    nextRules: rulesV2,
    candidateId: 'rate-change-test',
  });
  assert.ok(proposed.space);
  // Also verify via real changeLinkedDisplay preview+adopt after recording the install event
  const installHash = spaceRec.events.findLast(e => e.kind === 'space_draft_installed')?.draftHash ?? 'manual';
  recordInstalledTurn(dir, installHash, rulesV1);
  const {revision: rev1, hash: hash1} = read().working, workingV1 = {revision: rev1, hash: hash1};
  const preview = await changeLinkedDisplay(dir, {
    mode: 'preview', working: workingV1, text: '新结账改为每半小时 30 元，已结账保持不变。',
  }, {projectId: 'p1', modelClient});
  assert.equal(preview.checks.status, 'passed');
  const rows = () => read().linkedRecords.tables.find(tb => tb.queryId === 'query.rules.bookings').rows;
  // Preview does NOT mutate live data
  assert.equal(rows().find(r => r.id === 's1').fee, 20);
  await changeLinkedDisplay(dir, {
    mode: 'adopt', working: workingV1, text: '新结账改为每半小时 30 元，已结账保持不变。',
    receipt: preview.receipt, requestId: 'adopt.' + randomUUID(),
  }, {projectId: 'p1'});
  const updated = readSpaceRecord(dir).space;
  assert.deepEqual(currentComposableRules(dir, updated)?.actions[1].effects, rulesV2.actions[1].effects);
  const missing = structuredClone(updated);
  missing.events.findLast(e => e.kind === 'space-evolution-adopted').candidateId = 'linked-display-unavailable';
  assert.equal(currentComposableRules(dir, missing), null);
  // After adoption, old settled record keeps 20, new checkout uses 30
  assert.equal(rows().find(r => r.id === 's1').fee, 20);
  assert.equal(run('checkout', {bookingId: 'a1', actualMin: 31}).last.status, 'allowed');
  assert.equal(rows().find(r => r.id === 'a1').fee, 60);
});

// ---------------------------------------------------------------------------
// 2. Print pickup ordered stages + actual-page billing
// ---------------------------------------------------------------------------
test('print pickup: ordered stages reject skipping, actual pages compute fee on same record, double pickup denied', async t => {
  const text = '打印取件按待印→印好→取走顺序进行，不能跳步，取走时按实际页数每页 2 元计费。';
  const spec = {
    title: '打印取件',
    summary: '订单按待印、印好、取走顺序流转，取走时按实际页数每页 2 元计算应收金额。',
    tables: [{
      key: 'jobs',
      label: '打印单',
      fields: [
        {key: 'title', label: '文档', type: 'text'},
        {key: 'estPages', label: '预估页数', type: 'integer'},
        {key: 'actualPages', label: '实际页数', type: 'integer', default: 0},
        {key: 'fee', label: '应收（元）', type: 'integer', default: 0},
        {key: 'stage', label: '状态', type: 'text', default: '待印'},
      ],
    }],
    actions: [
      {
        key: 'create',
        label: '登记打印单',
        inputs: [
          {key: 'title', label: '文档', type: 'text'},
          {key: 'estPages', label: '预估页数', type: 'integer', min: 1},
        ],
        effects: [{op: 'insert', table: 'jobs', values: {title: 'title', estPages: 'estPages'}}],
      },
      {
        key: 'markReady',
        label: '标记印好',
        inputs: [{key: 'jobId', label: '打印单', type: 'text', ref: 'jobs'}],
        checks: [{when: "find(jobs, j => j.id == jobId).stage == '待印'", message: '仅待印订单可标记印好。'}],
        effects: [{op: 'update', table: 'jobs', where: 'id == jobId', set: {stage: "'印好'"}}],
      },
      {
        key: 'pickup',
        label: '取走结账',
        inputs: [
          {key: 'jobId', label: '打印单', type: 'text', ref: 'jobs'},
          {key: 'actualPages', label: '实际页数', type: 'integer', min: 1},
        ],
        checks: [{when: "find(jobs, j => j.id == jobId).stage == '印好'", message: '须先印好才能取走。'}],
        effects: [{op: 'update', table: 'jobs', where: 'id == jobId', set: {stage: "'取走'", actualPages: 'actualPages', fee: 'actualPages * 2'}}],
      },
    ],
    examples: [{
      name: '顺序流转并按实印页数计费',
      steps: [
        {action: 'create', input: {id: 'j1', title: '讲义', estPages: 10}, expect: 'allowed'},
        {action: 'pickup', input: {jobId: 'j1', actualPages: 12}, expect: 'denied'},
        {action: 'markReady', input: {jobId: 'j1'}, expect: 'allowed'},
        {action: 'pickup', input: {jobId: 'j1', actualPages: 17}, expect: 'allowed'},
      ],
    }],
  };
  const {read, run} = mountRulesTrial(t, text, spec);
  const bill=read().businessCheck?.checks.find(c=>c.path==='unitRate');
  assert.equal(bill?.status,'passed',JSON.stringify(bill));
  assert.equal(bill.probes.second,14);assert.equal(bill.probes.skip,'denied');
  for(const fee of ['14','estPages * 2','actualPages * 3']){
    const wrong=structuredClone(spec);
    wrong.actions[2].effects[0].set.fee=fee==='estPages * 2'?"find(jobs, j => j.id == jobId).estPages * 2":fee;
    const trial=mountRulesTrial(t,text,wrong).read();assert.equal(trial.flowCheck.status,'passed');
    assert.equal(trial.businessCheck.status,'failed',JSON.stringify(trial.businessCheck));
  }
  assert.equal(run('create', {id: 'p1', title: '合同', estPages: 10}).last.status, 'allowed');
  const beforeSkip = read().worldHash;
  assert.equal(run('pickup', {jobId: 'p1', actualPages: 17}).last.status, 'denied');
  assert.equal(read().worldHash, beforeSkip);
  assert.equal(run('markReady', {jobId: 'p1'}).last.status, 'allowed');
  assert.equal(run('pickup', {jobId: 'p1', actualPages: 17}).last.status, 'allowed');
  const beforeRepeat = read().worldHash;
  assert.equal(run('pickup', {jobId: 'p1', actualPages: 5}).last.status, 'denied');
  assert.equal(read().worldHash, beforeRepeat);

  const row = read().linkedRecords.tables[0].rows.find(r => r.id === 'p1');
  assert.equal(row.stage, '取走');
  assert.equal(row.actualPages, 17);
  assert.equal(row.fee, 34);
});

// ---------------------------------------------------------------------------
// 3. Two-way shift swap atomic multi-record + cross-record invariants + revision
// ---------------------------------------------------------------------------
const shiftText = '双向调班，交换后双方每周夜班均不超过两次，不得连续两晚夜班，锁定日期不能调换。';
const makeShiftRules = (includeNoConsecutive = true) => ({
  title: '双向调班',
  summary: '原子交换两名员工班次，强制校验锁定、周夜班上限及连晚限制。',
  tables: [{
    key: 'shifts',
    label: '班表',
    fields: [
      {key: 'staff', label: '员工', type: 'text'},
      {key: 'week', label: '周次', type: 'integer'},
      {key: 'day', label: '日序', type: 'integer'},
      {key: 'isNight', label: '夜班', type: 'bool', default: false},
      {key: 'locked', label: '已锁定', type: 'bool', default: false},
    ],
  }],
  actions: [
    {
      key: 'addShift',
      label: '排班',
      inputs: [
        {key: 'id', label: '编号', type: 'text'},
        {key: 'staff', label: '员工', type: 'text'},
        {key: 'week', label: '周次', type: 'integer', min: 1},
        {key: 'day', label: '日序', type: 'integer', min: 1},
        {key: 'isNight', label: '夜班', type: 'bool'},
        {key: 'locked', label: '已锁定', type: 'bool'},
      ],
      effects: [{
        op: 'insert', table: 'shifts',
        values: {id: 'id', staff: 'staff', week: 'week', day: 'day', isNight: 'isNight', locked: 'locked'},
      }],
    },
    {
      key: 'swap',
      label: '互换班次',
      inputs: [
        {key: 'firstId', label: '班次一', type: 'text', ref: 'shifts'},
        {key: 'secondId', label: '班次二', type: 'text', ref: 'shifts'},
      ],
      let: {
        first: 'find(shifts, s => s.id == firstId)',
        second: 'find(shifts, s => s.id == secondId)',
      },
      checks: [
        {when: 'firstId != secondId', message: '请选择两班不同的班次。'},
        {when: '!first.locked && !second.locked', message: '锁定日期不能调换。'},
      ],
      effects: [{
        op: 'update', table: 'shifts',
        cases: [
          {when: 'id == firstId', set: {staff: 'second.staff'}},
          {when: 'id == secondId', set: {staff: 'first.staff'}},
        ],
      }],
    },
  ],
  invariants: [
    {
      key: 'weeklyNightCap',
      label: '每人每周夜班不超过两次',
      when: 'every(shifts, s => !s.isNight || count(shifts, o => o.staff == s.staff && o.week == s.week && o.isNight) <= 2)',
    },
    ...(includeNoConsecutive ? [{
      key: 'noConsecutiveNight',
      label: '不得连续两晚夜班',
      when: 'every(shifts, s => !s.isNight || !exists(shifts, o => o.staff == s.staff && o.isNight && o.day == s.day + 1))',
    }] : []),
  ],
  examples: [{
    name: '双向合规交换',
    steps: [
      {action: 'addShift', input: {id: 's1', staff: '甲', week: 1, day: 1, isNight: true, locked: false}, expect: 'allowed'},
      {action: 'addShift', input: {id: 's2', staff: '乙', week: 1, day: 4, isNight: false, locked: false}, expect: 'allowed'},
      {action: 'swap', input: {firstId: 's1', secondId: 's2'}, expect: 'allowed'},
    ],
  }],
});

test('two-way shift swap enforces atomic cross-record invariants, rollback, picker binding, and selective invariant removal', async t => {
  const rulesV1 = makeShiftRules(true);
  const {dir, read, run} = mountRulesTrial(t, shiftText, rulesV1);

  const add = (id, staff, week, day, isNight, locked = false) =>
    assert.equal(run('addShift', {id, staff, week, day, isNight, locked}).last.status, 'allowed');

  // Seed:
  // 甲: day 1 (night), day 3 (day), day 6 (locked night)
  // 乙: day 1 (day), day 4 (night), day 7 (night) -> already 2 nights in week 1
  // 丙: day 2 (night) -> unrelated row must remain untouched
  add('a_d1', '甲', 1, 1, true);
  add('a_d3', '甲', 1, 3, false);
  add('a_d6', '甲', 1, 6, true, true);
  add('b_d1', '乙', 1, 1, false);
  add('b_d4', '乙', 1, 4, true);
  add('b_d7', '乙', 1, 7, true);
  add('c_d2', '丙', 1, 2, true);

  const getRows = () => read().linkedRecords.tables[0].rows;
  const staffOf = id => getRows().find(r => r.id === id).staff;

  // Verify picker bindings for both swap inputs
  assert.equal(read().linkedRecords.pickers['rules.swap.firstId'], 'query.rules.shifts');
  assert.equal(read().linkedRecords.pickers['rules.swap.secondId'], 'query.rules.shifts');

  // 1. Denied: ONLY 乙 would exceed 2 weekly nights (swap a_d1 [night] with b_d1 [day])
  const beforeCap = read().worldHash;
  const capRes = run('swap', {firstId: 'a_d1', secondId: 'b_d1'});
  assert.equal(capRes.last.status, 'denied');
  assert.ok(capRes.last.reasonCodes.includes('CONSTRAINT_VIOLATION'));
  assert.equal(read().worldHash, beforeCap);
  assert.equal(staffOf('a_d1'), '甲');
  assert.equal(staffOf('b_d1'), '乙');

  // 2. Denied: locked shift cannot be swapped
  const beforeLock = read().worldHash;
  const lockRes = run('swap', {firstId: 'a_d6', secondId: 'b_d1'});
  assert.equal(lockRes.last.status, 'denied');
  assert.equal(read().worldHash, beforeLock);

  // 3. Denied: consecutive nights (丁 has day 2 night + day 5 day -> swap a_d1 [甲, day 1 night] with d_d5 -> 丁 gets day 1 + day 2 nights!)
  add('d_d2', '丁', 1, 2, true);
  add('d_d5', '丁', 1, 5, false);
  const beforeConsec = read().worldHash;
  const consecRes = run('swap', {firstId: 'a_d1', secondId: 'd_d5'});
  assert.equal(consecRes.last.status, 'denied');
  assert.ok(consecRes.last.reasonCodes.includes('CONSTRAINT_VIOLATION'));
  assert.ok(consecRes.last.notices.some(n => n.includes('连续')));
  assert.equal(read().worldHash, beforeConsec);
  assert.equal(staffOf('a_d1'), '甲');
  assert.equal(staffOf('d_d5'), '丁');

  // 4. Allowed: valid atomic swap (a_d1 [甲, day 1 night] <-> b_d4 [乙, day 4 night])
  //    甲 ends with d4(N) + d6(N); 乙 ends with d1(N) + d7(N); 丙 untouched
  const okSwap = run('swap', {firstId: 'a_d1', secondId: 'b_d4'});
  assert.equal(okSwap.last.status, 'allowed');
  assert.equal(staffOf('a_d1'), '乙');
  assert.equal(staffOf('b_d4'), '甲');
  assert.equal(staffOf('c_d2'), '丙');

  // 5. Follow-up preview & adopt: remove ONLY consecutive-night invariant
  const spaceRec = readSpaceRecord(dir).space;
  const installHash = spaceRec.events.findLast(e => e.kind === 'space_draft_installed')?.draftHash ?? 'manual';
  recordInstalledTurn(dir, installHash, rulesV1);
  const {revision, hash} = read().working, working = {revision, hash};
  const rulesV2 = makeShiftRules(false);
  const modelClient = {chat: async () => ({content: JSON.stringify({rules: rulesV2})})};
  const preview = await changeLinkedDisplay(dir, {
    mode: 'preview', working, text: '取消不得连续两晚夜班的限制，保留周上限和锁定。',
  }, {projectId: 'p2', modelClient});
  assert.equal(preview.checks.status, 'passed');
  await changeLinkedDisplay(dir, {
    mode: 'adopt', working, text: '取消不得连续两晚夜班的限制，保留周上限和锁定。',
    receipt: preview.receipt, requestId: 'adopt.' + randomUUID(),
  }, {projectId: 'p2'});

  // Existing rows preserved; consecutive-night swap (a_d1 [乙, day 1 night] <-> d_d5 [丁, day 5 day]) now allowed!
  // 丁 gets day 1 + day 2 nights; 乙 has only day 7 night
  assert.equal(run('swap', {firstId: 'a_d1', secondId: 'd_d5'}).last.status, 'allowed');
  assert.equal(staffOf('a_d1'), '丁');
  assert.equal(staffOf('d_d5'), '乙');
  // Still rejects locked shift!
  assert.equal(run('swap', {firstId: 'a_d6', secondId: 'd_d5'}).last.status, 'denied');
  // Still rejects weekly night cap > 2!
  add('e_d4', '戊', 1, 4, true);
  add('e_d6', '戊', 1, 6, true);
  assert.equal(run('swap', {firstId: 'd_d5', secondId: 'e_d4'}).last.status, 'allowed');
  // Now 乙 has 2 nights (b_d7, e_d4); swapping b_d1 [乙, day] with e_d6 [戊, night] would give 乙 3 nights -> DENIED!
  const beforeCap2 = read().worldHash;
  assert.equal(run('swap', {firstId: 'b_d1', secondId: 'e_d6'}).last.status, 'denied');
  assert.equal(read().worldHash, beforeCap2);
});

// ---------------------------------------------------------------------------
// 4. Single-capability controls & half-prototype rejection + lossless handoff
// ---------------------------------------------------------------------------
test('coverage audit passes single-capability controls and rejects incomplete half-prototypes with lossless shortcut handoff', async () => {
  const create = (...replies) => {
    const handoffs = [];
    const api = withUnifiedIntake({
      modelClient: {async chat() { return {content: JSON.stringify(replies.shift())}; }},
      prepareIntake: async packet => { handoffs.push(packet); return {fallback: true, shortcut: packet.shortcut}; },
      draft: async packet => { handoffs.push(packet); return {fallback: true, shortcut: packet.shortcut}; },
    }, {openDecisions: true});
    return {api, handoffs};
  };

  // Single-capability control: booking only
  const bookingOnly = {allocation: {kind: 'interval', title: '琴房预约', resource: '琴房', release: true}};
  const c1 = create(bookingOnly);
  const r1 = await c1.api.prepareIntake({text: '共享琴房预约，每场结束后留 5 分钟打扫。'});
  assert.equal(r1.fallback, undefined);
  assert.ok(r1.receipt?.draftHash);

  // Single-capability control: calc only
  const calcOnly = {tool: {kind: 'worksheet', title: '计费试算', inputs: [{key: 'mins', label: '时长', unit: '分钟', min: 1, whole: true}], outputs: [{key: 'fee', label: '费用', unit: '元', formula: 'ceil(mins/30)*20', digits: 0}]}};
  const c2 = create(calcOnly);
  const r2 = await c2.api.prepareIntake({text: '按实际使用时长，每半小时 20 元，不足半小时算半小时。'});
  assert.equal(r2.fallback, undefined);
  assert.ok(r2.receipt?.draftHash);

  // Half-prototype 1: practice room + reserve-only -> rejected with missing computation & lifecycle-action
  const h1 = create(bookingOnly);
  const res1 = await h1.api.prepareIntake({text: practiceRoomText});
  assert.equal(res1.fallback, true);
  assert.equal(res1.shortcut.reason, 'unrepresented');
  assert.ok(res1.shortcut.fragments?.allocation);
  assert.ok(res1.shortcut.missing.some(m => m.kind === 'computation'));
  assert.ok(res1.shortcut.missing.some(m => m.kind === 'lifecycle-action'));

  // Half-prototype 2: practice room + calc-only -> rejected with missing schedule-conflict & lifecycle-action
  const h2 = create(calcOnly);
  const res2 = await h2.api.prepareIntake({text: practiceRoomText});
  assert.equal(res2.fallback, true);
  assert.ok(res2.shortcut.fragments?.tool);
  assert.ok(res2.shortcut.missing.some(m => m.kind === 'schedule-conflict'));
  assert.ok(res2.shortcut.missing.some(m => m.kind === 'lifecycle-action'));

  // Half-prototype 3: practice room + disconnected {allocation, tool} -> rejected preserving BOTH fragments
  const h3 = create({allocation: bookingOnly.allocation, tool: calcOnly.tool});
  const res3 = await h3.api.prepareIntake({text: practiceRoomText});
  assert.equal(res3.fallback, true);
  assert.ok(res3.shortcut.fragments?.allocation);
  assert.ok(res3.shortcut.fragments?.tool);
  assert.ok(res3.shortcut.missing.some(m => m.kind === 'linked-operations'));

  // Half-prototype 4: print pickup + sequenceFlow only -> rejected missing computation
  const seqOnly = {tool: {kind: 'sequenceFlow', title: '打印', item: '订单', states: ['待印', '印好', '取走'], reopen: 0, reason: false}};
  const h4 = create(seqOnly);
  const res4 = await h4.api.prepareIntake({text: '打印取件按待印→印好→取走顺序进行，取走时按实际页数每页 2 元计费。'});
  assert.equal(res4.fallback, true);
  assert.ok(res4.shortcut.fragments?.tool);
  assert.ok(res4.shortcut.missing.some(m => m.kind === 'computation'));

  // Half-prototype 5: shift swap + plain collection -> rejected missing multi-record-atomic
  const plainList = {collection: {title: '班表', record: '班次', fields: [{label: '员工', kind: 'text', required: true}], states: [], edit: true, remove: false}};
  const h5 = create(plainList);
  const res5 = await h5.api.prepareIntake({text: shiftText});
  assert.equal(res5.fallback, true);
  assert.ok(res5.shortcut.missing.some(m => m.kind === 'multi-record-atomic'));

  // Direct audit check for unrelated valid single collection
  assert.equal(auditCoverage('记一下书名和作者，可修改。', {id: 'space.llm.collection', base: {model: {actions: []}}}).ok, true);
});

// ---------------------------------------------------------------------------
// 5. Security: reject arbitrary JS, forbidden identifiers, variable shadowing
// ---------------------------------------------------------------------------
test('rule-expression rejects arbitrary JS, forbidden identifiers, and lambda shadowing', () => {
  const tables = new Map([['items', {fieldId: 'field.rules.items', columns: new Map([['id', {}], ['x', {}]])}]]);
  for (const expr of [
    '(() => 1)()',
    'process.exit(1)',
    'eval("1+1")',
    'items.__proto__',
    'constructor.name',
    'Function("return 1")()',
    'exists(items, r => exists(items, r => r.id == "a"))',
  ]) {
    assert.throws(() => compileRuleExpression(expr, {tables}), `should reject: ${expr}`);
  }
  assert.deepEqual(compileRuleExpression('process',{tables,inputs:new Map([['process',{inputId:'action.process'}]])}),{input:'action.process'});
  const rowTables=new Map([['items',{fieldId:'field.rules.items',columns:new Map([['process',{}]])}]]);
  assert.deepEqual(compileRuleExpression('process',{tables:rowTables,implicitRow:{varName:'row',tableKey:'items'}}),{get:{record:{var:'row'},fieldId:'process'}});
  assert.throws(()=>compileRuleExpression('process.exit(1)',{tables}),/Unknown identifier 'process'/);
  assert.throws(()=>compileRuleExpression('window.document',{tables}),/Forbidden identifier/);
});

test('coordinator-v2 forwards shortcut on both intake and draft paths', () => {
  const src = fs.readFileSync(path.join(HERE, '../server/requirements/space/agents/workflow/v2/coordinator-v2.mjs'), 'utf8');
  assert.ok(src.includes("(intent==='intake'||intent==='draft')&&nativeOptions?.shortcut"));
  assert.ok(src.includes('...(options.shortcut?{shortcut:options.shortcut}:{})'));
});

test('withUnifiedIntake accepts composable rules in both default unified and open modes', async () => {
  const rules = makePracticeRoomRules(20);
  for (const openDecisions of [false, true]) {
    const api = withUnifiedIntake({
      modelClient: {async chat() { return {content: JSON.stringify({rules})}; }},
      prepareIntake: async () => ({fallback: true}),
      draft: async () => ({fallback: true}),
    }, {openDecisions});
    const intake = await api.prepareIntake({text: practiceRoomText});
    assert.equal(intake.fallback, undefined);
    assert.deepEqual(intake.questions, []);
    assert.ok(intake.receipt?.draftHash);
    const built = await api.draft({text: practiceRoomText, sourceBundle: {userMessages: [practiceRoomText]}});
    assert.equal(built.draft.domain, 'rules');
    assert.equal(built.validation.ok, true);
    const reviewed = await api.reviewCandidate({draft: built.draft});
    assert.equal(reviewed.ok, true);
    assert.equal(reviewed.semanticAudit, false);
    assert.equal(reviewed.independentVerification, false);
    assert.equal(reviewed.coverageAudit.ok, true);
  }
});

test('post-clarification openDecisions fallback preserves answers, fragments, and missing together', async () => {
  const firstText = '我想做个共享琴房的小工具，能约时间，离开时结账。';
  const question = {text: '离开时按什么依据结算？', options: ['按实际使用时长，每半小时 20 元，不足半小时算半小时，留 5 分钟打扫。', '按预约时长结算。'], reason: '按实际使用更公平。'};
  const answerText = '按实际使用时长，每半小时 20 元，不足半小时算半小时，给下一个人留 5 分钟打扫，打扫不计费。提前离开也保留到原预约结束，再开始清扫。';
  const disconnected = {
    allocation: {kind: 'interval', title: '琴房预约', resource: '琴房', release: false, gapMinutes: 5},
    tool: {kind: 'worksheet', title: '计费', inputs: [{key: 'mins', label: '时长', unit: '分钟', min: 1, whole: true}], outputs: [{key: 'fee', label: '费用', unit: '元', formula: 'ceil(mins/30)*20', digits: 0}]},
  };
  const replies = [{decisions: [question]}, disconnected];
  const api = withUnifiedIntake({
    modelClient: {async chat() { return {content: JSON.stringify(replies.shift())}; }},
    prepareIntake: async packet => ({fallback: true, shortcut: packet.shortcut}),
    draft: async packet => ({fallback: true, shortcut: packet.shortcut}),
  }, {openDecisions: true});
  const intake = await api.prepareIntake({text: firstText});
  assert.equal(intake.questions.length, 1);
  const q = intake.questions[0];
  const payload = {text: firstText};
  const builtIntake = buildInitialIntake({projectId: 'p', requestId: 'r1', questions: intake.questions, inputHash: canonicalHash(payload), frozenContext: {userMaterials: []}});
  const original = {text: firstText, payload, requestId: 'r1', initialIntake: {userMaterials: []}, status: 'intake-clarification', result: {intake: builtIntake}};
  const s = initialIntakeSources(original, [{questionId: q.id, text: answerText}]);
  const sourceBundle = {userMessages: [{id: 'source.user.1', text: firstText}, ...s.userMessages], knowledge: s.questions};
  const fallback = await api.draft({text: firstText + '\n' + answerText, sourceBundle});
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.shortcut.reason, 'unrepresented');
  assert.equal(fallback.shortcut.answers.answer, answerText);
  assert.ok(fallback.shortcut.fragments?.allocation);
  assert.ok(fallback.shortcut.fragments?.tool);
  assert.ok(fallback.shortcut.missing.some(m => m.kind === 'linked-operations'));
});

test('one intake correction can fix a broken expression, not erase an action or a negative case', async () => {
  async function attempt(modify) {
    const before = makePracticeRoomRules();
    before.actions[1].effects[0].set.fee = 'divCeil(actualMin, 30) * missing';
    const after = makePracticeRoomRules();
    modify(after);
    let calls = 0;
    const api = withUnifiedIntake({
      modelClient: {async chat() {
        return {content: JSON.stringify({rules: ++calls === 1 ? before : after})};
      }},
      prepareIntake: async packet => ({fallback: true, shortcut: packet.shortcut}),
    });
    const result = await api.prepareIntake({text: practiceRoomText});
    assert.equal(calls, 2);
    return result;
  }
  assert.ok((await attempt(() => {})).receipt?.draftHash);
  assert.equal((await attempt(p => p.actions.pop())).fallback, true);
  assert.equal((await attempt(p => {p.examples[0].steps[1].expect = 'allowed';})).fallback, true);
  assert.equal((await attempt(p => p.actions[1].checks.pop())).fallback, true);
});

test('fixture-only correction can collapse an anonymous copy but cannot change the rules, data or a refusal', () => {
  const corrected = makePracticeRoomRules(), original = structuredClone(corrected);
  const copy = structuredClone(original.examples[0].steps[0]);
  delete copy.input.id;
  original.examples[0].steps.unshift(copy);
  assert.ok(sameRepairContract(original, corrected));
  assert.equal(sameRepairContract(original, makePracticeRoomRules(100)), false);
  copy.input.day = '2026-12-24';
  assert.equal(sameRepairContract(original, corrected), false);
  copy.input.day = '2026-12-19';
  copy.expect = 'denied';
  assert.equal(sameRepairContract(original, corrected), false);
});

test('a selector must address exactly one row; no-op, multiple, repeated and missing targets never write', t => {
  const spec = makeShiftRules();
  // No model-supplied distinctness check: the generated command must still enforce this.
  spec.actions[1].checks.shift();
  spec.actions.push({key:'remove',label:'删除一班',inputs:[{key:'name',label:'员工姓名',type:'text'}],
    effects:[{op:'delete',table:'shifts',where:'staff == name'}]});
  const {run, read} = mountRulesTrial(t, shiftText, spec);
  const add = (id, day) => run('addShift', {id, staff: '同名', week: 1, day, isNight: true, locked: false});
  assert.equal(add('a',1).last.status, 'allowed');
  assert.equal(add('b',3).last.status, 'allowed');
  const before = read().worldHash;
  for (const result of [run('remove',{name:'没有'}), run('remove',{name:'同名'}), add('a',5),
    run('swap',{firstId:'a',secondId:'a'}),run('swap',{firstId:'a',secondId:'missing'})]) {
    assert.equal(result.last.status, 'denied');
    assert.equal(result.worldHash, before);
  }
  assert.equal(read().worldHash, before);
});

test('let expressions cannot capture a surrounding predicate row, and a broken calculation is not a refusal', () => {
  const spec = makeShiftRules();
  spec.actions[1].let.leaked = 'p.day';
  spec.actions[1].checks.push({when:'exists(shifts, p => p.day == leaked)'});
  assert.throws(() => compileComposableRules(shiftText, spec), /Unknown identifier 'p'/);
  const rules = makePracticeRoomRules();
  rules.actions[1].effects[0].set.fee = 'divCeil(actualMin, actualMin - actualMin)';
  rules.examples[0].steps[2].expect = 'denied';
  const {draft} = compileComposableRules(practiceRoomText, rules);
  const {space} = compileDraft(draft);
  assert.equal(validateCompiledSpace(space).ok, false);
});

test('changing a rule cannot silently swap existing trial identities', t => {
  const spec = makePracticeRoomRules();
  spec.roles = ['前台', '学员'];
  const {dir} = mountRulesTrial(t, practiceRoomText, spec);
  spec.roles.reverse();
  assert.throws(() => proposeComposableChange(readSpaceRecord(dir).space, {
    nextRules: spec, candidateId:'role-switch', text:'改一下单价',
  }), e => e.code === 'EVOLUTION_REQUEST_INVALID');
});

test('generated row targeting and housekeeping arithmetic are not evidence of requested business rules', () => {
  const check = (text, rules) => {
    const {draft} = compileComposableRules(text, rules);
    return auditCoverage(text, compileDraft(draft).space, {rules}).missing.map(item => item.kind);
  };
  const noRate = makePracticeRoomRules();
  noRate.actions[1].effects[0].set.fee = 0;
  noRate.actions[1].effects[0].set.endMin = 'endMin + 5';
  assert.ok(check(practiceRoomText, noRate).includes('computation'));
  const exchange = makeShiftRules();
  exchange.invariants = [];
  const text = '选两条记录对调，每人每周最多两次。';
  assert.ok(check(text, exchange).includes('multi-record-atomic'));
  assert.deepEqual(check(text, makeShiftRules()), []);
});

test('a clock endpoint accepts explicit minute-of-day notation, not an elapsed duration', () => {
  for (const name of ['实际离场（当日分钟数）','实际开始（HH:mm，分钟数）','Start (minutes since midnight)']) {
    assert.equal(clockField({name, type:'integer'}), true);
    assert.equal(clockLabel(name), name.split(/[（(]/u)[0].trim());
  }
  assert.equal(clockField({name:'实际使用（分钟数）', type:'integer'}), false);
  assert.equal(clockLabel('时长（分钟）'), '时长（分钟）');
});

test('early checkout is a separate decision from billing: ask once, never borrow a suggestion as a fact', async t=>{
  const open=practiceRoomText.split('提前离场')[0];
  const api=withUnifiedIntake({modelClient:{async chat(){assert.fail('no request needed for the unresolved policy');}}});
  const intake=await api.prepareIntake({text:open});assert.equal(intake.questions.length,1);
  const q=intake.questions[0];assert.match(q.text,/提前/);assert.equal(q.recommendation.kind,'ai');
  assert.match(q.options[0].text,/释放/);assert.match(q.options[1].text,/保留/);
  const view=source=>mountRulesTrial(t,source,makePracticeRoomRules()).read().businessCheck;
  assert.equal(view(open)?.status,'unmeasured');
  const keep=view(open+q.options[1].text);assert.equal(keep?.status,'passed',JSON.stringify(keep));
  const wrong=view(open+q.options[0].text);assert.equal(wrong?.status,'failed',JSON.stringify(wrong));
  assert.equal(wrong.checks.find(c=>c.path==='releaseWindow')?.reason,'unexpected-denial');
  assert.equal(wrong.checks.find(c=>c.path==='timeCharge')?.status,'passed');
});

test('a hold must remain in force up to its last minute, not just at the end of the cleaning interval',t=>{
  const rules=makePracticeRoomRules();
  rules.actions[0].checks[1].when='!exists(bookings, b => b.room == room && b.day == day && b.startMin < endMin + 5 && startMin < if(b.settled, b.startMin + b.actualMin + 6, b.endMin + 5))';
  const input=practiceRoomText.split('提前离场')[0]+'提前离场保留原时段。';
  const t1=mountRulesTrial(t,input,rules).read();assert.equal(t1.flowCheck.status,'passed');
  const c=t1.businessCheck.checks.find(c=>c.path==='releaseWindow');assert.equal(c.status,'failed');assert.equal(c.at,'beforeEnd');
});

test('a simple by-item charge uses a uniquely identified quantity and a money column, not a coincidental numeric field',t=>{
  const source='登记寄存收费，每件3元。';
  const plan={title:'物品寄存',summary:'按件收费',tables:[{key:'receipts',label:'收费',fields:[
    {key:'size',label:'数量',type:'integer'}, {key:'amount',label:'应收金额（元）',type:'integer'}]}],
    actions:[{key:'record',label:'收费',inputs:[{key:'num',label:'数量',type:'integer'}],effects:[
      {op:'insert',table:'receipts',values:{size:'num',amount:'num * 3'}}]}],
    examples:[{name:'一件物品',steps:[{action:'record',input:{id:'T',num:1},expect:'allowed'}]}]};
  const report=()=>mountRulesTrial(t,source,plan).read().businessCheck;
  assert.equal(report().status,'passed');assert.deepEqual(report().checks[0].probes,{first:9,second:21});
  plan.actions[0].effects[0].values.amount='num * 4';assert.equal(report().checks[0].reason,'amount');
  plan.tables[0].fields[1].label='应收金额（分）';assert.equal(report().status,'unmeasured');
});

test('entering elapsed minutes cannot verify a requirement to record actual clock times',t=>{
  const input=practiceRoomText+'需要记录实际开始时间和实际离场时间。';
  const trial=mountRulesTrial(t,input,makePracticeRoomRules()).read();assert.equal(trial.flowCheck.status,'passed');
  assert.equal(trial.businessCheck.status,'failed');assert.equal(trial.businessCheck.checks.find(c=>c.path==='releaseWindow').reason,'manual-duration');
});

// The old and new sides must start with the same in-flight work. In a preview
// the user can test the proposed rule; they are not accepting it by doing so.
async function compareBookings(t, rules, text = '每半小时改收25元，已结过的账别动，之前还没结的也按新价。其他不变。') {
  const initial = makePracticeRoomRules(20);
  const {dir, read, run} = mountRulesTrial(t, practiceRoomText, initial);
  recordInstalledTurn(dir, 'test-draft', initial);
  for (const room of ['K', 'M']) {
    assert.equal(run('reserve', {id:room, room, day:'2026-12-20', startMin:600, endMin:690}).last.status,'allowed');
  }
  run('checkout', {bookingId:'K', actualMin:31});
  const {working:{hash, revision}} = read();
  const modelClient = {chat:async()=>({content:JSON.stringify({rules})})};
  const preview = await changeLinkedDisplay(dir,{mode:'preview',working:{hash,revision},text},{projectId:'p',modelClient});
  const side = (side='new') => ({comparison:preview.comparison,side});
  const see = value => readPrototypeTrial(dir,side(value));
  function charge(id, duration, which) {
    const {version,revision} = see(which);
    const body={requestId:randomUUID(),version,expectedRevision:revision,kind:'command',actionId:'action.rules.checkout',
      input:{'rules.checkout.bookingId':id,'rules.checkout.actualMin':duration}};
    const result=updatePrototypeTrial(dir,side(which),body);
    assert.deepEqual(updatePrototypeTrial(dir,side(which),body).last,result.last);
    return result;
  }
  return {read,see,charge,preview};
}

test('in-place preview compares the same input without writing old or live data, including after refresh', async t=>{
  const {read,see,charge}=await compareBookings(t,makePracticeRoomRules(25));
  const before=read().worldHash;
  assert.equal(see('old').worldHash,before);
  assert.equal(see().worldHash,before);
  assert.equal(see('old').last,null);
  assert.deepEqual(see('old').inputs,{});
  const no=charge('K',35);assert.equal(no.worldHash,before);
  assert.deepEqual(no.last.ruleComparison,{original:'denied',preview:'denied'});
  const yes=charge('M',31);
  assert.deepEqual(yes.last.ruleComparison,{original:'allowed',preview:'allowed',value:{label:'费用（元）',original:40,preview:50}});
  assert.deepEqual(see().last,yes.last);
  assert.equal(see('old').worldHash,before);assert.equal(read().worldHash,before);
  const old=charge('M',31,'old');assert.equal(old.last.ruleComparison,undefined);
  assert.equal(old.linkedRecords.tables[0].rows.find(r=>r.id==='M').fee,40);
  assert.equal(see().linkedRecords.tables[0].rows.find(r=>r.id==='M').fee,50);
  assert.equal(read().worldHash,before);assert.equal(read().last.ruleComparison,undefined);
});

test('side-by-side trial distinguishes relaxed / tightened guards from data differences',async t=>{
  const revised=makePracticeRoomRules();
  revised.actions[1].checks=[{when:'actualMin <= 50',message:'最多 50 分钟'}];
  const {charge,see,read}=await compareBookings(t,revised,'改为最多 50 分钟，允许重新结账。');
  const before=see().worldHash;
  assert.deepEqual(charge('M',51).last.ruleComparison,{original:'allowed',preview:'denied'});
  assert.equal(see().worldHash,before);
  assert.deepEqual(charge('K',30).last.ruleComparison,{original:'denied',preview:'allowed'});
  assert.equal(see('old').worldHash,before);assert.equal(read().worldHash,before);
});

test('no counterfactual when the action or the read contract changes meaning',async t=>{
  for(const edit of [r=>{r.actions[1].inputs[1].label='使用节数'},r=>{r.tables[0].fields.at(-2).label='应付押金'}]){
    const revised=makePracticeRoomRules(30);edit(revised);
    const {charge}=await compareBookings(t,revised,'修改业务单位。');
    const trial=charge('M',31);
    assert.equal(trial.last.status,'allowed');assert.equal(trial.last.ruleComparison,undefined);
  }
});

// Exercise a price edit against records made by the actual predecessor. A
// candidate's own examples or its human-readable summary are not an oracle.
test('old settled, open and unstarted work are measured independently from the fresh rate',async t=>{
  const text='每半小时改收25元，已结过的账别动，之前还没结的也按新价。其他不变。';
  const {see,read}=await compareBookings(t,makePracticeRoomRules(25),text);
  const trial=see(),find=kind=>trial.businessCheck.checks.find(c=>c.path===kind);
  assert.equal(find('timeCharge').status,'passed');assert.equal(find('timeCharge').condition.rate,25);
  assert.equal(find('timeChargeHistory').status,'passed');
  assert.deepEqual(find('timeChargeHistory').probes,{completed:40,pending:50,waiting:25});
  assert.equal(trial.worldHash,read().worldHash);
  const guide=projectUnderstanding(trial, trial.working, {locale:'zh-CN'});
  assert.match(guide.rows.map(r=>r.text).join(' '),/已结.*40.*未结.*50/);
  const opposite=await compareBookings(t,makePracticeRoomRules(25),text.replace('也按新价','仍按原价'));
  const history=opposite.see().businessCheck.checks.find(c=>c.path==='timeChargeHistory');
  assert.equal(history.status,'failed');assert.equal(history.at,'pending');assert.equal(history.probes.pending,50);
  assert.equal(opposite.see().worldHash,opposite.read().worldHash);
});

test('a stale formula never passes a clear price adjustment; a conflict is not a resolved choice',async t=>{
  const wrong=await compareBookings(t,makePracticeRoomRules(20));
  const check=wrong.see().businessCheck.checks.find(c=>c.path==='timeCharge');
  assert.equal(check.status,'failed');assert.equal(check.condition.rate,25);assert.equal(check.probes.first,20);
  const {outcomeClaims}=await import('../server/requirements/space/hci/outcome-claims.mjs');
  const facts=text=>outcomeClaims([{kind:'user_stated',id:'initial',text:practiceRoomText},{kind:'feedback',id:'edit',text}]);
  for(const text of ['每半小时改为25元，已结账不变，之前没结的仍按旧价，也可以按新价。','每半小时改为25元，之前没结的不要按新价。',
    '每半小时改收25元，已结过的别动，未结还没想好。','会员每半小时改为25元，之前未结的按新价。']){
    assert.ok(!facts(text).some(c=>c.kind==='timeChargeHistory'&&!c.uncertain),text);
  }
});

test('a price display never silently drops a simultaneous change to another field',async t=>{
  const revised=makePracticeRoomRules(25);
  revised.actions[1].effects[0].set.room="'Other'";
  const {charge}=await compareBookings(t,revised);
  const result=charge('M',31);assert.equal(result.last.status,'allowed');
  assert.equal(result.linkedRecords.tables[0].rows.find(b=>b.id==='M').room,'Other');
  assert.equal(result.last.ruleComparison,undefined);
});

test('an answer about old bills is independent of the latest rate, including a follow-up answer', async()=>{
  const {outcomeClaims}=await import('../server/requirements/space/hci/outcome-claims.mjs');
  const read=(...changes)=>outcomeClaims([{kind:'user_stated',id:'initial',text:practiceRoomText},...changes.map((text,i)=>({kind:'feedback',id:'edit'+i,text}))]);
  for(const [expected,...edits] of [
    ['original','每半小时改收15元，已结别动，未结清按原价。'],
    ['original','每半小时改收15元，已结别动，还没结按原价，新单按新价。'],
    ['original','每半小时改收15元','已结别动，未结按原价。'],
    ['updated','每半小时改收15元，已结不重算。','未结清的按新价。'],
    ['updated','每半小时改收15元','之前未结的按新价。','已付的保持原样。']]){
    const claims=read(...edits),current=claims.find(x=>x.kind==='timeCharge'),previous=claims.find(x=>x.kind==='timeChargeHistory');
    assert.ok(current&&!current.uncertain&&current.condition.rate===15,edits.join('/'));
    assert.ok(previous&&!previous.uncertain,edits.join('/'));
    assert.equal(previous.condition.previous.rate,20);assert.equal(previous.condition.pending,expected);
    assert.ok(previous.spans.some(s=>s.sourceId==='edit0'));
    assert.ok(previous.spans.some(s=>s.sourceId==='edit'+(edits.length-1)));
  }
  for(const edits of [['每半小时改收15元，已结别动，未结清按原价，新单也按原价。'],
    ['每半小时改收15元，已结别动，还没结按原价。','但未付的也可以按新价。'],
    ['每半小时改收15元，已结别动。','未结清也不要按旧价。'],
    ['每半小时改收15元，已结别动，未结清按原价。','每半小时改收30元。']]){
    assert.equal(read(...edits).some(c=>c.kind==='timeChargeHistory'&&!c.uncertain),false,edits.join('/'));
  }
});

// A request and a measured edit are two facts. Replaying a prior input can
// demonstrate a difference; it cannot certify the user's whole statement.
async function removalPreview(t, initial, text, change, modify=()=>{}) {
  const {dir,read}=mountRulesTrial(t,text,initial);
  recordInstalledTurn(dir,'trial-removal',initial);
  const rules=structuredClone(initial);rules.invariants.pop();modify(rules);
  const {working:{hash,revision},worldHash}=read();
  const modelClient={chat:async()=>({content:JSON.stringify({rules})})};
  const preview=await changeLinkedDisplay(dir,{mode:'preview',working:{hash,revision},text:change},{projectId:'p',modelClient});
  const see=()=>readPrototypeTrial(dir,{comparison:preview.comparison,side:'new'});
  const result=see();assert.deepEqual(see().businessCheck,result.businessCheck);
  assert.equal(read().worldHash,worldHash);assert.equal(result.worldHash,worldHash);
  return result;
}
function adjacentShifts(){
  const before=makeShiftRules();
  const steps=before.examples[0].steps;
  steps.splice(1,0,{action:'addShift',input:{id:'s3',staff:'乙',week:1,day:2,isNight:true,locked:false},expect:'allowed'});
  steps[2].input.isNight=true;steps[3].expect='denied';
  return before;
}
test('a single removed invariant is observed against real predecessor inputs, never promoted to independent coverage',async t=>{
  const text='做值班表。每人每周最多两次夜班，不得连续两晚，锁定的日期不能调换。';
  const trial=await removalPreview(t,adjacentShifts(),text,'取消不能连上两个晚班的限制，每周次数和锁定照旧。',rules=>{rules.examples[0].steps.at(-1).expect='allowed'});
  const report=trial.businessCheck,contrast=report.exampleChange;
  assert.equal(report.status,'unmeasured');assert.ok(report.checks.every(c=>c.status==='unmeasured'));
  assert.ok(contrast);assert.equal(contrast.independent,false);assert.equal(contrast.before,'denied');assert.equal(contrast.after,'allowed');
  assert.equal(contrast.operationId,'action.rules.swap');assert.equal(contrast.removed,'不得连续两晚夜班');
  const view=locale=>projectUnderstanding(trial,trial.working,{locale});
  const lines=view('zh-CN');assert.match(lines.rows.find(r=>r.key==='rule.exampleChange').text,/互换班次.*原来.*拒绝.*现在.*允许/);
  assert.match(lines.rows.find(r=>r.key==='rule.unverifiedClause').text,/另有 1 条/);
  assert.match(lines.rows.find(r=>r.key==='rule.exampleChange').text,/取消不能连上两个晚班/);assert.match(lines.more.join(' '),/锁定的日期不能调换/);
  assert.match(view('en').rows.find(r=>r.key==='rule.exampleChange').text,/refused.*allowed/);
});
const passRules=()=>({title:'入场券登记',summary:'登记入场人数',tables:[{key:'parties',label:'登记',fields:[{key:'size',label:'人数',type:'integer'}]}],
 actions:[{key:'admit',label:'登记人数',inputs:[{key:'num',label:'人数',type:'integer'}],effects:[{op:'insert',table:'parties',values:{size:'num'}}]}],
 invariants:[{key:'cap',label:'一次不能超过五人',when:'every(parties, t => t.size <= 5)'}],examples:[{name:'登记两组',steps:[
   {action:'admit',input:{id:'first',num:3},expect:'allowed'},{action:'admit',input:{id:'second',num:6},expect:'denied'}]}]});
test('a non-roster example uses the previous inputs, not a revised answer or a changed effect',async t=>{
  const old='团体入场券每次登记一组。一次不能超过五人。',edit='取消一次不能超过五人的限制。';
  const trial=await removalPreview(t,passRules(),old,edit,r=>r.examples[0].steps.pop());
  assert.equal(trial.businessCheck.exampleChange?.operationId,'action.rules.admit');
  const other=await removalPreview(t,passRules(),old,edit,r=>{r.examples[0].steps.pop();r.actions[0].effects[0].values.size='num + 1'});
  assert.equal(other.businessCheck.exampleChange,undefined);
  const missing=passRules();missing.examples[0].steps.pop();
  const unchanged=await removalPreview(t,missing,old,edit,r=>r.examples[0].steps.push({action:'admit',input:{id:'next',num:7},expect:'allowed'}));
  assert.equal(unchanged.businessCheck.exampleChange,undefined);
});

test('a misleading replay must not group a different cancellation or hide its replacement',async t=>{
 const original='做值班表。每人每周最多两次夜班，不得连续两晚，锁定的日期不能调换。';
 for(const request of ['取消锁定的日期不能调换的限制，其他照旧。','取消不能连上两个晚班的限制，改为不能连上三个晚班。','取消不能连上两个晚班的限制，周末除外。']){
  const trial=await removalPreview(t,adjacentShifts(),original,request,r=>{r.examples[0].steps.at(-1).expect='allowed'});
  assert.equal(trial.businessCheck.exampleChange,undefined,request);
  assert.ok(trial.businessCheck.checks.some(c=>c.status==='unmeasured'));
 }
});
test('a contradictory future price or negated history cannot certify both a new rate and the scope of old bills',async()=>{
 const {outcomeClaims}=await import('../server/requirements/space/hci/outcome-claims.mjs');
 const edit='每半小时改收15元，已结别动，未结按原价';
 const read=changes=>outcomeClaims([{kind:'user_stated',id:'initial',text:practiceRoomText},...changes.map((text,i)=>({kind:'feedback',id:'edit'+i,text}))]);
 const measured=edits=>['timeCharge','timeChargeHistory'].every(k=>read(edits).some(c=>c.kind===k&&!c.uncertain));
 assert.ok(measured([edit]));
 for(const edits of [[edit+'，新单也按原价。'],[edit+'，新单收20元。'],[edit,'以后按原价收费。'],
  ['每半小时改收15元，已结的不保留原价，未结按原价。'],['每半小时改收15元，已结不用保持原样，未结按新价。']])assert.equal(measured(edits),false,edits.join('/'));
});
import {suggestProcessReview as draftReviewOnly} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleaseSuggestion as getCompiledReview} from '../server/requirements/space/hci/release-workbench.mjs';
function localDraft(read,dir){
  const {working}=read(),result=draftReviewOnly(dir,{workingRevision:working.revision,workingHash:working.hash});
  return {suggestion:getCompiledReview(dir,result.suggestion.hash)};
}
test('local criteria omit generated keys and use the same booking boundaries as the trial',t=>{
  const initial=makePracticeRoomRules(),{dir,read}=mountRulesTrial(t,practiceRoomText,initial);
  recordInstalledTurn(dir,'acceptance-draft',initial);
  const before=read();const {suggestion}=localDraft(read,dir);
  const text=suggestion.contract.acceptance.map(e=>e.text).join('\n');
  assert.doesNotMatch(text,/填写编号|当日分钟数|bookingId/);
  assert.match(text,/30.*20/);assert.match(text,/5\s*分钟/);
  assert.equal(read().worldHash,before.worldHash);assert.equal(suggestion.model.calls,0);
});
function toggles(){
  return {title:'帖子置顶',summary:'编辑在列表内置顶和取消置顶',tables:[{key:'notices',label:'帖子',fields:[{key:'title',label:'标题',type:'text'},{key:'pinned',label:'置顶',type:'bool'}]}],
    actions:[{key:'post',label:'发帖',inputs:[{key:'title',label:'标题',type:'text'}],effects:[{op:'insert',table:'notices',values:{title:'title',pinned:false}}]},
      ...['pin','unpin'].map((key,i)=>({key,label:i?'取消置顶':'置顶',inputs:[{key:'target',label:'帖子',type:'text',ref:'notices'}],effects:[{op:'update',table:'notices',where:'id == target',set:{pinned:i===0}}]}))],
    examples:[{name:'发布并置顶',steps:[{action:'post',input:{id:'a',title:'读书'},expect:'allowed'}, {action:'post',input:{id:'b',title:'读书'},expect:'allowed'},{action:'pin',input:{target:'b'},expect:'allowed'}]}]};
}
test('review can propose a reversible example on the same key; no preview or approval is silently stored',t=>{
  const initial=toggles(),{dir,read}=mountRulesTrial(t,'团队帖子可以发帖、置顶。',initial);
  recordInstalledTurn(dir,'review-draft',initial);
  const before=read(),scenarios=readSpaceRecord(dir).space.trajectories;
  const {suggestion}=localDraft(read,dir);
  assert.deepEqual(readSpaceRecord(dir).space.trajectories,scenarios);assert.equal(read().worldHash,before.worldHash);
  assert.equal(suggestion.model.calls,0);
  const generated=suggestion.contract.specification.scenarios.filter(s=>s.name.includes('系统补例'));
  assert.equal(generated.length,1);const steps=generated[0].steps;
  const undo=steps.find(s=>s.actionId==='action.rules.unpin');assert.equal(undo.actorId,steps[2].actorId);
  assert.deepEqual(undo.expect.state,steps[1].expect.state);assert.equal(undo.input['rules.unpin.target'],'b');
  assert.ok(steps.filter(s=>s.kind==='query'&&s.expect.rows?.length===2).length>=3);
  assert.match(suggestion.contract.acceptance.find(c=>c.id.endsWith('unpin')).text,/补例|请核对/);
});
test('unrelated opposite flags, inaccessible inverses and no-control setups still stop release drafting',t=>{
  for(const change of [r=>{r.actions[2].label='驳回'},r=>{r.actions[2].checks=[{when:"target == 'unknown'",message:'无效'}]},
    r=>{r.examples[0].steps.shift()},r=>{r.actions[2].effects[0].set.title="'另一标题'"}]){
    const initial=toggles();change(initial);
    const {dir,read}=mountRulesTrial(t,'团队帖子可以发帖、置顶。',initial);recordInstalledTurn(dir,'draft-control',initial);
    const before=read();assert.throws(()=>localDraft(read,dir),e=>e.diagnostics?.some(d=>d.code==='RELEASE_SCENARIO_COVERAGE_REQUIRED'));
    assert.equal(read().working.hash,before.working.hash);
  }
});

test('local drafts do not add an allowed undo to a forbidden, withdrawn, conditional, or bulk operation',t=>{
  for(const [request,bulk] of [
    ['团队帖子可以置顶，置顶后不可取消置顶。'],['置顶后请不要再撤销。'],['可以置顶，取消置顶的功能去掉了。'],
    ['允许置顶，但只有管理员可以取消置顶。'],['允许置顶，可不可以取消置顶？'],['团队帖子可以置顶。',true]]){
    const initial=toggles();if(bulk)initial.actions[2].effects[0].where='id == target || pinned == true';
    const {dir,read}=mountRulesTrial(t,request,initial);recordInstalledTurn(dir,'review-constraint',initial);
    const before=read();assert.throws(()=>localDraft(read,dir),e=>e.diagnostics?.some(d=>d.code==='RELEASE_SCENARIO_COVERAGE_REQUIRED'),request);
    assert.equal(read().working.hash,before.working.hash);assert.equal(read().worldHash,before.worldHash);
  }
});

test('a source price and rounding example do not copy a competing price from the tested calculation',t=>{
  const initial=makePracticeRoomRules();
  const {dir,read}=mountRulesTrial(t,practiceRoomText.replace('20 元','17 元'),initial);
  recordInstalledTurn(dir,'price-source',initial);const d=localDraft(read,dir).suggestion;
  const cp=d.contract.acceptance.find(c=>c.id.endsWith('checkout'))??d.contract.acceptance.find(c=>c.text.includes('离场结账'));
  assert.match(cp.text,/30 分钟应收 17 元，31 分钟应收 34 元/);
  assert.doesNotMatch(cp.text,/应收 20|应收 40|已核对/);
});

function longGuard(){
  const checks=Array.from({length:11},(_,i)=>({when:`score != ${i}`,message:`分数不能为 ${i}`}));
  delete checks[7].message;
  checks.push({when:'score <= 30',message:'分数最多为30分，多了不计入。'});
  return {title:'赛场记录',summary:'记录比赛得分',tables:[{key:'results',label:'得分',fields:[{key:'title',label:'项目',type:'text'},{key:'score',label:'得分',type:'integer'}]}],
    actions:[{key:'save',label:'记分',inputs:[{key:'title',label:'项目',type:'text'},{key:'score',label:'得分',type:'integer'}],checks,
      effects:[{op:'insert',table:'results',values:{title:'title',score:'score'}}]}],
    examples:[{name:'记下得分',steps:[{action:'save',input:{id:'a',title:'竞速',score:30},expect:'allowed'},{action:'save',input:{id:'b',title:'拔河',score:31},expect:'denied'}]}]};
}
test('the first failing business condition still has its own notice past the eighth; silent checks and duplicate keys stop at that check',t=>{
  const {read,run,space}=mountRulesTrial(t,'比赛得分不能超过30分。',longGuard());
  const enter=(id,score,title='田径')=>run('save',{id,score,title});const before=read();
  for(const [score,expected] of [[31,'分数最多为30分，多了不计入。'],[0,'分数不能为 0'],[10,'分数不能为 10'],[7,null]]){
    const r=enter('a',score);assert.equal(r.last.status,'denied');assert.deepEqual(r.last.notices,expected?[expected]:[]);
    assert.equal(read().worldHash,before.worldHash);
  }
  assert.match(enter('a',31,'').last.notices.join(''),/请填写.*项目/);
  const result=enter('a',30);assert.equal(result.last.status,'allowed');assert.deepEqual(result.last.notices,[]);
  assert.match(enter('a',31).last.notices.join(''),/编号已存在/);assert.equal(read().worldHash,result.worldHash);
  assert.ok(space.base.model.actions[0].notices.length<=8);
  assert.ok(read().businessRules.some(g=>g.message==='分数最多为30分，多了不计入。'));
});
test('packed denial messages cannot introduce expressions, unbound conditions, or extra status notices',()=>{
  const text='比赛得分不能超过30分。';const {draft}=compileComposableRules(text,longGuard());
  const fields=draft.actions[0].denialMessages;assert.ok(fields?.length>8);
  for(const change of [a=>a.denialMessages[2]={input:'score'},a=>a.denialMessages.push('额外'),a=>a.notices=[],a=>a.denialMessages[3]='',a=>a.guard={literal:{type:'bool',value:false}}]){
    const copy=structuredClone(draft);change(copy.actions[0]);assert.equal(validateDraft(copy,{inputText:text}).valid,false);
    assert.equal(compileDraft(copy).space,null);
  }
});

test('show a bound amount hint next to the editable criteria, without making a model notice the expected result',t=>{
  const input='记比赛分数，上限是30分。',initial=longGuard(),{dir,read}=mountRulesTrial(t,input,initial);
  recordInstalledTurn(dir,'review-hint',initial);const t0=read();
  const d=localDraft(read,dir).suggestion;
  assert.ok(d.evidence.comparison.hints.some(h=>h.operation==='action.rules.save'&&h.message.includes('30分')));
  assert.doesNotMatch(d.contract.acceptance.map(c=>c.text).join(''),/多了不计入/);
  const guide=projectUnderstanding(t0,t0.working,{locale:'zh-CN'});
  assert.ok(guide.rows.some(row=>row.text.includes('30分')&&!/已核对|实测/.test(row.label)));
});
