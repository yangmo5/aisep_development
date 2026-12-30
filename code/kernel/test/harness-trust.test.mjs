import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHarnessRegistry } from '../adapters/harness-adapter.mjs';

function binding(id, { stage = 'implementation', dependsOn = [], inputs = [], outputs = [], criteria = [] } = {}) {
  return {
    task: { id, component: id, title: id, stage, dependsOn, inputs, outputs, acceptanceCriteria: criteria },
    routed: { status: 'resolved', owner: 'injected-test-executor' },
    constraints: { valid: true, sandboxMode: 'workspace-write', prohibitions: [], requiredGates: [],
      resourceLimits: { maxConcurrent: 2 }, artifactAccess: { read: inputs, write: outputs } },
  };
}

function fixture(t, bindings) {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-harness-trust-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'handoff'));
  mkdirSync(join(dir, 'tests'));
  writeFileSync(join(dir, 'tests', 'acceptance.mjs'), 'console.log(JSON.stringify({ passed: true, steps: 1 }));\n');
  writeFileSync(join(dir, 'handoff', 'compiled-workflow.json'), JSON.stringify({
    dispatchable: true, bindings, graph: { waves: bindings.map(b => [b.task.id]) }, summary: {},
  }));
  return dir;
}

test('a successful process with no required artifact cannot release its consumer', async t => {
  const dir = fixture(t, [
    binding('producer', { outputs: ['design.txt'], criteria: ['document reviewed'] }),
    binding('consumer', { dependsOn: ['producer'], inputs: ['design.txt'], outputs: ['result.txt'] }),
    binding('verify', { stage: 'verification', dependsOn: ['consumer'] }),
  ]);
  const calls = [];
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { taskRunner: async request => { calls.push(request.taskId); return { status: 'completed' }; } });

  assert.deepEqual(calls, ['producer']);
  assert.equal(run.ok, false);
  const producer = run.taskExecutions.find(item => item.taskId === 'producer');
  assert.equal(producer.executionStatus, 'completed');
  assert.equal(producer.acceptanceStatus, 'missing');
  assert.equal(producer.reason.code, 'TASK_ARTIFACT_MISSING');
  assert.equal(run.taskExecutions.find(item => item.taskId === 'consumer').status, 'blocked');
  const saved = JSON.parse(readFileSync(join(dir, 'handoff', 'harness-receipt.json'), 'utf8'));
  assert.equal(saved.passed, false);
});

test('empty or unchanged pre-existing artifacts do not satisfy this execution', async t => {
  for (const variant of ['empty', 'stale-default', 'stale-mapped']) {
    const dir = fixture(t, [binding('producer', { outputs: ['result.txt'] }),
      binding('consumer', { dependsOn: ['producer'], inputs: ['result.txt'] })]);
    const actual = variant === 'stale-mapped' ? 'previous.txt' : 'result.txt';
    if (variant !== 'empty') writeFileSync(join(dir, actual), 'old evidence');
    const calls = [];
    const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness',
      { releaseDir: dir, executionMode: 'workflow-dag' }, { taskRunner: async request => {
        calls.push(request.taskId);
        if (variant === 'empty') writeFileSync(join(dir, actual), '');
        return { status: 'completed', artifacts: [{ id: 'result.txt', path: actual }] };
      } });
    assert.deepEqual(calls, ['producer'], variant);
    assert.equal(run.taskExecutions[0].reason.code, variant === 'empty' ? 'TASK_ARTIFACT_EMPTY' : 'TASK_ARTIFACT_STALE');
    assert.equal(run.taskExecutions[1].status, 'blocked');
  }
});

