import {createHash} from 'node:crypto';
import {canonicalHash} from '../../../identity-core.mjs';
import {isSafeSpaceId} from '../../schema.mjs';
import {createTemplateRagIndex} from '../../hci/rag.mjs';
import {createProjectKnowledgeStore, verifyProjectKnowledgeSnapshot} from '../../../../knowledge/project-knowledge.mjs';
import {practiceApplicability, resolvePractice} from '../../../../knowledge/practices.mjs';
import {validateKnowledgeRecords} from '../session/contracts.mjs';
import {jsonClone} from './contracts.mjs';

const sha = value => createHash('sha256').update(value, 'utf8').digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const text = (value, max = 4000) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const fail = (code, message) => {throw Object.assign(new Error(message), {code});};
const sourceInvalid = message => fail('KNOWLEDGE_SOURCE_INVALID', message);
const same = (left, right) => left.version === right.version && left.sha256 === right.sha256 && left.text === right.text;
const identity = record => ({version: record.version, sha256: record.sha256});
const makeRecord = (id, version, body) => ({id, version, text: body, sha256: sha(body)});
const stableId = (kind, id) => 'knowledge.' + kind + '.' + sha(id);
const MAX_CANDIDATES = 512;
export const KNOWLEDGE_QUESTION_LIMITS = Object.freeze({count: 16, chars: 4000, totalChars: 16000});

/** Only server-owned frozen or newly supplied entries belong here; metadata never grants adoption. */
export function prepareWorkflowKnowledgeInput(input = {}) {
  const value = jsonClone(input, 'KNOWLEDGE_INPUT_INVALID', 320000);
  if (!plain(value) || Object.keys(value).some(key => !['pinnedEntries', 'suppliedEntries'].includes(key))) {
    fail('KNOWLEDGE_INPUT_INVALID', 'Provide exact frozen and newly supplied Knowledge entry arrays.');
  }
  const recordProvenance = [];
  function adapt(entries, basis) {
    if (!Array.isArray(entries) || entries.length > 32) fail('KNOWLEDGE_INPUT_INVALID', 'Each Knowledge entry set must contain at most 32 entries.');
    const records = entries.map(entry => {
      if (!plain(entry) || !isSafeSpaceId(entry.id) || !text(entry.text, 20000)
        || entry.version !== undefined && !text(entry.version, 128)
        || entry.hash !== undefined && !hash(entry.hash)) sourceInvalid('Knowledge entries require exact IDs, bounded bodies and valid source identities.');
      const record = {id: entry.id, version: entry.version ?? 'provided/1', text: entry.text,
        sha256: entry.sha256 === undefined ? sha(entry.text) : entry.sha256};
      const metadata = Object.fromEntries(['title', 'applicability', 'templatePins', 'provenance']
        .filter(key => Object.hasOwn(entry, key)).map(key => [key, entry[key]]));
      recordProvenance.push({recordId: record.id, version: record.version, excerptHash: record.sha256, basis,
        ...(entry.hash === undefined ? {} : {sourceEntryHash: entry.hash}), ...metadata});
      return record;
    });
    return validateKnowledgeRecords(records);
  }
  const pinnedRecords = adapt(value.pinnedEntries ?? [], 'pinned');
  const suppliedRecords = adapt(value.suppliedEntries ?? [], 'supplied');
  // Use the retrieval validator here as well, so malformed sidecars fail before a model assignment.
  const {metadata} = requestOptions({questions: [], pinnedRecords, suppliedRecords, recordProvenance});
  return {pinnedRecords, suppliedRecords, recordProvenance: metadata};
}

