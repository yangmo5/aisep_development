// Execute only the repository's prebuilt release acceptance in a verified
// disposable copy. Scenario expectations are caller-supplied data, not code.
import { copyFileSync, mkdirSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileHash, inspectRelease, manifestFile, ownedFile } from '../export/release-record.mjs';
import { digest } from '../runtime/storage.mjs';

const fail = (code, detail = {}) => { throw Object.assign(new Error(code), { code, ...detail }); };
const list = value => Array.isArray(value) ? value : [];
const scenarioBody = scenario => ({ initial: scenario?.initial ?? null, steps: scenario?.steps });
const scenarioActions = scenario => ({ initial: scenario?.initial ?? null,
  steps: list(scenario?.steps).map(({ expect, ...action }) => action) });

// Older imported versions may not have a linked conversation. Recognize only
// their previously recorded scenarios with the same actions and source text;
// a changed expected outcome is still untraceable, not an independent check.
export function classifyNativeScenarios(current, historicalVersions = []) {
  const verification = current?.verification ?? {};
  const currentSources = new Map(list(verification.sources).map(source => [source?.id, source]));
  const currentAuthored = new Set(list(current?.contract?.scenarios).map(scenario => digest(scenarioBody(scenario))));
  const sameSourceIds = [], legacyUntraceableIds = [];
  const sourceTexts = (scenario, sources) => {
    if (!Array.isArray(scenario?.sources) || !scenario.sources.length) return null;
    const resolved = scenario.sources.map(id => sources.get(id));
    if (resolved.some(source => typeof source?.text !== 'string' || !source.text.trim())) return null;
    return resolved.map(source => ({ kind: source.kind ?? null, text: source.text.trim() }));
  };
  for (const scenario of list(verification.scenarios).filter(item => list(verification.passedIds).includes(item?.id))) {
    if (currentAuthored.has(digest(scenarioBody(scenario)))) { sameSourceIds.push(scenario.id); continue; }
    const currentTexts = sourceTexts(scenario, currentSources);
    if (!currentTexts) continue;
    for (const previous of list(historicalVersions)) {
      if (!Number.isSafeInteger(previous?.number) || previous.number >= current.number || previous.number < 1 ||
          previous.verification?.strictAligned === false || !list(previous.verification?.passedIds).includes(scenario.id)) continue;
      const old = list(previous.verification?.scenarios).find(item => item?.id === scenario.id);
      const authored = list(previous.contract?.scenarios).find(item => item?.id === scenario.id);
      const oldSources = new Map(list(previous.verification?.sources).map(source => [source?.id, source]));
      if (oldSources.size !== list(previous.verification?.sources).length || !old || !authored ||
          digest(scenarioBody(old)) !== digest(scenarioBody(authored)) ||
          digest(scenarioActions(old)) !== digest(scenarioActions(scenario))) continue;
      const oldTexts = sourceTexts(old, oldSources);
      const contractTexts = new Set(list(previous.contract?.sources).map(source =>
        digest({ kind: source?.kind ?? null, text: typeof source?.text === 'string' ? source.text.trim() : '' })));
      if (!oldTexts || digest(oldTexts) !== digest(currentTexts) ||
          oldTexts.some(source => !contractTexts.has(digest(source)))) continue;
      (digest(scenarioBody(old)) === digest(scenarioBody(scenario)) ? sameSourceIds : legacyUntraceableIds).push(scenario.id);
      break;
    }
  }
  return { sameSourceIds, legacyUntraceableIds };
}

// Run the same bundled acceptance entry point as kernel-native, once. The
// general Harness wrapper can retry a native crash; this delivery receipt must
// describe one observed invocation, including a timeout or process failure.
function runAcceptanceOnce(directory, timeoutMs = 90_000) {
  return new Promise(resolve => {
    const startedAt = Date.now();
    const child = spawn(process.execPath, ['tests/acceptance.mjs'], { cwd: directory,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '', stderr = '', settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, durationMs: Date.now() - startedAt });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ passed: false, exitCode: null, code: 'ACCEPTANCE_TIMEOUT', report: null });
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.once('error', () => finish({ passed: false, exitCode: null, code: 'ACCEPTANCE_SPAWN_ERROR', report: null }));
    child.once('close', exitCode => {
      let report = null, failure = null;
      try { report = JSON.parse(stdout.trim()); } catch { /* no structured report */ }
      try { failure = JSON.parse(stderr.trim()); } catch { /* no structured failure */ }
      finish({ passed: exitCode === 0 && report !== null, exitCode, report, ...(failure && { failure }) });
    });
  });
}

