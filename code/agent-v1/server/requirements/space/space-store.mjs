import {stageBusinessVersion} from './hci/business-versions.mjs';
// space/space-store.mjs — 需求空间持久化（CONTRACT §4）。
//
// 目录：`<projectDir>/dsl/requirement-space/`
//   space.json                 当前空间（含 decisions/evidence/artifacts/events）
//   events.jsonl               append-only 事件（每行 `{seq, at, ...event}`）
//   revisions/space-<n>.json   每次 mutate 后的不可变快照（最多保留 200 份）
//
// 所有整文件写入复用 server/store.mjs 的 writeJsonAtomic（临时文件 + rename）。
// 事务语义：读 → mutate(space) → validateSpace → revision+1/updatedAt → 原子写
// → 快照 → 事件镜像。mutate 抛错或校验失败时不落盘、不写事件。
import fs from 'node:fs';
import path from 'node:path';

import {nowIso, writeJsonAtomic} from '../../store.mjs';
import {validateSpace, MAX_REVISIONS, SPACE_SCHEMA} from './schema.mjs';

export const SPACE_RECORD_SCHEMA = 'aisep-rdl-space-record/1';
export const SPACE_SNAPSHOT_SCHEMA = 'aisep-rdl-space-snapshot/1';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => structuredClone(value);
const fail = (code, message, extra = {}) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

/** `<projectDir>/dsl/requirement-space`（不创建目录）。 */
export function spaceDir(projectDir) {
  if (typeof projectDir !== 'string' || !projectDir.length) throw new TypeError('spaceDir requires a project directory');
  return path.join(projectDir, 'dsl', 'requirement-space');
}

const spaceFile = dir => path.join(dir, 'space.json');
const eventsFile = dir => path.join(dir, 'events.jsonl');
const snapshotsDir = dir => path.join(dir, 'revisions');

function readJsonStrict(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw fail('SPACE_CORRUPT', `Cannot parse ${path.basename(file)}: ${String(error?.message ?? error)}`, {file});
  }
}

function normalizeEventLines(eventsFileAbsolute) {
  let text;
  try {
    text = fs.readFileSync(eventsFileAbsolute, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter(line => line.trim().length).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw fail('SPACE_CORRUPT', `events.jsonl line ${index + 1} is not JSON`, {line: index + 1});
    }
  });
}

function appendEventLines(dir, events, fallbackAt) {
  fs.mkdirSync(dir, {recursive: true});
  const file = eventsFile(dir);
  let sequence = normalizeEventLines(file).length;
  const lines = [];
  for (const event of events) {
    sequence += 1;
    const at = typeof event.recordedAt === 'string'
      ? event.recordedAt
      : typeof event.at === 'string' ? event.at : fallbackAt;
    lines.push(JSON.stringify({seq: sequence, at, ...event}));
  }
  if (lines.length) fs.appendFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return sequence;
}

/** 读取当前空间记录；不存在返回 null。损坏时抛 SPACE_CORRUPT。 */
export function readSpaceRecord(projectDir) {
  const dir = spaceDir(projectDir);
  const raw = readJsonStrict(spaceFile(dir));
  if (raw === null) return null;
  const space = isPlainObject(raw) && isPlainObject(raw.space) ? raw.space : raw;
  if (!isPlainObject(space) || space.schema !== SPACE_SCHEMA) {
    throw fail('SPACE_CORRUPT', 'space.json does not contain an aisep-rdl-space/1 record');
  }
  const revision = Number.isSafeInteger(space.revision) ? space.revision : null;
  if (revision === null) throw fail('SPACE_CORRUPT', 'space.revision must be a safe integer');
  return {space, revision};
}

function snapshotFile(dir, revision) {
  return path.join(snapshotsDir(dir), `space-${revision}.json`);
}

function writeSnapshot(dir, space, revision) {
  fs.mkdirSync(snapshotsDir(dir), {recursive: true});
  const file = snapshotFile(dir, revision);
  // 不可变快照：同一 revision 已存在时不覆盖（防止重放改写历史）。
  if (!fs.existsSync(file)) writeJsonAtomic(file, {schema: SPACE_SNAPSHOT_SCHEMA, revision, space: clone(space)});
}