function requestOptions(input) {
  if (!plain(input) || Object.keys(input).some(key => !['questions', 'projectKnowledgeIds', 'pinnedRecords', 'suppliedRecords', 'recordProvenance', 'limits'].includes(key))) {
    fail('KNOWLEDGE_INPUT_INVALID', 'Provide a closed Knowledge retrieval request.');
  }
  const {questions, projectKnowledgeIds = [], pinnedRecords = [], suppliedRecords = [], recordProvenance = [], limits = {}} = input;
  const questionLimits = KNOWLEDGE_QUESTION_LIMITS;
  if (!Array.isArray(questions) || questions.length > questionLimits.count
    || questions.some(question => !text(question, questionLimits.chars))
    || questions.reduce((sum, question) => sum + question.length, 0) > questionLimits.totalChars) {
    fail('KNOWLEDGE_INPUT_INVALID', 'Provide at most sixteen exact questions, each within 4000 characters and 16000 characters in total.');
  }
  if (!Array.isArray(projectKnowledgeIds) || projectKnowledgeIds.length > 8
    || projectKnowledgeIds.some(id => !text(id, 200) || !isSafeSpaceId(id))) {
    fail('KNOWLEDGE_INPUT_INVALID', 'Project Knowledge requires at most eight explicit safe project IDs.');
  }
  const projectIds = projectKnowledgeIds.map(id => id.replace(/^project-background:/, ''));
  if (new Set(projectIds).size !== projectIds.length) fail('KNOWLEDGE_INPUT_INVALID', 'Project Knowledge IDs must be unique.');
  if (!plain(limits) || Object.keys(limits).some(key => !['maxRecords', 'maxChars'].includes(key))) {
    fail('KNOWLEDGE_LIMITS_INVALID', 'Only explicit record and serialized-record character budgets are supported.');
  }
  const config = {maxRecords: 8, maxChars: 16000, ...limits};
  if (!Number.isSafeInteger(config.maxRecords) || config.maxRecords < 1 || config.maxRecords > 32
    || !Number.isSafeInteger(config.maxChars) || config.maxChars < 2 || config.maxChars > 160000) {
    fail('KNOWLEDGE_LIMITS_INVALID', 'Knowledge budgets must fit the existing session limits of 32 records and 160000 characters.');
  }
  const pinned = validateKnowledgeRecords(pinnedRecords), supplied = validateKnowledgeRecords(suppliedRecords);
  const metadata = jsonClone(recordProvenance, 'KNOWLEDGE_SOURCE_INVALID', 160000), seen = new Set();
  if (!Array.isArray(metadata) || metadata.length > 64) sourceInvalid('Knowledge provenance requires at most 64 exact record bindings.');
  for (const item of metadata) {
    if (!plain(item) || Object.keys(item).some(key => !['recordId', 'version', 'excerptHash', 'basis', 'sourceEntryHash', 'title', 'applicability', 'templatePins', 'provenance'].includes(key))
      || !['pinned', 'supplied'].includes(item.basis) || !isSafeSpaceId(item.recordId) || !text(item.version, 128) || !hash(item.excerptHash)
      || item.sourceEntryHash !== undefined && !hash(item.sourceEntryHash)
      || item.title !== undefined && !text(item.title)
      || item.applicability !== undefined && !plain(item.applicability)
      || item.templatePins !== undefined && !Array.isArray(item.templatePins)
      || item.provenance !== undefined && !plain(item.provenance)) sourceInvalid('Knowledge provenance requires exact typed record and source metadata.');
    const record = (item.basis === 'pinned' ? pinned : supplied).find(record => record.id === item.recordId
      && record.version === item.version && record.sha256 === item.excerptHash);
    const key = item.basis + ':' + item.recordId;
    if (!record || seen.has(key)) sourceInvalid('Knowledge provenance must bind one existing exact record per input set.');
    seen.add(key);
  }
  // The reserved namespace is limited to published editions, even for direct
  // retrieval. Resolve the original edition before exposing applicability.
  for (const [basis, records] of [['pinned', pinned], ['supplied', supplied]]) {
    for (const record of records) {
      if (!record.id.startsWith('knowledge.practice.')) continue;
      const index = metadata.findIndex(m => m.basis === basis && m.recordId === record.id);
      const item = metadata[index];
      const practice = resolvePractice({...record, hash: item?.sourceEntryHash});
      if (!practice) sourceInvalid('Practice guidance must match the exact published edition and source identity.');
      const bound = {recordId: record.id, version: record.version, excerptHash: record.sha256, basis,
        sourceEntryHash: practice.hash, applicability: practiceApplicability(practice, item?.applicability),
        ...(item?.title ? {title: item.title} : {})};
      if (index < 0) metadata.push(bound);
      else metadata[index] = bound;
    }
  }
  return {queries: [...new Set(questions)], projectIds, pinned, supplied, metadata, config};
}

