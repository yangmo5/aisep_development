// Executes generated business code. No native DSL evaluator supplies classifications here.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../../requirements/identity.mjs';
import {safeId,text} from './evidence-contract.mjs';
import {validateMutableDeploymentTarget} from '../phone-inspection/generated-runtime.mjs';
import {buildFullcasePlatformContract, inspectFullcasePackage, fullcaseRequire as requireThat, fullcaseSha as sha, fullcaseHash as hash, fullcaseFault} from './deployment-package.mjs';
import {createGeneratedProcessExecutor} from './generated-process.mjs';

const execute = createGeneratedProcessExecutor(), equal = (a, b) => canonicalHash(a) === canonicalHash(b);
const guard = fileURLToPath(new URL('./generated-runtime-guard.mjs', import.meta.url));
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeIdentity = safeId;
const english = value => typeof value === 'string' && value.trim() && value.length <= 4000 && /[A-Za-z]/u.test(value) && !/[^\p{Script=Latin}\p{Mark}\P{Letter}]/u.test(value);

export async function createGeneratedFullcaseAdapter({revisionDirectory, expectedManifestSha256, archiveDirectory, timeoutMs = 20000, maxBytes = 2 * 1024 * 1024} = {}) {
  requireThat(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 60000 && Number.isSafeInteger(maxBytes) && maxBytes >= 1024 && maxBytes <= 16 * 1024 * 1024, 'FULLCASE_EXECUTION_BOUNDS_INVALID', 'Bounded generated invocation limits are required.');
  const archive = await validateMutableDeploymentTarget({target: archiveDirectory, revisionDirectory});
  const trustedPlatformContract = await buildFullcasePlatformContract();
  const verifyPackage = () => inspectFullcasePackage({revisionDirectory, expectedManifestSha256, trustedPlatformContract});
  const initial = verifyPackage(), identity = Object.freeze(initial.identity);

  async function classify({component, inspectionId, deviceId, input, inputHash, dependencyBasis = null}) {
    requireThat(safeIdentity(inspectionId) && text(deviceId,180), 'FULLCASE_IDENTITY_REQUIRED', 'A safe inspection identity and the original bounded device identifier are required.');
    const checked = verifyPackage(), binding = checked.contract.components[component], contract = binding?.contract;
    requireThat(contract && plain(input) && equal(Object.keys(input).sort(), contract.inputNames.map(name => contract.inputPrefix + name).sort()), 'FULLCASE_INPUT_INVALID', 'Every declared classifier input is required exactly once.');
    requireThat(input[contract.inputPrefix + 'deviceId'] === deviceId && typeof input[contract.inputPrefix + 'evidenceRef'] === 'string' && input[contract.inputPrefix + 'evidenceRef'].trim(), 'FULLCASE_INPUT_INVALID', 'Classifier input must retain device and evidence identity.');
    const parameters = Object.fromEntries(Object.entries(input).map(([key, value]) => [binding.inputMap[key], value]));
    requireThat(Object.keys(parameters).length === Object.keys(input).length && !Object.hasOwn(parameters, 'undefined'), 'FULLCASE_INPUT_MAP_INVALID', 'The composed classifier input map is incomplete.');
    await validateMutableDeploymentTarget({target: archive, revisionDirectory}); await fs.mkdir(archive, {recursive: true});
    const directory = path.join(archive, 'call-' + randomUUID()); await fs.mkdir(directory);
    const entry = path.join(directory, 'business-service.mjs'), bytes = checked.contents.get(checked.manifest.artifacts.service);
    await fs.writeFile(entry, bytes, {flag: 'wx'}); await fs.writeFile(path.join(directory, 'deployment-manifest.json'), checked.manifestBytes, {flag: 'wx'});
    await fs.writeFile(path.join(directory, 'assessment-context.json'), JSON.stringify({inspectionId, deviceId, component, input, inputHash, dependencyBasis}, null, 2) + '\n', {flag: 'wx'});
    const calls = [], startedAt = new Date().toISOString();
    const receipt = async (ok, extra = {}) => fs.writeFile(path.join(directory, 'receipt.json'), JSON.stringify({schema: 'galaxy-fullcase-generated-invocation/1', ok, startedAt, finishedAt: new Date().toISOString(), identity, component, inputHash, calls, ...extra}, null, 2) + '\n', {flag: 'wx'});
    async function invoke(kind, id, world, input, actorRoles) {
      verifyPackage(); requireThat(sha(await fs.readFile(entry)) === sha(bytes), 'FULLCASE_ARCHIVE_CHANGED', 'The archived generated entry changed.');
      const inputFile = path.join(directory, kind + '.input.json'), outputFile = path.join(directory, kind + '.output.json');
      const body = Buffer.from(JSON.stringify({schema: 'aisep-rdl-generated-invocation/1', kind, id, world, input, actorRoles, actorId: null}));
      requireThat(body.length <= maxBytes, 'FULLCASE_INVOCATION_TOO_LARGE', 'The generated invocation exceeds the byte bound.'); await fs.writeFile(inputFile, body, {flag: 'wx'});
      const start = Date.now(); let result;
      try {result = await execute(process.execPath, ['--permission', '--allow-fs-read=' + entry, '--allow-fs-read=' + inputFile, '--allow-fs-read=' + guard, '--allow-fs-write=' + outputFile, '--disable-proto=throw', '--import', pathToFileURL(guard).href, entry, kind, '--id', id, '--input', inputFile, '--output', outputFile], {cwd: directory, windowsHide: true, timeout: timeoutMs, maxBuffer: maxBytes, env: {...(process.env.SystemRoot ? {SystemRoot: process.env.SystemRoot} : {}), AISEP_RDL_GENERATED_ENTRY: '1', AISEP_GENERATED_ENTRY_URL: pathToFileURL(entry).href}, encoding: 'utf8'});}
      catch (error) {await fs.writeFile(path.join(directory, kind + '.stderr.txt'), String(error.stderr ?? error.message).slice(0, maxBytes), {flag: 'wx'}); calls.push({kind, id, ok: false, durationMs: Date.now() - start, exitCode: error.code ?? null}); throw fullcaseFault('FULLCASE_CLI_FAILED', 'The generated classifier failed or exceeded its execution bound.');}
      await fs.writeFile(path.join(directory, kind + '.stdout.txt'), result.stdout, {flag: 'wx'}); await fs.writeFile(path.join(directory, kind + '.stderr.txt'), result.stderr, {flag: 'wx'});
      requireThat((await fs.readFile(inputFile)).equals(body), 'FULLCASE_RESULT_INVALID', 'Generated code changed its archived input.');
      const info = await fs.lstat(outputFile).catch(() => null); requireThat(info && info.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size <= maxBytes, 'FULLCASE_RESULT_INVALID', 'The generated output must be bounded regular JSON.');
      const outputBytes = await fs.readFile(outputFile); let output;
      try {output = JSON.parse(outputBytes.toString('utf8'));} catch {throw fullcaseFault('FULLCASE_RESULT_INVALID', 'The generated classifier wrote invalid JSON.');}
      verifyPackage(); calls.push({kind, id, ok: true, inputSha256: sha(body), outputSha256: sha(outputBytes), durationMs: Date.now() - start}); return output;
    }
    try {
      const world = checked.manifest.initialWorld;
      const command = await invoke('command', contract.actionId, world, parameters, [contract.writerRole]);
      requireThat(plain(command) && command.status === 'allowed' && plain(command.state) && equal(Object.keys(command.state).sort(), Object.keys(world).sort()) && !Object.hasOwn(command, '__entryError') && equal(command.reasonCodes ?? [], []), 'FULLCASE_RESULT_INVALID', 'The generated assessment must return its complete allowed state.');
      for (const key of Object.keys(world)) if (key !== contract.rowsId) requireThat(equal(command.state[key], world[key]), 'FULLCASE_UNRELATED_STATE_CHANGED', 'The classifier changed unrelated state.');
      const rows = command.state[contract.rowsId], row = rows?.[0];
      requireThat(Array.isArray(rows) && rows.length === 1 && plain(row) && equal(Object.keys(row).sort(), [...contract.requiredColumns].sort()) && row.deviceId === deviceId && row.evidenceRef === input[contract.inputPrefix + 'evidenceRef'] && (contract.resultEnum ?? contract.resultValues).includes(row[contract.resultColumn]) && english(row.reason), 'FULLCASE_RESULT_INVALID', 'The generated candidate must preserve identity, result domain and an English rationale.');
      const query = await invoke('query', contract.queryId, command.state, {}, ['role.viewer']);
      requireThat(plain(query) && query.status === 'allowed' && !Object.hasOwn(query, 'state') && equal(query.rows, rows) && equal(query.reasonCodes ?? [], []), 'FULLCASE_QUERY_INVALID', 'The pure generated query must read back the exact retained candidate.');
      const pins = { ...identity, generatedImplementationSha256: sha(bytes), generatedContractSha256: sha(checked.contents.get(checked.manifest.artifacts.generatedContract)), fullcaseContractSha256: sha(checked.contents.get(checked.manifest.artifacts.fullcaseContract)), checksSha256: sha(checked.contents.get(checked.manifest.artifacts.checks)), ruleSetHash: binding.ruleSetHash, invocationDirectory: directory};
      const candidate = {result: row[contract.resultColumn], rationale: row.reason, ruleSetHash: binding.ruleSetHash, inputHash, pins};
      await fs.writeFile(path.join(directory, 'candidate.json'), JSON.stringify({component, inspectionId, deviceId, candidate, row}, null, 2) + '\n', {flag: 'wx'});
      await receipt(true, {pins}); return candidate;
    } catch (error) {await receipt(false, {error: {code: error.code ?? 'FULLCASE_RESULT_INVALID', message: error.message}}); throw error;}
  }

  async function assessComponent({inspectionId, deviceId, component, checkId, input, evidenceRecord, dependencyBasis} = {}) {
    requireThat(['power', 'lcd', 'mechanical'].includes(component) && checkId === 'ecoatm.' + component, 'FULLCASE_COMPONENT_INVALID', 'A declared ecoATM component is required.');
    const {recordHash, evidenceRef, ...evidenceCore} = evidenceRecord ?? {};
    requireThat(plain(evidenceRecord) && evidenceRecord.schema === 'galaxy-component-evidence/2'
      && evidenceRecord.inspectionId === inspectionId && evidenceRecord.deviceId === deviceId && evidenceRecord.component === component
      && hash(recordHash) && canonicalHash(evidenceCore) === recordHash && evidenceRef === 'sha256:' + recordHash
      && input?.['assess.evidenceRef'] === evidenceRef,
      'FULLCASE_EVIDENCE_REQUIRED', 'The immutable evidence record must bind the same component, device, inspection and typed input reference.');
    return classify({component, inspectionId, deviceId, input, inputHash: canonicalHash(input), dependencyBasis});
  }
  async function assembleGrade({inspectionId, deviceId, tuple, components, reviewRevision, evidenceCompatibility} = {}) {
    requireThat(typeof tuple === 'string' && /^[YN]{3}$/u.test(tuple) && Array.isArray(components) && components.length === 3 && evidenceCompatibility?.ok === true && Number.isSafeInteger(reviewRevision), 'FULLCASE_GRADE_PREREQUISITES', 'Current reviewed compatible component results are required before deriving alpha.');
    requireThat(components.every((entry, index) => entry?.checkId === 'ecoatm.' + ['power', 'lcd', 'mechanical'][index] && entry.result === tuple[index] && typeof entry.judgmentId === 'string' && entry.judgmentId && Array.isArray(entry.evidenceRefs) && entry.evidenceRefs.length > 0), 'FULLCASE_GRADE_PREREQUISITES', 'The tuple must match its ordered reviewed component judgments.');
    const evidenceRef = 'sha256:' + canonicalHash({tuple, components, reviewRevision, evidenceCompatibility});
    const input = {'assess.deviceId': deviceId, 'assess.evidenceRef': evidenceRef, 'assess.power': tuple[0], 'assess.lcd': tuple[1], 'assess.mechanical': tuple[2]};
    const result = await classify({component: 'alpha', inspectionId, deviceId, input, inputHash: canonicalHash({tuple, components}), dependencyBasis: {components, reviewRevision, evidenceCompatibility}});
    requireThat(/^[A-H]$/u.test(result.result), 'FULLCASE_GRADE_INVALID', 'Known reviewed inputs must produce one source-defined alpha grade.');
    return {...result, tuple, alpha: result.result};
  }
  return Object.freeze({identity, verify: async () => {verifyPackage(); return {ok: true, identity};}, assessComponent, assembleGrade});
}
