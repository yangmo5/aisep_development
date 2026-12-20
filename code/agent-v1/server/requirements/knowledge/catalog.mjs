import {operationClauses} from '../../knowledge/operation-topics.mjs';
import {includesSearchTerm} from '../../knowledge/search-terms.mjs';
import {templateAliases} from './template-aliases.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createTemplateStore, templateByteHash, templateObjectHash} from '../../dsl/template-store.mjs';
import {writeJsonAtomic} from '../../store.mjs';
import {readPublishedTemplateOverlay} from '../../template-maintenance.mjs';

const MODULES = Object.freeze({
  'payment-readback': {
    title: '付款凭证', initial: 'status-only', proposed: 'finance', next: '1.1.0',
    values: ['finance', 'employee-finance'],
    sources: ['expense_reimbursement:required-inputs-expected-fields', 'enterprise_workflow_app:required-inputs-expected-fields', 'runnable_acceptance:R3'],
  },
  'approval-routing': {
    title: '审批边界', initial: 'manager', proposed: 'finance', next: '2.0.0',
    values: ['manager', 'finance'],
    sources: ['expense_reimbursement:ambiguities-gap-checks', 'enterprise_workflow_app:ambiguities-gap-checks', 'runnable_acceptance:R5'],
  },
});

export function rejectKnowledge(status, code, message) {
  throw Object.assign(new Error(message), {status, code});
}