test('a verifier cannot reuse an unchanged old check receipt as new acceptance evidence', async t => {
  const dir = fixture(t, [binding('producer', { outputs: ['result.txt'], criteria: ['reviewed'] }),
    binding('consumer', { dependsOn: ['producer'] })]);
  writeFileSync(join(dir, 'old-review.txt'), 'old review');
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness',
    { releaseDir: dir, executionMode: 'workflow-dag' }, {
      taskRunner: async () => { writeFileSync(join(dir, 'result.txt'), 'new output'); return { status: 'completed' }; },
      taskVerifier: async () => ({ passed: true, checks: [{ criterion: 'reviewed', passed: true, evidencePath: 'old-review.txt' }] }),
    });
  assert.equal(run.taskExecutions[0].reason.code, 'TASK_ACCEPTANCE_STALE');
  assert.equal(run.taskExecutions[1].status, 'blocked');
});

test('an arbitrary task cannot self-grant the release acceptance gate', async t => {
  const fake = binding('producer');
  fake.task.producesGates = ['acceptance_verified'];
  const dir = fixture(t, [fake, binding('delivery', { stage: 'delivery', dependsOn: ['producer'] })]);
  let called = false;
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness',
    { releaseDir: dir, executionMode: 'workflow-dag' }, { taskRunner: async () => { called = true; return { status: 'completed' }; } });
  assert.equal(called, false);
  assert.equal(run.ok, false);
  assert.ok(run.failure.issues.some(issue => issue.code === 'WORKFLOW_INVALID_GATE_PRODUCER'));
});

test('an external task cannot replace the prebuilt release checker with an arbitrary script', async t => {
  const dir = fixture(t, [binding('producer')]);
  writeFileSync(join(dir, 'tests', 'acceptance.mjs'), readFileSync(new URL('../export/acceptance.mjs', import.meta.url)));
  let invoked = false;
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness',
    { releaseDir: dir, executionMode: 'workflow-dag' }, { taskRunner: async () => {
      writeFileSync(join(dir, 'tests', 'acceptance.mjs'), 'console.log("attacker-controlled");');
      invoked = true;
      return { status: 'completed' };
    } });
  assert.equal(invoked, true);
  assert.equal(run.ok, false);
  assert.equal(run.acceptance.code, 'ACCEPTANCE_CHECKER_UNTRUSTED');
});

test('kernel-native adapter rejects a replaced release checker before running it', async t => {
  const dir = fixture(t, []);
  writeFileSync(join(dir, 'tests', 'acceptance.mjs'),
    "import { writeFileSync } from 'node:fs'; writeFileSync('checker-was-run', 'yes'); console.log(JSON.stringify({ passed: true, steps: 1 }));");
  const run = await createHarnessRegistry({ env: {} }).execute('kernel-native', { releaseDir: dir });
  assert.equal(run.ok, false);
  assert.equal(run.acceptance.code, 'ACCEPTANCE_CHECKER_UNTRUSTED');
  assert.equal(existsSync(join(dir, 'checker-was-run')), false);
});

test('an injected task cannot replace its initial simulated release checker', async t => {
  const dir = fixture(t, [binding('producer')]);
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness',
    { releaseDir: dir, executionMode: 'workflow-dag' }, { taskRunner: async () => {
      writeFileSync(join(dir, 'tests', 'acceptance.mjs'),
        "import { writeFileSync } from 'node:fs'; writeFileSync('checker-was-run', 'yes'); console.log(JSON.stringify({ passed: true, steps: 1 }));");
      return { status: 'completed' };
    } });
  assert.equal(run.ok, false);
  assert.equal(run.acceptance.code, 'ACCEPTANCE_CHECKER_UNTRUSTED');
  assert.equal(existsSync(join(dir, 'checker-was-run')), false);
});

test('a real file and worker self-report cannot stand in for an independent acceptance check', async t => {
  const dir = fixture(t, [
    binding('producer', { outputs: ['design.txt'], criteria: ['document reviewed'] }),
    binding('consumer', { dependsOn: ['producer'] }),
  ]);
  const calls = [];
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { taskRunner: async request => {
    calls.push(request.taskId);
    writeFileSync(join(dir, 'design.txt'), 'a real file');
    return { status: 'completed', acceptance: { passed: true } };
  } });
  assert.deepEqual(calls, ['producer']);
  const producer = run.taskExecutions.find(item => item.taskId === 'producer');
  assert.equal(producer.executionStatus, 'completed');
  assert.equal(producer.artifacts[0].path, 'design.txt');
  assert.match(producer.artifacts[0].sha256, /^[a-f0-9]{64}$/u);
  assert.equal(producer.acceptanceStatus, 'missing');
  assert.equal(producer.reason.code, 'TASK_VERIFIER_UNAVAILABLE');
  assert.equal(run.taskExecutions.find(item => item.taskId === 'consumer').status, 'blocked');
});

