// server/safety.mjs：项目相对路径白名单、模块静态扫描、模块语法检查、HTML 转义。
// 契约：handoff §7.2 路径守卫；§6.2 模块机械检查（与 rilc/validate.mjs 共用规则）。

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MODULE_MAX_BYTES = 200 * 1024;
const MODULE_DEFINE_RE = /AisepModules\s*\.\s*define\s*\(\s*(["'])([^"']+)\1/g;
const BANNED_PATTERNS = [
  { name: 'fetch(', re: /\bfetch\s*\(/ },
  { name: 'XMLHttpRequest', re: /\bXMLHttpRequest\b/ },
  { name: 'WebSocket', re: /\bWebSocket\b/ },
  { name: 'EventSource', re: /\bEventSource\b/ },
  { name: 'sendBeacon', re: /\bsendBeacon\b/ },
  { name: 'import(', re: /\bimport\s*\(/ },
  { name: 'import 语句', re: /(^|[^\w$.])import\s+[^(]/ },
  { name: 'export 语句', re: /(^|[^\w$.])export\s+(?:default|const|let|var|function|class|\{)/ },
  { name: 'window.parent', re: /\bwindow\s*\.\s*parent\b/ },
  { name: 'window.top', re: /\bwindow\s*\.\s*top\b/ },
  { name: 'parent/top 访问', re: /\b(?:parent|top)\s*\.\s*(?:document|location|frames|postMessage)\b/ },
  { name: 'document.cookie', re: /\bdocument\s*\.\s*cookie\b/ },
  { name: 'location 赋值', re: /\blocation\s*(?:\.\s*href\s*)?=(?!=)/ },
  { name: 'eval(', re: /\beval\s*\(/ },
  { name: 'new Function', re: /\bnew\s+Function\b/ },
];

export const MAX_FILE_BYTES = 300 * 1024;

const ALLOWED_TOP = new Set(['requirements.md']);
const MODULE_PATH_RE = /^prototype\/modules\/([A-Za-z_][\w-]*)\.js$/;
const ID_PATTERN = /^[A-Za-z_][\w-]*$/;

export class PathGuardError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PathGuardError';
    this.code = 'invalid-path';
  }
}

/** 校验项目 id（来自 URL / 文件系统目录名），防止目录穿越 */
export function isValidProjectId(id) {
  return typeof id === 'string' && /^p_[A-Za-z0-9_-]{1,64}$/.test(id);
}

/** 校验 run id 与 revision 名 */
export function isValidRunId(id) {
  return typeof id === 'string' && /^r_[A-Za-z0-9_-]{1,80}$/.test(id);
}

export function isValidRevisionName(name) {
  return typeof name === 'string' && /^rev_\d{3,6}$/.test(name);
}

/**
 * 规范化模型给出的项目相对路径：只允许 requirements.md 或 prototype/**。
 * 拒绝绝对路径、盘符、UNC、.. 段、空段。
 */
export function normalizeProjectPath(input) {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new PathGuardError("path must not be empty");
  }
  let value = input.trim().replace(/\\+/g, '/');
  if (value.startsWith('/')) throw new PathGuardError(`Absolute paths are forbidden: ${input}`);
  if (/^[A-Za-z]:/.test(value)) throw new PathGuardError(`Drive-letter paths are forbidden: ${input}`);
  if (value.startsWith('//')) throw new PathGuardError(`UNC paths are forbidden: ${input}`);
  const segments = value
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => segment.trim());
  if (segments.length === 0) throw new PathGuardError("path must not be empty");
  for (const segment of segments) {
    if (segment === '..') throw new PathGuardError(`.. path segments are forbidden: ${input}`);
    if (segment === '.') throw new PathGuardError(`. path segments are forbidden: ${input}`);
    if (segment.includes(':')) throw new PathGuardError(`Path segments must not contain colons: ${input}`);
    if (segment.includes('\0')) throw new PathGuardError("Path contains invalid characters");
  }
  const relative = segments.join('/');
  const allowed = ALLOWED_TOP.has(relative) || relative.startsWith('prototype/');
  if (!allowed) {
    throw new PathGuardError(`Only requirements.md or prototype/** are allowed; received: ${input}`);
  }
  if (relative === 'prototype') throw new PathGuardError("The prototype directory cannot be operated on directly");
  return relative;
}

function assertNoSymlink(rootDir, absolutePath) {
  const root = path.resolve(rootDir);
  const relative = path.relative(root, absolutePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new PathGuardError("Path is outside the project");
  }
  let current = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (err && err.code === 'ENOENT') return; // 剩余部分尚不存在，安全
      throw err;
    }
    if (stat.isSymbolicLink()) {
      throw new PathGuardError(`Symbolic-link paths are forbidden: ${relative}`);
    }
  }
}

/**
 * 把模型给出的相对路径解析为绝对路径，并做白名单/越界/符号链接检查。
 * @returns {{relative:string, absolute:string}}
 */
export function resolveProjectPath(projectDir, input, { mustExist = false } = {}) {
  const relative = normalizeProjectPath(input);
  const root = path.resolve(projectDir);
  const absolute = path.resolve(root, relative);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!absolute.startsWith(prefix)) throw new PathGuardError(`Path is outside the project: ${input}`);
  assertNoSymlink(root, absolute);
  if (mustExist && !fs.existsSync(absolute)) {
    throw new PathGuardError(`File does not exist: ${relative}`);
  }
  return { relative, absolute };
}

/** 模块文件路径 -> 模块 id（不匹配返回 null） */
export function moduleIdFromPath(relativePath) {
  const match = MODULE_PATH_RE.exec(relativePath);
  return match ? match[1] : null;
}

export function isValidModuleId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id);
}

