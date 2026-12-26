import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { openKernel } from '../../../code/kernel/runtime/runtime.mjs';
import { rowHashes } from '../../../code/kernel/row-hashes.mjs';

const archive = 'c1-04-retained';
const request = '我给自己的胶片相机做两个数字计数器。左右各按一下加一，能一起清零。';
const clock = '2026-12-22T00:00:00.000Z';
const originalOutput = `${archive}/raw/01.txt`;
const archivedContract = `${archive}/contract.json`;
const artifact = name => new URL(name, import.meta.url);
const read = name => readFileSync(artifact(name));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const [a, b] = ['owner-a', 'owner-b'].map(id => ({ id, roles: ['owner'] }));
const row = (_id, leftCount, rightCount) => ({ _id, leftCount, rightCount });
const rows = (...values) => ({ status: 'ok', rows: values });

function readPair(kernel, check, actor, expected, label, record = true) {
  check(`${label} · 列表`, kernel.query('myCounter', actor), rows(expected), record);
  check(`${label} · 详情`, kernel.query('myCounter', actor, {}, { id: expected._id }), rows(expected), record);
}

function start(kernel, check, actor, command, left, right) {
  const result = kernel.command(command, actor);
  check(`${actor.id} 首击 ${command}`, result, { status: 'ok', id: result.id });
  check(`${actor.id} 获得正整数编号`, Number.isSafeInteger(result.id) && result.id > 0, true, false);
  readPair(kernel, check, actor, row(result.id, left, right), `${actor.id} 首击后`);
  return result.id;
}

function press(kernel, check, actor, command, id, left, right, record = true) {
  const label = `${actor.id} ${command} → ${left}:${right}`;
  check(label, kernel.command(command, actor, { counterId: id }), { status: 'ok', id }, record);
  readPair(kernel, check, actor, row(id, left, right), label, record);
}

function twoOwners(kernel, check) {
  const first = start(kernel, check, a, 'startWithLeft', 1, 0);
  const second = start(kernel, check, b, 'startWithRight', 0, 1);
  check('两人获得不同编号', first !== second, true);
  return [first, second];
}

function fingerprint(filename) {
  return { databaseSha256: sha256(readFileSync(filename)), businessRows: rowHashes(filename) };
}

function failure(error) {
  return { step: error.step, code: error.code, reason: error.message, expected: error.expected, actual: error.actual };
}

function testCase(directory, contract, id, expectation, verify) {
  const filename = join(directory, `${id}.sqlite`);
  const observations = [];
  let assertions = 0;
  const check = (step, actual, expected, record = true) => {
    assertions++;
    try { assert.deepEqual(actual, expected, step); }
    catch (error) { error.step = step; throw error; }
    if (record) observations.push({ step, actual });
  };
  const open = () => openKernel(contract, { filename, now: clock });
  function reject(kernel, actor, command, input, status, code) {
    const before = fingerprint(filename);
    const label = `${actor.id} ${command} ${String(input.counterId ?? '')}`.trimEnd();
    const result = kernel.command(command, actor, input, { idempotencyKey: `reject-${label}` });
    const after = fingerprint(filename);
    check(label, { result, before, after }, { result: { status, code, ruleId: command }, before, after: before });
  }

  try {
    verify({ check, open, reject, filename });
    return { id, expectation, passed: true, assertions, observations };
  } catch (error) {
    return { id, expectation, passed: false, assertions, observations, failure: failure(error) };
  }
}

