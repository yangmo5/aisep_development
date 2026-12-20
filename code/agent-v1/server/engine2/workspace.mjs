// server/engine2/workspace.mjs：AISEP 2.0 v2 工作区服务（真实前端工程目录）。
//
// 布局（S78 §1）：data/projects/<pid>/workspace/ 是 agent 的工作区；
//   workspace/index.html、app.js、styles.css、assets/**、design.md、requirements.md、verify/**
// 发布快照：data/projects/<pid>/revisions/<rev>/ + meta.json（与 v1 的 revisions 命名空间共用）。
//
// 本模块只做「文件系统 + 路径安全 + 哈希/快照/覆盖统计」；不调用模型、不调用 HTTP、不启动服务。
// 供 index.mjs 的 /p/<pid>/live/ 与 /p/<pid>/rev_N/ 使用 buildFileForPreview()；
// 供 tools.mjs 的 v2 工具面使用 resolvePath/readFile/writeFile/deleteFile/listFiles/workingHash；
// 供 loop/hard-checks 使用 snapshot/coverage。

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { isValidRevisionName } from '../safety.mjs';
import { jsonText, nowIso, readJsonFile, writeFileAtomic } from '../store.mjs';

/** 文本文件上限（S78 §2.1：文本 ≤2MB） */
export const TEXT_MAX_BYTES = 2 * 1024 * 1024;
/** 二进制资产上限（S78 §2.1：资产 ≤8MB） */
export const ASSET_MAX_BYTES = 8 * 1024 * 1024;

/** 预览入口文件 */
export const DEFAULT_PREVIEW_FILE = 'index.html';
/** 快照元数据文件名 */
export const REVISION_META_FILE = 'meta.json';

/** 递归列表/哈希/快照统一跳过的目录（非交付物，且可能极大） */
const EXCLUDED_DIR_NAMES = new Set(['node_modules']);

/** Windows 保留设备名：即使在子目录里也可能被解释成设备，禁止作为路径段 */
const RESERVED_SEGMENT_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

/** 以「资产」计大小上限的扩展名（其余按文本 ≤2MB） */
export const ASSET_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.avif', '.bmp', '.tif', '.tiff',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp4', '.webm', '.mp3', '.wav', '.ogg', '.pdf', '.zip', '.wasm',
]);

/** 预览静态资源 MIME（与 index.mjs 既有 MIME_TYPES 对齐并补齐常见资产类型） */
const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
});

/** 按文件扩展名返回预览 Content-Type；未知类型退回 octet-stream。 */
export function contentTypeForPath(filePath) {
  const extension = path.extname(String(filePath || '')).toLowerCase();
  return MIME_TYPES[extension] || 'application/octet-stream';
}

/** 是否为二进制资产路径（用 ASSET_MAX_BYTES 上限） */
export function isAssetPath(filePath) {
  const extension = path.extname(String(filePath || '')).toLowerCase();
  return ASSET_EXTENSIONS.has(extension);
}

export class WorkspaceError extends Error {
  constructor(message, { code = 'workspace-error', status = 400 } = {}) {
    super(message);
    this.name = 'WorkspaceError';
    this.code = code;
    this.status = status;
  }
}

