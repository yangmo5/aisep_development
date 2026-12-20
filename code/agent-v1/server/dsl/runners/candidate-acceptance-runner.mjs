// candidate-acceptance-runner.mjs：用项目 workspace 的候选与编译出的 acceptance specs 执行并产出逐 spec 证据。
//
// 边界：fixture 运行时 + 固定 seed；ui 层 spec 显式 not_run；这不是业务验收（formalPolicyAdopted=false）。
// 所有断言值来自候选 Acceptance IR（独立 oracle），运行器只产生实际观察，不篡改期望。
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

import {hash, hashBytes} from '../hash.mjs';
import {captureImplementationManifest} from '../snapshot.mjs';
import {deriveContracts} from '../contracts.mjs';
import {recordEvidence} from '../evidence.mjs';
import {compileAcceptance} from '../acceptance.mjs';
import {createFixtureRuntime} from '../runtime/fixture-runtime.mjs';
import {fixtureWithActualHashes} from './quotation-runner.mjs';
import {observeCommand, observeSemantics} from './observers.mjs';

const asList = (value) => (Array.isArray(value) ? value : []);
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'});
};

function commandRepeatPolicy(candidate) {
  const command = asList(candidate?.domain?.symbols).find((symbol) => symbol.kind === 'command' && symbol.id === 'quote.convert');
  return ['reject-repeat', 'return-existing'].includes(command?.repeatPolicy) ? command.repeatPolicy : 'reject-repeat';
}

/** Runtime harness: trusted seed/actors from the registered quotation fixture; candidate/trust from the project. */
function runtimeHarness({candidate, scope, baseline, decisionStore, capabilities, versions, contracts}) {
  const fixture = fixtureWithActualHashes();
  const registry = {
    bundles: new Map([[hash(candidate.bundle), candidate]]),
    handlers: new Map([[versions.handler.id, {version: versions.handler.version, implementationHash: versions.handler.implementationHash}]]),
    runtime: {...versions.runtime},
    capabilities,
    protocols: new Map(),
  };
  return createFixtureRuntime({
    candidate,
    scope,
    baseline,
    decisionStore,
    contracts,
    registry,
    seed: fixture.seed,
    actors: fixture.actors,
    actorPolicy: fixture.actorPolicy,
    repeatPolicy: commandRepeatPolicy(candidate),
  });
}

/**
 * Execute the candidate's acceptance scenarios and record evidence for each compiled spec.
 * @returns {{outputDir:string, reportPath:string, reportHash:string, summary:object, sourceIntegrity:object}}
 */
