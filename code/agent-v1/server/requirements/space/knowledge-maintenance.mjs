import {operationClauses} from '../../knowledge/operation-topics.mjs';
import {includesSearchTerm} from '../../knowledge/search-terms.mjs';
import {templateAliases} from '../knowledge/template-aliases.mjs';
import fs from 'node:fs';
import {currentPractices,practiceDisplay} from '../../knowledge/practices.mjs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createTemplateStore} from '../../dsl/template-store.mjs';
import {canonicalHash} from '../identity.mjs';
import {createKnowledgeCatalog} from '../knowledge/catalog.mjs';
import {readPublishedTemplateOverlay} from '../../template-maintenance.mjs';
import {createSpaceKnowledgeCatalog} from './knowledge-bridge.mjs';
import {createProjectKnowledgeStore} from '../../knowledge/project-knowledge.mjs';

const SNAPSHOT = /^revision-(\d{12})\.json$/;
const SCHEMA = 'aisep-space-knowledge-interpretation/1';
const HASH = /^[a-f0-9]{64}$/;
const text = value => typeof value === 'string' && Boolean(value.trim());
const fields = (value, required, optional = []) => value && typeof value === 'object' && !Array.isArray(value)
  && required.every(key => Object.hasOwn(value,key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const strings = value => Array.isArray(value) && value.every(text) && new Set(value).size === value.length;
const pinOf = ({id,version,hash}) => ({id,version,hash});
const summary = ({id,version,title}) => ({id,version,title});
const digest = value => canonicalHash(value);
const revision = ({sequence,drafts,published}) => digest({sequence,drafts,published});
const fail = (status,code,message) => Object.assign(new Error(message),{status,code});
const stale = () => fail(409,'STALE_BASELINE','知识目录已变化，请重新读取。');
const exists = () => fail(409,'KNOWLEDGE_VERSION_EXISTS','该解释版本已发布。');
const draftInvalid = message => fail(422,'KNOWLEDGE_DRAFT_INVALID',message);
const blocked = () => fail(422,'KNOWLEDGE_PUBLISH_BLOCKED','发布需要同一草稿和当前检查器的通过回执。');
const shapeValidated = Symbol('draft contents validated');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

function openSnapshots(directory) {
  function load() {
    let names;
    try { names = fs.readdirSync(directory); }
    catch (error) { if (error.code !== 'ENOENT') throw error; names = []; }
    const current = names.filter(name => SNAPSHOT.test(name)).sort().at(-1);
    const legacy = current ? null : readJson(path.join(directory,'catalog.json'));
    const state = current ? readJson(path.join(directory,current)) : {sequence:0,
      drafts:(legacy?.drafts ?? []).map(({draft}) => ({draft,check:null})), published:legacy?.published ?? []};
    if (!state || !Array.isArray(state.drafts) || !Array.isArray(state.published)
      || (current && state.sequence !== Number(SNAPSHOT.exec(current)[1]))) {
      throw fail(500,'KNOWLEDGE_STORAGE_INVALID','无法读取当前知识目录快照。');
    }
    return state;
  }
  function commit(state, update) {
    const result = {...state,...update,sequence:state.sequence + 1};
    const snapshot = path.join(directory,`revision-${String(result.sequence).padStart(12,'0')}.json`);
    const pending = path.join(directory,`.pending-${randomUUID()}.json`);
    fs.mkdirSync(directory,{recursive:true});
    const fd = fs.openSync(pending,'wx');
    try {
      try {
        fs.writeFileSync(fd,`${JSON.stringify(result)}\n`);
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      // Publish the complete file at a name that can only be claimed once.
      try { fs.linkSync(pending,snapshot); }
      catch (error) { if (error.code === 'EEXIST') throw stale(); throw error; }
    } finally { fs.rmSync(pending,{force:true}); }
    return revision(result);
  }
  return {load,commit};
}

function validateDraft(draft,catalog) {
  const valid = fields(draft,['schema','id','version','title','status','sources','rules','checks'])
    && draft.schema === SCHEMA && draft.status === 'draft' && [draft.id,draft.version,draft.title].every(text)
    && Array.isArray(draft.sources) && draft.sources.every(source => fields(source,['id','template','clauseId','excerptHash'])
      && fields(source.template,['id','version','bundleHash']) && [source.id,source.clauseId,source.template.id,source.template.version].every(text)
      && HASH.test(source.excerptHash) && HASH.test(source.template.bundleHash))
    && Array.isArray(draft.checks) && draft.checks.every(check => fields(check,['id','expectation']) && text(check.id) && text(check.expectation))
    && Array.isArray(draft.rules) && draft.rules.every(rule => fields(rule,['id','title','explanation','sourceIds','checkIds','requires','emits'],['policy'])
      && [rule.id,rule.title,rule.explanation].every(text) && [rule.sourceIds,rule.checkIds,rule.requires,rule.emits].every(strings)
      && (rule.policy == null || (fields(rule.policy,['id','allowedValues']) && text(rule.policy.id) && strings(rule.policy.allowedValues))));
  if (!valid) throw draftInvalid('草稿字段、规则、检查声明或固定原文引用无效。');
  try { catalog.checkDraft({draft,runChecks() { throw shapeValidated; }}); }
  catch (error) { if (error !== shapeValidated) throw draftInvalid(error.message); }
}

function proposedDraft(release,releases) {
  const parts = /^([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(release?.version);
  if (!parts) return null;
  const taken = new Set(releases.filter(item => item.id === release.id).map(item => item.version));
  const prefix = `${parts[1]}.${parts[2]}.`;
  let patch = BigInt(parts[3]) + 1n;
  while (taken.has(`${prefix}${patch}`)) patch++;
  const {schema,id,title} = release;
  return {schema,id,title,status:'draft',version:`${prefix}${patch}`,
    sources:release.sources.map(({id,template,clauseId,excerptHash}) => ({id,template,clauseId,excerptHash})),
    rules:release.rules.map(({hash,...rule}) => rule), checks:release.checks.map(({hash,...check}) => check)};
}

function usedMappings(catalog,releases) {
  const bySource = new Map();
  for (const item of releases) {
    const interpretation = pinOf(item);
    const {sources,rules} = catalog.resolve(interpretation);
    const used = new Set(rules.flatMap(rule => rule.sourceIds));
    for (const source of sources.filter(source => used.has(source.id))) {
      const sourceId = source.template.id;
      const entry = {...source,interpretation,status:'interpreted'};
      if (!bySource.has(sourceId)) bySource.set(sourceId,[]);
      bySource.get(sourceId).push(entry);
    }
  }
  return bySource;
}

export function createSpaceKnowledgeMaintenance({dataRoot, directory, templateStore = createTemplateStore(), sourceCatalog,
  projectKnowledgeStore = createProjectKnowledgeStore(),
  runChecks, runnerRegistry} = {}) {
  if (!directory && !text(dataRoot)) throw new TypeError('dataRoot or directory is required');
  if ((runChecks !== undefined && typeof runChecks !== 'function') || (runnerRegistry !== undefined && !(runnerRegistry instanceof Map))
    || (runChecks && runnerRegistry)) throw new TypeError('Configure one trusted runner or runner registry');
  const snapshots = openSnapshots(path.resolve(directory ?? path.join(dataRoot,'requirements-knowledge')));
  const sources = sourceCatalog ?? createKnowledgeCatalog({dataRoot:dataRoot ?? path.dirname(directory),templateStore});
  const catalogFor = state => createSpaceKnowledgeCatalog({templateStore,sourceCatalog:sources,publishedRecords:state.published});
  const raw = asset => {
    if (asset.path !== `${asset.id}_template.md` || path.basename(asset.path) !== asset.path) throw new Error('Invalid registered source path');
    const overlay = readPublishedTemplateOverlay(dataRoot, asset.id);
    return overlay?.content ?? fs.readFileSync(path.join(templateStore.root,asset.path),'utf8');
  };

  function list(query = '') {
    const state = snapshots.load();
    const catalog = catalogFor(state);
    const {releases,existingModules} = catalog.list();
    const mappings = usedMappings(catalog,releases);
    const assets = templateStore.readRegistry().templates;
    const searchText = String(query).slice(0,250).toLowerCase().trim();
    const terms = searchText.split(/\s+/).filter(Boolean);
    const related = operationClauses(searchText);
    const relatedSources = new Set([...related].map(id => id.split(':')[0]));
    const hits = assets.flatMap(asset => {
      const sourceText = raw(asset);
      const body = `${asset.id} ${asset.title} ${templateAliases(asset.id)} ${asset.path} software_engineering_templates/${asset.path} ${sourceText}`.toLowerCase();
      const literal = terms.every(term => includesSearchTerm(body,term));
      if (!literal && !relatedSources.has(asset.id)) return [];
      const {clauses = [],...existing} = sources.sourceDetail(asset.id) ?? {};
      if (!literal && !clauses.some(clause => related.has(clause.id))) return [];
      const fixed = mappings.get(asset.id) ?? [];
      const mappedClauses = clauses.filter(clause => clause.use === 'compiled' || fixed.some(mapping => mapping.sourceHash === existing.sourceHash
        && clause.text?.trim() === mapping.text.trim())).length;
      const mappingStatus = mappedClauses > 0 && mappedClauses === clauses.length ? 'interpreted' : fixed.length || mappedClauses ? 'partial' : 'unmapped';
      return [{...asset,...existing,clauseCount:clauses.length,mappedClauses,mappingStatus}];
    });
    const background = projectKnowledgeStore.directory?.(query) ?? {sources:projectKnowledgeStore.searchSources(query),
      total:projectKnowledgeStore.searchSources().length,unavailable:[]};
    return {revision:revision(state),totalSources:assets.length + background.total - background.unavailable.length,
      practices:currentPractices.map(practiceDisplay).filter(p=>terms.every(t=>includesSearchTerm(JSON.stringify(p).toLowerCase(),t))),
      unavailable:background.unavailable, sources:[...background.sources,...hits],releases,existingModules,
      drafts:state.drafts.map(({draft}) => summary(draft))};
  }

  function sourceDetail(id) {
    let background;
    try { background = projectKnowledgeStore.sourceDetail(id); }
    catch (error) {
      if (!id?.startsWith('project-background:')) throw error;
      throw fail(422,'KNOWLEDGE_SOURCE_UNAVAILABLE','项目资料缺失或无法核验。请先修复此来源。');
    }
    if (background) return background;
    const catalog = catalogFor(snapshots.load());
    const asset = templateStore.readRegistry().templates.find(entry => entry.id === id);
    if (!asset) throw fail(404,'KNOWLEDGE_SOURCE_UNKNOWN','未找到来源资产。');
    const bridgeMappings = usedMappings(catalog,catalog.list().releases).get(id) ?? [];
    const text = raw(asset);
    const existingSource = sources.sourceDetail(id);
    return {asset,existingSource:existingSource ? {...existingSource,text} : null,text,bridgeMappings};
  }

  function interpretationDetail(id,version) {
    const state = snapshots.load();
    const catalog = catalogFor(state);
    const {releases} = catalog.list();
    const selected = releases.filter(item => item.id === id && (version == null || version === item.version)).at(-1);
    const saved = state.drafts.find(item => item.draft.id === id);
    if (!selected && (version != null || !saved)) throw fail(404,'KNOWLEDGE_INTERPRETATION_UNKNOWN','未找到对应解释版本。');
    const release = selected ? catalog.resolve(pinOf(selected)) : null;
    return {revision:revision(state),release,draft:saved?.draft ?? null,check:saved?.check ?? null,proposedDraft:proposedDraft(release,releases)};
  }

  function read(params) {
    if (params.has('source')) return sourceDetail(params.get('source'));
    if (params.has('interpretation')) return interpretationDetail(params.get('interpretation'),params.get('version'));
    return list(params.get('q') ?? '');
  }

  function runnerFor(draft) {
    if (runChecks) return runChecks;
    const entry = runnerRegistry?.get(draft.id);
    if (!entry || typeof entry.runChecks !== 'function') throw fail(422,'KNOWLEDGE_RUNNER_UNAVAILABLE','该解释缺少可信检查器。');
    for (const check of draft.checks) {
      if (!Object.hasOwn(entry.checkPins ?? {},check.id) || entry.checkPins[check.id] !== digest(check)) {
        throw fail(422,'KNOWLEDGE_CHECK_CONTRACT_UNKNOWN',`缺少独立检查契约 ${check.id}。`);
      }
    }
    return resolved => {
      const report = entry.runChecks(resolved);
      if (!report?.checker || digest(report.checker) !== digest(entry.checker)) {
        throw fail(422,'KNOWLEDGE_CHECKER_MISMATCH','检查回执的执行器身份与注册身份不同。');
      }
      return report;
    };
  }

  function action(body,{trustedUser,actorId} = {}) {
    if (trustedUser !== true) throw fail(403,'KNOWLEDGE_WRITE_FORBIDDEN','需要知识维护授权。');
    const required = new Map([['save-draft',['draft']],['check-draft',['id']],['publish',['id','version','expectedCheckHash','author']]]).get(body?.action);
    if (!required || !fields(body,['action','expectedRevision',...required]) || !text(body.expectedRevision)
      || (required.includes('id') && !text(body.id))) throw fail(400,'KNOWLEDGE_REQUEST_INVALID','知识维护请求字段无效。');
    const state = snapshots.load();
    if (body.expectedRevision !== revision(state)) throw stale();
    const catalog = catalogFor(state);
    if (body.action === 'save-draft') {
      const {draft} = body;
      validateDraft(draft,catalog);
      if (catalog.list().releases.some(item => item.id === draft.id && item.version === draft.version)) throw exists();
      const prior = state.drafts.find(entry => entry.draft.id === draft.id);
      const check = prior?.check?.draftHash === digest(draft) ? prior.check : null;
      const drafts = [...state.drafts.filter(entry => entry !== prior),{draft,check}];
      return {revision:snapshots.commit(state,{drafts}),draft,check};
    }
    const saved = state.drafts.find(item => item.draft.id === body.id);
    if (!saved) throw fail(404,'KNOWLEDGE_DRAFT_UNKNOWN','未找到维护草稿。');
    const {draft} = saved;
    validateDraft(draft,catalog);
    if (body.action === 'check-draft') {
      const trustedRunner = runnerFor(draft);
      let check;
      try { check = catalog.checkDraft({draft,runChecks:trustedRunner}); }
      catch (error) { if (error.status) throw error; throw fail(422,'KNOWLEDGE_CHECK_FAILED',error.message); }
      const drafts = state.drafts.map(entry => entry === saved ? {draft,check} : entry);
      return {revision:snapshots.commit(state,{drafts}),draft,check};
    }
    const author = actorId ?? body.author;
    if (!text(author) || !text(body.version) || !HASH.test(body.expectedCheckHash)) {
      throw fail(400,'KNOWLEDGE_REQUEST_INVALID','出版署名、版本或检查标识无效。');
    }
    if (catalog.list().releases.some(item => item.id === draft.id && item.version === draft.version)) throw exists();
    if (body.version !== draft.version || !saved.check?.passed || saved.check.hash !== body.expectedCheckHash
      || saved.check.draftHash !== digest(draft)) throw blocked();
    const trustedRunner = runnerFor(draft);
    let prepared;
    try { prepared = catalog.prepareRelease({draft,runChecks:trustedRunner,expectedCheckHash:body.expectedCheckHash,author:author.trim()}); }
    catch (error) { if (error.status) throw error; throw blocked(); }
    const published = [...state.published,prepared.record];
    const drafts = state.drafts.filter(entry => entry !== saved);
    return {revision:snapshots.commit(state,{drafts,published}),...prepared};
  }

  return {read,list,sourceDetail,interpretationDetail,action,catalog:() => catalogFor(snapshots.load()),globalRead:read,globalWrite:action};
}