function fileMissing(err) {
  return Boolean(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
}

/**
 * 规范化 workspace 内的相对路径（posix 风格）。
 * 拒绝：非字符串/空、NUL、绝对路径、盘符、UNC、`.`/`..` 段、含冒号/非法 Windows 字符的段、
 * 以点结尾（Windows 会裁剪，存在别名歧义）、保留设备名（CON/NUL/...）。
 * 返回规范化的相对路径（`/` 分隔，无前导/尾随斜杠）。
 */
export function normalizeWorkspacePath(input) {
  if (typeof input !== 'string') {
    throw new WorkspaceError("path must be a string", { code: 'invalid-path' });
  }
  if (input.trim() === '') {
    throw new WorkspaceError("path must not be empty", { code: 'invalid-path' });
  }
  if (input.includes('\0')) {
    throw new WorkspaceError("path contains a NUL character", { code: 'invalid-path' });
  }
  const raw = input.replace(/\\+/g, '/');
  if (raw.startsWith('//')) {
    throw new WorkspaceError(`UNC paths are forbidden: ${input}`, { code: 'invalid-path' });
  }
  if (raw.startsWith('/')) {
    throw new WorkspaceError(`Absolute paths are forbidden: ${input}`, { code: 'invalid-path' });
  }
  if (/^[A-Za-z]:/.test(raw)) {
    throw new WorkspaceError(`Drive-letter paths are forbidden: ${input}`, { code: 'invalid-path' });
  }
  const segments = [];
  for (const part of raw.split('/')) {
    if (part === '') continue; // 折叠重复斜杠 / 尾随斜杠
    const segment = part.trim();
    if (segment === '') {
      throw new WorkspaceError(`path must not contain empty segments: ${input}`, { code: 'invalid-path' });
    }
    if (segment === '.' || segment === '..') {
      throw new WorkspaceError(`.. and . path segments are forbidden: ${input}`, { code: 'invalid-path' });
    }
    if (segment.includes(':')) {
      throw new WorkspaceError(`Path segments must not contain colons: ${input}`, { code: 'invalid-path' });
    }
    if (/[<>"|?*]/.test(segment)) {
      throw new WorkspaceError(`Path segment contains invalid characters: ${input}`, { code: 'invalid-path' });
    }
    if (segment.endsWith('.')) {
      throw new WorkspaceError(`Path segments must not end with a period: ${input}`, { code: 'invalid-path' });
    }
    const base = segment.split('.')[0].toLowerCase();
    if (RESERVED_SEGMENT_NAMES.has(base)) {
      throw new WorkspaceError(`Path segment uses a reserved name: ${input}`, { code: 'invalid-path' });
    }
    segments.push(segment);
  }
  if (segments.length === 0) {
    throw new WorkspaceError("path must not be empty", { code: 'invalid-path' });
  }
  return segments.join('/');
}

/**
 * 把相对路径解析为 root 下的绝对路径，并做「越界 + 符号链接逃逸」检查。
 * 不要求目标已存在（writeFile 需要新建路径）。
 */
function resolveWithin(rootDir, relative) {
  const root = path.resolve(rootDir);
  const absolute = path.resolve(root, relative);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (absolute !== root && !absolute.startsWith(prefix)) {
    throw new WorkspaceError(`Path is outside the workspace: ${relative}`, { code: 'invalid-path' });
  }
  // 逐段检查已存在的部分，禁止符号链接（防止通过链接把读写带出 workspace/快照目录）。
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (fileMissing(err)) break; // 剩余部分尚不存在，安全
      throw err;
    }
    if (stat.isSymbolicLink()) {
      throw new WorkspaceError(`Symbolic-link paths are forbidden: ${relative}`, { code: 'symlink-path' });
    }
  }
  return absolute;
}

/** 递归列出 rootDir 下的文件（相对 posix 路径，排序）；跳过隐藏项、node_modules 与符号链接。 */
function listRelativeFiles(rootDir) {
  const output = [];
  const walk = (baseDir) => {
    let entries;
    try {
      entries = fs.readdirSync(baseDir, { withFileTypes: true });
    } catch (err) {
      if (fileMissing(err)) return;
      throw err;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const absolute = path.join(baseDir, entry.name);
      if (entry.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(entry.name)) continue;
        walk(absolute);
      } else if (entry.isFile()) {
        output.push(path.relative(rootDir, absolute).split(path.sep).join('/'));
      }
    }
  };
  walk(rootDir);
  output.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return output;
}

/** 对目录内全部文件做稳定 sha256（路径 + 字节数 + 内容，按路径排序）。 */
function hashDirectory(rootDir, {published = false} = {}) {
  const hash = createHash('sha256');
  for (const relative of listRelativeFiles(rootDir)) {
    if (published && relative === REVISION_META_FILE) continue;
    const absolute = path.join(rootDir, ...relative.split('/'));
    let content;
    try {
      content = fs.readFileSync(absolute);
    } catch (err) {
      if (fileMissing(err)) continue; // 列目录后文件被删：跳过（快照/哈希仍确定）
      throw err;
    }
    hash.update('file\0');
    hash.update(relative);
    hash.update('\0');
    hash.update(String(content.length));
    hash.update('\0');
    hash.update(content);
    hash.update('\0');
  }
  return hash.digest('hex');
}