export async function runCandidateAcceptance({
  outputDir,
  candidate,
  compiledSpecs,
  scope,
  baseline,
  decisions,
  capabilities,
  versions,
  contextHash,
  compilationId,
  candidateRevision,
  actorId = 'A',
} = {}) {
  if (!candidate || typeof candidate !== 'object') throw new TypeError('candidate object is required');
  if (typeof outputDir !== 'string' || !outputDir) throw new TypeError('outputDir is required');
  const decisionStore = decisions instanceof Map ? decisions : new Map(asList(decisions).map((item) => [item.id, item]));
  const capabilityMap = capabilities instanceof Map ? capabilities : new Map(asList(capabilities));
  const contracts = deriveContracts(candidate.domain, candidate.bindings, {scope, baseline, decisionStore, capabilities: capabilityMap, versions, bundle: candidate.bundle, protocols: new Map()});
  if (contracts.diagnostics.some((item) => item.severity === 'error')) throw new Error(`CANDIDATE_CONTRACTS_INVALID: ${contracts.diagnostics.map((item) => item.code).join(',')}`);
  const specs = asList(compiledSpecs);
  if (!specs.length) throw new Error('CANDIDATE_ACCEPTANCE_EMPTY: compiled acceptance specs are required');
  const currentCompilation = compileAcceptance(candidate.acceptance, contracts.commandContracts, {observers: candidate.bindings?.observers, sources: candidate.domain?.sources, decisionStore});
  if (currentCompilation.diagnostics.length || hash(currentCompilation.specs) !== hash(specs)) throw new Error('CANDIDATE_ACCEPTANCE_STALE: compiled specs or independent oracle differ from current candidate');
  const scenarios = asList(candidate.acceptance?.scenarios);
  if (!scenarios.length) throw new Error('CANDIDATE_SCENARIOS_EMPTY: acceptance scenarios are required');

  fs.mkdirSync(outputDir, {recursive: true});
  const runId = 'candidate.acceptance.' + randomUUID();
  const implementationBefore = captureImplementationManifest();
  const versionSet = {
    candidateHash: hash(candidate),
    candidateRevision: candidateRevision === undefined ? null : candidateRevision,
    contextHash: typeof contextHash === 'string' ? contextHash : null,
    compilationId: typeof compilationId === 'string' ? compilationId : null,
    implementationHash: implementationBefore.buildHash,
    contractHash: contracts.commandContracts[0]?.manifest?.contractHash ?? null,
    acceptanceHash: hash(candidate.acceptance),
    seedHash: hash(fixtureWithActualHashes().seed),
    actorPolicyHash: hash(fixtureWithActualHashes().actorPolicy),
    runnerHash: hashBytes(fs.readFileSync(new URL('./candidate-acceptance-runner.mjs', import.meta.url))),
    scopeHash: hash(scope),
    baselineHash: hash(baseline),
  };

  const observations = new Map(); // scenarioId + stepId -> observation
  const cases = [];
  const scenarioStates = new Map();
  const orderedScenarios = [];
  const visitedScenarios = new Set();
  const addScenario = scenario => {
    if (visitedScenarios.has(scenario.id)) return;
    visitedScenarios.add(scenario.id);
    for (const id of asList(scenario.prerequisiteIds)) {
      const prerequisite = scenarios.find(item => item.id === id);
      if (prerequisite) addScenario(prerequisite);
    }
    orderedScenarios.push(scenario);
  };
  for (const scenario of scenarios) addScenario(scenario);
  for (const scenario of orderedScenarios) {
    const steps = asList(scenario.steps);
    if (!steps.length) continue;
    const unmetPrerequisite = asList(scenario.prerequisiteIds).some(id => scenarioStates.get(id) !== true);
    if (unmetPrerequisite) {
      cases.push({scenarioId: scenario.id, actorId: scenario.actorId ?? actorId, steps: steps.map(step => ({stepId: step.id, actorId: step.actorId ?? scenario.actorId ?? actorId, execution: 'not_run', reasonCode: 'PREREQUISITE_UNSATISFIED'})), execution: 'not_run'});
      scenarioStates.set(scenario.id, false);
      continue;
    }
    const runtime = runtimeHarness({candidate, scope, baseline, decisionStore, capabilities: capabilityMap, versions, contracts: contracts.commandContracts});
    const stepObservations = [];
    const completed = new Map();
    for (const step of steps) {
      const stepActorId = step.actorId ?? scenario.actorId ?? actorId;
      const dependencies = asList(step.dependsOn);
      const unresolved = dependencies.some(id => !steps.some(other => other.id === id) || completed.get(id) !== true);
      if (unresolved) {
        stepObservations.push({stepId: step.id, actorId: stepActorId, execution: 'not_run', reasonCode: 'DEPENDENCY_UNRESOLVED'});
        completed.set(step.id, false);
        continue;
      }
      const action = step.action ?? {};
      if (typeof action.commandId !== 'string') {
        stepObservations.push({stepId: step.id, actorId: stepActorId, execution: 'not_run', reasonCode: 'UNCOMPILED_STEP'});
        completed.set(step.id, false);
        continue;
      }
      const actor = runtime.resolveActor(stepActorId);
      if (!actor) {
        stepObservations.push({stepId: step.id, actorId: stepActorId, execution: 'not_run', reasonCode: 'ACTOR_UNAVAILABLE'});
        completed.set(step.id, false);
        continue;
      }
      const before = runtime.snapshot();
      const request = {commandId: action.commandId, input: structuredClone(action.input ?? {})};
      const response = await runtime.execute(request, stepActorId);
      const after = runtime.snapshot();
      const quoteId = action.input?.quoteId;
      const observation = observeCommand(runId, before, response, after, {request, decision: observeSemantics({seed: before, candidate}, quoteId, actor)});
      let quality = evaluateQualityFacts({candidate, actorId: stepActorId, scenario, stepBefore: before, stepAfter: after, response});
      if (quality) {
        const repeat = await computeRepeatFacts({runtime, step, actorId: stepActorId, firstAfter: after});
        quality = {...quality, repeat};
      }
      const observationWithQuality = {...observation, ...(quality ? {quality} : {})};
      const raw = {scenarioId: scenario.id, stepId: step.id, actorId: stepActorId, seedHash: versionSet.seedHash, runnerHash: versionSet.runnerHash, candidateHash: versionSet.candidateHash, contractHash: versionSet.contractHash, request, before, response, after, decision: observationWithQuality.decision, quality: observationWithQuality.quality, runId};
      const file = path.join(outputDir, 'raw', scenario.id, `${step.id}.json`);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n', {flag: 'wx'});
      const rawRef = {path: path.relative(outputDir, file).split(path.sep).join('/'), contentHash: hashBytes(fs.readFileSync(file))};
      observations.set(`${scenario.id}\u0000${step.id}`, {observation: observationWithQuality, actorId: stepActorId, rawRef});
      const requiredHere = specs.filter(spec => spec.scenarioId === scenario.id && spec.stepId === step.id && spec.layer !== 'ui' && spec.automation === 'automatic' && asList(step.expectationIds).includes(spec.id));
      const expectationsPass = requiredHere.length
        ? requiredHere.every(spec => (!spec.actorId || spec.actorId === stepActorId) && recordEvidence(spec, observationWithQuality, versionSet).outcome === 'passed')
        : response?.status === 'succeeded';
      completed.set(step.id, expectationsPass);
      stepObservations.push({stepId: step.id, actorId: stepActorId, execution: 'completed', responseStatus: response?.status ?? null, rawRef});
    }
    cases.push({scenarioId: scenario.id, actorId, steps: stepObservations, execution: stepObservations.every((item) => item.execution === 'completed') ? 'completed' : 'not_run'});
    scenarioStates.set(scenario.id, stepObservations.length === steps.length && steps.every(step => completed.get(step.id) === true));
  }

  const evidence = [];
  for (const spec of specs) {
    const stepObservation = observations.get(`${spec.scenarioId}\u0000${spec.stepId}`);
    if (spec.layer === 'ui' || !stepObservation) {
      evidence.push({...recordEvidence(spec, {execution: 'not_run'}, versionSet), observationRef: {scenarioId: spec.scenarioId, stepId: spec.stepId, actorId: spec.actorId ?? null, rawRef: null}});
      continue;
    }
    const mismatch = spec.actorId && spec.actorId !== stepObservation.actorId;
    const observed = mismatch ? {execution: 'failed_to_run', runId} : stepObservation.observation;
    evidence.push({...recordEvidence(spec, observed, versionSet), observationRef: {scenarioId: spec.scenarioId, stepId: spec.stepId, actorId: stepObservation.actorId, rawRef: stepObservation.rawRef}, expectationSourceRefs: [...asList(spec.oracle?.sourceRefs)], expectationDecisionRefs: [...asList(spec.oracle?.decisionRefs)], observerRef: spec.observerRef ?? null});
  }

  const automaticSpecs = specs.filter((spec) => spec.automation === 'automatic');
  const evaluated = evidence.filter((item) => item.execution === 'completed');
  const summary = {
    total: specs.length,
    automatic: automaticSpecs.length,
    passed: evidence.filter((item) => item.outcome === 'passed').length,
    failed: evidence.filter((item) => item.outcome === 'failed').length,
    inconclusive: evidence.filter((item) => item.outcome === 'inconclusive').length,
    notRun: evidence.filter((item) => item.execution === 'not_run').length,
    notRunLayers: [...new Set(specs.filter((spec, index) => evidence[index]?.execution === 'not_run').map((spec) => spec.layer))],
  };
  const implementationAfter = captureImplementationManifest();
  const sourceIntegrity = implementationBefore.buildHash === implementationAfter.buildHash
    ? {unchanged: true, implementationHash: implementationAfter.buildHash}
    : {unchanged: false, implementationHash: implementationAfter.buildHash};

  const report = {
    schema: 'aisep-candidate-acceptance-report/1',
    mode: 'fixture_only',
    formalPolicyAdopted: false,
    recordedAt: new Date().toISOString(),
    runId,
    candidateRevision: versionSet.candidateRevision,
    candidateHash: versionSet.candidateHash,
    compilationId: versionSet.compilationId,
    contextHash: versionSet.contextHash,
    implementationHash: implementationAfter.buildHash,
    versionSet,
    actorId,
    contracts: contracts.commandContracts.map((contract) => ({commandId: contract.manifest.commandId, contractHash: contract.manifest.contractHash})),
    summary,
    specs: specs.map((spec, index) => ({id: spec.id, scenarioId: spec.scenarioId, stepId: spec.stepId, actorId: evidence[index].observationRef?.actorId ?? null, layer: spec.layer, automation: spec.automation, execution: evidence[index].execution, outcome: evidence[index].outcome, freshness: evidence[index].freshness, evidenceId: evidence[index].id, rawRef: evidence[index].observationRef?.rawRef ?? null})),
    cases: cases.map((item) => ({...item, rawRef: item.steps.findLast(step => step.rawRef)?.rawRef ?? null})),
    evidence,
    sourceIntegrity,
    limitations: [
      'Fixture runtime: one fixed seed and trusted fixture actors; it does not cover random or production sequences.',
      'UI layer specs are recorded as not_run; they are not evidence of UI acceptance.',
      'This receipt is technical evidence only; it is not formal business policy adoption or acceptance.',
      'Expected values come from the candidate Acceptance IR oracles; implementation output never supplies expectations.',
    ],
  };
  const reportPath = path.join(outputDir, 'report.json');
  write(reportPath, report);
  const reportHash = hashBytes(fs.readFileSync(reportPath));
  return {outputDir, reportPath, reportHash, summary, sourceIntegrity, evidence, versionSet};
}