export function readKnowledgeRecord(file, schema) {
  let record;
  try { record = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (record?.schema !== schema) throw new Error(`Unrecognized knowledge record schema: ${schema}`);
  return record;
}

export function expectRevision(expected, actual) {
  if (expected !== actual) rejectKnowledge(409, 'KNOWLEDGE_STALE', '版本已更新，请查看当前内容后重试。');
}

const clauseKey = title => /^R\d+\b/.exec(title)?.[0] ?? title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const isClarification = key => ['required-inputs-expected-fields', 'ambiguities-gap-checks', 'applies-when'].includes(key);

export function parseClauses(sourceId, raw) {
  const lines = raw.split(/\r?\n/);
  const anchors = [];
  const ids = new Map();
  let inFence = false;
  for (const [index, line] of lines.entries()) {
    if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const heading = /^#{2,6}\s+(.+)$/.exec(line);
    if (!heading) continue;
    const title = heading[1].trim();
    const key = clauseKey(title) || 'section';
    const ordinal = (ids.get(key) ?? 0) + 1;
    ids.set(key, ordinal);
    const id = `${sourceId}:${key}${ordinal > 1 ? `-${ordinal}` : ''}`;
    anchors.push({id, title, startLine: index + 1, use: isClarification(key) ? 'clarification' : 'reference'});
  }
  if (!anchors.length) anchors.push({id: `${sourceId}:document`, title: '原文', startLine: 1, use: 'reference'});
  return anchors.map((clause, index) => {
    const endLine = anchors[index + 1] ? anchors[index + 1].startLine - 1 : lines.length;
    const text = lines.slice(clause.startLine - 1, endLine).join('\n').trimEnd();
    return {...clause, endLine, text, hash: templateByteHash(text)};
  });
}

function makePin(release) {
  return {id: release.id, version: release.version, hash: release.hash};
}

function releaseRecord(contents) {
  return {...contents, hash: templateObjectHash(contents)};
}

function nextVersion(version) {
  const [major, minor] = version.split('.').map(Number);
  return `${major}.${minor + 1}.0`;
}

function draftFor(module, release = null) {
  return {version: release ? nextVersion(release.version) : module.next, value: release?.value ?? module.proposed, checks: null, checkedHash: null};
}

export function createKnowledgeCatalog({dataRoot, runChecks, templateStore = createTemplateStore()}) {
  const file = path.join(dataRoot, 'knowledge', 'catalog.json');
  const schema = 'aisep-engineering-knowledge/1';
  const cachedSources = new Map();

  function readSource(asset, {registered = false} = {}) {
    const basename = `${asset.id}_template.md`;
    if (asset.path !== basename) throw new Error(`Unexpected template registry path: ${asset.id}`);
    const sourcePath = path.join(templateStore.root, asset.path);
    const stat = fs.statSync(sourcePath);
    const overlay = registered ? null : readPublishedTemplateOverlay(dataRoot, asset.id);
    const cacheKey = stat.mtimeMs + ':' + stat.size + ':' + asset.sourceHash + ':' + (registered ? 'registered' : 'managed') + ':' + (overlay ? overlay.updatedAt + ':' + overlay.contentHash : '');
    const cached = cachedSources.get(asset.id);
    if (cached?.key === cacheKey) return cached.source;
    const bytes = overlay ? Buffer.from(overlay.content, 'utf8') : fs.readFileSync(sourcePath);
    const sourceHash = templateByteHash(bytes);
    const raw = bytes.toString('utf8');
    const category = /^- Category: (.+)$/m.exec(raw)?.[1]?.trim() ?? '';
    const source = {id: asset.id, title: overlay?.title || asset.title, category, path: `software_engineering_templates/${asset.path}`,
      sourceHash, sourceChanged: overlay ? true : sourceHash !== asset.sourceHash, managed: Boolean(overlay),
      managedVersion: overlay?.version || null, legacyConsumption: asset.consumption,
      owner: 'requirements-engineering-maintainer', clauses: parseClauses(asset.id, raw)};
    cachedSources.set(asset.id, {key: cacheKey, source});
    return source;
  }

  function collectSources(ids) {
    const assets = templateStore.readRegistry().templates;
    return ids.map(id => {
      const sourceId = id.split(':')[0];
      const asset = assets.find(entry => entry.id === sourceId);
      const source = asset && readSource(asset, {registered: true});
      const clause = source?.clauses.find(entry => entry.id === id);
      if (!clause || source.sourceChanged) rejectKnowledge(409, 'KNOWLEDGE_SOURCE_UNREVIEWED', `请核对来源条款 ${id} 与模板注册表。`);
      return {...clause, path: source.path, sourceHash: source.sourceHash};
    });
  }

  function readCatalog() {
    const saved = readKnowledgeRecord(file, schema);
    if (saved) return saved;
    const modules = Object.fromEntries(Object.entries(MODULES).map(([id, module]) => [id, {
      draft: draftFor(module), retired: [],
      releases: [releaseRecord({id, version: '1.0.0', value: module.initial, sources: collectSources(module.sources), review: null, checks: [], checkerHash: null})],
    }]));
    return {schema, revision: 0, modules};
  }

  function current(module) {
    return module.releases.findLast(release => !module.retired.includes(release.hash));
  }

  function search(query = '') {
    const record = readCatalog();
    const assets = templateStore.readRegistry().templates;
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 12);
    const related = operationClauses(query.slice(0,250));
    const sources = assets.map(asset => {
      const {clauses, ...source} = readSource(asset);
      const header = `${source.id} ${source.title} ${source.category} ${templateAliases(source.id)}`.toLowerCase();
      const matches = clauses.filter(clause => related.has(clause.id) || terms.every(term => includesSearchTerm(`${header} ${clause.text.toLowerCase()}`,term)));
      if (related.size) matches.sort((a,b) => Number(related.has(b.id)) - Number(related.has(a.id)));
      if (!matches.length) return null;
      let result = {...source, clauseCount: clauses.length};
      if (terms.length) result = {...result, matches: matches.slice(0, 3).map(({id, title}) => ({id, title}))};
      return result;
    }).filter(Boolean);
    const modules = Object.entries(record.modules).map(([id, item]) => ({
      id, title: MODULES[id].title, draft: item.draft, latest: makePin(current(item)),
      releases: item.releases.map(release => ({...makePin(release), retired: item.retired.includes(release.hash), review: release.review})),
      sourceIds: MODULES[id].sources,
    }));
    return {revision: record.revision, totalSources: assets.length, sources, modules};
  }

  function sourceDetail(id) {
    const asset = templateStore.readRegistry().templates.find(entry => entry.id === id);
    if (!asset) rejectKnowledge(404, 'KNOWLEDGE_SOURCE_NOT_FOUND', '找不到该模板来源。');
    const source = readSource(asset);
    const record = readCatalog();
    const consumed = new Set(Object.values(record.modules).flatMap(item => current(item).sources.map(clause => `${clause.id}:${clause.hash}`)));
    return {...source, clauses: source.clauses.map(clause => consumed.has(`${clause.id}:${clause.hash}`)
      ? {...clause, use: 'compiled', clarification: clause.use === 'clarification'} : clause)};
  }

  function maintain({action, moduleId, value, expectedRevision, pin} = {}) {
    const record = readCatalog();
    const definition = Object.hasOwn(MODULES, moduleId) && MODULES[moduleId];
    if (!definition) rejectKnowledge(404, 'KNOWLEDGE_MODULE_NOT_FOUND', '找不到该知识模块。');
    const module = record.modules[moduleId];
    expectRevision(expectedRevision, record.revision);
    if (action === 'edit') {
      if (!definition.values.includes(value)) rejectKnowledge(400, 'KNOWLEDGE_VALUE_INVALID', '该配置不适用于当前模块。');
      module.draft = {...(module.draft ?? draftFor(definition, module.releases.at(-1))), value, checks: null, checkedHash: null};
    } else if (action === 'check' || action === 'publish') {
      if (!module.draft) rejectKnowledge(409, 'KNOWLEDGE_DRAFT_REQUIRED', '请先编辑模块草案。');
      const draft = module.draft;
      const sources = collectSources(definition.sources);
      const {checks, checkerHash} = runChecks(moduleId, draft.value);
      const checkedHash = templateObjectHash({id: moduleId, version: draft.version, value: draft.value, sources, checks, checkerHash});
      if (action === 'publish') {
        if (draft.checkedHash !== checkedHash || !checks.every(check => check.passed)) {
          rejectKnowledge(409, 'KNOWLEDGE_CHECK_REQUIRED', '请先通过当前草案的发布检查。');
        }
        module.releases.push(releaseRecord({id: moduleId, version: draft.version, value: draft.value, sources, checks, checkerHash,
          review: {by: 'local-maintainer', at: new Date().toISOString()}}));
        module.draft = null;
      } else {
        module.draft = {...draft, checks, checkedHash};
      }
    } else if (action === 'retire') {
      const release = module.releases.find(item => item.hash === pin?.hash && item.version === pin?.version);
      if (!release || !release.review || module.retired.includes(release.hash)) {
        rejectKnowledge(409, 'KNOWLEDGE_RELEASE_UNAVAILABLE', '该发布版本无法停用。');
      }
      module.retired.push(release.hash);
    } else {
      rejectKnowledge(400, 'KNOWLEDGE_ACTION_UNKNOWN', '未知的维护操作。');
    }
    record.revision += 1;
    writeJsonAtomic(file, record);
    return search();
  }

  function seeds() {
    const record = readCatalog();
    if (record.revision === 0 && !fs.existsSync(file)) writeJsonAtomic(file, record);
    return Object.fromEntries(Object.entries(record.modules).map(([id, module]) => [id, module.releases[0]]));
  }

  function updates(pins, ignored) {
    return Object.entries(readCatalog().modules).flatMap(([id, module]) => {
      const release = module.releases.findLast(item => !module.retired.includes(item.hash) && !ignored.includes(item.hash));
      const index = module.releases.findIndex(item => item.hash === pins[id].hash);
      // A pinned or retired version may be replayed. Suggestions only advance the pinned line.
      return release && module.releases.indexOf(release) > index && release.version !== '1.0.0'
        ? [{id, title: MODULES[id].title, from: makePin(pins[id]), pin: makePin(release), value: release.value}] : [];
    });
  }

  function resolveUpdate(pin, pinned) {
    const modules = readCatalog().modules;
    const module = Object.hasOwn(modules, pin?.id) && modules[pin.id];
    const index = module ? module.releases.findIndex(release => release.hash === pin.hash && release.version === pin.version) : -1;
    const base = module ? module.releases.findIndex(release => release.hash === pinned[pin?.id]?.hash) : -1;
    if (index <= 0 || base < 0 || index <= base || module.retired.includes(pin.hash)) {
      rejectKnowledge(409, 'KNOWLEDGE_RELEASE_UNAVAILABLE', '目标知识版本已变更或停用，请重新选择。');
    }
    const release = module.releases[index];
    const {hash, ...contents} = release;
    if (hash !== templateObjectHash(contents)) rejectKnowledge(409, 'KNOWLEDGE_PIN_INVALID', '发布内容与版本指纹不一致。');
    return release;
  }

  return {search, sourceDetail, maintain, seeds, updates, resolveUpdate};
}