// Revision metadata is generated after hashing the snapshot.
export function revisionBuildHash(projectDir, revision) {
  if (!isValidRevisionName(revision)) return null;
  return hashDirectory(path.join(projectDir,'revisions',revision),{published:true});
}

/** 排序 REQ id（先按数字，保证 REQ-002 < REQ-010 < REQ-1000 的直觉顺序） */
function sortRequirementIds(ids) {
  return [...ids].sort((a, b) => {
    const na = Number(a.slice(4));
    const nb = Number(b.slice(4));
    if (na !== nb) return na - nb;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

/** 从 markdown 的列表行提取 REQ id（S78 §2.3：`- REQ-xxx`；[不做]/[暂缓] 不计入 required） */
function requiredIdsFromMarkdown(markdown) {
  const ids = new Set();
  if (typeof markdown !== 'string') return ids;
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (!/^\s*(?:[-*]\s+|#{2,6}\s+|\|\s*)\S/.test(line)) continue;
    if (/(\[\s*不做\s*\]|【\s*不做\s*】|\[\s*暂缓\s*\]|【\s*暂缓\s*】|(?:^|\s)不做[:：]|(?:^|\s)暂缓[:：])/.test(line)) continue;
    for (const match of line.matchAll(/REQ-\d{1,}/g)) ids.add(match[0]);
  }
  return ids;
}

/** 从 Requirement IR 提取 active REQ id（status 缺省视为 active） */
function requiredIdsFromIR(ir) {
  const ids = new Set();
  if (!ir || typeof ir !== 'object' || !Array.isArray(ir.requirements)) return ids;
  for (const requirement of ir.requirements) {
    if (!requirement || typeof requirement !== 'object') continue;
    const id = typeof requirement.id === 'string' ? requirement.id.trim() : '';
    const status = typeof requirement.status === 'string' ? requirement.status.trim() : 'active';
    if (!/^REQ-\d{1,}$/.test(id)) continue;
    if (status !== 'active') continue;
    ids.add(id);
  }
  return ids;
}

/** 从 index.html 的 data-req="REQ-xxx" 提取已标注需求（支持单/双引号与无引号） */
function taggedIdsFromHtml(html) {
  const ids = new Set();
  if (typeof html !== 'string') return ids;
  const attributeRe = /data-req\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  for (const match of html.matchAll(attributeRe)) {
    const value = match[1] !== undefined ? match[1] : match[2] !== undefined ? match[2] : match[3];
    for (const idMatch of String(value || '').matchAll(/REQ-\d{1,}/g)) ids.add(idMatch[0]);
  }
  return ids;
}

/**
 * WorkspaceService：v2 工作区 / 发布快照的唯一文件入口。
 */
export class WorkspaceService {
  /** @param {{store: object}} options store 用于 projectDir（与 v1 共用项目目录） */
  constructor({ store } = {}) {
    if (!store || typeof store.projectDir !== 'function') {
      throw new Error("WorkspaceService requires store");
    }
    this.store = store;
  }

  // ---------- 目录 ----------

  /** <projectDir>/workspace（不创建） */
  dir(pid) {
    return path.join(this.store.projectDir(pid), 'workspace');
  }

  /** mkdir -p workspace；返回目录绝对路径 */
  ensure(pid) {
    const dir = this.dir(pid);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** workspace/index.html 是否存在（v2「可预览/可发布」的定义） */
  exists(pid) {
    const indexPath = path.join(this.dir(pid), DEFAULT_PREVIEW_FILE);
    try {
      return fs.statSync(indexPath).isFile();
    } catch (err) {
      if (fileMissing(err)) return false;
      throw err;
    }
  }

  /** <projectDir>/revisions */
  revisionsDir(pid) {
    return path.join(this.store.projectDir(pid), 'revisions');
  }

  /** <projectDir>/revisions/<rev>（校验 revision 名） */
  revisionDir(pid, revision) {
    if (!isValidRevisionName(revision)) {
      throw new WorkspaceError(`Invalid revision: ${revision}`, { code: 'invalid-revision' });
    }
    return path.join(this.revisionsDir(pid), revision);
  }

  // ---------- 路径 ----------

  /** 规范化相对路径（供 tools 层回填 path 字段） */
  normalizePath(relPath) {
    return normalizeWorkspacePath(relPath);
  }

  /** 把 workspace 相对路径解析为绝对路径（路径安全校验，不要求存在） */
  resolvePath(pid, relPath) {
    const root = this.dir(pid); // 先校验 pid（store.projectDir 会抛 StoreError）
    const relative = normalizeWorkspacePath(relPath);
    return resolveWithin(root, relative);
  }

  /** 把 revision 快照内的相对路径解析为绝对路径（不要求快照/文件存在） */
  resolveRevisionPath(pid, revision, relPath = DEFAULT_PREVIEW_FILE) {
    const root = this.revisionDir(pid, revision);
    const relative = normalizeWorkspacePath(relPath === undefined || relPath === null ? DEFAULT_PREVIEW_FILE : relPath);
    return resolveWithin(root, relative);
  }

  // ---------- 读写 ----------

  /**
   * 读文本文件；不存在/不是文件返回 null；超过 TEXT_MAX_BYTES 抛 WorkspaceError(file-too-large)。
   */
  readFile(pid, relPath) {
    const absolute = this.resolvePath(pid, relPath);
    let stat;
    try {
      stat = fs.statSync(absolute);
    } catch (err) {
      if (fileMissing(err)) return null;
      throw err;
    }
    if (!stat.isFile()) return null;
    if (stat.size > TEXT_MAX_BYTES) {
      throw new WorkspaceError(
        `File exceeds the text size limit of ${TEXT_MAX_BYTES / 1024 / 1024}MB (current ${(stat.size / 1024 / 1024).toFixed(2)}MB): ${relPath}`,
        { code: 'file-too-large', status: 413 },
      );
    }
    return fs.readFileSync(absolute, 'utf8');
  }

  /**
   * 原子写（临时文件 + rename），自动 mkdir。
   * 文本 ≤2MB、资产（ASSET_EXTENSIONS）≤8MB。
   * @param {string} pid
   * @param {string} relPath
   * @param {string|Buffer} content
   * @returns {{path:string, bytes:number, action:'created'|'updated'}}
   */
  writeFile(pid, relPath, content) {
    const relative = normalizeWorkspacePath(relPath);
    if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
      throw new WorkspaceError("content must be a string or Buffer", { code: 'invalid-content' });
    }
    const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    const limit = isAssetPath(relative) ? ASSET_MAX_BYTES : TEXT_MAX_BYTES;
    const limitMb = limit / 1024 / 1024;
    if (buffer.length > limit) {
      throw new WorkspaceError(
        `File exceeds the ${isAssetPath(relative) ? "asset" : "text"} size limit of ${limitMb}MB (current ${(buffer.length / 1024 / 1024).toFixed(2)}MB): ${relative}`,
        { code: 'file-too-large', status: 413 },
      );
    }
    const absolute = resolveWithin(this.ensure(pid), relative);
    let action = 'created';
    try {
      if (fs.statSync(absolute).isDirectory()) {
        throw new WorkspaceError(`The target path is a directory and cannot be written: ${relative}`, { code: 'is-directory' });
      }
      action = 'updated';
    } catch (err) {
      if (err instanceof WorkspaceError) throw err;
      if (!fileMissing(err)) throw err;
    }
    writeFileAtomic(absolute, buffer);
    return { path: relative, bytes: buffer.length, action };
  }

  /** 删除工作区文件；不存在返回 false，目录抛错。 */
  deleteFile(pid, relPath) {
    const absolute = this.resolvePath(pid, relPath);
    let stat;
    try {
      stat = fs.statSync(absolute);
    } catch (err) {
      if (fileMissing(err)) return false;
      throw err;
    }
    if (stat.isDirectory()) {
      throw new WorkspaceError(`Directories cannot be deleted: ${relPath}`, { code: 'is-directory' });
    }
    fs.rmSync(absolute, { force: true });
    return true;
  }

  /**
   * 递归文件清单：[{path,bytes,updatedAt}]（按 path 排序）。
   * 跳过隐藏项、node_modules、符号链接；不排除 verify/**（agent 自检脚本需要被列出/快照）。
   */
  listFiles(pid) {
    const root = this.dir(pid);
    const files = [];
    for (const relative of listRelativeFiles(root)) {
      const absolute = path.join(root, ...relative.split('/'));
      let stat;
      try {
        stat = fs.statSync(absolute);
      } catch (err) {
        if (fileMissing(err)) continue;
        throw err;
      }
      files.push({ path: relative, bytes: stat.size, updatedAt: stat.mtime.toISOString() });
    }
    return files;
  }

  /** 工作区指纹：所有文件（路径 + 字节数 + 内容，按路径排序）的稳定 sha256。 */
  workingHash(pid) {
    return hashDirectory(this.dir(pid));
  }

  // ---------- 发布快照 ----------

  /**
   * 复制 workspace → revisions/<rev_N>/ 并写 meta.json{revision,buildHash,files,createdAt}。
   * rev_N = 现有 revisions 最大序号 + 1（含 v1 快照，格式 rev_001）。
   * buildHash 对「复制后的快照内容」计算，保证 meta.buildHash 与快照逐字节一致。
   * @returns {{revision:string, buildHash:string}}
   */
  snapshot(pid, { requireIndex = true, expectedBuildHash = null } = {}) {
    if (requireIndex && !this.exists(pid)) {
      throw new WorkspaceError("The workspace has no index.html; a snapshot cannot be published", {
        code: 'index-missing',
        status: 409,
      });
    }
    const revisionsDir = this.revisionsDir(pid);
    fs.mkdirSync(revisionsDir, { recursive: true });
    const revision = this.store.nextRevisionName(pid);
    const finalDir = path.join(revisionsDir, revision);
    const tmpDir = path.join(revisionsDir, `.tmp_${revision}_${process.pid}_${Date.now().toString(36)}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      const sourceRoot = this.dir(pid);
      for (const relative of listRelativeFiles(sourceRoot)) {
        const source = path.join(sourceRoot, ...relative.split('/'));
        const target = path.join(tmpDir, ...relative.split('/'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
      }
      const buildHash = hashDirectory(tmpDir);
      if (expectedBuildHash !== null && buildHash !== expectedBuildHash) {
        throw new WorkspaceError('The workspace changed while copying the checked candidate.', {
          code: 'PUBLICATION_WORKSPACE_CHANGED', status: 409,
        });
      }
      const files = [];
      for (const relative of listRelativeFiles(tmpDir)) {
        const stat = fs.statSync(path.join(tmpDir, ...relative.split('/')));
        files.push({ path: relative, bytes: stat.size });
      }
      const createdAt = nowIso();
      writeFileAtomic(
        path.join(tmpDir, REVISION_META_FILE),
        jsonText({ revision, buildHash, files, createdAt }),
      );
      fs.renameSync(tmpDir, finalDir);
      return { revision, buildHash };
    } catch (err) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* 忽略清理失败 */
      }
      throw err;
    }
  }

  /** 读快照文件（Buffer|null）；relPath 缺省 index.html。 */
  readRevisionFile(pid, revision, relPath = DEFAULT_PREVIEW_FILE) {
    const absolute = this.resolveRevisionPath(pid, revision, relPath);
    try {
      const stat = fs.statSync(absolute);
      if (!stat.isFile()) return null;
      return fs.readFileSync(absolute);
    } catch (err) {
      if (fileMissing(err)) return null;
      throw err;
    }
  }

  /**
   * 预览静态文件清单（供 UI / 路由做存在性与版本展示）。
   * @param {'live'|'revision'} kind
   * @returns {{kind:string,revision:string|null,root:string,defaultFile:string,files:Array<{path,bytes,updatedAt}>}}
   */
  staticFilesForPreview(pid, kind = 'live', revision = null) {
    if (kind === 'live') {
      return {
        kind: 'live',
        revision: null,
        root: this.dir(pid),
        defaultFile: DEFAULT_PREVIEW_FILE,
        files: this.listFiles(pid),
      };
    }
    if (kind === 'revision') {
      const root = this.revisionDir(pid, revision);
      const files = [];
      for (const relative of listRelativeFiles(root)) {
        if (relative === REVISION_META_FILE) continue; // 快照元数据不作为预览静态文件
        const stat = fs.statSync(path.join(root, ...relative.split('/')));
        files.push({ path: relative, bytes: stat.size, updatedAt: stat.mtime.toISOString() });
      }
      return { kind: 'revision', revision, root, defaultFile: DEFAULT_PREVIEW_FILE, files };
    }
    throw new WorkspaceError(`Unknown preview type: ${kind}`, { code: 'invalid-kind' });
  }

  /**
   * /p/ 路由专用：把「预览 URL 子路径」解析为可发送的文件。
   * - live：workspace 实时文件；revision：revisions/<rev>/ 快照文件。
   * - relPath 为空 / 以 / 结尾时默认 index.html。
   * - 文件不存在返回 null（路由 404）；非法/穿越路径抛 WorkspaceError（路由 400/404）。
   * @returns {{kind,revision,path,absolute,buffer,bytes,contentType}|null}
   */
  buildFileForPreview(pid, kind = 'live', revision = null, relPath = null) {
    let root;
    if (kind === 'live') {
      root = this.dir(pid);
    } else if (kind === 'revision') {
      root = this.revisionDir(pid, revision);
    } else {
      throw new WorkspaceError(`Unknown preview type: ${kind}`, { code: 'invalid-kind' });
    }
    let requested = relPath === undefined || relPath === null ? '' : String(relPath);
    requested = requested.replace(/\\+/g, '/');
    if (requested === '' || requested.endsWith('/')) requested = `${requested}${DEFAULT_PREVIEW_FILE}`;
    const relative = normalizeWorkspacePath(requested);
    const absolute = resolveWithin(root, relative);
    let buffer;
    try {
      const stat = fs.statSync(absolute);
      if (!stat.isFile()) return null;
      buffer = fs.readFileSync(absolute);
    } catch (err) {
      if (fileMissing(err)) return null;
      throw err;
    }
    return {
      kind,
      revision: kind === 'revision' ? revision : null,
      path: relative,
      absolute,
      buffer,
      bytes: buffer.length,
      contentType: contentTypeForPath(relative),
    };
  }

  // ---------- 需求覆盖（只报告，不阻断） ----------

  /**
   * REQ 覆盖：required = workspace/requirements.md 的 `- REQ-xxx` ∪ requirements-ir.json 的 active REQ；
   * tagged = index.html 中 data-req="REQ-xxx"；missing = required - tagged。
   * @returns {{required:string[],tagged:string[],missing:string[],coverageRate:number}}
   */
  coverage(pid) {
    let markdown = null;
    try {
      markdown = this.readFile(pid, 'requirements.md');
    } catch {
      markdown = null; // 覆盖统计不阻断：读不到/过大都按空处理
    }
    let ir = null;
    try {
      ir = readJsonFile(path.join(this.store.projectDir(pid), 'requirements-ir.json'), null);
    } catch {
      ir = null;
    }
    let html = null;
    try {
      html = this.readFile(pid, DEFAULT_PREVIEW_FILE);
    } catch {
      html = null;
    }
    const requiredSet = new Set([...requiredIdsFromMarkdown(markdown), ...requiredIdsFromIR(ir)]);
    const taggedSet = taggedIdsFromHtml(html);
    const required = sortRequirementIds(requiredSet);
    const tagged = sortRequirementIds(taggedSet);
    const missing = required.filter((id) => !taggedSet.has(id));
    const coverageRate = required.length
      ? Math.round(((required.length - missing.length) / required.length) * 100)
      : 0;
    return { required, tagged, missing, coverageRate };
  }
}

export default WorkspaceService;


