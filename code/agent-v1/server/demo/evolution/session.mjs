import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {writeJsonAtomic, nowIso} from '../../store.mjs';
import {canonicalHash} from '../../requirements/identity.mjs';
import {SPACE_SNAPSHOT_SCHEMA, spaceDir} from '../../requirements/space/space-store.mjs';
import {workingIdentity} from '../../requirements/space/hci/governance.mjs';
import {readPrototypeTrial, updatePrototypeTrial, savePrototypeComparison} from '../../requirements/space/hci/prototype-trials.mjs';
import {simulateRequirementSpecification} from '../../requirements/scenario-v2.mjs';
import {verifyRequirementsRelease} from '../../requirements/space/requirements-release.mjs';
import {adoptSalesDemoDecision, buildSalesDemoSpace, evolveSalesDemoSpace, GUIDE, IDS, MODE, SCOPE, SOURCE, TITLE} from './model.mjs';
import {CASES, FINAL_CASES, declareCases} from './scenarios.mjs';
import {applyReadbackKnowledge, previewKnowledgeUpgrade, compileSalesDemo, READBACK_PIN, READBACK_RULE, releaseSalesDemo, specificationExtensions} from './release.mjs';
import {objectReference, relatedByKey, reviewChange, snapshot, sourcesForRound, workspaceObjects} from './review.mjs';

const schema = 'aisep-demo-evolution/1';
const projectIdPattern = /^evolution\.[a-f0-9]{24}$/u;
const tokenPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/u;
const uuid = prefix => `${prefix}.${randomUUID().replaceAll('-', '').slice(0, 24)}`;
const fail = (status, code, message, diagnostics) => Object.assign(new Error(message), {status, code, diagnostics});
const normalize = text => text.trim().replace(/[.。！!？?]+$/u, '');
const promptKeys = ['start', 'partial', 'clarify', 'contact', 'retry', 'scenarios'];
const fallback = '离线演示使用本页六轮引导中的固定说法。你的原话已记录，本轮 DSL 未变化。';
const adopted = (space, key) => space?.sources.some(source => source.id === SOURCE[key]);
const head = state => state.snapshots.at(-1) ?? null;
const workingOf = state => head(state) ? workingIdentity(head(state)) : null;
const sameWorking = (left, right) => left?.hash === right?.hash && left?.revision === right?.revision;

function read(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}
function roundSummary({id, key, title, number, status, text, answer, at, reference, receipt, before, after, diagnostics, migration, knowledgePin, sources, attempts}) {
  return {id, key, title, number, status, text, answer, at, reference, receipt, sources, diagnostics, knowledgePin, attempts,
    baseline: before ? workingIdentity(before) : null, candidate: after ? workingIdentity(after) : null, knowledgeStatus: migration?.status ?? null};
}
function guideFor(state) {
  const space = head(state);
  if (!space) return 'start';
  for (const key of promptKeys.slice(1)) {
    if (key === 'clarify') {
      if (!state.rounds.some(round => round.key === key && round.status === 'clarification')) return key;
    } else if (!adopted(space, key)) return key;
  }
  return 'scope';
}
function findRound(state, id) {
  const round = state.rounds.find(round => round.id === id);
  if (!round) throw fail(404, 'ROUND_MISSING', '找不到这条演示记录。');
  return round;
}
function casesFor(state, space) {
  const ids = new Set((space.base.model.acceptance ?? []).map(criterion => criterion.id));
  return Object.values(state.declarations).filter(scenario => ids.has(scenario.acceptanceIds[0]));
}
function dataView(state) {
  const space = head(state);
  const working = workingOf(state);
  const active = state.checks.findLast(check => sameWorking(check.working, working));
  const guide = guideFor(state);
  return {projectId: state.projectId, createdAt: state.createdAt, mode: MODE, title: TITLE, scope: SCOPE, working,
    guide: {key: guide, ...GUIDE[guide]}, guideSteps: promptKeys.map(key => ({key, ...GUIDE[key]})),
    rounds: state.rounds.map(roundSummary), check: active ?? null, history: state.snapshots.map(workingIdentity),
    cases: space ? casesFor(state, space) : [],
    decided: space?.decisions ?? [], open: space?.holes.filter(hole => hole.status !== 'resolved') ?? [],
    currentRelease: state.releases.findLast(release => sameWorking(release.working, working)) ?? null, releases: state.releases,
    knowledge: state.knowledge && adopted(space, 'scenarios') ? {pin: READBACK_PIN, verification: state.knowledge.verification, residual: state.knowledge.residual} : null};
}