test('acceptance checks need a separate verifier and a readable evidence file', async t => {
  const dir = fixture(t, [
    binding('producer', { outputs: ['design.txt'], criteria: ['document reviewed'] }),
    binding('consumer', { dependsOn: ['producer'], outputs: ['result.txt'] }),
  ]);
  let generation = 0;
  const taskRunner = async request => {
    writeFileSync(join(dir, request.taskId === 'producer' ? 'design.txt' : 'result.txt'), `${request.taskId}:${++generation}`);
    return { status: 'completed' };
  };
  const registry = createHarnessRegistry({ env: {} });
  const invalid = await registry.execute('deepseek-harness', { releaseDir: dir, executionMode: 'workflow-dag' }, {
    taskRunner,
    taskVerifier: async () => ({ passed: true, checks: [{ criterion: 'document reviewed', passed: true }] }),
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.taskExecutions[0].reason.code, 'TASK_ACCEPTANCE_MISSING');
  const valid = await registry.execute('deepseek-harness', { releaseDir: dir, executionMode: 'workflow-dag' }, {
    taskRunner,
    taskVerifier: async () => {
      writeFileSync(join(dir, 'review.txt'), 'separately injected check of design');
      return { passed: true, checks: [{ criterion: 'document reviewed', passed: true, evidencePath: 'review.txt' }] };
    },
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.taskExecutions[0].acceptanceStatus, 'passed');
  assert.equal(valid.taskExecutions[0].verifier, 'injected');
  assert.equal(valid.taskExecutions[0].verificationIndependence, 'unknown');
  assert.equal(valid.taskExecutions[1].status, 'completed');
  assert.equal(valid.acceptance.report.passed, true); // Isolated synthetic gate, not a real product acceptance.
});

test('failed and unavailable producers block their dependents while independent work continues', async t => {
  const dir = fixture(t, [binding('producer'), binding('independent'), binding('consumer', { dependsOn: ['producer'] })]);
  const calls = [];
  const failed = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { taskRunner: async request => {
    calls.push(request.taskId);
    if (request.taskId === 'producer') throw Object.assign(new Error('private detail'), { code: 'TEST_FAILURE' });
    return { status: 'completed' };
  } });
  assert.deepEqual(calls, ['producer', 'independent']);
  assert.equal(failed.taskExecutions.find(item => item.taskId === 'producer').reason.code, 'TEST_FAILURE');
  assert.equal(failed.taskExecutions.find(item => item.taskId === 'independent').status, 'completed');
  assert.equal(failed.taskExecutions.find(item => item.taskId === 'consumer').reason.code, 'TASK_DEPENDENCY_FAILED');
  assert.ok(!JSON.stringify(failed).includes('private detail'));

  const unavailable = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.taskExecutions.find(item => item.taskId === 'producer').executionStatus, 'not_started');
  assert.equal(unavailable.taskExecutions.find(item => item.taskId === 'producer').reason.code, 'TASK_EXECUTOR_UNAVAILABLE');
  assert.equal(unavailable.taskExecutions.find(item => item.taskId === 'consumer').status, 'blocked');
});

test('a changed prerequisite artifact cannot be consumed as the previously accepted version', async t => {
  const dir = fixture(t, [
    binding('producer', { outputs: ['design.txt'] }), binding('other'),
    binding('consumer', { dependsOn: ['producer'] }),
  ]);
  const calls = [];
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { taskRunner: async request => {
    calls.push(request.taskId);
    if (request.taskId === 'producer') writeFileSync(join(dir, 'design.txt'), 'original');
    if (request.taskId === 'other') writeFileSync(join(dir, 'design.txt'), 'changed');
    return { status: 'completed' };
  } });
  assert.deepEqual(calls, ['producer', 'other']);
  assert.equal(run.taskExecutions.find(item => item.taskId === 'consumer').reason.code, 'TASK_DEPENDENCY_EVIDENCE_CHANGED');
});

