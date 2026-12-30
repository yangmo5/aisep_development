import { readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { parseExpressionAt } from 'acorn';
import { releaseSources } from '../../kernel/export/index.mjs';
import { renderPresentationHtml } from '../../kernel/render/index.mjs';
import { readHandoffManifest } from '../../kernel/export/handoff.mjs';
import { fileHash, inspectRelease, readReleaseChecks } from '../../kernel/export/release-record.mjs';
import { readReleaseReceipt } from './release-manager.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';
import { items, libraryError, libraryState } from './kernel-library-state.mjs';

const ruleGroups = ['roles', 'entities', 'commands', 'queries', 'invariants'];
// The Studio trial and exporter both render a native presentation at use time.
// HTML-authored projects continue to use the saved page verbatim.
const releaseSpec = snapshot => snapshot?.presentation
  ? { ...snapshot, html:renderPresentationHtml({ contract:snapshot.contract, presentation:snapshot.presentation, labels:snapshot.labels || {} }) }
  : snapshot;
const info = (snapshot, state) => snapshot && {
  number: snapshot.number, requestId: snapshot.requestId, businessRequestId: snapshot.businessRequestId,
  state: state.previews.includes(snapshot) ? 'preview' : snapshot === state.current ? 'current' : 'history',
  presentationOnly: snapshot.presentationOnly === true,
  hash: digest(snapshot.contract), pageHash: fileHash(releaseSpec(snapshot).html),
};

function releases(directory, expected) {
  const folder = join(directory, 'exports');
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() ||
    !lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const name = /^V([1-9]\d*)-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.exec(entry.name);
    if (!entry.isDirectory() || !name) return [];
    const path = join(folder, entry.name);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat?.isDirectory()) return [];
    const { manifest, integrity } = inspectRelease(path);
    const checks = integrity === 'verified' ? readReleaseChecks(path, manifest) : {};
    const handoff = readHandoffManifest(path);
    const harnessReceipt = readReleaseReceipt(path);
    const { number, hash, pageHash, uiHash, externHash, releaseHash, files } = manifest ?? {};
    return [{ id: entry.name, integrity, ...(number && { number }), hash, pageHash, uiHash, externHash, releaseHash, checks,
      ...(handoff && { handoff }),
      ...(harnessReceipt && { harnessReceipt }),
      fileCount: files?.length, bytes: files?.reduce((sum, f) => sum + f.bytes, 0),
      exportedAt: stat.birthtime.toISOString(),
      matches: ['verified', 'legacy'].includes(integrity) && expected?.releaseHash === releaseHash }];
  }).sort((a, b) => b.exportedAt.localeCompare(a.exportedAt) || a.id.localeCompare(b.id));
}

function contractLocations(text) {
  const root = parseExpressionAt(text, 0, { ecmaVersion: 'latest', locations: true });
  return root.properties.flatMap(({ key, value }) => {
    const kind = key.value;
    if (!ruleGroups.includes(kind)) return [];
    return value.elements.map((node, index) => ({ kind, index,
      id: kind === 'roles' ? node.value : node.properties.find(prop => prop.key.value === 'id')?.value.value,
      line: node.loc.start.line, endLine: node.loc.end.line }));
  });
}

