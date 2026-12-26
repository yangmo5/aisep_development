// server/store.mjs：项目 / 运行 / 事件 / 快照 / 编译候选 / 不可变 revision 的文件存储。
// 无数据库；所有写入用「临时文件 + rename」原子替换；不依赖第三方库。
//
// 目录结构（P1-CONTRACT.md §1）：
//   data/projects/<pid>/project.json
//   data/projects/<pid>/requirements.md
//   data/projects/<pid>/prototype/{spec.ril,data.json?,modules/*.js}
//   data/projects/<pid>/runs/<rid>/{run.json,events.jsonl,requests/*.json,responses/*.json,compile/*.json,compile/<n>/index.html}
//   data/projects/<pid>/revisions/rev_001/{spec.ril,data.json?,modules/,index.html,meta.json}

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { limitProjectTitle } from '../ui/shared/project-title.js';
import { isValidProjectId, isValidRevisionName, isValidRunId } from './safety.mjs';

function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function sortValue(value) {
  if (Array.isArray(value)) return value.map((item) => sortValue(item));
  if (value && typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      result[key] = sortValue(value[key]);
    }
    return result;
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(sortValue(value));
}

function normalizeSource(text) {
  return String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function readPrototypeInputs(projectDir) {
  const dir = path.resolve(projectDir);
  const specPath = path.join(dir, 'spec.ril');
  const dataPath = path.join(dir, 'data.json');
  const requirementsPath = path.join(dir, 'requirements.md');
  const modulesDir = path.join(dir, 'modules');
  const assetsDir = path.join(dir, 'assets');

  let specText = '';
  let specError = null;
  try {
    specText = normalizeSource(fs.readFileSync(specPath, 'utf8'));
  } catch (err) {
    specError = err.code === 'ENOENT' ? '文件不存在：spec.ril' : err.message;
  }

  let data = { datasets: {}, metrics: {} };
  let dataText = null;
  let dataError = null;
  if (fs.existsSync(dataPath)) {
    try {
      const raw = normalizeSource(fs.readFileSync(dataPath, 'utf8'));
      dataText = raw;
      if (raw.trim()) {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          dataError = 'data.json 顶层必须是对象';
        } else {
          data = parsed;
        }
      }
    } catch (err) {
      dataError = err.message;
    }
  }

  let requirementsText = '';
  let requirementsError = null;
  try {
    requirementsText = normalizeSource(fs.readFileSync(requirementsPath, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') requirementsError = err.message;
  }

  const modules = [];
  try {
    for (const entry of fs.readdirSync(modulesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      const filePath = path.join(modulesDir, entry.name);
      const record = { id: entry.name.slice(0, -3), name: entry.name, path: filePath, source: '', byteLength: 0, decodeError: null, readError: null };
      try {
        const buffer = fs.readFileSync(filePath);
        record.byteLength = buffer.length;
        try {
          record.source = normalizeSource(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
        } catch {
          record.decodeError = '含无效 UTF-8 字节';
        }
      } catch (err) {
        record.readError = err.message;
      }
      modules.push(record);
    }
  } catch { /* no modules dir */ }

  const assets = [];
  const mimeByExt = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  try {
    for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile()) continue;
      const dot = entry.name.lastIndexOf('.');
      if (dot <= 0) continue;
      const id = entry.name.slice(0, dot);
      const mime = mimeByExt[entry.name.slice(dot + 1).toLowerCase()];
      if (!mime || !/^[a-z][a-z0-9_-]{0,40}$/.test(id)) continue;
      const buffer = fs.readFileSync(path.join(assetsDir, entry.name));
      if (buffer.length > 8 * 1024 * 1024) continue;
      assets.push({ name: id, mime, dataUrl: `data:${mime};base64,${buffer.toString('base64')}`, byteLength: buffer.length });
    }
  } catch { /* no assets dir */ }

  return { projectDir: dir, specPath, specText, specError, dataPath, data, dataText, dataError, requirementsPath, requirementsText, requirementsError, modulesDir, modules, assetsDir, assets };
}

export const PROJECT_TEMPLATE = `# 新项目需求

## 用户明确要求

## 角色与权限

## 主流程与状态

## 业务规则与异常

## 验收标准

## AI 暂定

## 待定

## 当前原型
`;

export const DEFAULT_CLARIFICATION = Object.freeze({
  asked: 0,
  max: 5,
  closed: false,
  pendingQuestionId: null,
});

export function nowIso() {
  return new Date().toISOString();
}

export function pad4(value) {
  return String(value).padStart(4, '0');
}

export function newProjectId(now = new Date()) {
  const date = now.toISOString().slice(0, 10).replace(/-/g, '');
  return `p_${date}_${randomBytes(3).toString('hex')}`;
}

export function newRunId() {
  return `r_${Date.now().toString(36)}_${randomBytes(2).toString('hex')}`;
}

export function newQuestionId() {
  return `q_${Date.now().toString(36)}_${randomBytes(2).toString('hex')}`;
}

export function newId(prefix) {
  return `${prefix}_${randomBytes(6).toString('hex')}`;
}

export function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

let tmpSeq = 0;
const WINDOWS_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRY_WAIT = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(RETRY_WAIT, 0, 0, ms);
}

/** 原子写：写临时文件后 rename 覆盖目标（含 Windows 瞬时锁 5 次重试） */
export function writeFileAtomic(filePath, content, { encoding = 'utf8' } = {}) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  tmpSeq += 1;
  const tmpPath = `${filePath}.tmp-${process.pid}-${tmpSeq}-${randomBytes(2).toString('hex')}`;
  fs.writeFileSync(tmpPath, content, { encoding });
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      if (attempt < maxAttempts && WINDOWS_RETRY_CODES.has(err?.code)) {
        sleepSync(20 * attempt);
        continue;
      }
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        /* 忽略清理失败 */
      }
      throw err;
    }
  }
}

