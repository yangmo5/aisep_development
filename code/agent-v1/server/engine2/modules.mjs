// server/engine2/modules.mjs：需求功能模块化 + 锁定 + 联动影响分析。
//
// 解决 S81 暴露的问题：破坏性需求变更时夹带无关修改。
// 契约：
// 1) 需求被划分为功能模块（modules），每个模块绑定 REQ、workspace 文件、数据实体、
//    以及依赖（dependsOn）——依赖用于联动影响分析；
// 2) 用户可锁定模块（locked）；锁定 = 记录模块文件内容哈希；
// 3) 变更时：任何锁定模块的文件哈希变化 → 硬检查失败 + 交付确认拒绝（module-lock-violation）；
//    若变更影响集包含锁定模块（联动），必须先 ask_user 并让用户解锁（unlock grant 记录）；
// 4) 所有解锁/越权信息落 modules.json，随交付归档。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseRequirementsMarkdown } from './requirements.mjs';

export const MODULES_SCHEMA = 'aisep-modules/1';
export const MODULE_REQUIREMENT_HASH_LEGACY = 'aisep-module-requirement-hash/1';
export const MODULE_REQUIREMENT_HASH_SEMANTIC = 'aisep-module-requirement-hash/2';
const MODULE_ID_RE = /^[a-z][a-z0-9-]{1,40}$/;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function hashFile(absPath) {
  const buffer = fs.readFileSync(absPath);
  return crypto.createHash('sha256').update(buffer).digest('hex');
}
function normalizeRelPath(value) {
  return String(value || '').trim().replace(/\\/g, '/').replace(/^\.?\//, '');
}
function listFilesRecursive(dir) {
  const files = [];
  const walk = (current) => {
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) files.push(absolute);
    }
  };
  walk(dir);
  return files;
}
function globToRegExp(pattern) {
  const escaped = normalizeRelPath(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0001')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0001/g, '.*');
  return new RegExp(`^${escaped}$`);
}
function filesForModule(module, allFiles, projectRoot) {
  const patterns = Array.isArray(module && module.files) ? module.files : [];
  if (!patterns.length) return [];
  const regexes = patterns.map(globToRegExp);
  const matched = allFiles.filter((absolute) => {
    const rel = normalizeRelPath(path.relative(projectRoot, absolute));
    return regexes.some((regex) => regex.test(rel));
  });
  return matched.map((absolute) => normalizeRelPath(path.relative(projectRoot, absolute)));
}

function qualityBaselineFromMarkdown(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  let inBaseline = false;
  const baseline = [];
  for (const line of lines) {
    if (/^#{1,6}\s+交付质量底线\s*$/.test(line)) { inBaseline = true; continue; }
    if (inBaseline && /^#{1,6}\s+/.test(line)) break;
    const bullet = inBaseline && /^\s*[-*]\s+(.+)$/.exec(line);
    if (bullet) baseline.push(bullet[1].trim());
  }
  return baseline;
}

/** 校验并规范化模块声明；返回 { modules, issues }。 */
export function normalizeModules(input) {
  const issues = [];
  const modules = [];
  const seen = new Set();
  const rawModules = input && Array.isArray(input.modules) ? input.modules : Array.isArray(input) ? input : [];
  for (const raw of rawModules) {
    if (!raw || typeof raw !== 'object') { issues.push('模块必须是对象'); continue; }
    const id = String(raw.id || '').trim().toLowerCase();
    if (!MODULE_ID_RE.test(id)) { issues.push(`模块 id 非法：${raw.id || '(空)'}`); continue; }
    if (seen.has(id)) { issues.push(`模块 id 重复：${id}`); continue; }
    seen.add(id);
    const files = (Array.isArray(raw.files) ? raw.files : []).map(normalizeRelPath).filter((item) => item && !item.includes('..')).slice(0, 30);
    const reqIds = (Array.isArray(raw.reqIds) ? raw.reqIds : []).map((item) => String(item).trim().toUpperCase()).filter((item) => /^REQ-\d{1,}$/.test(item));
    const obligationIds = (Array.isArray(raw.obligationIds) ? raw.obligationIds : []).map((item) => String(item).trim()).filter(Boolean);
    const dependsOn = (Array.isArray(raw.dependsOn) ? raw.dependsOn : []).map((item) => String(item).trim().toLowerCase()).filter(Boolean).slice(0, 20);
    modules.push({
      id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 40) : id,
      description: typeof raw.description === 'string' ? raw.description.slice(0, 200) : '',
      reqIds,
      obligationIds,
      files,
      dataEntities: (Array.isArray(raw.dataEntities) ? raw.dataEntities : []).map((item) => String(item).slice(0, 40)).slice(0, 20),
      dependsOn,
    });
  }
  const ids = new Set(modules.map((item) => item.id));
  for (const module of modules) {
    module.dependsOn = module.dependsOn.filter((dep) => dep !== module.id);
    for (const dep of module.dependsOn) {
      if (!ids.has(dep)) issues.push(`模块 ${module.id} 依赖了不存在的模块：${dep}`);
    }
  }
  return { modules, issues };
}

/** 读取 modules.json（不存在返回 null）。 */
export function readModulesFile(projectDir) {
  return readJson(path.join(projectDir, 'modules.json'));
}

/** 文件归属：file -> [moduleId]；用于判断共享文件（单文件原型常见）。 */
export function fileOwnership(projectDir, projectModules) {
  const workspaceDir = path.join(projectDir, 'workspace');
  const allFiles = listFilesRecursive(workspaceDir);
  const ownership = new Map();
  for (const module of projectModules) {
    for (const file of filesForModule(module, allFiles, workspaceDir)) {
      if (!ownership.has(file)) ownership.set(file, []);
      ownership.get(file).push(module.id);
    }
  }
  return ownership;
}

/** Requirement fingerprints use explicit versioning; old locks keep their original digest. */
function inlineRequirementStatement(item) {
  // In legacy bullet/table/heading documents the REQ text is often the only
  // business rule. Structured IR renders a separate rule list, leaving its
  // heading as presentation text.
  return (item.rules || []).length ? {} : { text: item.text || '' };
}

export function requirementFingerprints(requirementsMarkdown, { hashVersion = MODULE_REQUIREMENT_HASH_SEMANTIC } = {}) {
  const map = {};
  const qualityBaseline = hashVersion === MODULE_REQUIREMENT_HASH_SEMANTIC ? qualityBaselineFromMarkdown(requirementsMarkdown) : [];
  for (const item of parseRequirementsMarkdown(requirementsMarkdown)) {
    const normalized = hashVersion === MODULE_REQUIREMENT_HASH_LEGACY
      ? `${item.id}|${item.text}|${item.acceptance}`.replace(/\s+/g, ' ').trim()
      : JSON.stringify({ hashVersion, id: item.id, ...inlineRequirementStatement(item), source: item.source || '', rules: item.rules || [], acceptance: item.acceptance || '', obligationIds: item.obligationIds || [], qualityBaseline });
    if (hashVersion !== MODULE_REQUIREMENT_HASH_LEGACY && hashVersion !== MODULE_REQUIREMENT_HASH_SEMANTIC) throw new Error(`Unsupported module requirement hash version: ${hashVersion}`);
    map[item.id] = crypto.createHash('sha256').update(normalized).digest('hex');
  }
  return map;
}

function reqIdsForModule(module, items) {
  const ids = new Set(module.reqIds || []);
  for (const item of items) {
    if ((item.obligationIds || []).some((id) => (module.obligationIds || []).includes(id))) ids.add(item.id);
  }
  return [...ids];
}

/** 计算模块锁定快照：独占文件哈希 + 模块 REQ 语义指纹。 */
export function captureModuleHashes(projectDir, projectModules, requirementsMarkdown = '') {
  const workspaceDir = path.join(projectDir, 'workspace');
  const allFiles = listFilesRecursive(workspaceDir);
  const ownership = fileOwnership(projectDir, projectModules);
  const reqs = requirementFingerprints(requirementsMarkdown);
  const parsedRequirements = parseRequirementsMarkdown(requirementsMarkdown);
  const hashes = {};
  for (const module of projectModules) {
    const files = {};
    for (const rel of filesForModule(module, allFiles, workspaceDir)) {
      const owners = ownership.get(rel) || [];
      // 只有模块独占文件参与文件级锁；共享文件由 REQ 语义锁 + 变更记录兜底
      if (owners.length !== 1 || owners[0] !== module.id) continue;
      try { files[rel] = hashFile(path.join(workspaceDir, rel)); } catch { files[rel] = null; }
    }
    const moduleReqs = {};
    for (const reqId of reqIdsForModule(module, parsedRequirements)) {
      if (reqs[reqId]) moduleReqs[reqId] = reqs[reqId];
    }
    hashes[module.id] = { hashVersion: MODULE_REQUIREMENT_HASH_SEMANTIC, files, reqs: moduleReqs };
  }
  return hashes;
}

/** 校验锁定模块：返回 { ok, violations: [{moduleId, file, before, after, reason}], changedFiles }。 */
export function verifyLockedModules(projectDir, data, requirementsMarkdown = '') {
  const normalized = normalizeModules(data && data.modules ? data.modules : []);
  const locked = new Set(Array.isArray(data && data.locked) ? data.locked : []);
  const lockHashes = (data && data.lockHashes) || {};
  const workspaceDir = path.join(projectDir, 'workspace');
  const allFiles = listFilesRecursive(workspaceDir);
  const ownership = fileOwnership(projectDir, normalized.modules);
  const fingerprints = new Map();
  const parsedRequirements = parseRequirementsMarkdown(requirementsMarkdown);
  const getReqs = (version) => {
    if (!fingerprints.has(version)) fingerprints.set(version, requirementFingerprints(requirementsMarkdown || '', { hashVersion: version }));
    return fingerprints.get(version);
  };
  const violations = [];
  const sharedFiles = [];
  for (const module of normalized.modules) {
    if (!locked.has(module.id)) continue;
    const expected = lockHashes[module.id] || {};
    if (expected.hashVersion !== MODULE_REQUIREMENT_HASH_SEMANTIC && Object.keys(expected.reqs || {}).length) {
      violations.push({ moduleId: module.id, reason: 'legacy-semantic-unverified', hashVersion: expected.hashVersion || MODULE_REQUIREMENT_HASH_LEGACY });
    }
    const reqs = getReqs(expected.hashVersion || MODULE_REQUIREMENT_HASH_LEGACY);
    const expectedFiles = expected.files && typeof expected.files === 'object' ? expected.files : {};
    const expectedReqs = expected.reqs && typeof expected.reqs === 'object' ? expected.reqs : {};
    const current = filesForModule(module, allFiles, workspaceDir);
    const currentSet = new Set(current);
    for (const [file, before] of Object.entries(expectedFiles)) {
      if (before === null) continue;
      let after = null;
      if (currentSet.has(file)) {
        try { after = hashFile(path.join(workspaceDir, file)); } catch { after = null; }
      }
      if (after !== before) {
        violations.push({ moduleId: module.id, file, before, after, reason: after === null ? 'missing' : 'changed' });
      }
    }
    for (const file of current) {
      const owners = ownership.get(file) || [];
      if (owners.length > 1) {
        if (!sharedFiles.some((item) => item.file === file && item.moduleId === module.id)) sharedFiles.push({ moduleId: module.id, file });
        continue;
      }
      if (!(file in expectedFiles)) {
        violations.push({ moduleId: module.id, file, before: null, after: null, reason: 'added' });
      }
    }
    for (const [reqId, before] of Object.entries(expectedReqs)) {
      const after = reqs[reqId] || null;
      if (after !== before) {
        violations.push({ moduleId: module.id, reqId, before, after, reason: after === null ? 'req-missing' : 'req-changed' });
      }
    }
    if (expected.hashVersion === MODULE_REQUIREMENT_HASH_SEMANTIC) {
      for (const reqId of reqIdsForModule(module, parsedRequirements)) {
        if (reqs[reqId] && !(reqId in expectedReqs)) violations.push({ moduleId: module.id, reqId, before: null, after: reqs[reqId], reason: 'req-added' });
      }
    }
  }
  return { ok: violations.length === 0, violations, changedModules: [...new Set(violations.map((item) => item.moduleId))], sharedFiles };
}

/** 联动影响分析：目标模块 + 依赖闭包；返回 { targets, closure, lockedIntersection, requiresUnlock }。 */
export function analyzeImpact(data, targetModuleIds) {
  const normalized = normalizeModules(data && data.modules ? data.modules : []);
  const byId = new Map(normalized.modules.map((module) => [module.id, module]));
  const locked = new Set(Array.isArray(data && data.locked) ? data.locked : []);
  const targets = (Array.isArray(targetModuleIds) ? targetModuleIds : []).map((item) => String(item).toLowerCase()).filter((item) => byId.has(item));
  const closure = new Set(targets);
  const reverse = new Map();
  for (const module of normalized.modules) {
    for (const dep of module.dependsOn || []) {
      if (!reverse.has(dep)) reverse.set(dep, new Set());
      reverse.get(dep).add(module.id);
    }
  }
  const queue = [...targets];
  while (queue.length) {
    const currentId = queue.shift();
    const current = byId.get(currentId);
    if (!current) continue;
    // 依赖方向：目标模块依赖的模块会被目标模块的变化间接影响（联动）
    for (const dep of current.dependsOn || []) {
      if (!closure.has(dep) && byId.has(dep)) { closure.add(dep); queue.push(dep); }
    }
    // 被依赖方向：依赖目标模块的模块会因目标变化而联动
    for (const dependent of reverse.get(currentId) || []) {
      if (!closure.has(dependent) && byId.has(dependent)) { closure.add(dependent); queue.push(dependent); }
    }
  }
  const lockedIntersection = [...closure].filter((id) => locked.has(id));
  return {
    targets,
    closure: [...closure],
    lockedIntersection,
    requiresUnlock: lockedIntersection.length > 0,
    lockReason: lockedIntersection.length ? `${lockedIntersection.join('、')} 处于锁定状态，修改需要用户确认解锁` : '',
  };
}

/** 给 agent/系统提示用的模块快照（含依赖与锁定状态）。 */
export function modulesPromptView(data) {
  const normalized = normalizeModules(data && data.modules ? data.modules : []);
  if (!normalized.modules.length) return '';
  const locked = new Set(Array.isArray(data && data.locked) ? data.locked : []);
  const lines = ['# 功能模块与锁定状态', ''];
  for (const module of normalized.modules) {
    const deps = module.dependsOn && module.dependsOn.length ? `；依赖 ${module.dependsOn.join('、')}` : '';
    lines.push(`- ${locked.has(module.id) ? '🔒' : '·'} ${module.id}（${module.name}）：REQ ${module.reqIds.join('、') || '—'}；文件 ${module.files.join('、') || '—'}${deps}`);
  }
  if (locked.size) {
    lines.push('', `锁定模块：${[...locked].join('、')}。修改锁定模块需要先 ask_user 征得用户同意，并由用户解锁；联动修改会连带影响依赖模块，必须一起确认。`);
  }
  return lines.join('\n');
}


export const EVIDENCE_SCOPE_SCHEMA = 'aisep-evidence-scope/1';
export function evidenceScopeHashVersion(scope) {
  return scope?.hashVersion || MODULE_REQUIREMENT_HASH_LEGACY;
}

function requirementItemHash(item, hashVersion = MODULE_REQUIREMENT_HASH_SEMANTIC, qualityBaseline = []) {
  const stable = hashVersion === MODULE_REQUIREMENT_HASH_LEGACY
    ? { id: item.id, text: item.text || '', acceptance: item.acceptance || '', source: item.source || '' }
    : { hashVersion, id: item.id, ...inlineRequirementStatement(item), source: item.source || '', rules: item.rules || [], acceptance: item.acceptance || '', obligationIds: item.obligationIds || [], qualityBaseline };
  if (hashVersion !== MODULE_REQUIREMENT_HASH_LEGACY && hashVersion !== MODULE_REQUIREMENT_HASH_SEMANTIC) throw new Error(`Unsupported module requirement hash version: ${hashVersion}`);
  return crypto.createHash('sha256').update(JSON.stringify(stable)).digest('hex');
}
function moduleClosure(modules, seedIds) {
  const byId = new Map(modules.map((module) => [module.id, module]));
  const closure = new Set();
  const stack = [...seedIds];
  while (stack.length) {
    const id = stack.pop();
    if (!id || closure.has(id)) continue;
    const module = byId.get(id);
    if (!module) continue;
    closure.add(id);
    for (const dep of module.dependsOn || []) stack.push(dep);
  }
  return closure;
}

/**
 * 捕获某 REQ 的验收证据范围：该 REQ 所属模块 + 依赖闭包的模块文件哈希 + 共享文件哈希 + 需求文本哈希。
 * 变更后若这些哈希不变，旧验收证据可被安全继承（不盲目信任 revision）。
 */
export function captureEvidenceScope({ projectDir, reqId, revision = '', buildHash = '', requirementsMarkdown = '', hashVersion = MODULE_REQUIREMENT_HASH_SEMANTIC, modulesData = null } = {}) {
  const data = modulesData || readModulesFile(projectDir);
  const normalized = normalizeModules(data && data.modules ? data.modules : []);
  if (!normalized.modules.length) return null;
  const item = parseRequirementsMarkdown(requirementsMarkdown).find((entry) => entry.id === reqId);
  if (!item) return null;
  const owners = normalized.modules.filter((module) => (module.reqIds || []).includes(reqId) || (item.obligationIds || []).some((id) => (module.obligationIds || []).includes(id)));
  if (!owners.length) return null;
  const closure = moduleClosure(normalized.modules, owners.map((module) => module.id));
  const workspaceDir = path.join(projectDir, 'workspace');
  const allFiles = listFilesRecursive(workspaceDir);
  const files = {};
  const shared = {};
  // 文件 -> 模块数，用于识别共享文件；共享文件变化要保守失效。
  const ownership = new Map();
  for (const module of normalized.modules) {
    for (const rel of filesForModule(module, allFiles, workspaceDir)) {
      ownership.set(rel, (ownership.get(rel) || 0) + 1);
    }
  }
  for (const module of normalized.modules) {
    if (!closure.has(module.id)) continue;
    for (const rel of filesForModule(module, allFiles, workspaceDir)) {
      const absolute = path.join(workspaceDir, rel);
      let hash = null;
      try { hash = hashFile(absolute); } catch { hash = null; }
      if (hash) files[rel] = hash;
    }
  }
  for (const [rel, count] of ownership.entries()) {
    if (count <= 1) continue;
    const absolute = path.join(workspaceDir, rel);
    try { shared[rel] = hashFile(absolute); } catch { /* 忽略不存在文件 */ }
  }
  return {
    schema: EVIDENCE_SCOPE_SCHEMA,
    hashVersion,
    reqId,
    obligationIds: item.obligationIds || [],
    reqHash: requirementItemHash(item, hashVersion, hashVersion === MODULE_REQUIREMENT_HASH_SEMANTIC ? qualityBaselineFromMarkdown(requirementsMarkdown) : []),
    revision: String(revision || ''),
    buildHash: String(buildHash || ''),
    moduleIds: [...closure].sort(),
    files,
    shared,
  };
}

/** 校验旧验收证据是否仍有效：需求文本 + 模块闭包文件 + 共享文件哈希都必须一致。 */
export function verifyEvidenceScope({ projectDir, scope, requirementsMarkdown = '' } = {}) {
  if (!scope || typeof scope !== 'object' || scope.schema !== EVIDENCE_SCOPE_SCHEMA) return false;
  // Legacy scopes did not cover rule bodies or quality baselines. Keep them readable,
  // but never promote their old pass status into a current semantic claim.
  if (evidenceScopeHashVersion(scope) !== MODULE_REQUIREMENT_HASH_SEMANTIC) return false;
  if (!scope.reqId || !scope.reqHash || !scope.files || typeof scope.files !== 'object') return false;
  const current = captureEvidenceScope({ projectDir, reqId: scope.reqId, revision: scope.revision, buildHash: scope.buildHash, requirementsMarkdown, hashVersion: scope.hashVersion || MODULE_REQUIREMENT_HASH_LEGACY });
  if (!current) return false;
  if (current.reqHash !== scope.reqHash) return false;
  if (JSON.stringify(current.moduleIds) !== JSON.stringify(scope.moduleIds || [])) return false;
  const expectedFiles = scope.files || {};
  const currentFiles = current.files || {};
  const keys = new Set([...Object.keys(expectedFiles), ...Object.keys(currentFiles)]);
  for (const key of keys) {
    if (expectedFiles[key] !== currentFiles[key]) return false;
  }
  const expectedShared = scope.shared || {};
  const currentShared = current.shared || {};
  const sharedKeys = new Set([...Object.keys(expectedShared), ...Object.keys(currentShared)]);
  for (const key of sharedKeys) {
    if (expectedShared[key] !== currentShared[key]) return false;
  }
  return true;
}

/**
 * 修复历史 acceptance 记录缺少/失效 evidenceScope 的问题（S75 可靠性缺口）：
 * 某些 REQ 在 declare_modules 覆盖不全或 captureEvidenceScope 失败时会被写成 null scope，
 * 后续 publish 新 revision 后无法被继承 → 明明验收全过却在 deliver-confirm 被 stale 拒绝。
 * 这里按当前 modules + workspace 重新捕获 scope 并回填（只修 pass 记录；不改 status/artifacts）。
 * 返回新 acceptance 对象与 repaired reqId 列表；无模块归属等无法捕获时保持原样。
 */
export function repairAcceptanceEvidenceScopes({ projectDir, acceptance, requirementsMarkdown = '', revision = '', currentRevision = '', buildHash = '' } = {}) {
  const next = acceptance && typeof acceptance === 'object' ? JSON.parse(JSON.stringify(acceptance)) : null;
  const repaired = [];
  if (!next || !next.records || typeof next.records !== 'object') return {acceptance: next, repaired};
  const targetRevision = String(currentRevision || revision || '');
  for (const [reqId, record] of Object.entries(next.records)) {
    if (!record || record.status !== 'pass') continue;
    if (record.evidenceScope && evidenceScopeHashVersion(record.evidenceScope) !== MODULE_REQUIREMENT_HASH_SEMANTIC) continue;
    let valid = false;
    try { valid = verifyEvidenceScope({projectDir, scope: record.evidenceScope, requirementsMarkdown}); } catch { valid = false; }
    if (valid) continue;
    // 收紧语义（cost-auditor 复核）：只回填"同一 revision 上验收后未再发布"的记录；
    // 旧 revision 的记录不允许用当前文件重绑定（否则会把旧验收偷偷绑到改后文件，弱化 stale gate）。
    if (!targetRevision || String(record.revision || '') !== targetRevision) continue;
    let scope = null;
    try { scope = captureEvidenceScope({projectDir, reqId, revision: targetRevision, buildHash, requirementsMarkdown}); } catch { scope = null; }
    if (!scope) continue;
    record.evidenceScope = scope;
    record.revision = targetRevision;
    record.buildHash = String(buildHash || record.buildHash || '');
    repaired.push(reqId);
  }
  return {acceptance: next, repaired};
}

/** 找出 requirements.md 中 active、但未被任何模块 reqIds 覆盖的 REQ：这是 evidenceScope 为 null 的根因。 */
export function requirementsMissingFromModules({ requirementsMarkdown = '', modules = [] } = {}) {
  const active = parseRequirementsMarkdown(requirementsMarkdown)
    .filter((item) => item && item.id && !item.outOfScope);
  const covered = new Set();
  for (const module of modules || []) {
    for (const reqId of (module && Array.isArray(module.reqIds) ? module.reqIds : [])) covered.add(String(reqId));
    for (const item of active) if ((item.obligationIds || []).some((id) => (module?.obligationIds || []).includes(id))) covered.add(item.id);
  }
  return active.map((item) => item.id).filter((id) => !covered.has(id));
}
