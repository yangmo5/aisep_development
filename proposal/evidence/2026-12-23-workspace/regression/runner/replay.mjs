import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { verificationSummary, verifyExpectations } = await import(
  pathToFileURL(resolve('code/kernel/gen/expectation.mjs')),
);
assert.equal(process.argv.length, 2, 'Replay accepts only the frozen replies');
const archive = 'proposal/evidence/2026-12-23-intent-ui';
const reservation = 'studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20';
const paths = {
  original: reservation + '/model/e608044a-b71e-471c-8fd7-d8af8ad7152f/raw/05.txt',
  full: 'expectation-input/time-only/live/raw/01.txt',
  short: 'expectation-input/live-correction/live/raw/01.txt',
  contract: reservation + '/generation/contract-before-alignment.json',
  finalContract: reservation + '/snapshot/contract.json',
  signature: reservation + '/generation/expectation-input.json',
  historical: reservation + '/snapshot/verification.json',
  observations: 'expectation-input/time-only/live/observations-1.json',
  archivedRequest: 'expectation-input/time-only/live/request-body.json',
  archivedSummary: 'expectation-input/time-only/live/summary.json',
};
const read = path => readFileSync(join(archive, path), 'utf8');
const inputs = Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, read(path)]));
const sha256 = value => createHash('sha256').update(value).digest('hex');
const inputHashes = {
  original: '90680c7ac628e7be013088f8e720f04a254266725045a90bf2ed2c9ef2a486f2',
  full: 'f6a8ba8d9fb8dd47c3e70b2861dbf717ef2a9f5cfae91d537a0c5ac3c045cbd6',
  short: '8aa08e5faa8e2a4880b2c03f3378b1636d4fedcd6ae3d70a8b935fdeca4ea03b',
  contract: '43764de4813ed0db7054f8772d1e05e0ed94b5721a1c7fb615aa92761a39291f',
  finalContract: '7f2f809833861712428cb002b28478f0ac287230dfdc18c4aba978b48f88f928',
  signature: 'b93c430e4bc7a06588f88ab62248b2259bc710154a323bada7bbdf9ba8712eea',
  historical: '99420b0048a2cfd5a6abcba45870b458f2c530c071234b4c1ad9699397738bc3',
};
for (const [name, hash] of Object.entries(inputHashes)) assert.equal(sha256(inputs[name]), hash, paths[name]);
const artifactHashes = {
  'expectation-input': inputHashes.signature,
  'expectation-failure-1': '7c2fc416088413c2bfd2b074502ef55d6a576b74a762f58755c084dc468aec2c',
  expectations: 'fc26b847c8d80bc6884331dd9ea155dd676bcc1ee4aaf0f0527b0c93482a6065',
  'observations-1': 'c0c0076887e69e9795ec1745033aa34c6bec0542af8dac83ca6913dc6145778d',
  comparison: '67032ad4a86486b5d85ef4158d559fedd52139386e231db61b66c3e43f28a807',
};
const archivedArtifacts = Object.fromEntries(Object.entries(artifactHashes).map(([name, hash]) => {
  const bytes = read(`expectation-input/time-only/live/${name}.json`);
  assert.equal(sha256(bytes), hash, name);
  return [name, JSON.parse(bytes)];
}));
const original = JSON.parse(inputs.original);
const full = JSON.parse(inputs.full);
const shortened = JSON.parse(inputs.short);
const expected = [4, 4, 6, 12, 6, 4];
const timePaths = [];
const dates = new Set();

function withPriorTimes(base, corrected, path = '$') {
  if (Array.isArray(base) && Array.isArray(corrected)) {
    assert.equal(corrected.length, base.length, path);
    return corrected.map((item, index) => withPriorTimes(base[index], item, `${path}[${index}]`));
  }
  if (base && corrected && typeof base === 'object' && typeof corrected === 'object') {
    assert.deepEqual(Object.keys(corrected).sort(), Object.keys(base).sort(), path);
    return Object.fromEntries(Object.entries(corrected).map(([key, item]) => [key, withPriorTimes(base[key], item, `${path}.${key}`)]));
  }
  if (base === corrected) return corrected;
  assert.match(path, /^\$\.scenarios\[\d+\]\.steps\[\d+\]\.(?:input\.[\w]+|expect\.rows\[\d+\]\.[\w]+)$/u);
  assert.match(base, /^\d\d:\d\d$/u);
  const time = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d):00(?:\.000)?Z$/u.exec(corrected);
  assert.equal(time?.[2], base, path);
  assert.equal(new Date(corrected).toISOString().slice(0, 10), time[1], path);
  dates.add(time[1]);
  timePaths.push(path);
  return base;
}