export function writeJsonAtomic(filePath, value) {
  writeFileAtomic(filePath, jsonText(value));
}

export function readJsonFile(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return fallback;
    if (err instanceof SyntaxError) return fallback;
    throw err;
  }
}

export function readTextFile(filePath, fallback = '') {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return fallback;
    throw err;
  }
}

function readTextIfExists(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').replace(/\r\n?/g, '\n');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function listDirectoryNames(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name);
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

function listFilesRecursive(rootDir, baseDir = rootDir, output = []) {
  let entries;
  try {
    entries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return output;
    throw err;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const absolute = path.join(baseDir, entry.name);
    if (entry.isDirectory()) {
      listFilesRecursive(rootDir, absolute, output);
    } else if (entry.isFile()) {
      output.push(path.relative(rootDir, absolute).split(path.sep).join('/'));
    }
  }
  return output;
}

/**
 * 解析 requirements.md 的 REQ 视图（active / deferred / out），用于 API 展示。
 * @returns {Array<{id:string,text:string,status:string,line:number}>}
 */
export function parseRequirementsView(markdown) {
  const text = typeof markdown === 'string' ? markdown : '';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const seen = new Set();
  const requirements = [];
  const reqRe = /(?<![A-Za-z0-9])REQ-\d{3}(?![0-9])/g;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const matches = line.match(reqRe);
    if (!matches) continue;
    let status = 'active';
    if (/\[\s*不做\s*\]|【\s*不做\s*】/.test(line)) status = 'out';
    else if (/\[\s*暂缓\s*\]|【\s*暂缓\s*】/.test(line)) status = 'deferred';
    for (const id of matches) {
      if (seen.has(id)) continue;
      seen.add(id);
      requirements.push({ id, text: line.trim(), status, line: index + 1 });
    }
  }
  return requirements;
}

export class StoreError extends Error {
  constructor(message, { code = 'store-error', status = 500 } = {}) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.status = status;
  }
}

export class Store {
  constructor({ dataRoot }) {
    if (typeof dataRoot !== 'string' || dataRoot.trim() === '') {
      throw new StoreError('dataRoot 不能为空');
    }
    this.dataRoot = path.resolve(dataRoot);
    this.projectsRoot = path.join(this.dataRoot, 'projects');
    fs.mkdirSync(this.projectsRoot, { recursive: true });
  }

  // ---------- 路径 ----------

  projectDir(pid) {
    if (!isValidProjectId(pid)) throw new StoreError(`非法项目 id：${pid}`, { status: 404 });
    return path.join(this.projectsRoot, pid);
  }