export function prepareNativeAcceptance(current, request) {
  const ids = request?.scenarioIds;
  const sameSourceOnly = request?.sameSourceOnly === true;
  const includeSameSourceCopies = request?.includeSameSourceCopies === true;
  const includeLegacyUntraceable = request?.includeLegacyUntraceable === true;
  const verification = current?.verification ?? (sameSourceOnly ? { scenarios: [], passedIds: [], sources: [] } : undefined);
  if (!Array.isArray(ids) || (!ids.length && !sameSourceOnly && !includeLegacyUntraceable) || (ids.length && sameSourceOnly) ||
      (sameSourceOnly && (includeSameSourceCopies || includeLegacyUntraceable)) ||
      ids.some(id => typeof id !== 'string' || !id) ||
      new Set(ids).size !== ids.length || !Array.isArray(verification?.scenarios) ||
      !Array.isArray(verification?.passedIds) || !Array.isArray(verification?.sources) ||
      verification.strictAligned === false) fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  const commands = new Set((current.contract?.commands ?? []).map(item => item.id));
  const queries = new Set((current.contract?.queries ?? []).map(item => item.id));
  const sources = new Map(verification.sources.map(source => [source?.id, source]));
  if (sources.size !== verification.sources.length || verification.sources.some(source =>
    typeof source?.id !== 'string' || !source.id || typeof source.text !== 'string' || !source.text.trim()))
    fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  // The bundled checker runs all passed verification scenarios. Preserve the
  // release bytes even when those scenarios are copies of authored ones.
  const executableScenarios = verification.scenarios.filter(scenario => verification.passedIds.includes(scenario?.id));
  if (new Set(executableScenarios.map(scenario => scenario.id)).size !== executableScenarios.length)
    fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  const scenarios = sameSourceOnly || includeSameSourceCopies || includeLegacyUntraceable ? executableScenarios : ids.map(id => verification.scenarios.find(item => item?.id === id));
  if (scenarios.some(scenario => !scenario || !verification.passedIds.includes(scenario.id) ||
      !Array.isArray(scenario.sources) || !scenario.sources.length ||
      scenario.sources.some(id => !sources.has(id)) || !Array.isArray(scenario.steps) || !scenario.steps.length ||
      scenario.steps.some(step => !step?.actor?.id || !Array.isArray(step.actor.roles) || !step.actor.roles.length ||
        !step.expect || !['ok', 'invalid', 'denied', 'error'].includes(step.expect.status) ||
        !((step.command && !step.query && commands.has(step.command)) || (step.query && !step.command && queries.has(step.query))))))
    fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  // The prebuilt checker executes every passed expectation in the export,
  // not just the requested subset. None may be an authored scenario copied
  // verbatim into the independently reported expectation count.
  const { sameSourceIds, legacyUntraceableIds } = classifyNativeScenarios(current, request?.historicalVersions);
  const copied = scenario => sameSourceIds.includes(scenario.id);
  const legacy = scenario => legacyUntraceableIds.includes(scenario.id);
  if (sameSourceOnly && executableScenarios.some(scenario => !copied(scenario)))
    fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  if ((includeSameSourceCopies || includeLegacyUntraceable) &&
      (executableScenarios.filter(scenario => !copied(scenario) && !legacy(scenario)).length !== ids.length ||
       executableScenarios.some(scenario => !copied(scenario) && !legacy(scenario) && !ids.includes(scenario.id))))
    fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  if (!sameSourceOnly && !includeSameSourceCopies && executableScenarios.some(copied))
    fail('DELIVERY_NATIVE_EXPECTATION_DUPLICATED');
  if ((!includeLegacyUntraceable && executableScenarios.some(legacy)) ||
      (includeLegacyUntraceable && !executableScenarios.some(legacy))) fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  if (Object.keys(current.extern ?? {}).length || [...(current.contract?.commands ?? []), ...(current.contract?.queries ?? [])]
    .some(operation => operation.impl?.extern)) fail('DELIVERY_NATIVE_EXTERN_UNAVAILABLE');
  const selectedSources = [...new Set(scenarios.flatMap(scenario => scenario.sources))].map(id => sources.get(id));
  return structuredClone({ scenarioIds: ids, scenarios, sources: selectedSources, ...(sameSourceOnly && { sameSourceOnly: true }),
    ...(includeSameSourceCopies && { includeSameSourceCopies: true,
      sameSourceScenarioIds: executableScenarios.filter(copied).map(scenario => scenario.id) }),
    ...(includeLegacyUntraceable && { includeLegacyUntraceable: true, legacyUntraceableScenarioIds: legacyUntraceableIds }) });
}

