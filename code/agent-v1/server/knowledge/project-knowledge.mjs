import {includesSearchTerm} from './search-terms.mjs';
// Project background is maintained independently of reusable engineering templates.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalHash} from '../requirements/identity.mjs';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
const sha256 = value => createHash('sha256').update(value).digest('hex');
const invalid = message => {throw new Error('Project knowledge content identity: ' + message);};
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const SOURCE_PREFIX = 'project-background:';
const arrayOf = value => Array.isArray(value) ? value : [];
const excerptLimit = 2800;

function textParts(text) {
  const parts = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + excerptLimit);
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end - 1);
      if (newline > start + excerptLimit / 2) end = newline + 1;
      else if (/[\uD800-\uDBFF]/u.test(text[end - 1])) end--;
    }
    parts.push({start, end, text: text.slice(start, end)});
    start = end;
  }
  return parts;
}

function sourceFile(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) invalid('source path must be relative');
  const absolute = path.resolve(root, relative);
  const resolved = path.relative(path.resolve(root), absolute);
  if (resolved === '..' || resolved.startsWith('..' + path.sep) || path.isAbsolute(resolved)) invalid('source escapes repository');
  return absolute;
}

function knowledgeFile(root, relative) {
  const absolute = sourceFile(root, relative);
  const inside = path.relative(path.resolve(root, 'project_knowledge'), absolute);
  if (!inside || inside === '..' || inside.startsWith('..' + path.sep) || path.isAbsolute(inside)) invalid('source must belong to the project knowledge library');
  return absolute;
}

export function verifyProjectKnowledgeSnapshot(snapshot) {
  const {hash, ...content} = snapshot ?? {};
  if (content.schema !== 'aisep-project-knowledge-snapshot/1' || canonicalHash(content) !== hash) invalid('snapshot hash differs');
  const metadata = content.metadata;
  if (metadata?.schema !== 'aisep-project-knowledge/1' || metadata.kind !== 'project-background') invalid('metadata schema differs');
  if (metadata.id !== content.id || metadata.version !== content.version || canonicalHash(metadata) !== content.metadataHash) invalid('metadata identity differs');
  if (metadata.documents.length !== content.documents.length) invalid('document selection differs');
  for (const [index, document] of content.documents.entries()) {
    const {text, sourceHash, ...source} = document;
    if (canonicalHash(source) !== canonicalHash(metadata.documents[index]) || sha256(text) !== sourceHash) invalid('document identity differs');
  }
  if (metadata.standardSources.length !== content.sources.length) invalid('external source selection differs');
  for (const [index, source] of content.sources.entries()) {
    const {fileSha256, ledgerHash, ...reference} = source;
    if (canonicalHash(reference) !== canonicalHash(metadata.standardSources[index]) || !/^[a-f0-9]{64}$/.test(fileSha256)) invalid('external source identity differs');
    if (source.ledgerPath && !/^[a-f0-9]{64}$/.test(ledgerHash)) invalid('ledger identity is missing');
  }
  return {ok:true, hash, projectId:content.id, documentCount:content.documents.length};
}

