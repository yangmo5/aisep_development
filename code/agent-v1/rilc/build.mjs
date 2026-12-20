// RIL-C 构建：parse -> validate -> coverage -> 确定性单文件 HTML + meta
//
// 契约来源：docs/minimal-agent-v1/DSH-RIL-C-HANDOFF.md §4
// - buildHash = sha256(canonical({specHash, astHash, dataHash, modulesHash, versions}))
// - 相同输入两次构建必须 buildHash 相同、index.html 字节一致；HTML 内不含时间戳/绝对路径/随机数
// - 本模块的 compileProject / compileFromInputs 不写任何文件；
//   只有显式调用 writeArtifacts() 才落盘（P1 server/loop 可直接 import 复用）。

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CATALOG_VERSION } from './catalog.mjs';
import { computeCoverage, parseRequirements } from './coverage.mjs';
import { normalizeSource, parseSpec } from './parser.mjs';
import { auditPrototypeCopy } from './copy-audit.mjs';
import { hasErrors, referencedModules, validate } from './validate.mjs';

export const COMPILER_VERSION = '0.1.0';
export const META_SCHEMA = 'aisep-rilc/meta/1';

const RILC_DIR = path.dirname(fileURLToPath(import.meta.url));

export const VERSIONS = Object.freeze({
  compiler: COMPILER_VERSION,
  runtime: '0.2.0',
  catalog: CATALOG_VERSION,
});

// ---------- 通用工具 ----------

export function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

// 递归按键名排序（数组保序），保证 canonical JSON 稳定
export function sortValue(value) {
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

export function canonicalJson(value) {
  return JSON.stringify(sortValue(value));
}

export function stableStringify(value, space = 2) {
  return JSON.stringify(sortValue(value), null, space);
}

// ---------- 运行时资产（读取 rilc/runtime/ 源文件，供内联） ----------

let runtimeCache = null;

export function readRuntimeSources() {
  if (runtimeCache) return runtimeCache;
  const sourcePath = path.join(RILC_DIR, 'runtime', 'runtime.mjs');
  const cssPath = path.join(RILC_DIR, 'runtime', 'runtime.css');
  const source = normalizeSource(fs.readFileSync(sourcePath, 'utf8'));
  const css = normalizeSource(fs.readFileSync(cssPath, 'utf8'));
  const versionMatch = source.match(/VERSION\s*=\s*'([^']+)'/);
  runtimeCache = {
    source,
    css,
    version: versionMatch ? versionMatch[1] : '0.0.0',
    sourcePath,
    cssPath,
  };
  return runtimeCache;
}

// ---------- 项目读取（只读） ----------

function readDataFile(dataPath) {
  const fallback = { datasets: {}, metrics: {} };
  if (!fs.existsSync(dataPath)) {
    return { data: fallback, dataText: null, dataError: null };
  }
  try {
    const raw = normalizeSource(fs.readFileSync(dataPath, 'utf8'));
    if (!raw.trim()) return { data: fallback, dataText: raw, dataError: null };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { data: fallback, dataText: raw, dataError: 'data.json 顶层必须是对象' };
    }
    return { data: parsed, dataText: raw, dataError: null };
  } catch (err) {
    return { data: fallback, dataText: null, dataError: err.message };
  }
}

function readModuleFiles(modulesDir) {
  let entries;
  try {
    entries = fs.readdirSync(modulesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const id = entry.name.slice(0, -3);
    const filePath = path.join(modulesDir, entry.name);
    const record = {
      id,
      name: entry.name,
      path: filePath,
      source: '',
      byteLength: 0,
      decodeError: null,
      readError: null,
    };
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
    files.push(record);
  }
  return files;
}

function readAssets(assetsDir) {
  const assets = [];
  let entries;
  try {
    entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  } catch {
    return assets;
  }
  const mimeByExt = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    const dot = name.lastIndexOf('.');
    if (dot <= 0) continue;
    const id = name.slice(0, dot);
    const ext = name.slice(dot + 1).toLowerCase();
    const mime = mimeByExt[ext];
    if (!mime || !/^[a-z][a-z0-9_-]{0,40}$/.test(id)) continue;
    const buffer = fs.readFileSync(path.join(assetsDir, name));
    if (buffer.length > 8 * 1024 * 1024) continue;
    assets.push({ name: id, mime, dataUrl: `data:${mime};base64,${buffer.toString('base64')}`, byteLength: buffer.length });
  }
  return assets;
}

/**
 * 只读读取一个项目目录（spec.ril / data.json / requirements.md / modules/*.js）。
 * @param {string} projectDir
 */