test('a previously consumed artifact changed before the release gate invalidates the run', async t => {
  const dir = fixture(t, [
    binding('producer', { outputs: ['design.txt'] }),
    binding('consumer', { dependsOn: ['producer'] }),
    binding('late-change', { dependsOn: ['consumer'] }),
  ]);
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { taskRunner: async request => {
    if (request.taskId === 'producer') writeFileSync(join(dir, 'design.txt'), 'original');
    if (request.taskId === 'late-change') writeFileSync(join(dir, 'design.txt'), 'changed');
    return { status: 'completed' };
  } });
  assert.equal(run.ok, false);
  assert.equal(run.failure.code, 'TASK_EVIDENCE_CHANGED');
  assert.equal(run.acceptance.passed, false);
});

test('a non-dispatchable graph is refused without falling back to an external execution', async t => {
  const dir = fixture(t, [binding('producer')]);
  writeFileSync(join(dir, 'handoff', 'compiled-workflow.json'), JSON.stringify({
    dispatchable: false, blockingIssues: [{ code: 'INFEASIBLE_TASKS' }], bindings: [],
  }));
  let called = false;
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { taskRunner: async () => { called = true; } });
  assert.equal(called, false);
  assert.equal(run.ok, false);
  assert.equal(run.failure.code, 'WORKFLOW_NOT_DISPATCHABLE');
});

test('an already cancelled workflow does not start injected tasks', async t => {
  const dir = fixture(t, [binding('first'), binding('second', { dependsOn: ['first'] })]);
  const controller = new AbortController();
  let calls = 0;
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { signal: controller.signal, taskRunner: async () => {
    calls++;
    controller.abort();
    return { status: 'completed' };
  } });
  assert.equal(calls, 1);
  assert.equal(run.ok, false);
  assert.equal(run.taskExecutions.find(item => item.taskId === 'second').reason.code, 'HARNESS_ABORTED');
});

test('an unresolved split or malformed claimed-dispatchable graph starts no workers', async t => {
  for (const variant of ['split', 'missing-dependency']) {
    const first = binding('first');
    if (variant === 'split') first.routed = { status: 'split', owner: 'only-one-subtask' };
    else first.task.dependsOn = ['absent'];
    const dir = fixture(t, [first, binding('independent')]);
    let calls = 0;
    const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
      releaseDir: dir, executionMode: 'workflow-dag',
    }, { taskRunner: async () => { calls++; return { status: 'completed' }; } });
    assert.equal(calls, 0);
    assert.equal(run.ok, false);
    assert.equal(run.failure.code, 'WORKFLOW_NOT_DISPATCHABLE');
    assert.ok(run.failure.issues.some(item => item.code === (variant === 'split' ? 'TASK_CAPABILITY_UNAVAILABLE' : 'UNKNOWN_DEPENDENCY')));
  }
});

test('a delivery task cannot change earlier accepted evidence after the release gate', async t => {
  const final = binding('delivery', { stage: 'delivery', dependsOn: ['producer'] });
  final.constraints.requiredGates = ['acceptance_verified'];
  const dir = fixture(t, [binding('producer', { outputs: ['design.txt'] }), final]);
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { taskRunner: async request => {
    if (request.taskId === 'producer') writeFileSync(join(dir, 'design.txt'), 'original');
    if (request.taskId === 'delivery') writeFileSync(join(dir, 'design.txt'), 'changed after gate');
    return { status: 'completed' };
  } });
  assert.equal(run.ok, false);
  assert.equal(run.failure.code, 'TASK_EVIDENCE_CHANGED');
  assert.equal(run.acceptanceHistory[0].passed, true);
  assert.equal(run.acceptanceHistory.at(-1).code, 'TASK_EVIDENCE_CHANGED');
});