function pruneSnapshots(dir) {
  let names;
  try {
    names = fs.readdirSync(snapshotsDir(dir));
  } catch {
    return;
  }
  const revisions = names
    .filter(name => /^space-\d+\.json$/.test(name))
    .map(name => ({name, revision: Number(name.slice('space-'.length, -'.json'.length))}))
    .sort((left, right) => left.revision - right.revision);
  const excess = revisions.length - MAX_REVISIONS;
  for (let index = 0; index < excess; index += 1) {
    fs.rmSync(path.join(snapshotsDir(dir), revisions[index].name), {force: true});
  }
}

/**
 * 创建初始空间（revision=1）。已存在时抛 SPACE_EXISTS；先 validateSpace。
 * @param {string} projectDir
 * @param {object} space
 * @param {{now?: string}} [options]
 */
// Use SQLite's process-owned write lock. There is no lease to expire or
// stale lock to remove after a crash. No business data is stored in the lock.
function writeTransaction(projectDir,create,commit){
  const dir=spaceDir(projectDir);
  if(create)fs.mkdirSync(dir,{recursive:true});
  if(!fs.existsSync(dir))throw fail('SPACE_NOT_FOUND','This project has no requirement space');
  const {DatabaseSync}=process.getBuiltinModule('node:sqlite');
  const db=new DatabaseSync(path.join(dir,'.writer.sqlite'));
  try{
    try{db.exec('BEGIN IMMEDIATE');}
    catch(error){
      if(![5,6].includes(error.errcode))throw error;
      throw fail('SPACE_REVISION_CONFLICT','Another writer is updating this workspace. Refresh and retry.');
    }
    return commit();
  }finally{db.close();}
}
export function createSpaceRecord(projectDir,space,options){
  return writeTransaction(projectDir,true,()=>createLocked(projectDir,space,options));
}
function createLocked(projectDir, space, {now} = {}) {
  const dir = spaceDir(projectDir);
  fs.mkdirSync(dir, {recursive: true});
  if (fs.existsSync(spaceFile(dir))) throw fail('SPACE_EXISTS', 'This project already has a requirement space');
  if (!isPlainObject(space)) throw fail('SPACE_INVALID', 'A requirement space must be a plain object');
  const at = typeof now === 'string' && now.length ? now : nowIso();
  const next = clone(space);
  next.revision = 1;
  if (typeof next.createdAt !== 'string' || !next.createdAt.length) next.createdAt = at;
  next.updatedAt = at;
  for (const collection of ['decisions', 'evidence', 'artifacts', 'events']) {
    if (!Array.isArray(next[collection])) next[collection] = [];
  }
  for(const e of next.events)if(isPlainObject(e))delete e.businessVersion;
  const event = {id: 'event.created.1', kind: 'space-created', atRevision: 0, recordedAt: at};
  next.events.push(event);
  const checked = validateSpace(next);
  if (!checked.valid) throw fail('SPACE_INVALID', 'The requirement space violates aisep-rdl-space/1', {diagnostics: checked.diagnostics});
  stageBusinessVersion(dir,next,[event]);
  writeJsonAtomic(spaceFile(dir), next);
  appendEventLines(dir, [event], at);
  writeSnapshot(dir, next, 1);
  pruneSnapshots(dir);
  return {space: next, revision: 1};
}

/**
 * 乐观并发写事务（§4）。
 * mutate 就地修改 space；若返回一个带 string `schema` 的对象则用它替换。store 自身负责
 * revision+1、updatedAt、校验、原子写、快照，并把本次新增的 `space.events` 条目镜像到
 * events.jsonl（事件内容原样 + `seq/at`）。mutate 抛错原样冒泡且不产生任何写入。
 */