function evaluateQualityFacts({candidate, actorId, scenario, stepBefore, stepAfter, response}) {
  if (!response || response.status !== 'succeeded') return null;
  const orderId = response.result?.orderId;
  const quoteId = response.result?.quoteId;
  const orders = Object.keys(stepAfter.orders ?? {});
  const atomic = Boolean(
    orderId
      && orders.length === 1
      && stepAfter.orders[orderId]?.ownerId === actorId
      && (stepAfter.businessEvents ?? []).length === 1
      && stepAfter.quotes?.[quoteId]?.orderId === orderId,
  );
  return {atomic: {passed: atomic}, repeat: {passed: false}};
}

/** Repeat probe runs on the SAME runtime right after the successful first conversion (same session state). */
async function computeRepeatFacts({runtime, step, actorId, firstAfter}) {
  const input = {...(step?.action?.input ?? {}), requestId: `repeat.${randomUUID()}`};
  const response = await runtime.execute({commandId: step?.action?.commandId, input}, actorId);
  const after = runtime.snapshot();
  const stateUnchanged = isDeepStrictEqual(after, firstAfter);
  const passed = ['denied', 'blocked', 'failed'].includes(response?.status) && stateUnchanged;
  return {passed, responseStatus: response?.status ?? null, stateUnchanged};
}