function engineeringCandidate(hit, question) {
  if (!plain(hit) || !text(hit.templateId, 200) || !text(hit.clauseId, 1000) || !text(hit.text, 1_000_000)
    || !text(hit.templateVersion, 128) || !text(hit.sourcePath, 1000) || !hash(hit.sourceHash)
    || !hash(hit.excerptHash) || sha(hit.text) !== hit.excerptHash
    || !['registered-source', 'published-working-copy'].includes(hit.sourceState)
    || !Number.isFinite(hit.score) || hit.score <= 0) sourceInvalid('Engineering search must return exact, hash-checked clause evidence and a positive score.');
  const record = makeRecord(stableId('template', hit.templateId + ':' + (hit.legacyClauseId ?? hit.clauseId)), hit.templateVersion, hit.text);
  // Preserve the best clause of each requested topic when records are sorted again.
  // Pinned, supplied and project references keep their original precedence.
  return {record, priority: hit.topicLeader ? 3 : 4, score: hit.score, order: hit.templateId + ':' + hit.clauseId,
    provenance: {recordId: record.id, kind: 'engineering-template', templateId: hit.templateId,
      templateTitle: hit.templateTitle ?? hit.templateId, clauseId: hit.clauseId, title: hit.title ?? hit.clauseId,
      sourcePath: hit.sourcePath, sourceHash: hit.sourceHash, excerptHash: hit.excerptHash,
      registeredHash: hit.registeredHash ?? null, sourceState: hit.sourceState, version: hit.templateVersion,
      score: hit.score, matchedQuestions: [question], status: 'retrieved', adopted: false}};
}

function verifyExcerpt(excerpt, detail, snapshotPin) {
  const provenance = excerpt?.provenance;
  if (!plain(excerpt) || !text(excerpt.id, 1000) || typeof excerpt.text !== 'string' || !plain(provenance)
    || canonicalHash(provenance.snapshot) !== canonicalHash(snapshotPin)
    || !Number.isInteger(provenance.start) || !Number.isInteger(provenance.end)
    || provenance.start < 0 || provenance.end < provenance.start) sourceInvalid('Project excerpts require an exact snapshot and source span.');
  let sourceText;
  if (excerpt.kind === 'document') {
    const document = detail.snapshot.documents.find(item => item.path === provenance.path && item.sourceHash === provenance.sourceHash);
    sourceText = document?.text;
  } else if (excerpt.kind === 'standard-clause') {
    const source = detail.snapshot.sources.find(item => item.path === provenance.path && item.fileSha256 === provenance.fileSha256
      && item.ledgerPath === provenance.ledgerPath && item.ledgerHash === provenance.ledgerHash);
    const ledger = detail.sourceLedgers?.find(item => item.path === source?.ledgerPath && item.hash === source?.ledgerHash);
    if (!source || !ledger || canonicalHash(ledger.content) !== source.ledgerHash) sourceInvalid('Project standard ledger identity differs.');
    const page = ledger.content.sources?.find(item => item.id === provenance.sourceId && item.pdfPage === provenance.pdfPage);
    if (typeof page?.text !== 'string' || sha(page.text) !== provenance.textSha256) sourceInvalid('Project standard page identity differs.');
    const clauses = page.clauses?.length ? page.clauses : [{id: page.id, start: 0, end: page.text.length, text: page.text}];
    const clause = clauses.find(item => item.id === provenance.clauseId);
    if (!clause || clause.start > provenance.start || clause.end < provenance.end
      || page.text.slice(clause.start, clause.end) !== clause.text) sourceInvalid('Project standard clause span differs.');
    sourceText = page.text;
  } else sourceInvalid('Project excerpts must identify a document or standard clause.');
  if (typeof sourceText !== 'string' || provenance.end > sourceText.length
    || sourceText.slice(provenance.start, provenance.end) !== excerpt.text) sourceInvalid('Project excerpt text differs from its pinned source span.');
}