assert.deepEqual(withPriorTimes(original, full), original);
assert.deepEqual(full.scenarios.map(scene => scene.steps.length), expected);
assert.equal(shortened.scenarios.length, 4);
assert.equal(shortened.scenarios.reduce((sum, scene) => sum + scene.steps.length, 0), 36);
assert.equal(timePaths.length, 56);
assert.equal(timePaths.filter(path => path.includes('.input.')).length, 30);
assert.equal(timePaths.filter(path => path.includes('.expect.rows')).length, 26);
assert.equal(dates.size, 1);
const signature = JSON.parse(inputs.signature);
assert.deepEqual(archivedArtifacts['expectation-input'], signature);
const { sources } = signature;
const [archivedPrompt, archivedInput] = JSON.parse(inputs.archivedRequest).messages;
const retryInput = JSON.parse(archivedInput.content);
const { correction: archivedCorrection, ...archivedSignature } = retryInput;
assert.deepEqual(archivedSignature, signature);
assert.deepEqual(Object.keys(archivedCorrection).sort(), ['fields', 'previousOutput']);
assert.equal(archivedCorrection.previousOutput, inputs.original);
assert.equal(archivedCorrection.fields.length, timePaths.length);
assert.deepEqual(new Set(archivedCorrection.fields), new Set(timePaths));
const archivedFailure = archivedArtifacts['expectation-failure-1'];
assert.equal(archivedFailure.previousOutput, inputs.original);
assert.deepEqual(archivedFailure.diagnostics.map(issue => issue.timeField), archivedCorrection.fields);

const nullGuidance = '可空字段收到 null 时通过入参类型校验。要测 TYPE，用不符合公开声明的值，或明确会违反写入字段或引用约束的样本。拒绝后，用在同一对象上已证明有权的身份读回，保留原身份的越权断言。';
const nextPromptLine = '\n同一人同一查询按编号读仍受相同可见性限制';
const promptEdits = [
  {
    before: '{"actors":{"a":{"roles":["writer"]},"b":{"roles":["writer"]},"c":{"roles":["reader"]}},"scenarios":[{"sources":["s1"],"actor":"a","steps":[{"command":"add","input":{"qty":2},"expect":{"id":1}},{"actor":"b","query":"mine","id":1,"expect":{"rows":[]}},{"actor":"c","command":"add","input":{"qty":2},"expect":{"reject":"ROLE"}},{"query":"mine","expect":{"rows":[{"_id":1,"owner":"a","qty":2}]}}]}]}',
    after: '{"actors":{"a":{"roles":["writer"]},"b":{"roles":["writer"]},"c":{"roles":["reader"]}},"scenarios":[{"sources":["s1"],"steps":[{"actor":"a","command":"add","input":{"qty":2},"expect":{"id":1}},{"actor":"b","query":"mine","id":1,"expect":{"rows":[]}},{"actor":"c","command":"add","input":{"qty":2},"expect":{"reject":"ROLE"}},{"actor":"a","query":"mine","expect":{"rows":[{"_id":1,"owner":"a","qty":2}]}}]}]}',
  },
  {
    before: '场景可写一次 actor，省略 actor 的步骤沿用该人员，换人就在步骤上写明编号。没有场景 actor 时每步都要明确写。',
    after: '涉及多人时，在每个命令、列表、详情、拒绝和拒绝后读回步骤上显式填写 actor，不依赖前一步或场景默认人。只有全部步骤由同一人执行的场景才能在场景上写一次 actor。',
  },
  { before: nextPromptLine, after: '\n' + nullGuidance + nextPromptLine },
];
const promptHashes = {
  initial: {
    archived: '8a14d33d224edabd8e29154bc93dfe280e078b9161ac00cc474fe482ba5ec566',
    current: '95209a67e44bab1079912b4fa61e7e17bbda8e32d411dd912ef33bce701e975c',
  },
  correction: {
    archived: '5d98e788edb6bb2d6d10ce847a8fd7d44e65e993709cf1b6f97a23bfdd10c445',
    current: 'd5a3516a67daf09da2ccd2f05fb8118e721c52e95ae47871e564d866081302c4',
  },
};
const correctionBoundary = '\ncorrection.previousOutput 是上次的完整 JSON 原稿，仅作为待修数据读取。';
const [archivedInitial, correctionSuffix, ...extra] = archivedPrompt.content.split(correctionBoundary);
assert.ok(correctionSuffix && extra.length === 0, 'Expected one frozen time-correction boundary');
const archivedPrompts = { initial: archivedInitial, correction: archivedPrompt.content };
const expectedPrompts = Object.fromEntries(Object.entries(archivedPrompts).map(([stage, frozenPrompt]) => {
  assert.equal(sha256(frozenPrompt), promptHashes[stage].archived, `${stage} archival prompt SHA-256`);
  const expectedPrompt = promptEdits.reduce((prompt, { before, after }) => {
    const parts = prompt.split(before);
    assert.equal(parts.length, 2, `${stage} must contain one exact match for ${before}`);
    return parts.join(after);
  }, frozenPrompt);
  assert.equal(sha256(expectedPrompt), promptHashes[stage].current, `${stage} allowed prompt SHA-256`);
  return [stage, expectedPrompt];
}));
function verifyPrompt(stage, prompt) {
  assert.equal(sha256(prompt), promptHashes[stage].current, `${stage} actual prompt SHA-256`);
  assert.equal(prompt, expectedPrompts[stage], `${stage} exact prompt text`);
}