export function mutateSpaceRecord(projectDir,options,mutate){
  return writeTransaction(projectDir,false,()=>mutateLocked(projectDir,options,mutate));
}
function mutateLocked(projectDir, {expectedRevision = null} = {}, mutate) {
  if (typeof mutate !== 'function') throw new TypeError('mutateSpaceRecord requires a mutate(space) function');
  if (expectedRevision !== null && !Number.isSafeInteger(expectedRevision)) {
    throw new TypeError('expectedRevision must be null or a safe integer');
  }
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  if (expectedRevision !== null && expectedRevision !== record.revision) {
    throw fail('SPACE_REVISION_CONFLICT', `Expected revision ${expectedRevision} but the space is at ${record.revision}`, {expected: expectedRevision, current: record.revision});
  }
  const dir = spaceDir(projectDir);
  const space = record.space;
  const beforeEventCount = Array.isArray(space.events) ? space.events.length : 0;
  const at = nowIso();
  const pinned=space.events.flatMap((e,i)=>e.businessVersion?[[i,e.id,JSON.stringify(e.businessVersion)]]:[]);
  const returned = mutate(space);
  const next = isPlainObject(returned) && typeof returned.schema === 'string' ? returned : space;
  for (const collection of ['decisions', 'evidence', 'artifacts', 'events']) {
    if (!Array.isArray(next[collection])) next[collection] = [];
  }
  if(pinned.some(([i,id,value])=>next.events[i]?.id!==id||JSON.stringify(next.events[i].businessVersion)!==value))
    throw fail('BUSINESS_HISTORY_CHANGED','A prior business version must stay attached to its original event.');
  for(const [i,event] of next.events.entries())if(isPlainObject(event)&&event.businessVersion&&!pinned.some(([index])=>index===i))delete event.businessVersion;
  next.revision = record.revision + 1;
  next.updatedAt = at;
  let newEvents = next.events.slice(beforeEventCount).filter(isPlainObject);
  if (!newEvents.length) {
    // 每个写事务必须同时追加一条领域事件（§4）；mutate 未提供时补一条通用变更事件。
    const fallback = {id: `event.${next.revision}`, kind: 'space-mutated', atRevision: record.revision, recordedAt: at};
    next.events.push(fallback);
    newEvents = [fallback];
  }
  const checked = validateSpace(next);
  if (!checked.valid) throw fail('SPACE_INVALID', 'The requirement space violates aisep-rdl-space/1', {diagnostics: checked.diagnostics});
  stageBusinessVersion(dir,next,newEvents);
  writeJsonAtomic(spaceFile(dir), next);
  appendEventLines(dir, newEvents, at);
  writeSnapshot(dir, next, next.revision);
  pruneSnapshots(dir);
  return {space: next, revision: next.revision};
}

/** 只追加 events.jsonl（不修改空间状态），返回带 seq/at 的事件记录。 */
export function appendSpaceEvent(projectDir, event) {
  if (!isPlainObject(event)) throw fail('SPACE_EVENT_INVALID', 'A space event must be a plain object');
  const dir = spaceDir(projectDir);
  const sequence = normalizeEventLines(eventsFile(dir)).length + 1;
  const at = typeof event.recordedAt === 'string'
    ? event.recordedAt
    : typeof event.at === 'string' ? event.at : nowIso();
  const record = {seq: sequence, at, ...event};
  fs.mkdirSync(dir, {recursive: true});
  fs.appendFileSync(eventsFile(dir), `${JSON.stringify(record)}\n`, 'utf8');
  return record;
}

/** append-only 事件台账（按写入顺序）。 */
export function listSpaceEvents(projectDir) {
  return normalizeEventLines(eventsFile(spaceDir(projectDir)));
}

/** 空间当前产物列表（阶段产物由服务层写入 space.artifacts）。 */
export function listSpaceArtifacts(projectDir) {
  const record = readSpaceRecord(projectDir);
  return record ? [...(record.space.artifacts ?? [])] : [];
}

/** 读取不可变快照（测试/审计用）；不存在返回 null。 */
export function readSpaceSnapshot(projectDir, revision) {
  const dir = spaceDir(projectDir);
  const raw = readJsonStrict(snapshotFile(dir, revision));
  if (raw === null) return null;
  return isPlainObject(raw) && isPlainObject(raw.space) ? raw : {schema: SPACE_SNAPSHOT_SCHEMA, revision, space: raw};
}

/** 修订快照的 revision 列表（升序）。 */
export function listSpaceSnapshots(projectDir) {
  const dir = spaceDir(projectDir);
  try {
    return fs.readdirSync(snapshotsDir(dir))
      .filter(name => /^space-\d+\.json$/.test(name))
      .map(name => Number(name.slice('space-'.length, -'.json'.length)))
      .sort((left, right) => left - right);
  } catch {
    return [];
  }
}