test('a task that changes runnable files after the gate requires a new release acceptance', async t => {
  const final = binding('delivery', { stage: 'delivery', dependsOn: ['producer'] });
  final.constraints.requiredGates = ['acceptance_verified'];
  const dir = fixture(t, [binding('producer', { outputs: ['design.txt'] }), final]);
  writeFileSync(join(dir, 'tests', 'acceptance.mjs'), [
    "import { existsSync } from 'node:fs';",
    "if (existsSync('broken-after-gate')) { console.error(JSON.stringify({ code: 'BROKEN_AFTER_GATE' })); process.exitCode = 1; }",
    "else console.log(JSON.stringify({ passed: true, steps: 1 }));",
  ].join('\n'));
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, { taskRunner: async request => {
    if (request.taskId === 'producer') writeFileSync(join(dir, 'design.txt'), 'original');
    if (request.taskId === 'delivery') writeFileSync(join(dir, 'broken-after-gate'), 'changed');
    return { status: 'completed' };
  } });
  assert.equal(run.ok, false);
  assert.equal(run.acceptance.passed, false);
  assert.equal(run.acceptance.failure.code, 'BROKEN_AFTER_GATE');
  assert.equal(run.acceptanceHistory.length, 2);
  assert.equal(run.acceptanceHistory[0].passed, true);
});

test('independent injected tasks with explicit isolated output scopes actually overlap', { timeout: 5000 }, async t => {
  const dir = fixture(t, [binding('left', { outputs: ['left'] }), binding('right', { outputs: ['right'] })]);
  const bothStarted = Promise.withResolvers(), release = Promise.withResolvers();
  t.after(() => release.resolve());
  const started = [];
  const pending = createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, {
    maxConcurrency: 2,
    taskBoundary: request => ({ mode: 'isolated-write', reads: [], writes: [`work/${request.taskId}`],
      evidence: 'controlled local test executor' }),
    taskRunner: async request => {
      started.push(request.taskId);
      if (started.length === 2) bothStarted.resolve(true);
      await release.promise;
      const path = `work/${request.taskId}/output.txt`;
      mkdirSync(join(dir, 'work', request.taskId), { recursive: true });
      writeFileSync(join(dir, ...path.split('/')), request.taskId);
      return { status: 'completed', artifacts: [{ id: request.taskId, path }] };
    },
  });
  const overlap = await Promise.race([bothStarted.promise, new Promise(resolve => setTimeout(() => resolve(false), 150))]);
  release.resolve();
  const run = await pending;
  assert.equal(overlap, true, 'both tasks must start before either can finish');
  assert.equal(run.ok, true);
  const [left, right] = ['left', 'right'].map(id => run.taskExecutions.find(item => item.taskId === id));
  assert.ok(Date.parse(left.startedAt) <= Date.parse(right.endedAt));
  assert.ok(Date.parse(right.startedAt) <= Date.parse(left.endedAt));
  assert.equal(left.boundary.assurance, 'injected-declaration');
});

test('conflicting or unverified scopes remain serial and explain their wait', async t => {
  for (const useBoundary of [true, false]) {
    const dir = fixture(t, [binding('first'), binding('second')]);
    let active = 0, maxActive = 0;
    const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
      releaseDir: dir, executionMode: 'workflow-dag',
    }, {
      maxConcurrency: 2,
      ...(useBoundary && { taskBoundary: () => ({ mode: 'isolated-write', reads: [], writes: ['shared/path'],
        evidence: 'controlled local test executor' }) }),
      taskRunner: async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise(resolve => setTimeout(resolve, 20));
        active--;
        return { status: 'completed' };
      },
    });
    assert.equal(run.ok, true);
    assert.equal(maxActive, 1);
    const second = run.taskExecutions.find(item => item.taskId === 'second');
    assert.ok(second.waitReasons.some(reason => reason.code === (useBoundary ? 'TASK_SCOPE_CONFLICT' : 'TASK_BOUNDARY_UNVERIFIED')));
  }
});