function replay(directory, contract) {
  const checks = [];
  function run(id, expectation, verify) {
    checks.push(testCase(directory, contract, id, expectation, verify));
  }

  run('empty', '新库没有试用记录，两人都可直接从任意一侧开始。', ({ open, check, filename }) => {
    using kernel = open();
    check('初始业务表', rowHashes(filename), { counter: [] });
    for (const actor of [a, b]) {
      check(`${actor.id} 空列表`, kernel.query('myCounter', actor), rows());
      const available = kernel.caps(actor).commands.filter(command => command.availability === 'available');
      check(`${actor.id} 首次可操作项`, available.map(command => command.id).sort(), ['startWithLeft', 'startWithRight']);
    }
  });

  for (const [side, left, right] of [['Left', 1, 0], ['Right', 0, 1]]) {
    run(`first-${side.toLowerCase()}`, `首次按 ${side === 'Left' ? '左' : '右'} 一次立即读回 ${left}:${right}。`, ({ open, check }) => {
      using kernel = open();
      start(kernel, check, a, `startWith${side}`, left, right);
    });
  }

  run('independent-increments', '每次只增加被按的一侧，另一侧及记录编号保持原值。', ({ open, check }) => {
    using kernel = open();
    const id = start(kernel, check, a, 'startWithLeft', 1, 0);
    press(kernel, check, a, 'addRight', id, 1, 1);
    press(kernel, check, a, 'addRight', id, 1, 2);
    press(kernel, check, a, 'addLeft', id, 2, 2);
    press(kernel, check, a, 'addLeft', id, 3, 2);
  });

  for (const side of ['Left', 'Right']) {
    const left = side === 'Left';
    const other = left ? 'Right' : 'Left';
    run(`${side.toLowerCase()}-over-99`, `${left ? '左' : '右'}侧逐次通过 98、99、100、101，另一侧保持 1 且仍可按到 2。`, ({ open, check }) => {
      using kernel = open();
      const id = start(kernel, check, a, `startWith${other}`, left ? 0 : 1, left ? 1 : 0);
      for (let count = 1; count <= 101; count++) {
        press(kernel, check, a, `add${side}`, id, left ? count : 1, left ? 1 : count, count >= 98);
      }
      press(kernel, check, a, `add${other}`, id, left ? 101 : 2, left ? 2 : 101);
    });
  }

  run('clear-and-continue', '将同一对非零计数一起清零，重复清零稳定，随后两侧都能继续。', ({ open, check }) => {
    using kernel = open();
    const id = start(kernel, check, a, 'startWithLeft', 1, 0);
    press(kernel, check, a, 'addRight', id, 1, 1);
    press(kernel, check, a, 'addRight', id, 1, 2);
    press(kernel, check, a, 'clearBoth', id, 0, 0);
    press(kernel, check, a, 'clearBoth', id, 0, 0);
    press(kernel, check, a, 'addRight', id, 0, 1);
    press(kernel, check, a, 'addLeft', id, 1, 1);
  });

  run('close-and-reopen', '关闭并重开同一 SQLite 文件后，两人分别读回各自的原编号及非零或已清零的值，并能继续加一。', ({ open, check }) => {
    let first, second;
    {
      using kernel = open();
      [first, second] = twoOwners(kernel, check);
      press(kernel, check, a, 'addRight', first, 1, 1);
      press(kernel, check, a, 'addLeft', first, 2, 1);
      press(kernel, check, b, 'clearBoth', second, 0, 0);
    }
    using reopened = open();
    readPair(reopened, check, a, row(first, 2, 1), '重开 · 甲');
    readPair(reopened, check, b, row(second, 0, 0), '重开 · 乙');
    press(reopened, check, b, 'addLeft', second, 1, 0);
    readPair(reopened, check, a, row(first, 2, 1), '乙操作后 · 甲');
  });

  run('owner-visibility', '同角色的两个人各见自己的计数器，按对方的真实编号也读不到。', ({ open, check }) => {
    using kernel = open();
    const [first, second] = twoOwners(kernel, check);
    press(kernel, check, a, 'addLeft', first, 2, 0);
    press(kernel, check, b, 'addRight', second, 0, 2);
    readPair(kernel, check, a, row(first, 2, 0), '两人写入后 · 甲');
    readPair(kernel, check, b, row(second, 0, 2), '两人写入后 · 乙');
    check('甲读取乙的详情', kernel.query('myCounter', a, {}, { id: second }), rows());
    check('乙读取甲的详情', kernel.query('myCounter', b, {}, { id: first }), rows());
  });

  for (const [id, actor, targetIndex] of [['a-to-b', a, 1], ['b-to-a', b, 0]]) {
    run(id, '对另一人的真实编号加左、加右或清零均拒绝，业务行和数据库字节均不变。', ({ open, check, reject }) => {
      using kernel = open();
      const pairs = twoOwners(kernel, check);
      for (const command of ['addLeft', 'addRight', 'clearBoth']) {
        reject(kernel, actor, command, { counterId: pairs[targetIndex] }, 'denied', 'TARGET');
      }
      readPair(kernel, check, a, row(pairs[0], 1, 0), '拒绝后 · 甲');
      readPair(kernel, check, b, row(pairs[1], 0, 1), '拒绝后 · 乙');
    });
  }

  run('duplicate-start', '已有一对计数器的身份无法再开第二对，任何拒绝均无写入。', ({ open, check, reject }) => {
    using kernel = open();
    const id = start(kernel, check, a, 'startWithLeft', 1, 0);
    reject(kernel, a, 'startWithLeft', {}, 'denied', 'GUARD');
    reject(kernel, a, 'startWithRight', {}, 'denied', 'GUARD');
    readPair(kernel, check, a, row(id, 1, 0), '重复启动被拒后');
  });

  run('invalid-and-missing-target', '编号类型错误与合法但不存在的编号分别得到 TYPE、TARGET，均无写入。', ({ open, check, reject }) => {
    using kernel = open();
    const id = start(kernel, check, a, 'startWithRight', 0, 1);
    reject(kernel, a, 'addLeft', { counterId: String(id) }, 'invalid', 'TYPE');
    reject(kernel, a, 'clearBoth', { counterId: id + 1 }, 'denied', 'TARGET');
    readPair(kernel, check, a, row(id, 0, 1), '无效操作被拒后');
  });

  return checks;
}