export function createEvolutionController(dataRoot) {
  const root = path.join(dataRoot, 'sessions');
  const frameCache = new Map();
  function directory(id) {
    if (!projectIdPattern.test(id)) throw fail(404, 'DEMO_MISSING', '找不到该演示项目。');
    return path.join(root, id);
  }
  function project(id) {
    const dir = directory(id);
    const state = read(path.join(dir, 'session.json'));
    if (state?.schema !== schema || state.projectId !== id) throw fail(404, 'DEMO_MISSING', '找不到该演示项目。');
    return {state, dir};
  }
  function list() {
    return (fs.existsSync(root) ? fs.readdirSync(root) : []).filter(id => projectIdPattern.test(id)).flatMap(projectId => {
      const state = read(path.join(root, projectId, 'session.json'));
      return state?.schema === schema ? [{projectId, createdAt: state.createdAt, working: workingOf(state), releases: state.releases.length}] : [];
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  function create() {
    const projectId = uuid('evolution');
    const state = {schema, projectId, createdAt: nowIso(), declarations: {}, knowledge: null, snapshots: [], rounds: [],
      requests: {}, checks: [], releases: [], minWorkingRevision: 0};
    writeJsonAtomic(path.join(directory(projectId), 'session.json'), state);
    return dataView(state);
  }
  function exactFrame(state, space) {
    if (!space) return null;
    const scenarios = casesFor(state, space);
    const key = canonicalHash({space, scenarios});
    if (!frameCache.has(key)) {
      if (frameCache.size >= 24) frameCache.delete(frameCache.keys().next().value);
      frameCache.set(key, snapshot(space, scenarios));
    }
    return frameCache.get(key);
  }
  function trialOptions(state) {
    return {minWorkingRevision: state.minWorkingRevision,
      extendSpecification: (space, candidate) => specificationExtensions(space, candidate, casesFor(state, space))};
  }
  function syncWorking(dir, state) {
    const space = head(state);
    if (!space) return;
    const folder = spaceDir(dir);
    const currentFile = path.join(folder, 'space.json');
    for (const version of state.snapshots) {
      const file = path.join(folder, 'revisions', `space-${version.revision}.json`);
      if (!fs.existsSync(file)) writeJsonAtomic(file, {schema: SPACE_SNAPSHOT_SCHEMA, revision: version.revision, space: version});
    }
    const mirror = read(currentFile);
    if (!mirror || !sameWorking(workingIdentity(mirror), workingIdentity(space))) writeJsonAtomic(currentFile, space);
  }
  function checked(state, space) {
    const frame = exactFrame(state, space);
    if (!frame.specification) throw fail(422, 'DEMO_SPEC_INVALID', '规格未通过编译检查。', frame.diagnostics);
    return frame;
  }
  function declarations(dir, state, space, cases) {
    declareCases(space, cases);
    for (const scenario of cases) state.declarations[scenario.id] = scenario;
    const identity = canonicalHash(cases);
    const file = path.join(dir, 'scenario-declarations', `${identity}.json`);
    if (!fs.existsSync(file)) writeJsonAtomic(file, {hash: identity, savedAt: nowIso(), scenarios: cases});
  }
  function saveCheck(dir, frame, label) {
    const report = simulateRequirementSpecification(frame.specification);
    const id = uuid('check');
    const result = {id, label, at: nowIso(), passed: report.passed, working: frame.working, specification: frame.specIdentity,
      scenarioHash: canonicalHash(frame.specification.scenarios), count: report.scenarios.length, reportHash: canonicalHash(report)};
    writeJsonAtomic(path.join(dir, 'checks', `${id}.json`), {result, report});
    return result;
  }
  function note(state, body, round) {
    if (!body.reference) return;
    const version = state.snapshots.find(space => space.revision === body.reference.revision);
    const referencedRound = state.rounds.find(record => record.id === body.reference.roundId);
    const candidate = body.reference.side === 'before' ? referencedRound?.before : referencedRound?.after;
    const space = body.reference.roundId ? candidate : version;
    if (!space || canonicalHash(space) !== body.reference.snapshotHash) {
      round.reference = {key: String(body.reference.key ?? '').slice(0, 200), unresolved: true, note: '引用的历史快照未能唯一定位。'};
      return;
    }
    round.reference = objectReference(exactFrame(state, space), body.reference) ?? {key: String(body.reference.key ?? '').slice(0, 200),
      unresolved: true, note: '对象在所引用的版本中不可定位。'};
    if (round.reference.id) round.relatedIds = [...(round.relatedIds ?? []), round.reference.id];
  }
  function send(dir, state, body, at) {
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 2000) throw fail(400, 'TEXT_INVALID', '请输入 1–2,000 字的需求。');
    const key = promptKeys.find(key => normalize(GUIDE[key].text) === normalize(text));
    const guide = key ? GUIDE[key] : null;
    const working = head(state);
    const round = {id: uuid('round'), key: key ?? 'question', number: guide?.round ?? null, title: guide?.title ?? '对象讨论',
      text, at, before: working, after: working, status: 'nochange', answer: fallback, sources: [], relatedIds: relatedByKey[key]};
    note(state, body, round);
    if (body.intent === 'explain') {
      round.key = 'question';
      round.title = '解释所引用的对象';
      round.answer = round.reference?.label ? `已定位「${round.reference.label}」及原快照。打开对象可以核对实际 JSON。本轮 DSL 未变化。` : '已记录提问。本轮 DSL 未变化。';
    } else if (key === 'clarify' && working && guideFor(state) === key) {
      Object.assign(round, {status: 'clarification', answer: guide.answer, knowledgePin: READBACK_PIN,
        sources: [{id: SOURCE.clarify, kind: 'user_stated', text}]});
    } else if (key && guideFor(state) === key) {
      const duplicate = state.rounds.some(item => item.key === key && item.status === 'candidate' && sameWorking(workingIdentity(item.before), workingOf(state)));
      if (duplicate) round.answer = '这条要求已有待审候选。本轮 DSL 未变化，可回到上次候选。';
      else {
        let next = working ? evolveSalesDemoSpace(working, key, text, at,
          state.rounds.findLast(item => item.key === 'clarify' && item.status === 'clarification')?.text) : buildSalesDemoSpace(state.projectId, at, text);
        if (key === 'start') declarations(dir, state, next, [CASES.historical]);
        if (key === 'scenarios') {
          declarations(dir, state, next, FINAL_CASES);
          round.relatedIds = FINAL_CASES.map(scenario => scenario.id);
        }
        round.after = next;
        round.sources = sourcesForRound(key, next);
        try {
          if (key === 'scenarios') {
            const result = applyReadbackKnowledge(next);
            next = result.space;
            round.knowledge = result.knowledge;
            round.knowledgePin = READBACK_PIN;
          }
          checked(state, next);
          if (working) savePrototypeComparison(dir, round.id, working, next);
          round.after = next;
          round.answer = guide.answer;
          round.status = working ? 'candidate' : 'created';
          if (!working) state.snapshots.push(next);
        } catch (error) {
          round.status = 'failed';
          round.answer = '候选未通过检查。请查看诊断，最近可用原型仍可试用。';
          round.diagnostics = error.diagnostics ?? [{code: error.code ?? 'GENERATION_FAILED', message: error.message}];
        }
      }
    } else if (key && adopted(working, key)) round.answer = '这条业务约定已存在。本轮 DSL 未变化。';
    else if (key) round.answer = `当前请先完成「${GUIDE[guideFor(state)].title}」。本轮 DSL 未变化。`;
    state.rounds.push(round);
    return {round: roundSummary(round)};
  }
  function adopt(state, body, at) {
    const round = findRound(state, body.roundId);
    if (!sameWorking(workingIdentity(round.before), workingOf(state))) throw fail(409, 'CANDIDATE_STALE', '候选已过期，可以回看原比较。');
    if (round.status !== 'candidate') throw fail(409, 'CANDIDATE_NOT_PENDING', '该记录没有可采用的候选。');
    const next = adoptSalesDemoDecision(round.after, round.key, at);
    checked(state, next);
    state.snapshots.push(next);
    if (round.knowledge) state.knowledge = round.knowledge;
    round.status = 'adopted';
    round.receipt = {id: uuid('adoption'), at, authorizedBy: 'user', baseline: workingIdentity(round.before),
      candidate: workingIdentity(round.after), working: workingIdentity(next), decisionIds: next.decisions.filter(decision => !round.after.decisions.some(prior => prior.id === decision.id)).map(decision => decision.id)};
    return {round: roundSummary(round), receipt: round.receipt};
  }
  function auxiliary(dir, state, body, at) {
    const before = head(state);
    if (!before) throw fail(409, 'WORKING_REQUIRED', '请先生成首版。');
    const round = {id: uuid('round'), key: body.action, at, before, after: before, status: 'nochange', relatedIds: [IDS.ship]};
    if (body.action === 'failure') {
      const broken = {...structuredClone(before), revision: before.revision + 1, updatedAt: at};
      const adjustment = broken.base.model.actions.find(action => action.id === IDS.ship).effects.find(effect => effect.fieldId === IDS.stock);
      adjustment.value = {op: 'literal', valueType: {kind: 'integer', unit: 'CNY-cent'}, value: 0};
      const frame = exactFrame(state, broken);
      if (frame.specification) throw fail(500, 'FAILURE_FIXTURE_VALID', '错误尝试意外通过检查。');
      Object.assign(round, {title: '发货单位检查失败', text: '演示错误候选', answer: '检查阻止了把金额写入库存数量字段的候选。可检查诊断后运行修复。',
        after: broken, status: 'failed', diagnostics: frame.diagnostics, attempts: [{kind: 'compile', hash: frame.snapshotHash, passed: false, at}]});
    }
    if (body.action === 'repair') {
      const prior = findRound(state, body.roundId);
      if (prior.key !== 'failure' || !sameWorking(workingIdentity(prior.before), workingOf(state))) throw fail(409, 'REPAIR_STALE', '原失败尝试不属于当前工作版。');
      const frame = checked(state, before);
      const run = frame.specification.scenarios.length ? saveCheck(dir, frame, '修复后回放') : null;
      Object.assign(round, {before: prior.after, title: '修复库存单位', text: '修复本次失败', answer: '按当前合法规格复原库存扣减表达式，已重新编译。',
        status: 'repaired', attempts: [...prior.attempts, {kind: 'repair', hash: frame.snapshotHash, passed: true, at, recheck: run}]});
    }
    if (body.action === 'knowledge') {
      if (!state.knowledge || !adopted(before, 'scenarios')) throw fail(409, 'KNOWLEDGE_INPUT_REQUIRED', '先采用已保存的场景与固定知识。');
      const result = previewKnowledgeUpgrade(state.knowledge);
      const next = result.candidate.space;
      const recheck = saveCheck(dir, checked(state, next), '知识升级候选 · 隔离重检');
      const {status, impact, residual, effectiveDecisions, conflicts} = result;
      Object.assign(round, {title: '知识升级评审', text: '比较固定知识 1.0.0 与 2.0.0',
        answer: '知识候选进入评审。项目分批决定保留，新增历史连续性和关联回读义务仍需补足。', after: next,
        status: 'knowledge-review', knowledgePin: result.candidate.pins[0],
        migration: {status, impact, residual, effectiveDecisions, conflicts, oldPin: READBACK_PIN, newPin: result.candidate.pins[0], recheck}});
    }
    state.rounds.push(round);
    return {round: roundSummary(round)};
  }
  function restore(state, body, at) {
    const before = head(state);
    const target = state.snapshots.find(space => space.revision === body.revision);
    if (!before || !target || before.revision === target.revision) throw fail(409, 'RESTORE_INVALID', '请选择一个旧工作版本。');
    const after = {...structuredClone(target), revision: before.revision + 1, updatedAt: at,
      events: [...before.events, {id: `event.demo.restore.${before.revision + 1}`, kind: 'space_work_restored', sourceRevision: target.revision, atRevision: before.revision, recordedAt: at}]};
    checked(state, after);
    state.snapshots.push(after);
    state.minWorkingRevision = after.revision;
    // A restored specification gets a new trial world. Prior worlds remain addressable through their fixed comparison.
    const round = {id: uuid('round'), key: 'restore', title: '恢复历史规格', text: `恢复工作版 r${target.revision}`,
      answer: '已建立新的工作修订和空白试用。过去的评审、决定与确认包可以继续回看。', at, status: 'restored', before, after};
    state.rounds.push(round);
    return {round: roundSummary(round)};
  }
  function confirm(dir, state, body, at) {
    const working = workingOf(state);
    const check = state.checks.findLast(check => sameWorking(check.working, working));
    if (!check?.passed || guideFor(state) !== 'scope') throw fail(409, 'CHECK_REQUIRED', '先在同一工作版完成验收场景。');
    if (body.authorized !== true) throw fail(400, 'CONFIRMATION_REQUIRED', '需要明确确认本期需求及其来源、权限和范围。');
    const previous = state.releases.find(release => sameWorking(release.working, working));
    if (previous) return {release: previous};
    const space = head(state);
    const scenarios = casesFor(state, space);
    const compiled = compileSalesDemo(space, null, scenarios);
    if (!compiled.valid || compiled.specIdentity.specHash !== check.specification.specHash || canonicalHash(scenarios) !== check.scenarioHash) {
      throw fail(409, 'CHECK_STALE', '之前的检查已过期，请重新运行当前场景。');
    }
    const result = releaseSalesDemo({space, candidate: compiled.candidate, knowledge: state.knowledge, scenarios, at, acceptedAt: at});
    if (!result.ok) throw fail(422, 'RELEASE_BLOCKED', '本期规格仍存在交付阻断。', result.blockers);
    const checkBundle = verifyRequirementsRelease(result.bundle, {expectedHash: result.bundle.hash, expectedBaselineId: result.bundle.confirmation.id});
    if (!checkBundle.valid) throw fail(422, 'PACKAGE_INVALID', '固定包的独立内容复算失败。', checkBundle.blockers);
    const release = {id: result.bundle.confirmation.id, hash: result.bundle.hash, working, at, checkId: check.id,
      specification: result.bundle.working.specification, obligations: result.bundle.obligations.future};
    writeJsonAtomic(path.join(dir, 'packages', `${release.id}.json`), result.bundle);
    state.releases.push(release);
    const round = {id: uuid('round'), key: 'confirm', number: 6, title: GUIDE.scope.title, text: '确认本期需求',
      answer: '本期规格已固定，可以下载完整需求包。', at, status: 'confirmed', before: space, after: space, receipt: release};
    state.rounds.push(round);
    return {round: roundSummary(round), release};
  }
  function change(id, body) {
    const {state, dir} = project(id);
    if (body?.projectId !== id || typeof body.requestId !== 'string' || !tokenPattern.test(body.requestId)) throw fail(400, 'REQUEST_ID_INVALID', '操作必须绑定项目和请求标识。');
    const hash = canonicalHash(body);
    const previous = Object.hasOwn(state.requests, body.requestId) ? state.requests[body.requestId] : null;
    if (previous) {
      if (previous.hash !== hash) throw fail(409, 'REQUEST_CONFLICT', '该请求标识已提交过另一种操作。');
      return {state: dataView(state), outcome: previous.outcome};
    }
    if (!sameWorking(body.working, workingOf(state))) throw fail(409, body.action === 'adopt' ? 'CANDIDATE_STALE' : 'WORKING_STALE', '工作版本已变化，请刷新后继续。');
    const at = nowIso();
    let outcome;
    switch (body.action) {
      case 'send': outcome = send(dir, state, body, at); break;
      case 'adopt': outcome = adopt(state, body, at); break;
      case 'discard': {
        const round = findRound(state, body.roundId);
        if (round.status !== 'candidate') throw fail(409, 'CANDIDATE_NOT_PENDING', '该候选已不能放弃。');
        round.status = 'discarded';
        outcome = {round: roundSummary(round)};
        break;
      }
      case 'verify': {
        const space = head(state);
        if (!space || !casesFor(state, space).length) throw fail(409, 'SCENARIOS_REQUIRED', '当前工作版还没有已保存的场景。');
        const result = saveCheck(dir, checked(state, space), '用户执行的验收');
        state.checks.push(result);
        outcome = {check: result};
        break;
      }
      case 'confirm': outcome = confirm(dir, state, body, at); break;
      case 'restore': outcome = restore(state, body, at); break;
      case 'knowledge': case 'failure': case 'repair': outcome = auxiliary(dir, state, body, at); break;
      default: throw fail(400, 'ACTION_UNKNOWN', '未知演示操作。');
    }
    state.requests[body.requestId] = {hash, outcome};
    writeJsonAtomic(path.join(dir, 'session.json'), state);
    return {state: dataView(state), outcome};
  }
  function trial(id, comparison, side, body) {
    const {state, dir} = project(id);
    if (comparison) findRound(state, comparison);
    else syncWorking(dir, state);
    const target = {comparison, side};
    return body ? updatePrototypeTrial(dir, target, body, trialOptions(state)) : readPrototypeTrial(dir, target, trialOptions(state));
  }
  function roundReview(id, roundId) {
    const {state} = project(id);
    const round = findRound(state, roundId);
    const before = exactFrame(state, round.before);
    const after = exactFrame(state, round.after);
    const committed = round.receipt?.decisionIds ? state.snapshots.find(snapshot => snapshot.revision === round.receipt.working.revision) : null;
    const current = workingOf(state);
    const ref = round.reference;
    const canLocate = ref?.id && head(state) ? workspaceObjects(exactFrame(state, head(state))).some(item => item.key === ref.key) : false;
    return {round: roundSummary(round), change: reviewChange(before, after, round),
      adoption: committed && round.receipt.decisionIds.length ? reviewChange(after, exactFrame(state, committed), round) : null,
      stale: !sameWorking(before?.working, current), canCompare: Boolean(before?.specification && after?.specification && ['candidate', 'adopted', 'discarded'].includes(round.status)),
      diagnostics: round.diagnostics ?? [], migration: round.migration ?? null, referenceLocation: ref ? (canLocate ? 'stable-id' : 'historical-only') : null};
  }
  function readSnapshot(id, {roundId, side, revision} = {}) {
    const {state} = project(id);
    const space = roundId ? findRound(state, roundId)[side === 'before' ? 'before' : 'after'] :
      revision ? state.snapshots.find(space => space.revision === Number(revision)) : head(state);
    const frame = exactFrame(state, space);
    if (!frame) return null;
    return {...frame, objects: workspaceObjects(frame)};
  }
  function artifact(id, kind, itemId) {
    const {dir, state} = project(id);
    if (!tokenPattern.test(itemId) || !['checks', 'packages'].includes(kind)) throw fail(404, 'ARTIFACT_MISSING', '该演示记录不存在。');
    if (kind === 'packages' && !state.releases.some(release => release.id === itemId)) throw fail(404, 'ARTIFACT_MISSING', '该项目没有此确认包。');
    const value = read(path.join(dir, kind, `${itemId}.json`));
    if (!value) throw fail(404, 'ARTIFACT_MISSING', '该演示记录不存在。');
    return value;
  }
  return {create, list, read: id => dataView(project(id).state), change, trial, roundReview, readSnapshot, artifact,
    knowledgeReference: () => ({pin: READBACK_PIN, rule: READBACK_RULE})};
}