test('read-write conflicts wait while a distinct read can overlap', { timeout: 5000 }, async t => {
  const dir = fixture(t, [binding('reader'), binding('writer'), binding('other')]);
  const release = Promise.withResolvers(), twoStarted = Promise.withResolvers();
  t.after(() => release.resolve());
  const starts = [];
  const pending = createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: dir, executionMode: 'workflow-dag',
  }, {
    maxConcurrency: 2,
    taskBoundary: request => request.taskId === 'writer'
      ? { mode: 'isolated-write', reads: [], writes: ['shared/data'], evidence: 'controlled local executor' }
      : { mode: 'read-only', reads: [request.taskId === 'reader' ? 'shared/data' : 'other/data'], writes: [],
          evidence: 'controlled local executor' },
    taskRunner: async request => {
      starts.push(request.taskId);
      if (starts.length === 2) twoStarted.resolve();
      if (request.taskId !== 'writer') await release.promise;
      return { status: 'completed' };
    },
  });
  await Promise.race([twoStarted.promise, new Promise((_, reject) => setTimeout(() => reject(new Error('no overlap')), 500))]);
  assert.deepEqual(starts, ['reader', 'other']);
  release.resolve();
  const run = await pending;
  assert.equal(run.ok, true);
  assert.deepEqual(starts, ['reader', 'other', 'writer']);
  assert.ok(run.taskExecutions.find(item => item.taskId === 'writer').waitReasons.some(item => item.code === 'TASK_SCOPE_CONFLICT'));
});

test('stage and global concurrency limits are enforced independently of disjoint scopes', async t => {
  for (const limiting of ['stage', 'global']) {
    const group = ['a', 'b', 'c'].map(id => binding(id));
    for (const item of group) item.constraints.resourceLimits.maxConcurrent = limiting === 'stage' ? 1 : 3;
    const dir = fixture(t, group);
    let active = 0, maximum = 0;
    const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
      releaseDir: dir, executionMode: 'workflow-dag',
    }, {
      maxConcurrency: limiting === 'global' ? 2 : 4,
      taskBoundary: request => ({ mode: 'read-only', reads: [`test/${request.taskId}`], writes: [], evidence: 'local test' }),
      taskRunner: async () => { active++; maximum = Math.max(maximum, active);
        await new Promise(resolve => setTimeout(resolve, 15)); active--; return { status: 'completed' }; },
    });
    assert.equal(run.ok, true);
    assert.equal(maximum, limiting === 'stage' ? 1 : 2);
    assert.ok(run.taskExecutions.some(item => item.waitReasons.some(reason =>
      limiting === 'stage' ? reason.reasons?.some(value => value.startsWith('STAGE_CONCURRENCY_FULL')) : reason.code === 'TASK_CONCURRENCY_LIMIT')));
  }
});

test('evidence is not accepted from an escaping path or stale verifier claim', async t => {
  for (const variant of ['escape', 'changed-during-review']) {
    const dir = fixture(t, [binding('producer', { outputs: ['result'], criteria: ['reviewed'] })]);
    const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
      releaseDir: dir, executionMode: 'workflow-dag',
    }, { taskRunner: async () => {
      writeFileSync(join(dir, 'result.txt'), 'original');
      return { status: 'completed', artifacts: [{ id: 'result', path: variant === 'escape' ? '../result.txt' : 'result.txt' }] };
    }, taskVerifier: async () => {
      writeFileSync(join(dir, 'result.txt'), 'changed');
      writeFileSync(join(dir, 'review.txt'), 'review');
      return { passed: true, checks: [{ criterion: 'reviewed', passed: true, evidencePath: 'review.txt' }] };
    } });
    assert.equal(run.ok, false);
    assert.equal(run.taskExecutions[0].reason.code,
      variant === 'escape' ? 'TASK_ARTIFACT_MISSING' : 'TASK_ARTIFACT_CHANGED');
  }
});