export function readProject(projectDir) {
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

  const dataResult = readDataFile(dataPath);

  let requirementsText = '';
  let requirementsError = null;
  try {
    requirementsText = normalizeSource(fs.readFileSync(requirementsPath, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') requirementsError = err.message;
  }

  return {
    projectDir: dir,
    specPath,
    specText,
    specError,
    dataPath,
    data: dataResult.data,
    dataText: dataResult.dataText,
    dataError: dataResult.dataError,
    requirementsPath,
    requirementsText,
    requirementsError,
    modulesDir,
    modules: readModuleFiles(modulesDir),
    assetsDir,
    assets: readAssets(assetsDir),
  };
}

// ---------- HTML 装配 ----------

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// JSON 内联到 <script> 时转义 "<"，避免 </script> 提前闭合
function escapeJsonForScript(json) {
  return json.replace(/</g, '\\u003c');
}

// 模块源码内联到 classic <script>：转义 </script（只在字符串/注释/正则中出现，语义不变）
function escapeScriptBody(source) {
  return String(source).replace(/<\/script/gi, '<\\/script');
}

function cleanNode(node) {
  const out = { type: node.type, line: node.line };
  if (typeof node.id === 'string' && node.id) out.id = node.id;
  if (typeof node.label === 'string') out.label = node.label;
  const props = {};
  for (const [key, value] of Object.entries(node.props || {})) {
    if (key === 'id') continue;
    props[key] = Array.isArray(value) ? value.slice() : value;
  }
  if (Object.keys(props).length > 0) out.props = props;
  if (Array.isArray(node.refs) && node.refs.length > 0) out.refs = node.refs.slice();
  if (node.nav) out.nav = node.nav;
  out.children = (node.children || []).filter((child) => !child.ignored).map(cleanNode);
  return out;
}

function cleanTree(ast) {
  return (ast.roots || []).filter((root) => !root.ignored).map(cleanNode);
}

/**
 * 纯函数：把已验证的 AST/数据/模块装配成单文件 HTML 字符串。
 * 输出不含时间戳、随机数、绝对路径。
 */
export function renderHtml({
  specPayload,
  data,
  modules,
  assets = [],
  runtimeSource,
  runtimeCss,
  title,
  buildHash,
  runtimeVersion,
}) {
  const specJson = escapeJsonForScript(canonicalJson(specPayload));
  const dataJson = escapeJsonForScript(
    canonicalJson(data && typeof data === 'object' ? data : { datasets: {}, metrics: {} }),
  );
  const runtimeBody = escapeScriptBody(runtimeSource);
  const lines = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;">`,
    `<meta name="generator" content="aisep-rilc ${COMPILER_VERSION}">`,
    `<meta name="rilc-build-hash" content="${escapeHtml(buildHash || '')}">`,
    `<title>${escapeHtml(title || '原型')}</title>`,
    '<style>',
    runtimeCss.trim(),
    ...(assets || []).map((asset) => `:root{--aisep-asset-${asset.name}:url("${asset.dataUrl}")}`),
    '</style>',
    '</head>',
    '<body>',
    '<div id="rilc-root"></div>',
    '<noscript>需要启用 JavaScript 才能运行原型。</noscript>',
    `<script type="application/json" id="rilc-spec">${specJson}</script>`,
    `<script type="application/json" id="rilc-data">${dataJson}</script>`,
    `<script>`,
    `// RIL-C runtime v${runtimeVersion || '0.0.0'}（内联、无网络、无 eval）`,
    runtimeBody,
    '</script>',
  ];
  if (modules && modules.length > 0) {
    lines.push('<script>');
    for (const module of modules) {
      lines.push(`// module: ${module.id}`);
      lines.push(escapeScriptBody(module.source));
    }
    lines.push('</script>');
  }
  lines.push('</body>', '</html>', '');
  return lines.join('\n');
}

// ---------- 编译主流程 ----------

/**
 * 编译输入（不写文件）。
 * @param {{specText?:string, data?:object, modules?:Array, requirementsText?:string,
 *          specError?:string|null, dataError?:string|null}} inputs
 * @returns {{result:object, html:string|null, meta:object}}
 */
export function compileFromInputs(inputs = {}) {
  const specText = normalizeSource(inputs.specText || '');
  const ast = parseSpec(specText);
  const requirements = parseRequirements(inputs.requirementsText || '');
  const data = inputs.data && typeof inputs.data === 'object' ? inputs.data : { datasets: {}, metrics: {} };
  const modules = Array.isArray(inputs.modules) ? inputs.modules : [];
  const assets = Array.isArray(inputs.assets) ? inputs.assets : [];
  const runtime = readRuntimeSources();
  const versions = {
    compiler: COMPILER_VERSION,
    runtime: runtime.version,
    catalog: CATALOG_VERSION,
  };

  const copyAudit = auditPrototypeCopy(ast);
  const diagnostics = validate(ast, {
    data,
    requirements,
    modules,
    specError: inputs.specError || null,
    dataError: inputs.dataError || null,
  });
  const coverageResult = computeCoverage(ast, requirements);
  const ok = !hasErrors(diagnostics);

  const result = {
    ok,
    diagnostics,
    coverage: coverageResult.coverage,
    nodeIndex: coverageResult.nodeIndex,
    copyWarnings: copyAudit.issues,
    buildHash: null,
    artifact: null,
    versions,
  };

  if (!ok) {
    return {
      result,
      html: null,
      meta: {
        schema: META_SCHEMA,
        ok: false,
        versions,
        coverage: coverageResult.coverage,
        diagnostics,
        buildHash: null,
        generatedAt: null,
      },
    };
  }

  const usedModules = referencedModules(ast)
    .map((ref) => {
      const file = modules.find((item) => item.id === ref.id);
      return file ? { id: ref.id, source: normalizeSource(file.source || '') } : null;
    })
    .filter(Boolean);

  const cleanRoots = cleanTree(ast);
  const specPayload = {
    meta: {
      spec: ast.meta && ast.meta.spec ? String(ast.meta.spec) : '1',
      title: ast.meta && typeof ast.meta.title === 'string' ? ast.meta.title : '',
    },
    roots: cleanRoots,
  };

  const specHash = sha256(specText);
  const astHash = sha256(canonicalJson(specPayload));
  const dataHash = sha256(canonicalJson(data));
  const modulesHash = sha256(canonicalJson(usedModules));
  const assetsHash = sha256(canonicalJson(assets.map((asset) => ({ name: asset.name, mime: asset.mime, dataUrl: asset.dataUrl }))));
  const buildHash = sha256(
    canonicalJson({ specHash, astHash, dataHash, modulesHash, assetsHash, versions }),
  );

  const html = renderHtml({
    specPayload,
    data,
    modules: usedModules,
    assets,
    runtimeSource: runtime.source,
    runtimeCss: runtime.css,
    title: specPayload.meta.title,
    buildHash,
    runtimeVersion: runtime.version,
  });

  result.buildHash = buildHash;
  const meta = {
    schema: META_SCHEMA,
    ok: true,
    buildHash,
    specHash,
    astHash,
    dataHash,
    modulesHash,
    assetsHash,
    versions,
    coverage: coverageResult.coverage,
    nodes: coverageResult.coverage.nodes,
    moduleIds: usedModules.map((module) => module.id),
    diagnostics,
    generatedAt: null,
  };
  return { result, html, meta };
}

/**
 * 编译项目目录（只读，不写文件）。返回 {result, html, meta, inputs}。
 * result 结构按 handoff §4.2；artifact 由 writeArtifacts() 填充。
 */
export function compileProject(projectDir) {
  const inputs = readProject(projectDir);
  const compiled = compileFromInputs(inputs);
  return { ...compiled, inputs };
}

// ---------- 产物写入（唯一会写文件的入口） ----------

function displayPath(absolutePath) {
  const relative = path.relative(process.cwd(), absolutePath);
  const text = relative === '' ? '.' : relative;
  return text.split(path.sep).join('/');
}

/**
 * 显式写产物。ok 时写 index.html + meta.json；编译失败时只写 diagnostics.json + meta.json（不产出 HTML）。
 * @param {string} outDir 输出目录
 * @param {{result:object, html:string|null, meta:object}} compiled compileFromInputs/compileProject 返回值
 * @param {{generatedAt?:string|null}} [options] generatedAt 只写入 meta，不进入 HTML；测试可传固定值
 * @returns {{artifact:object|null, written:string[]}}
 */
export function writeArtifacts(outDir, compiled, options = {}) {
  if (!compiled || !compiled.result) {
    throw new TypeError('writeArtifacts 需要 compileFromInputs/compileProject 的返回值');
  }
  const dir = path.resolve(outDir);
  fs.mkdirSync(dir, { recursive: true });
  const generatedAt =
    options.generatedAt === undefined ? new Date().toISOString() : options.generatedAt;
  const metaOut = { ...compiled.meta, generatedAt };
  const metaPath = path.join(dir, 'meta.json');
  const written = [];

  let artifact = null;
  if (compiled.html) {
    const htmlPath = path.join(dir, 'index.html');
    fs.writeFileSync(htmlPath, compiled.html, 'utf8');
    fs.writeFileSync(metaPath, `${stableStringify(metaOut)}\n`, 'utf8');
    written.push(displayPath(htmlPath), displayPath(metaPath));
    // 成功产物不应残留上一次失败的调试诊断
    const staleDiagnostics = path.join(dir, 'diagnostics.json');
    if (fs.existsSync(staleDiagnostics)) fs.rmSync(staleDiagnostics);
    artifact = {
      htmlPath: displayPath(htmlPath),
      size: Buffer.byteLength(compiled.html, 'utf8'),
      metaPath: displayPath(metaPath),
    };
  } else {
    const diagnosticsPath = path.join(dir, 'diagnostics.json');
    fs.writeFileSync(
      diagnosticsPath,
      `${stableStringify({
        ok: false,
        versions: compiled.result.versions,
        diagnostics: compiled.result.diagnostics,
      })}\n`,
      'utf8',
    );
    fs.writeFileSync(metaPath, `${stableStringify(metaOut)}\n`, 'utf8');
    written.push(displayPath(diagnosticsPath), displayPath(metaPath));
  }
  return { artifact, written };
}