  runDir(pid, rid) {
    if (!isValidRunId(rid)) throw new StoreError(`非法 run id：${rid}`, { status: 404 });
    return path.join(this.projectDir(pid), 'runs', rid);
  }

  prototypeDir(pid) {
    return path.join(this.projectDir(pid), 'prototype');
  }

  // ---------- 项目 ----------

  createProject({ title = 'Untitled project', titleSource = null, now = nowIso() } = {}) {
    const cleanTitle = typeof title === 'string' && title.trim() ? limitProjectTitle(title) : 'Untitled project';
    const cleanTitleSource = titleSource || (cleanTitle === 'Untitled project' ? 'fallback' : 'user');
    const id = newProjectId();
    const dir = this.projectDir(id);
    fs.mkdirSync(path.join(dir, 'prototype', 'modules'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'revisions'), { recursive: true });
    const project = {
      id,
      title: cleanTitle,
      titleSource: cleanTitleSource,
      titleUpdatedAt: now,
      // 4A 架构最小映射：新项目从项目编排域的 P1.1 需求获取开始。
      stage: 'P1.1',
      stageName: 'Requirements intake',
      stageStatus: 'in_progress',
      iteration: 1,
      // 新项目默认严格质量模式；旧项目没有该字段时按 legacy 兼容。
      qualityMode: 'strict',
      createdAt: now,
      updatedAt: now,
      activeRunId: null,
      previewRevision: null,
      clarification: { ...DEFAULT_CLARIFICATION },
    };
    writeJsonAtomic(path.join(dir, 'project.json'), project);
    writeFileAtomic(path.join(dir, 'requirements.md'), PROJECT_TEMPLATE);
    return project;
  }

  readProject(pid) {
    if (!isValidProjectId(pid)) return null;
    const project = readJsonFile(path.join(this.projectDir(pid), 'project.json'), null);
    if (!project || typeof project !== 'object' || project.id !== pid) return null;
    return project;
  }

  writeProject(project) {
    if (!project || !isValidProjectId(project.id)) {
      throw new StoreError('writeProject 需要合法项目对象');
    }
    writeJsonAtomic(path.join(this.projectDir(project.id), 'project.json'), project);
    return project;
  }

  /** 读-改-写（同步，单进程内原子）；updater 返回新项目对象 */
  updateProject(pid, updater) {
    const project = this.readProject(pid);
    if (!project) return null;
    const next = updater({ ...project, clarification: { ...project.clarification } }) || project;
    if (!next.updatedAt) next.updatedAt = nowIso();
    this.writeProject(next);
    return next;
  }

  listProjects() {
    const projects = [];
    for (const name of listDirectoryNames(this.projectsRoot)) {
      const project = this.readProject(name);
      if (project) projects.push(project);
    }
    projects.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return projects;
  }

  deleteProject(pid) {
    if (!isValidProjectId(pid)) throw new StoreError(`非法项目 id：${pid}`, { status: 404 });
    const dir = this.projectDir(pid);
    if (!fs.existsSync(dir)) return false;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    return true;
  }

  // ---------- run ----------

