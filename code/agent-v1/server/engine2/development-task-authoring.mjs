// GPT authors the work-package overlay. The adopted source and native task plan
// remain authoritative for definitions, typed artifacts and direct dependencies.
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {canonicalHash} from '../requirements/identity.mjs';
import {buildDevelopmentTaskPlan} from './development-task-plan.mjs';

export const DEVELOPMENT_TASK_AUTHORING_RELATIVE_PATH = 'development/task-authoring.json';
export const DEVELOPMENT_TASK_AUTHORING_SCHEMA = 'aisep-development-task-authoring/1';
export const DEVELOPMENT_TASK_CODING_EXECUTION = Object.freeze({provider: 'deepseek-official',
  model: 'deepseek-v4-flash', reasoningEffort: 'high'});
const MAX_BYTES = 2 * 1024 * 1024;
const clone = value => structuredClone(value);
const same = (a, b) => canonicalHash(a) === canonicalHash(b);
const fail = (code, message) => {throw Object.assign(new Error(message), {code});};
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 8000) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const unique = values => [...new Set(values)].sort();
const executorFor = node => node.executionKind === 'model' ? 'deepseek-code'
  : node.executionKind === 'checker' ? 'independent-checker' : 'aisep-service';
const keysAllowed = (value, keys) => isObject(value) && Object.keys(value).every(key => keys.includes(key));

export function developmentTaskAuthoringHash(record) {
  const {authoringHash, ...core} = record ?? {};
  return canonicalHash(core);
}

function assertPackageDag(packages) {
  const pending = new Map(packages.map(item => [item.id, new Set(item.predecessorIds)]));
  while (pending.size) {
    const ready = [...pending].filter(([, predecessors]) => predecessors.size === 0).map(([id]) => id);
    if (!ready.length) fail('TASK_AUTHORING_GROUP_CYCLE', 'Work-package grouping introduces a dependency cycle.');
    for (const id of ready) pending.delete(id);
    for (const predecessors of pending.values()) for (const id of ready) predecessors.delete(id);
  }
}

/** Seal explicit GPT metadata against the exact adopted, deterministic plan. */
export function createDevelopmentTaskAuthoring({developmentInput, specification, proposal} = {}) {
  const plan = buildDevelopmentTaskPlan({developmentInput, specification});
  if (!keysAllowed(proposal, ['source', 'author', 'authoredAt', 'execution', 'workPackages'])) {
    fail('TASK_AUTHORING_PROPOSAL_INVALID', 'Provide only the supported GPT work-package metadata.');
  }
  if (!keysAllowed(proposal.source, ['inputHash', 'planHash']) || proposal.source.inputHash !== developmentInput.inputHash
    || proposal.source.planHash !== plan.planHash) {
    fail('TASK_AUTHORING_SOURCE_STALE', 'GPT task authoring must explicitly name the exact current inputHash and planHash.');
  }
  if (!keysAllowed(proposal.author, ['kind', 'reference']) || proposal.author.kind !== 'gpt' || !text(proposal.author.reference, 1000)) {
    fail('TASK_AUTHORING_AUTHOR_INVALID', 'Task decomposition and assignment require explicit GPT authorship and a reference.');
  }
  if (proposal.execution !== undefined && !same(proposal.execution, DEVELOPMENT_TASK_CODING_EXECUTION)) {
    fail('TASK_AUTHORING_EXECUTOR_INVALID', 'Coding requires DeepSeek official Flash with High reasoning.');
  }
  if (!text(proposal.authoredAt, 40) || !Number.isFinite(Date.parse(proposal.authoredAt))
    || new Date(proposal.authoredAt).toISOString() !== proposal.authoredAt
    || !Array.isArray(proposal.workPackages) || !proposal.workPackages.length || proposal.workPackages.length > plan.nodes.length) {
    fail('TASK_AUTHORING_PROPOSAL_INVALID', 'Provide an ISO authoring timestamp and bounded, nonempty work packages.');
  }
  const nodes = new Map(plan.nodes.map(node => [node.id, node])), owners = new Map(), ids = new Set();
  const packages = proposal.workPackages.map(group => {
    if (!keysAllowed(group, ['id', 'title', 'objective', 'planNodeIds', 'executor', 'acceptance'])
      || !text(group.id, 128) || !/^[a-z0-9][a-z0-9_.-]*$/iu.test(group.id) || ids.has(group.id)
      || !text(group.title, 1000) || !text(group.objective) || !Array.isArray(group.acceptance)
      || !group.acceptance.length || group.acceptance.length > 128 || !group.acceptance.every(item => text(item))
      || !Array.isArray(group.planNodeIds) || !group.planNodeIds.length || group.planNodeIds.length > plan.nodes.length) {
      fail('TASK_AUTHORING_PROPOSAL_INVALID', 'Each unique work package requires concrete metadata, acceptance and native node assignments.');
    }
    ids.add(group.id);
    const planNodes = group.planNodeIds.map(id => {
      const node = nodes.get(id);
      if (!node || owners.has(id) || group.executor !== executorFor(node)) {
        fail('TASK_AUTHORING_ASSIGNMENT_INVALID', 'Assign every known native node once, retaining fixed model, checker and service roles.');
      }
      owners.set(id, group.id);
      return clone(node);
    });
    return {id: group.id, title: group.title, objective: group.objective, executor: group.executor,
      acceptance: clone(group.acceptance), planNodes,
      physicalOutputPaths: unique(planNodes.flatMap(node => node.outputs.map(output => output.path).filter(Boolean)))};
  });
  if (owners.size !== nodes.size) fail('TASK_AUTHORING_ASSIGNMENT_INVALID', 'GPT assignments must cover every actual native task node exactly once.');
  const edges = plan.edges.map(edge => ({...clone(edge), sourcePackageId: owners.get(edge.source), targetPackageId: owners.get(edge.target)}));
  for (const group of packages) {
    group.predecessorIds = unique(edges.filter(edge => edge.targetPackageId === group.id && edge.sourcePackageId !== group.id).map(edge => edge.sourcePackageId));
    group.successorIds = unique(edges.filter(edge => edge.sourcePackageId === group.id && edge.targetPackageId !== group.id).map(edge => edge.targetPackageId));
  }
  assertPackageDag(packages);
  const record = {schema: DEVELOPMENT_TASK_AUTHORING_SCHEMA,
    source: {...clone(plan.source), inputHash: developmentInput.inputHash, planHash: plan.planHash,
      packageIdentity: clone(developmentInput.packageIdentity)},
    author: clone(proposal.author), authoredAt: proposal.authoredAt,
    execution: clone(DEVELOPMENT_TASK_CODING_EXECUTION), workPackages: packages, edges};
  record.authoringHash = developmentTaskAuthoringHash(record);
  return record;
}