export function createProjectKnowledgeStore({root = repositoryRoot} = {}) {
  function list() {
    const catalog = read(sourceFile(root, 'project_knowledge/catalog.json'));
    if (catalog.schema !== 'aisep-project-knowledge-catalog/1' || !Array.isArray(catalog.projects)) invalid('catalog schema differs');
    if (new Set(catalog.projects.map(item => item.id)).size !== catalog.projects.length) invalid('duplicate project');
    return catalog.projects;
  }
  function snapshot(id) {
    const selected = list().find(item => item.id === id);
    if (!selected) throw new Error('Project knowledge not found: ' + id);
    const metadata = read(knowledgeFile(root, selected.path));
    if (metadata.id !== id) invalid('selected project differs');
    const documents = metadata.documents.map(source => {
      const text = fs.readFileSync(knowledgeFile(root, source.path), 'utf8');
      return {...source, text, sourceHash:sha256(text)};
    });
    const sources = metadata.standardSources.map(source => ({...source,
      fileSha256:sha256(fs.readFileSync(sourceFile(root, source.path))),
      ...(source.ledgerPath ? {ledgerHash:canonicalHash(read(sourceFile(root, source.ledgerPath)))} : {})}));
    const content = {schema:'aisep-project-knowledge-snapshot/1', id:metadata.id, version:metadata.version,
      metadataPath:selected.path, metadataHash:canonicalHash(metadata), metadata, documents, sources};
    const result = {...content, hash:canonicalHash(content)};
    verifyProjectKnowledgeSnapshot(result);
    return result;
  }

  function sourceAsset(selected, frozen) {
    return {id: SOURCE_PREFIX + frozen.id, title: selected.title || frozen.id, kind: 'project-background',
      category: frozen.metadata.domain || 'Project background', path: frozen.metadataPath, version: frozen.version,
      hash: frozen.hash, sourceHash: frozen.metadataHash, status: frozen.metadata.status || 'reference',
      mappingStatus: 'reference', documentCount: frozen.documents.length, standardCount: frozen.sources.length};
  }

  // Browsing must never require every unrelated project to have a complete snapshot.
  // Reading or selecting an individual source still requires all of its original evidence.
  function directory(query = '') {
    const terms = String(query).slice(0,250).toLowerCase().trim().split(/\s+/u).filter(Boolean);
    const matches = value => terms.every(term => includesSearchTerm(value.toLowerCase(),term));
    const sources = [], unavailable = [];
    const projects = list();
    for (const selected of projects) {
      const label = {id:SOURCE_PREFIX + selected.id, title:selected.title || selected.id};
      try {
        const metadata = read(knowledgeFile(root, selected.path));
        const missing = metadata.standardSources.filter(ref => !fs.existsSync(sourceFile(root,ref.path)) ||
          (ref.ledgerPath && !fs.existsSync(sourceFile(root,ref.ledgerPath)))).map(ref => ref.id);
        if (missing.length) { unavailable.push({...label, reason:'missing-evidence', missing}); continue; }
        const frozen = snapshot(selected.id), asset = sourceAsset(selected, frozen);
        if (matches(`${JSON.stringify(asset)} ${JSON.stringify(metadata)} ${frozen.documents.map(d=>d.text).join(' ')}`)) sources.push(asset);
      } catch (error) {
        unavailable.push({...label,reason:error.code === 'ENOENT' ? 'missing-evidence' : 'invalid-evidence',missing:[]});
      }
    }
    return {sources,unavailable,total:projects.length};
  }

  function searchSources(query = '') { return directory(query).sources; }

  function sourceDetail(sourceId) {
    if (typeof sourceId !== 'string' || !sourceId.startsWith(SOURCE_PREFIX)) return null;
    const id = sourceId.slice(SOURCE_PREFIX.length), selected = list().find(entry => entry.id === id);
    if (!selected) return null;
    const frozen = snapshot(id), asset = sourceAsset(selected, frozen), excerpts = [];
    const snapshotPin = {id: frozen.id, version: frozen.version, hash: frozen.hash};
    for (const document of frozen.documents) {
      for (const [index, part] of textParts(document.text).entries()) {
        const heading = /^#{1,6}\s+(.+)$/mu.exec(part.text)?.[1] || document.id;
        excerpts.push({id: `${sourceId}:document:${document.id}:${index + 1}`, kind: 'document',
          title: `${heading}${document.text.length > excerptLimit ? ` · part ${index + 1}` : ''}`, role: document.role,
          text: part.text, provenance: {snapshot: snapshotPin, path: document.path, sourceHash: document.sourceHash,
            start: part.start, end: part.end}});
      }
    }
    const sourceLedgers = frozen.sources.filter(source => source.ledgerPath).map(source => {
      const content = read(sourceFile(root, source.ledgerPath));
      if (canonicalHash(content) !== source.ledgerHash) invalid('ledger changed during selection');
      for (const page of arrayOf(content.sources)) {
        if (arrayOf(source.pages).length && !source.pages.includes(page.pdfPage)) continue;
        if (typeof page.text !== 'string') continue;
        const textHash = sha256(page.text);
        if (page.textSha256 && page.textSha256 !== textHash) invalid('ledger page text differs');
        if (page.fileSha256 && page.fileSha256 !== source.fileSha256) invalid('ledger file identity differs');
        const clauses = arrayOf(page.clauses).length ? page.clauses : [{id: page.id, text: page.text, start: 0, end: page.text.length}];
        for (const clause of clauses) {
          if (typeof clause.text !== 'string' || !Number.isInteger(clause.start) || !Number.isInteger(clause.end)
            || clause.start < 0 || clause.end < clause.start || clause.end > page.text.length
            || page.text.slice(clause.start, clause.end) !== clause.text) invalid('ledger clause span differs');
          for (const [index, part] of textParts(clause.text).entries()) {
            excerpts.push({id: `${sourceId}:standard:${source.id}:${clause.id}:${index + 1}`, kind: 'standard-clause',
              title: `${clause.title || page.title || content.standard?.title || page.id || source.id} · page ${page.pdfPage ?? '?'}${clause.text.length > excerptLimit ? ` · part ${index + 1}` : ''}`,
              sourceId: page.id, clauseId: clause.id, role: source.role, status: clause.status || 'reference', text: part.text,
              provenance: {snapshot: snapshotPin, path: source.path, fileSha256: source.fileSha256,
                ledgerPath: source.ledgerPath, ledgerHash: source.ledgerHash, sourceId: page.id, clauseId: clause.id,
                textSha256: textHash, pdfPage: page.pdfPage, start: clause.start + part.start, end: clause.start + part.end}});
          }
        }
      }
      return {id: source.id, path: source.ledgerPath, hash: source.ledgerHash, content};
    });
    return {asset, existingSource: asset, snapshot: frozen, sourceLedgers, excerpts,
      provenance: {kind: 'project-background', snapshot: snapshotPin, metadataPath: frozen.metadataPath, metadataHash: frozen.metadataHash},
      status: 'provided-reference', adopted: false, bridgeMappings: []};
  }
  return {list, snapshot, directory, searchSources, sourceDetail};
}