function projectCandidates(store, id, queries) {
  const detail = store.sourceDetail('project-background:' + id);
  if (!detail?.snapshot) sourceInvalid('The explicitly selected project Knowledge source is unavailable.');
  verifyProjectKnowledgeSnapshot(detail.snapshot);
  const snapshot = {id: detail.snapshot.id, version: detail.snapshot.version, hash: detail.snapshot.hash};
  if (snapshot.id !== id || !text(snapshot.version, 128) || !Array.isArray(detail.excerpts)
    || canonicalHash(detail.provenance?.snapshot) !== canonicalHash(snapshot)) sourceInvalid('Project source identity differs from the requested project.');
  const terms = [...new Set(queries.flatMap(question => question.toLowerCase().match(/[a-z0-9][a-z0-9._-]*|[\u4e00-\u9fff]/gu) ?? []))];
  return detail.excerpts.map(excerpt => {
    verifyExcerpt(excerpt, detail, snapshot);
    const record = makeRecord(stableId('project', excerpt.id), snapshot.version, excerpt.text);
    const body = excerpt.text.toLowerCase(), score = terms.reduce((sum, term) => sum + Number(body.includes(term)), 0);
    return {record, priority: 2, score, order: excerpt.id,
      provenance: {...structuredClone(excerpt.provenance), recordId: record.id, kind: excerpt.kind, excerptId: excerpt.id,
        excerptHash: record.sha256, title: excerpt.title ?? excerpt.id, role: excerpt.role ?? null,
        sourceStatus: excerpt.status ?? detail.status ?? 'provided-reference', status: 'provided', adopted: false}};
  });
}