export async function runNativeAcceptance(directory, manifest, plan) {
  using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-native-acceptance-'));
  for (const path of [manifestFile, ...manifest.files.map(file => file.path)]) {
    const input = ownedFile(directory, ...path.split('/'));
    if (!input) fail('DELIVERY_PACKAGE_MISMATCH');
    const output = join(scratch.path, ...path.split('/'));
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(input, output);
  }
  const copied = inspectRelease(scratch.path);
  if (copied.integrity !== 'verified' || copied.manifest.releaseHash !== manifest.releaseHash)
    fail('DELIVERY_PACKAGE_MISMATCH');
  const expectationFile = ownedFile(scratch.path, 'tests', 'expectations.json');
  if (!expectationFile) fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  const bytes = readFileSync(expectationFile);
  let actual;
  try { actual = JSON.parse(bytes); } catch { fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING'); }
  if (!Array.isArray(actual.scenarios) || !Array.isArray(actual.sources) ||
      plan.scenarios.some(expected => {
        const found = actual.scenarios.find(item => item?.id === expected.id);
        return !found || digest(found) !== digest(expected);
      }) || plan.sources.some(expected => {
        const found = actual.sources.find(item => item?.id === expected.id);
        return !found || digest(found) !== digest(expected);
      }))
    fail('DELIVERY_NATIVE_EXPECTATIONS_MISSING');
  const acceptance = await runAcceptanceOnce(scratch.path);
  const report = acceptance.report;
  if (!acceptance.passed || report?.passed !== true || report.independentScenarios !== actual.scenarios.length ||
      report.independentSteps !== actual.scenarios.reduce((total, scenario) => total + scenario.steps.length, 0)) {
    const observedFailure = ['ERR_ASSERTION', 'QUALITY_CONTRACT_FAILED', 'UNRESOLVED_RULES'].includes(acceptance.failure?.code);
    fail('DELIVERY_NATIVE_ACCEPTANCE_FAILED', { acceptance: { ...acceptance, releaseHash: manifest.releaseHash },
      deliveryStatus: observedFailure ? 'failed' : 'blocked' });
  }
  let classifiedReport = report;
  if (plan.sameSourceOnly || plan.includeSameSourceCopies || plan.includeLegacyUntraceable) {
    const { independentScenarios, independentSteps, independentCoverage, ...rest } = report;
    const sameSource = plan.sameSourceOnly ? actual.scenarios : actual.scenarios.filter(scenario => plan.sameSourceScenarioIds?.includes(scenario.id));
    const sameSourceSteps = sameSource.reduce((total, scenario) => total + scenario.steps.length, 0);
    const legacy = actual.scenarios.filter(scenario => plan.legacyUntraceableScenarioIds?.includes(scenario.id));
    const legacySteps = legacy.reduce((total, scenario) => total + scenario.steps.length, 0);
    classifiedReport = { ...rest, expectationScenarios: independentScenarios - sameSource.length - legacy.length,
      expectationSteps: independentSteps - sameSourceSteps - legacySteps, sameSourceScenarios: sameSource.length, sameSourceSteps,
      ...(plan.includeLegacyUntraceable && { legacyUntraceableScenarios: legacy.length, legacyUntraceableSteps: legacySteps }) };
  }
  return { passed: true, executor: 'kernel-native', transport: 'local-http',
    expectationIndependence: 'unknown', scenarioIds: plan.scenarioIds, sourceIds: plan.sources.map(source => source.id),
    ...(plan.sameSourceOnly && { sameSourceOnly: true }),
    ...(plan.includeSameSourceCopies && { includeSameSourceCopies: true, sameSourceScenarioIds: plan.sameSourceScenarioIds }),
    ...(plan.includeLegacyUntraceable && { includeLegacyUntraceable: true, legacyUntraceableScenarioIds: plan.legacyUntraceableScenarioIds }),
    executedScenarioIds: actual.scenarios.map(scenario => scenario.id), executedSourceIds: actual.sources.map(source => source.id),
    expectationsHash: fileHash(bytes), releaseHash: manifest.releaseHash, report: classifiedReport,
    durationMs: acceptance.durationMs };
}