/**
 * 模块静态扫描（与 rilc/validate.mjs 的诊断码一致，用于 write_file 提前拒绝明显错误）。
 * @returns {Array<{code:string, msg:string}>}
 */
export function scanModuleSource(moduleId, source) {
  const problems = [];
  if (typeof source !== 'string' || source.trim() === '') {
    return [{ code: 'RIL013', msg: "Module source is empty" }];
  }
  const bytes = Buffer.byteLength(source, 'utf8');
  if (bytes > MODULE_MAX_BYTES) {
    problems.push({
      code: 'RIL013',
      msg: `Module exceeds the ${MODULE_MAX_BYTES / 1024} KB limit (current ${(bytes / 1024).toFixed(1)} KB)`,
    });
  }
  const definitions = [...source.matchAll(MODULE_DEFINE_RE)];
  if (definitions.length === 0) {
    problems.push({
      code: 'RIL013',
      msg: `Missing AisepModules.define("${moduleId}", function (api) {...}) definition`,
    });
  } else {
    if (definitions.length > 1) {
      problems.push({ code: 'RIL012', msg: "AisepModules.define is defined more than once in the same module file" });
    }
    if (definitions[0][2] !== moduleId) {
      problems.push({
        code: 'RIL014',
        msg: `Declared module ID "${definitions[0][2]}" does not match the filename "${moduleId}.js"`,
      });
    }
  }
  for (const banned of BANNED_PATTERNS) {
    const match = banned.re.exec(source);
    banned.re.lastIndex = 0;
    if (match) {
      problems.push({
        code: 'RIL013',
        msg: `Contains banned pattern "${banned.name}" (network access, parent-window access and dynamic execution are forbidden)`,
      });
    }
  }
  return problems;
}

/** 用 node --check 做模块语法检查（子进程，3s 超时） */
export function checkModuleSyntax(modulePath) {
  const result = spawnSync(process.execPath, ['--check', modulePath], {
    timeout: 3000,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) {
    if (result.error.code === 'ETIMEDOUT') return { ok: false, error: "node --check timed out (3s)" };
    return { ok: false, error: result.error.message };
  }
  if (result.status !== 0) {
    const stderr = String(result.stderr || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const detail = stderr.find((line) => /Error/.test(line)) || stderr[0] || "Unknown syntax error";
    return { ok: false, error: detail };
  }
  return { ok: true, error: null };
}

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 简单 HTML 错误页（不含任何外部资源） */
export function htmlErrorPage(title, message) {
  return [
    '<!doctype html>',
    "<html lang=\"en\"><head><meta charset=\"utf-8\"><title>",
    escapeHtml(title),
    '</title></head><body style="font-family:system-ui,sans-serif;padding:32px;">',
    '<h1>',
    escapeHtml(title),
    '</h1><p>',
    escapeHtml(message),
    '</p></body></html>',
  ].join('');
}