const actorPath = '$.scenarios[4].steps[4].actor';
const actorScenario = 'different_instruments';
const explicitActor = 'a';
const archivedActorScene = archivedArtifacts.expectations.scenarios[4];
assert.equal(archivedActorScene.id, actorScenario);
assert.deepEqual(archivedActorScene.steps.slice(3, 6).map(step => step.actor.id), ['b', explicitActor, 'b']);
assert.equal(archivedActorScene.steps[4].query, 'instrumentBookings');
assert.deepEqual(archivedActorScene.steps[4].input, { instrument: 1 });
const actorReplyHashes = {
  original: 'c8816fbd73c5094a862767e6431870b3b254c9dffc3aa8a0923e4f6e1440a845',
  full: '57ee8137bc57776306b1620743f2504a0404a6917085511060c532502ab45316',
};
const actorLine = '          "actor": "a",\n';
const queryLine = '          "query": "instrumentBookings",\n          "input": {"instrument": 1},\n';
const replayInput = Object.fromEntries(Object.entries(actorReplyHashes).map(([name, hash]) => {
  const raw = inputs[name];
  const scene = JSON.parse(raw).scenarios[4];
  assert.equal(scene.id, actorScenario);
  assert.deepEqual([scene.actor, scene.steps[3].actor, scene.steps[5].actor], [explicitActor, 'b', 'b']);
  assert.equal(Object.hasOwn(scene.steps[4], 'actor'), false);
  assert.equal(scene.steps[4].query, 'instrumentBookings');
  assert.deepEqual(scene.steps[4].input, { instrument: 1 });
  const marker = `      "id": "${actorScenario}",\n`;
  const [prefix, rest, ...extra] = raw.split(marker);
  assert.ok(rest && extra.length === 0);
  const suffix = rest.replace(queryLine, actorLine + queryLine);
  assert.notEqual(rest, suffix);
  const adapted = prefix + marker + suffix;
  assert.equal(sha256(adapted), hash, name);
  const reversed = JSON.parse(adapted);
  assert.equal(reversed.scenarios[4].steps[4].actor, explicitActor);
  delete reversed.scenarios[4].steps[4].actor;
  assert.deepEqual(reversed, JSON.parse(raw));
  return [name, adapted];
}));
const replayRetryInput = { ...signature, correction: { ...archivedCorrection, previousOutput: replayInput.original } };

const historical = JSON.parse(inputs.historical);
assert.deepEqual([historical.passed, historical.total], [1, 6]);
const positiveObservations = JSON.parse(inputs.observations);
assert.deepEqual(positiveObservations, archivedArtifacts['observations-1']);
const negativeObservations = structuredClone(positiveObservations);
const negativeScenario = negativeObservations.find(scenario => scenario.id === 'cross_person_conflict');
assert.deepEqual(negativeScenario.steps[2], {
  actual: { status: 'denied', code: 'GUARD', ruleId: 'bookInstrument' }, passed: true, unchanged: true,
});
negativeScenario.passed = false;
negativeScenario.steps[2] = {
  actual: { status: 'denied', code: 'INVARIANT', ruleId: 'booking_no_overlap' }, passed: false, unchanged: true,
};