function main() {
  const report = {
    mode: 'offline-kernel-replay', archive, request, originalOutput, archivedContract,
    node: process.version, clock, newModelCalls: 0, checks: [],
  };
  const temp = realpathSync(tmpdir());
  let directory;
  try {
    const { text, decisions, answer } = JSON.parse(read(`${archive}/request.json`));
    assert.deepEqual({ text, decisions, answer }, { text: request, decisions: [], answer: undefined });
    const original = read(originalOutput);
    const saved = read(archivedContract);
    const { contract } = JSON.parse(original);
    assert.deepEqual(contract, JSON.parse(saved), '落盘契约须与模型原始输出一致');
    report.originalOutputSha256 = sha256(original);
    report.archivedContractSha256 = sha256(saved);
    directory = realpathSync(mkdtempSync(join(temp, 'aisep-counter-replay-')));
    report.checks = replay(directory, contract);
  } catch (error) {
    report.setupFailure = failure(error);
  } finally {
    if (directory) {
      try {
        assert.equal(dirname(directory), temp);
        assert.ok(basename(directory).startsWith('aisep-counter-replay-'));
        rmSync(directory, { recursive: true, force: true });
      } catch (error) {
        report.cleanupFailure = failure(error);
      }
    }
  }
  const passed = report.checks.filter(check => check.passed).length;
  report.summary = { passed, failed: report.checks.length - passed, total: report.checks.length,
    assertions: report.checks.reduce((total, check) => total + check.assertions, 0) };
  report.passed = !report.setupFailure && !report.cleanupFailure && passed > 0 && passed === report.summary.total;
  return report;
}

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === '--write'), 'Usage: node counter-replay.mjs [--write]');
const report = main();
const json = JSON.stringify(report, null, 2) + '\n';
if (args.length) {
  writeFileSync(artifact('counter-replay.json'), json, { flag: 'wx' });
  console.log(JSON.stringify(report.summary));
} else {
  process.stdout.write(json);
}
if (!report.passed) process.exitCode = 1;