/** Read-only retrieval. Applicability, actual model consumption and adoption remain separate operations. */
export function createKnowledgeRetriever({dataRoot = null, templateIndex = null, projectKnowledgeStore = null} = {}) {
  if (dataRoot !== null && !text(dataRoot, 4000) || templateIndex !== null && typeof templateIndex?.search !== 'function'
    || projectKnowledgeStore !== null && typeof projectKnowledgeStore?.sourceDetail !== 'function') {
    fail('KNOWLEDGE_CONFIG_INVALID', 'Configure a template search index and an exact project source resolver.');
  }
  function retrieve(input) {
    const {queries, projectIds, pinned, supplied, metadata, config} = requestOptions(input);
    const sourceMetadata = (record, basis) => {
      const item = metadata.find(item => item.basis === basis && item.recordId === record.id);
      return item ? Object.fromEntries(Object.entries(item).filter(([key]) => !['recordId', 'version', 'excerptHash', 'basis'].includes(key))) : {};
    };
    // Count the complete serialized record array, including identifiers and hashes, rather than truncating source text.
    if (pinned.length > config.maxRecords || JSON.stringify(pinned).length > config.maxChars) {
      fail('KNOWLEDGE_PIN_BUDGET_EXCEEDED', 'Existing project pins cannot be dropped or truncated to fit this retrieval budget.');
    }
    const records = structuredClone(pinned), provenance = pinned.map(record => ({...sourceMetadata(record, 'pinned'), recordId: record.id, kind: 'pinned-record',
      version: record.version, excerptHash: record.sha256, status: 'pinned', adopted: false}));
    const candidates = new Map(), omitted = [], conflicts = [];
    function offer(candidate) {
      const previous = candidates.get(candidate.record.id);
      if (previous) {
        if (!same(previous.record, candidate.record)) {
          conflicts.push({recordId: candidate.record.id, reason: 'candidate-version-conflict',
            pinned: identity(previous.record), candidate: identity(candidate.record)});
        } else if (candidate.provenance.status === 'retrieved' && previous.provenance.status === 'retrieved') {
          previous.priority = Math.min(previous.priority, candidate.priority);
          previous.score += candidate.score;
          previous.provenance.score = previous.score;
          previous.provenance.matchedQuestions.push(...candidate.provenance.matchedQuestions);
        }
        return;
      }
      if (candidates.size >= MAX_CANDIDATES) fail('KNOWLEDGE_CANDIDATE_BUDGET_EXCEEDED', 'The explicit sources exceed the bounded retrieval candidate allowance.');
      candidates.set(candidate.record.id, candidate);
    }
    supplied.forEach((record, index) => offer({record, priority: 1, score: 0, order: String(index).padStart(3, '0'),
      provenance: {...sourceMetadata(record, 'supplied'), recordId: record.id, kind: 'supplied-record', version: record.version, excerptHash: record.sha256, status: 'provided', adopted: false}}));
    if (projectIds.length) {
      const store = projectKnowledgeStore ?? createProjectKnowledgeStore();
      for (const id of [...projectIds].sort(compare)) for (const candidate of projectCandidates(store, id, queries)) {
        if (!queries.length || candidate.score > 0) offer(candidate);
      }
    }
    if (queries.length) {
      // Rebuild the default index per retrieval so later publications are visible as candidates, never replacements for pins.
      const index = templateIndex ?? createTemplateRagIndex({dataRoot: dataRoot ?? undefined});
      const limit = Math.min(64, Math.max(16, config.maxRecords * 4));
      for (const question of queries) {
        const hits = index.search(question, {limit, hybrid: true});
        if (!Array.isArray(hits) || hits.length > limit) sourceInvalid('Template search exceeded its explicit candidate limit.');
        for (const hit of hits) {
          const candidate = engineeringCandidate(hit, question);
          if (hit.templateId === 'mobile_app') continue; // Catalog-only reference for the desktop delivery scope.
          const bundled = metadata.some(m => (m.applicability?.knowledgeSelection?.snapshot?.hash===hit.sourceHash && m.excerptHash===hit.excerptHash)
            || m.applicability?.templatePins?.some?.(p => p.sourceHash === hit.sourceHash && p.excerptHash === hit.excerptHash));
          if (!bundled) offer(candidate);
        }
      }
    }
    const byId = new Map(records.map(record => [record.id, record]));
    const ordered = [...candidates.values()].sort((left, right) => left.priority - right.priority || right.score - left.score || compare(left.order, right.order));
    for (const candidate of ordered) {
      const record = candidate.record, existing = byId.get(record.id);
      if (existing) {
        if (!same(existing, record)) conflicts.push({recordId: record.id, reason: 'pinned-version-conflict',
          pinned: identity(existing), candidate: identity(record)});
        // A matching current candidate does not replace the original pin's source metadata either.
        continue;
      }
      let reason;
      if (!record.text.trim()) reason = 'empty-excerpt';
      else if (record.text.length > 20000 || JSON.stringify([...records, record]).length > config.maxChars) reason = 'complete-excerpt-exceeds-budget';
      else if (records.length >= config.maxRecords) reason = 'record-count-exceeds-budget';
      if (reason) {omitted.push({recordId: record.id, version: record.version, sha256: record.sha256, reason}); continue;}
      records.push(structuredClone(record)); provenance.push(structuredClone(candidate.provenance)); byId.set(record.id, record);
    }
    validateKnowledgeRecords(records);
    return {records, provenance, queries, omitted, conflicts};
  }
  return {retrieve};
}