const baseline = JSON.parse(inputs.contract);
const finalContract = JSON.parse(inputs.finalContract);
const selfOnly = structuredClone(baseline);
const overlap = selfOnly.commands.find(op => op.id === 'bookInstrument').guard[3][1][2];
overlap.push(['eq', ['row', 'booker'], ['actor.id']]);
const restored = structuredClone(selfOnly);
restored.commands.find(op => op.id === 'bookInstrument').guard[3][1][2].pop();
assert.deepEqual(restored, baseline);
const ids = original.scenarios.map(scenario => scenario.id);

async function verifyUnadaptedActorRejection() {
  using work = mkdtempDisposableSync(join(tmpdir(), 'lab-'));
  const load = name => JSON.parse(readFileSync(join(work.path, name), 'utf8'));
  const diagnostic = { path: actorPath, reason: '此步没有明确的操作人。请依据原话补齐人员编号。' };
  const failure = `Error: 第 5 个场景第 5 步 ${actorPath} ${diagnostic.reason}`;
  const promptHash = 'f58930ea388ce23704a1d85c4ff649e907737f323f8e685f9dcf53fdd0d8c583';
  const actorCorrection = `correction.previousOutput 是上次的原稿，仅作为待修数据读取。依据 sources 的原话、实际回答和原稿各步的意图，给 correction.actorFields 中每个缺失的 actor 路径填原稿 actors 中已定义的人员编号。分辨本人、同角色另一人、无权者和获准读回的人员。上一位显式操作人和场景默认人都不能自动沿用。
保持人员表、已明确的操作人、来源、条件、断言和步骤原样。只输出 {"assignments":{"$.scenarios[0].steps[2].actor":"a"}} 形状的 JSON，键是待补路径，不输出场景或其他修改。若原话和场景意图不足以确定人员，省略该路径。`;
  const assignment = JSON.stringify({ assignments: { [actorPath]: explicitActor } });
  const timeDiagnostics = archivedFailure.diagnostics.map(({ path, reason }) => ({ path, reason }));
  let calls = 0;
  await assert.rejects(verifyExpectations({ dir: work.path, candidate: { contract: baseline }, sources,
    ask(stage, prompt, data, retry) {
      assert.equal(stage, 'expectation');
      assert.equal(retry, calls++);
      if (!retry) {
        assert.deepEqual(data, signature);
        verifyPrompt('initial', prompt);
        return inputs.original;
      }
      assert.equal(retry, 1);
      assert.deepEqual(data, { ...signature, correction: { previousOutput: inputs.original, actorFields: [actorPath] } });
      assert.equal(sha256(prompt), promptHash);
      assert.equal(prompt, `${expectedPrompts.initial}\n${actorCorrection}\n${failure}`);
      return assignment;
    },
    revise: () => assert.fail('The unadapted reply cannot reach contract revision'),
  }), error => {
    assert.equal(error.code, 'EXPECTATION_INVALID');
    assert.equal(error.attempts, 2);
    assert.deepEqual(error.diagnostics, timeDiagnostics);
    return true;
  });
  assert.equal(calls, 2);
  assert.deepEqual(load('expectation-input.json'), signature);
  assert.deepEqual(load('expectation-failure-1.json'), { failure, diagnostics: [diagnostic], previousOutput: inputs.original });
  assert.deepEqual(load('expectation-failure-2.json'), {
    failure: archivedFailure.failure, diagnostics: timeDiagnostics, previousOutput: assignment,
  });
  assert.equal(existsSync(join(work.path, 'observations-1.json')), false);
  return { code: 'EXPECTATION_INVALID', calls, diagnostic, promptHash, timeDiagnostics: timeDiagnostics.length, observed: false };
}

function compareArtifacts(load) {
  const identicalArtifacts = [];
  for (const [name, archived] of Object.entries(archivedArtifacts)) {
    const actual = load(`${name}.json`);
    if (name === 'expectation-failure-1') {
      // The diagnostic embeds the raw reply. Undo the exact, hashed insertion before comparing all archived values.
      assert.equal(actual.previousOutput, replayInput.original);
      assert.deepEqual({ ...actual, previousOutput: inputs.original }, archived, name);
    } else {
      assert.deepEqual(actual, archived, name);
      identicalArtifacts.push(name);
    }
  }
  return { verified: Object.keys(archivedArtifacts), identicalArtifacts, restoredField: 'expectation-failure-1.previousOutput' };
}