function pageLocations(text, contract) {
  // Report explicit static bindings only. Skip comments and raw-text elements; the
  // source reader does not run the generated document or locate dynamic DOM nodes.
  const tags = /<!--[\s\S]*?-->|<(script|style|textarea|title|template)\b(?:"[^"]*"|'[^']*'|[^'">])*?>[\s\S]*?<\/\1\s*>|<[a-z][\w:-]*(?:"[^"]*"|'[^']*'|[^'">])*>/giu;
  const locations = [];
  for (const tag of text.matchAll(tags)) {
    if (tag[1] || tag[0].startsWith('<!--')) continue;
    const attributes = /\s+([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/gu;
    const found = new Set();
    for (const [, name, double, single, unquoted] of tag[0].matchAll(attributes)) {
      const value = double ?? single ?? unquoted;
      let kind, id;
      if (name.toLowerCase() === 'data-aisep-command') [kind, id] = ['commands', value];
      if (name.toLowerCase() === 'data-aisep-query') [kind, id] = ['queries', value];
      if (name.toLowerCase() === 'data-aisep-rule' && /^[a-z]+\.[A-Za-z][A-Za-z0-9_]*$/u.test(value))
        [kind, id] = value.split('.');
      if (kind && id && !found.has(`${kind}.${id}`) && ruleGroups.includes(kind) &&
        contract[kind].some(rule => (rule.id ?? rule) === id)) {
        found.add(`${kind}.${id}`);
        locations.push({ kind, id, line: text.slice(0, tag.index).split('\n').length });
      }
    }
  }
  return locations;
}

function fileChanges(current, previous, hasPrevious, hasVerification) {
  const earlier = new Map(items(previous?.files).map(file => [file.path, file]));
  const actual = file => file.origin === 'generated' || (file.path === 'tests/expectations.json' && hasVerification);
  return current.files.map(file => {
    const old = earlier.get(file.path);
    earlier.delete(file.path);
    return { ...file, available: actual(file) ? 'snapshot' : 'expected',
      ...(actual(file) && (old || hasPrevious) && { change: !old ? 'added' : old.hash === file.hash ? 'unchanged' : 'modified' }),
      ...(old && { previousHash: old.hash }) };
  }).concat([...earlier.values()].map(({ path, origin, hash }) => ({ path, origin, change: 'removed', previousHash: hash })));
}

export function readKernelSources(directory, { requestId, file, compare }) {
  const state = libraryState(directory);
  const versions = [...state.snapshots, ...state.previews];
  const snapshot = requestId === undefined ? state.current : versions.find(s => s.requestId === requestId);
  if (!snapshot && requestId !== undefined) throw libraryError(404, 'SOURCE_REVISION_UNAVAILABLE');
  if (!snapshot && file !== undefined) throw libraryError(404, 'SOURCE_FILE_UNAVAILABLE');
  if (!snapshot) return { files: [], revisions: [], releases: releases(directory), interrupted: state.interrupted };

  const previous = (snapshot.parentRequestId && versions.find(s => s.requestId === snapshot.parentRequestId)) ||
    (state.previews.includes(snapshot) ? state.current : versions[versions.indexOf(snapshot) - 1]);
  const { manifest, sources } = releaseSources(releaseSpec(snapshot));
  const previousRelease = previous ? releaseSources(releaseSpec(previous)) : undefined;
  const files = fileChanges(manifest, previousRelease?.manifest, !!previous, !!snapshot.verification);
  const revision = info(snapshot, state);
  if (file !== undefined) {
    const metadata = files.find(entry => entry.path === file && sources.has(file));
    if (!metadata) throw libraryError(404, 'SOURCE_FILE_UNAVAILABLE');
    const text = sources.get(file).toString();
    const locations = file === 'contract.json' ? contractLocations(text)
      : file === 'ui/index.html' ? pageLocations(text, snapshot.contract) : undefined;
    return { ...metadata, text, revision, ...(locations && { locations }),
      ...(compare && previousRelease && { before: previousRelease.sources.get(file)?.toString() ?? null }) };
  }

  const turn = state.turns.find(t => t.requestId === snapshot.requestId);
  const review = turn?.result?.visualReview;
  const verification = snapshot.verification;
  const steps = items(turn?.workSteps);
  return { files, revision, previous: info(previous, state), revisions: versions.map(s => info(s, state)),
    manifest: { uiHash: manifest.uiHash, externHash: manifest.externHash, releaseHash: manifest.releaseHash },
    releases: releases(directory, manifest),
    ...(verification && { businessCheck: { passed: items(verification.passedIds).length,
      total: items(verification.scenarios).length, aligned: verification.aligned === true && verification.strictAligned !== false,
      requestId: snapshot.businessRequestId } }),
    ...(steps.some(step => step.key === 'inspectView') && { pageCheck: {
      pageHash: manifest.pageHash, requestId: snapshot.requestId, attempts: turn.result?.stageSummary?.uiAttempts,
      sizes: items(review?.sizes).map(({ width, height, issues }) => ({ width, height, issues: items(issues) })),
      limitations: items(review?.limitations),
    } }),
    ...(state.interrupted && { interrupted: state.interrupted }),
  };
}