/** Reconstruct immutable data rather than trusting a self-consistent digest. */
export function validateDevelopmentTaskAuthoring(record, context = {}) {
  try {
    if (!isObject(record) || record.schema !== DEVELOPMENT_TASK_AUTHORING_SCHEMA || !Array.isArray(record.workPackages)) {
      fail('TASK_AUTHORING_INVALID', 'A current task-authoring record is required.');
    }
    const expected = createDevelopmentTaskAuthoring({...context, proposal: {
      source: {inputHash: record.source?.inputHash, planHash: record.source?.planHash},
      author: record.author, authoredAt: record.authoredAt, execution: record.execution,
      workPackages: record.workPackages.map(group => ({id: group.id, title: group.title, objective: group.objective,
        executor: group.executor, acceptance: group.acceptance, planNodeIds: group.planNodes?.map(node => node.id)}))}});
    if (!same(expected, record)) fail('TASK_AUTHORING_INVALID', 'Task-authoring data or its hash differs from the exact source-derived record.');
    return {valid: true, issues: []};
  } catch (error) {
    return {valid: false, issues: [{code: error.code ?? 'TASK_AUTHORING_INVALID', message: error.message}]};
  }
}

function safePath(absolute) {
  const resolved = path.resolve(absolute);
  let current = path.parse(resolved).root;
  for (const segment of resolved.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) fail('TASK_AUTHORING_PATH_UNSAFE', 'Task-authoring paths cannot contain symlinks or junctions.');
      if (current !== resolved && !stat.isDirectory()) fail('TASK_AUTHORING_PATH_UNSAFE', 'Task-authoring ancestors must be regular directories.');
    } catch (error) {if (error.code !== 'ENOENT') throw error;}
  }
  return resolved;
}

function readBytes(file) {
  safePath(file);
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.nlink !== 1) fail('TASK_AUTHORING_PATH_UNSAFE', 'Task authoring must be an independent regular file.');
  if (info.size > MAX_BYTES) fail('TASK_AUTHORING_INVALID', 'The task-authoring record exceeds its size limit.');
  const bytes = fs.readFileSync(file);
  if (bytes.length !== info.size) fail('TASK_AUTHORING_INVALID', 'Task-authoring bytes changed while reading.');
  return bytes;
}

export function readDevelopmentTaskAuthoringRecord(projectDir, context = {}) {
  const file = safePath(path.join(projectDir, DEVELOPMENT_TASK_AUTHORING_RELATIVE_PATH));
  let bytes;
  try {bytes = readBytes(file);} catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (context.required === true) fail('TASK_AUTHORING_REQUIRED', 'Current GPT task decomposition and assignment are required before coding.');
    return null;
  }
  let record;
  try {record = JSON.parse(bytes.toString('utf8'));} catch {fail('TASK_AUTHORING_INVALID', 'Task-authoring JSON is malformed.');}
  const checked = validateDevelopmentTaskAuthoring(record, context);
  if (!checked.valid) fail('TASK_AUTHORING_INVALID', checked.issues[0].message);
  return {record, path: file, bytes, sha256: createHash('sha256').update(bytes).digest('hex')};
}

export function readDevelopmentTaskAuthoring(projectDir, context = {}) {
  return readDevelopmentTaskAuthoringRecord(projectDir, context)?.record ?? null;
}

export function writeDevelopmentTaskAuthoring(projectDir, record, context = {}) {
  const checked = validateDevelopmentTaskAuthoring(record, context);
  if (!checked.valid) fail('TASK_AUTHORING_INVALID', checked.issues[0].message);
  const file = safePath(path.join(projectDir, DEVELOPMENT_TASK_AUTHORING_RELATIVE_PATH));
  // Persist the complete sealed record within the existing byte budget without
  // spending that budget on indentation. Readers and Harness pin these bytes.
  const bytes = Buffer.from(JSON.stringify(record) + '\n');
  if (bytes.length > MAX_BYTES) fail('TASK_AUTHORING_INVALID', 'The task-authoring record exceeds its size limit.');
  fs.mkdirSync(path.dirname(file), {recursive: true});
  safePath(file);
  try {readBytes(file);} catch (error) {if (error.code !== 'ENOENT') throw error;}
  const temporary = safePath(`${file}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, bytes, {flag: 'wx'});
    safePath(file);
    fs.renameSync(temporary, file);
  } finally {if (fs.existsSync(temporary)) fs.unlinkSync(temporary);}
  return {path: file, authoringHash: record.authoringHash};
}