async function runCase(name, contract, correction, outcome) {
  using work = mkdtempDisposableSync(join(tmpdir(), 'lab-'));
  let calls = 0;
  let revision = 0;
  let replay;
  let rejection;
  const load = path => JSON.parse(readFileSync(join(work.path, path), 'utf8'));
  try {
    replay = await verifyExpectations({ dir: work.path, candidate: { contract }, sources,
      ask: async (stage, prompt, data, retry) => {
        assert.equal(stage, 'expectation');
        assert.equal(retry, calls++);
        if (!retry) {
          assert.deepEqual(data, signature);
          verifyPrompt('initial', prompt);
          return replayInput.original;
        }
        assert.equal(retry, 1);
        assert.deepEqual(data, replayRetryInput);
        verifyPrompt('correction', prompt);
        return correction;
      },
      revise: async failure => {
        revision++;
        assert.equal(outcome, 5);
        assert.equal(failure.code, 'EXPECTATION_MISMATCH');
        assert.deepEqual(failure.disagreements.map(item => [item.scenario, item.step, item.expected.code, item.actual.code]),
          [['cross_person_conflict', 3, 'GUARD', 'INVARIANT']]);
        return { error: 'OFFLINE_CONTRAST_NO_REVISION' };
      } });
  } catch (error) {
    if (error.code !== 'EXPECTATION_INVALID') throw error;
    rejection = { code: error.code, attempts: error.attempts, diagnostics: error.diagnostics };
  }
  assert.equal(calls, 2);
  const observed = existsSync(join(work.path, 'observations-1.json'));
  if (outcome === 'reject') {
    assert.equal(rejection?.code, 'EXPECTATION_INVALID');
    assert.equal(rejection?.attempts, 2);
    assert.deepEqual(rejection.diagnostics, [
      { path: '$.scenarios', reason: '时间格式纠正必须保留原数组的数量和顺序（原 6 项，现 4 项）。' },
    ], name);
    assert.equal(observed, false);
    assert.equal(revision, 0);
    return { name, sourceReplies: calls, observed, rejection };
  }
  assert.equal(rejection, undefined);
  assert.equal(observed, true);
  const observations = load('observations-1.json');
  assert.deepEqual(observations.map(scenario => scenario.id), ids);
  assert.deepEqual(observations.map(scenario => scenario.steps.length), expected);
  assert.deepEqual(observations, outcome === 6 ? positiveObservations : negativeObservations, name);
  const checks = observations.flatMap(scenario => scenario.steps);
  const passedSteps = checks.filter(step => step.passed).length;
  assert.deepEqual([checks.length, passedSteps], [36, outcome === 6 ? 36 : 35]);
  const summary = verificationSummary(replay.verification);
  assert.deepEqual([summary.passed, summary.total, summary.aligned], [outcome, 6, outcome === 6]);
  assert.equal(revision, outcome === 6 ? 0 : 1);
  let artifactComparison;
  if (name === 'archived-before-alignment') {
    assert.deepEqual(replay.contract, baseline);
    assert.deepEqual(summary, JSON.parse(inputs.archivedSummary).verification);
    artifactComparison = compareArtifacts(load);
  }
  return { name, sourceReplies: calls, revision, summary, stepCount: checks.length,
    passedSteps, artifactComparison, observations };
}

const legacyActorRejection = await verifyUnadaptedActorRejection();
const result = [];
for (const [name, contract, correction, outcome] of [
  ['archived-before-alignment', baseline, replayInput.full, 6],
  ['archived-studio-snapshot', finalContract, replayInput.full, 6],
  ['only-same-person-blocked', selfOnly, replayInput.full, 5],
  ['archived-four-scenarios', baseline, inputs.short, 'reject'],
  ['only-same-person-with-four-scenarios', selfOnly, inputs.short, 'reject'],
]) {
  const row = await runCase(name, contract, correction, outcome);
  result.push(row);
  process.stdout.write(JSON.stringify(row) + '\n');
}
assert.equal(result.length, 5);
process.stdout.write(JSON.stringify({ transportRequests: 0, paths, inputSha256: Object.fromEntries(
  Object.entries(inputs).map(([key, value]) => [key, sha256(value)])), timePaths,
  legacyActorRejection, actorAdaptation: { path: actorPath, value: explicitActor, insertion: actorLine, sha256: actorReplyHashes },
  archivedArtifactSha256: artifactHashes,
  promptComparison: { edits: promptEdits, sha256: promptHashes }, historical: { passed: 1, total: 6 } }) + '\n');