  createRun(pid, { prompt, model = 'unknown', attachments = [], now = nowIso() } = {}) {
    const id = newRunId();
    const dir = this.runDir(pid, id);
    fs.mkdirSync(path.join(dir, 'requests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'responses'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'compile'), { recursive: true });
    const run = {
      id,
      prompt: typeof prompt === 'string' ? prompt : '',
      model,
      attachments: Array.isArray(attachments) ? attachments : [],
      status: 'running',
      startedAt: now,
      endedAt: null,
      usage: null,
      error: null,
    };
    writeJsonAtomic(path.join(dir, 'run.json'), run);
    return run;
  }

  readRun(pid, rid) {
    if (!isValidProjectId(pid) || !isValidRunId(rid)) return null;
    return readJsonFile(path.join(this.runDir(pid, rid), 'run.json'), null);
  }

  updateRun(pid, rid, patch) {
    const run = this.readRun(pid, rid);
    if (!run) return null;
    const next = { ...run, ...patch, id: run.id };
    writeJsonAtomic(path.join(this.runDir(pid, rid), 'run.json'), next);
    return next;
  }

  /** 保存被预算裁剪的完整工具结果归档（P1 上下文压缩证据），返回相对 run 目录的引用路径。 */
  writeToolArtifact(pid, rid, callId, content) {
    if (!isValidProjectId(pid) || !isValidRunId(rid)) return null;
    const safe = String(callId || 'tool').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80) || 'tool';
    const relative = `tools/${safe}.txt`;
    const target = path.join(this.runDir(pid, rid), relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, String(content === undefined || content === null ? '' : content), 'utf8');
    return relative;
  }

  listRuns(pid) {
    const runs = [];
    for (const rid of listDirectoryNames(path.join(this.projectDir(pid), 'runs'))) {
      const run = this.readRun(pid, rid);
      if (run) runs.push(run);
    }
    runs.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    return runs;
  }

  // ---------- 事件 ----------

  appendEventLine(pid, rid, event) {
    const dir = this.runDir(pid, rid);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(event)}\n`, 'utf8');
  }

  readRunEvents(pid, rid) {
    const filePath = path.join(this.runDir(pid, rid), 'events.jsonl');
    const text = readTextFile(filePath, '');
    const events = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        if (event && typeof event.seq === 'number') events.push(event);
      } catch {
        /* 跳过损坏行（append-only 文件被截断时不影响已读事件） */
      }
    }
    return events;
  }

  readAllEvents(pid) {
    const events = [];
    for (const rid of listDirectoryNames(path.join(this.projectDir(pid), 'runs'))) {
      if (!isValidRunId(rid)) continue;
      events.push(...this.readRunEvents(pid, rid));
    }
    events.sort((a, b) => a.seq - b.seq);
    return events;
  }

  readMaxSeq(pid) {
    let max = 0;
    for (const event of this.readAllEvents(pid)) {
      if (event.seq > max) max = event.seq;
    }
    return max;
  }

  // ---------- 请求 / 响应快照 ----------

  writeSnapshot(pid, rid, kind, n, value) {
    if (kind !== 'requests' && kind !== 'responses') {
      throw new StoreError(`未知快照类型：${kind}`);
    }
    const dir = path.join(this.runDir(pid, rid), kind);
    writeFileAtomic(path.join(dir, `${pad4(n)}.json`), jsonText(value));
  }

  writeRequestSnapshot(pid, rid, n, value) {
    this.writeSnapshot(pid, rid, 'requests', n, value);
  }

  writeResponseSnapshot(pid, rid, n, value) {
    this.writeSnapshot(pid, rid, 'responses', n, value);
  }

  readSnapshot(pid, rid, kind, n) {
    if (kind !== 'requests' && kind !== 'responses') return null;
    const value = Number(n);
    if (!Number.isInteger(value) || value <= 0 || value > 1_000_000) return null;
    return readJsonFile(path.join(this.runDir(pid, rid), kind, `${pad4(value)}.json`), null);
  }

  // ---------- 编译候选（runs/<rid>/compile） ----------

  nextCompileIndex(pid, rid) {
    const dir = path.join(this.runDir(pid, rid), 'compile');
    let max = 0;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const match = /^(\d+)\.json$/.exec(entry.name);
      if (!match) continue;
      const value = Number(match[1]);
      if (value > max) max = value;
    }
    return max + 1;
  }

  writeCompileArtifact(pid, rid, { index, result, meta, html, workingHash }) {
    const runDir = this.runDir(pid, rid);
    const compileDir = path.join(runDir, 'compile');
    fs.mkdirSync(compileDir, { recursive: true });
    const name = pad4(index);
    const record = {
      n: index,
      runId: rid,
      ok: result.ok,
      diagnostics: result.diagnostics,
      coverage: result.coverage,
      nodeIndex: result.nodeIndex,
      copyWarnings: Array.isArray(result.copyWarnings) ? result.copyWarnings : [],
      buildHash: result.buildHash,
      versions: result.versions,
      specHash: meta ? meta.specHash : null,
      astHash: meta ? meta.astHash : null,
      dataHash: meta ? meta.dataHash : null,
      modulesHash: meta ? meta.modulesHash : null,
      workingHash,
      time: nowIso(),
    };
    const jsonPath = path.join(compileDir, `${name}.json`);
    writeFileAtomic(jsonPath, jsonText(record));
    let htmlPath = null;
    if (result.ok && typeof html === 'string') {
      htmlPath = path.join(compileDir, name, 'index.html');
      writeFileAtomic(htmlPath, html);
    }
    return { record, jsonPath, htmlPath };
  }

  readCompileRecord(pid, rid, n) {
    const value = Number(n);
    if (!Number.isInteger(value) || value <= 0) return null;
    return readJsonFile(path.join(this.runDir(pid, rid), 'compile', `${pad4(value)}.json`), null);
  }

  /**
   * 找到项目真正最近一次的编译（跨 run：按 compile 产物时间取最新，而不是按 run 开始时间）。
   *
   * 旧实现「取 startedAt 最新 run 中 n 最大的 compile」会在两种真实场景下返回错误结果：
   * 1) 稳定/旧 run 里补写的新 compile（例如脚本修复、续跑）比新 run 的 compile 更晚；
   * 2) 新 run 还没编译、旧 run 却已经编译过当前工作稿。
   * 这会让「最近编译产物」与 previewRevision 的 buildHash 对不上，consistency 永远报证据过期。
   * 现在按 compile 文件 mtime（写入时间）取最新；同一时间用 runId/n 做稳定 tie-break。
   * @returns {{runId:string,n:number,record:object,jsonPath:string,htmlPath:string}|null}
   */
  findLatestCompile(pid) {
    let best = null;
    for (const run of this.listRuns(pid)) {
      const dir = path.join(this.runDir(pid, run.id), 'compile');
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !/^\d+\.json$/.test(entry.name)) continue;
        const n = Number(entry.name.slice(0, -5));
        if (!Number.isInteger(n) || n <= 0) continue;
        const jsonPath = path.join(dir, entry.name);
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(jsonPath).mtimeMs;
        } catch {
          continue;
        }
        const candidate = { runId: run.id, n, jsonPath, mtimeMs, sortKey: `${String(run.startedAt || '')}|${pad4(n)}` };
        if (
          !best
          || candidate.mtimeMs > best.mtimeMs
          || (candidate.mtimeMs === best.mtimeMs && candidate.sortKey > best.sortKey)
        ) {
          best = candidate;
        }
      }
    }
    if (!best) return null;
    const record = readJsonFile(best.jsonPath, null);
    if (!record) return null;
    return {
      runId: best.runId,
      n: best.n,
      record,
      jsonPath: best.jsonPath,
      htmlPath: path.join(path.dirname(best.jsonPath), pad4(best.n), 'index.html'),
    };
  }

  readCompileHtml(latest) {
    if (!latest || !latest.htmlPath) return null;
    try {
      return fs.readFileSync(latest.htmlPath);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  }

  // ---------- 工作稿（prototype + requirements） ----------

  readWorkingInputs(pid) {
    const prototypeDir = this.prototypeDir(pid);
    let inputs;
    try {
      inputs = readPrototypeInputs(prototypeDir);
    } catch (err) {
      inputs = {
        projectDir: prototypeDir,
        specText: '',
        specError: err.message,
        data: { datasets: {}, metrics: {} },
        dataText: null,
        dataError: null,
        modules: [],
        assets: [],
        requirementsText: '',
      };
    }
    const requirementsText = readTextIfExists(path.join(this.projectDir(pid), 'requirements.md'));
    return { ...inputs, requirementsText: requirementsText === null ? '' : requirementsText };
  }

  /** 工作稿指纹：spec 文本 + data 对象 + 模块源码（按 id 排序）+ requirements 文本 */
  workingHash(pid) {
    const inputs = this.readWorkingInputs(pid);
    return sha256(
      canonicalJson({
        spec: inputs.specText || '',
        data: inputs.data || { datasets: {}, metrics: {} },
        requirements: inputs.requirementsText || '',
        modules: (inputs.modules || [])
          .map((module) => ({ id: module.id, source: module.source || '' }))
          .sort((a, b) => String(a.id).localeCompare(String(b.id))),
        assets: (inputs.assets || [])
          .map((asset) => ({ name: asset.name, dataUrl: asset.dataUrl }))
          .sort((a, b) => String(a.name).localeCompare(String(b.name))),
      }),
    );
  }

  readProjectFile(pid, relative) {
    const filePath = path.join(this.projectDir(pid), relative);
    const text = readTextIfExists(filePath);
    if (text === null) return null;
    return text;
  }

  writeProjectFile(pid, relative, content) {
    const filePath = path.join(this.projectDir(pid), relative);
    writeFileAtomic(filePath, content);
    return { path: relative, bytes: Buffer.byteLength(content, 'utf8') };
  }

  listProjectFiles(pid) {
    const files = [];
    const root = this.projectDir(pid);
    const requirements = path.join(root, 'requirements.md');
    if (fs.existsSync(requirements)) {
      files.push({ path: 'requirements.md', size: fs.statSync(requirements).size });
    }
    const prototypeDir = this.prototypeDir(pid);
    for (const relative of listFilesRecursive(prototypeDir)) {
      const absolute = path.join(prototypeDir, relative);
      files.push({ path: `prototype/${relative}`, size: fs.statSync(absolute).size });
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    return files;
  }

  listModuleFiles(pid) {
    const modulesDir = path.join(this.prototypeDir(pid), 'modules');
    const modules = [];
    let entries = [];
    try {
      entries = fs.readdirSync(modulesDir, { withFileTypes: true });
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      const absolute = path.join(modulesDir, entry.name);
      modules.push({
        id: entry.name.slice(0, -3),
        name: entry.name,
        path: absolute,
        source: readTextFile(absolute, ''),
      });
    }
    modules.sort((a, b) => a.id.localeCompare(b.id));
    return modules;
  }

  readRequirements(pid) {
    const text = readTextIfExists(path.join(this.projectDir(pid), 'requirements.md'));
    return text === null ? '' : text;
  }

  // ---------- 不可变 revision ----------

  listRevisionNames(pid) {
    return listDirectoryNames(path.join(this.projectDir(pid), 'revisions'))
      .filter((name) => isValidRevisionName(name))
      .sort((a, b) => a.localeCompare(b));
  }

  nextRevisionName(pid) {
    const names = this.listRevisionNames(pid);
    let max = 0;
    for (const name of names) {
      const value = Number(name.slice(4));
      if (value > max) max = value;
    }
    return `rev_${String(max + 1).padStart(3, '0')}`;
  }

  /**
   * 把当前工作稿 + 编译出的 HTML 快照为不可变 revision。
   * 先写临时目录再整体 rename，避免读到半成品。
   */
  createRevision(pid, { specText, dataText, modules, html, meta }) {
    const revisionsDir = path.join(this.projectDir(pid), 'revisions');
    fs.mkdirSync(revisionsDir, { recursive: true });
    const revision = this.nextRevisionName(pid);
    const finalDir = path.join(revisionsDir, revision);
    const tmpDir = path.join(revisionsDir, `.tmp_${revision}_${randomBytes(3).toString('hex')}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      writeFileAtomic(path.join(tmpDir, 'spec.ril'), specText || '');
      if (typeof dataText === 'string' && dataText.trim() !== '') {
        writeFileAtomic(path.join(tmpDir, 'data.json'), dataText);
      }
      if (Array.isArray(modules) && modules.length > 0) {
        fs.mkdirSync(path.join(tmpDir, 'modules'), { recursive: true });
        for (const module of modules) {
          writeFileAtomic(path.join(tmpDir, 'modules', `${module.id}.js`), module.source || '');
        }
      }
      if (typeof html === 'string') writeFileAtomic(path.join(tmpDir, 'index.html'), html);
      const revisionMeta = {
        revision,
        buildHash: meta && meta.buildHash ? meta.buildHash : null,
        specHash: meta && meta.specHash ? meta.specHash : null,
        dataHash: meta && meta.dataHash ? meta.dataHash : null,
        modulesHash: meta && meta.modulesHash ? meta.modulesHash : null,
        versions: meta && meta.versions ? meta.versions : null,
        coverage: meta && meta.coverage ? meta.coverage : null,
        diagnostics: meta && Array.isArray(meta.diagnostics) ? meta.diagnostics : [],
        generatedAt: nowIso(),
      };
      writeFileAtomic(path.join(tmpDir, 'meta.json'), jsonText(revisionMeta));
      fs.renameSync(tmpDir, finalDir);
      return { revision, dir: finalDir, meta: revisionMeta };
    } catch (err) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* 忽略清理失败 */
      }
      throw err;
    }
  }

  listRevisionRecords(pid) {
    const revisionsDir = path.join(this.projectDir(pid), 'revisions');
    const records = [];
    for (const revision of this.listRevisionNames(pid)) {
      const dir = path.join(revisionsDir, revision);
      const meta = readJsonFile(path.join(dir, 'meta.json'), {}) || {};
      let createdAt = meta.generatedAt || null;
      if (!createdAt) {
        try {
          createdAt = fs.statSync(dir).mtime.toISOString();
        } catch {
          createdAt = null;
        }
      }
      records.push({
        revision,
        buildHash: meta.buildHash || null,
        createdAt,
        files: listFilesRecursive(dir, dir).sort((a, b) => a.localeCompare(b)),
      });
    }
    return records;
  }

  readRevisionMeta(pid, revision) {
    if (!isValidRevisionName(revision)) return null;
    return readJsonFile(path.join(this.projectDir(pid), 'revisions', revision, 'meta.json'), null);
  }

  readRevisionHtml(pid, revision) {
    if (!isValidRevisionName(revision)) return null;
    try {
      return fs.readFileSync(path.join(this.projectDir(pid), 'revisions', revision, 'index.html'));
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  }

  // ---------- Restart recovery and unresolved external executions ----------

  // A local, independent operator may inspect an already failed process tree
  // after the adapter timed out. This sidecar is outside the Harness workspace.
  // It only retires the lease. It cannot turn a failed attempt into a publication.
  hasExternalExitInspection(projectId, run) {
    if (run.status !== 'failed' || !run.endedAt) return false;
    try {
      const dir = this.runDir(projectId,run.id);
      const proof = readJsonFile(path.join(dir,'external-exit-inspection.json'),null);
      return proof?.schema === 'aisep-external-exit-inspection/1' && proof.projectId === projectId && proof.runId === run.id
        && proof.method === 'windows-process-inventory' && Number.isSafeInteger(proof.samples) && proof.samples >= 2
        && proof.remaining === 0 && Date.parse(proof.observedAt) > Date.parse(run.endedAt)
        && /^[a-f0-9]{64}$/u.test(proof.inventorySha256)
        && proof.runSha256 === createHash('sha256').update(fs.readFileSync(path.join(dir,'run.json'))).digest('hex');
    } catch { return false; }
  }

  /**
   * Stop interrupted internal runs at startup. Return external executions whose
   * exit is unconfirmed without changing their recorded status or writer claim;
   * the owner must retain a global block instead of emitting run_finished.
   */
  markInterruptedRuns() {
    const interrupted = [];
    for (const project of this.listProjects()) {
      const unresolvedHarness = [];
      for (const run of this.listRuns(project.id)) {
        // A stopped AISEP server does not establish an external process exit.
        // Keep this claim even when its last recorded run status was terminal.
        if (run.executor === 'deepseek' && run.terminationConfirmed === false && !this.hasExternalExitInspection(project.id,run)) {
          unresolvedHarness.push(run);
          interrupted.push({projectId: project.id, runId: run.id, run, unresolvedHarness: true});
          continue;
        }
        if (run.status !== 'running' && run.status !== 'waiting_user') continue;
        const endedAt = nowIso();
        const error = '服务重启，run 被标记 interrupted';
        this.updateRun(project.id, run.id, { status: 'stopped', endedAt, error, usageMissing: true });
        interrupted.push({ projectId: project.id, runId: run.id, run: { ...run, status: 'stopped', endedAt, error } });
      }
      if (unresolvedHarness.length) {
        const activeRunId = unresolvedHarness.find(run => run.id === project.activeRunId)?.id ?? unresolvedHarness[0].id;
        if (project.activeRunId !== activeRunId) {
          this.updateProject(project.id, current => ({...current, activeRunId}));
        }
      } else if (project.activeRunId) {
        this.updateProject(project.id, (current) => ({ ...current, activeRunId: null }));
      }
    }
    return interrupted;
  }
}
