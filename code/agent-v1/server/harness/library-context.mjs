// Frozen supporting libraries for experimental Harness tasks. This does not
// adopt requirements, certify generated behavior or change a source snapshot.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {verifyPhoneInspectionTemplateContext} from '../cases/phone-inspection/template-context.mjs';

const FILES = Object.freeze(['context.json', 'context.md', 'maintenance-receipt.json']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PROMPT_SECTION_BYTES = 200000;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = (code, message) => {throw Object.assign(new Error(message), {code});};
const identity = message => fail('HARNESS_LIBRARY_IDENTITY_INVALID', message);

function safePath(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) fail('HARNESS_LIBRARY_PATH_INVALID', 'Frozen library paths must be absolute.');
  const resolved = path.resolve(value);
  let current = path.parse(resolved).root;
  for (const part of resolved.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) fail('HARNESS_LIBRARY_PATH_INVALID', 'Frozen library paths cannot contain symbolic links or junctions.');
    } catch (error) {if (error.code !== 'ENOENT') throw error;}
  }
  return resolved;
}

function directoryFiles(directory, code) {
  safePath(directory);
  let names;
  try {
    if (!fs.lstatSync(directory).isDirectory()) throw new Error();
    names = fs.readdirSync(directory).sort();
  } catch {fail(code, 'The frozen library directory is missing or invalid.');}
  // Reject links even if the extra file would otherwise fail the file-set check.
  for (const name of names) safePath(path.join(directory, name));
  if (JSON.stringify(names) !== JSON.stringify([...FILES].sort())) fail(code, 'The exact frozen library file set is required.');
  return Object.fromEntries(FILES.map(name => {
    const target = path.join(directory, name), stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES) fail(code, 'Frozen library sources must be bounded independent regular files.');
    const bytes = fs.readFileSync(target);
    if (bytes.length !== stat.size) fail(code, 'Frozen library bytes changed during inspection.');
    return [name, bytes];
  }));
}

// Match the maintained immutable context rendering exactly, so Markdown cannot
// silently introduce facts absent from the hash-verified structured snapshot.
function render(snapshot) {
  const baseline = snapshot.baseline;
  const parts = ['# Galaxy inspection engineering and project knowledge context', '', 'Context SHA-256: ' + snapshot.hash, '',
    'Prepared source context only. Not adopted DSL and not a Harness consumption receipt.', '',
    'Engineering library SHA-256: ' + snapshot.engineeringLibrary.hash, '',
    'Project knowledge SHA-256: ' + snapshot.projectKnowledge.hash, '',
    '## Requirement completion policy', '', ...baseline.precedence.map(item => '- ' + item), '',
    '## Confirmed project decisions', '', ...baseline.decisions.map(item => '- ' + item.id + ': ' + item.interpretation), '',
    '## Proposed defaults', '', ...baseline.defaults.map(item => '- ' + item.id + ' [' + item.templateId + ' / ' + item.section + ']: ' + item.statement), '',
    '## Unresolved dependent claims', '', ...baseline.unresolved.map(item => '- ' + item.id + ': ' + item.dependentClaim + ' ' + item.reason), '',
    '## Engineering planning constraints', '', ...snapshot.engineeringPlanSources.map(item => '- ' + item.templateId + ' / ' + item.section + ' | Excerpt SHA-256: ' + item.excerptHash), ''];
  for (const document of snapshot.projectKnowledge.documents) parts.push('## Project knowledge: ' + document.id,
    '', 'Path: ' + document.path + ' | SHA-256: ' + document.sourceHash, '', document.text, '');
  for (const template of snapshot.templates) parts.push('## Template snapshot: ' + template.id,
    '', 'Version: ' + template.version + ' | SHA-256: ' + template.sourceHash, '', template.text, '');
  for (const standard of snapshot.standards) {
    parts.push('## Standard: ' + standard.id + ' (' + standard.role + ')', '', 'PDF SHA-256: ' + standard.fileSha256, '');
    if (standard.role === 'reference-only') parts.push(standard.reason, '');
    for (const page of standard.sources ?? []) parts.push('### PDF page ' + page.pdfPage + ' | ' + page.id,
      '', 'Text SHA-256: ' + page.textSha256, '', page.text, '');
  }
  return parts.join('\n');
}

function inspect(bytes) {
  try {
    const snapshot = JSON.parse(bytes['context.json'].toString('utf8'));
    verifyPhoneInspectionTemplateContext(snapshot);
    if (snapshot.state !== 'prepared-context-only' || snapshot.harnessConsumption !== null) identity('The source snapshot must retain its prepared-context identity.');
    if (bytes['context.md'].toString('utf8') !== render(snapshot)) identity('Frozen Markdown differs from its structured source rendering.');
    const receipt = JSON.parse(bytes['maintenance-receipt.json'].toString('utf8'));
    if (receipt.schema !== 'aisep-template-maintenance-receipt/2' || receipt.contextHash !== snapshot.hash
      || receipt.engineeringLibraryHash !== snapshot.engineeringLibrary.hash || receipt.projectKnowledgeHash !== snapshot.projectKnowledge.hash
      || !Array.isArray(receipt.records) || receipt.records.length !== snapshot.templates.length) identity('Frozen maintenance receipt identifies different libraries.');
    const ids = new Set();
    for (const record of receipt.records) {
      const template = snapshot.templates.find(item => item.id === record.id);
      if (!template || ids.has(record.id) || record.contentHash !== template.sourceHash || record.version !== template.version
        || record.status !== 'published') identity('Frozen maintenance receipt does not identify the exact template publications.');
      ids.add(record.id);
    }
    return snapshot;
  } catch (error) {
    if (error.code === 'HARNESS_LIBRARY_IDENTITY_INVALID') throw error;
    identity('Frozen library content or identity validation failed.');
  }
}

/** Stage an existing immutable Galaxy library snapshot under protected inputs. */
export function stageHarnessLibraryContext({attemptRoot, snapshotDirectory} = {}) {
  const root = safePath(attemptRoot), source = safePath(snapshotDirectory);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) fail('HARNESS_LIBRARY_PATH_INVALID', 'The attempt root must be an existing directory.');
  const bytes = directoryFiles(source, 'HARNESS_LIBRARY_IDENTITY_INVALID'), snapshot = inspect(bytes);
  const directory = safePath(path.join(root, 'inputs', 'libraries'));
  if (fs.existsSync(directory)) fail('HARNESS_LIBRARY_EXISTS', 'A staged frozen library directory cannot be reused.');
  const readCommands = Object.freeze(Object.fromEntries(FILES.map(name => [name,
    "Get-Content -Raw -LiteralPath '" + path.join(directory, name).replaceAll("'", "''") + "'"])));
  const promptSection = [
    '# Frozen engineering and project knowledge context',
    'The following exact maintained source is supporting engineering context. The pinned complete application contract and adopted native DSL remain authoritative. Library proposals cannot change adopted business meaning. Original source text remains verbatim.',
    'The original prepared snapshot remains immutable; this attempt records admission separately. A source in this prompt is not proof of comprehension or implementation.',
    'Read-only library directory: ' + directory,
    'For separately observed full-file reads, use the exact command: ' + readCommands['context.md'],
    'BEGIN FROZEN LIBRARY SOURCE', bytes['context.md'].toString('utf8'), 'END FROZEN LIBRARY SOURCE'
  ].join('\n\n');
  if (Buffer.byteLength(promptSection) > MAX_PROMPT_SECTION_BYTES) fail('HARNESS_LIBRARY_TOO_LARGE', 'The complete frozen library prompt section exceeds 200000 bytes.');
  fs.mkdirSync(directory, {recursive:true});
  for (const name of FILES) fs.writeFileSync(path.join(directory, name), bytes[name], {flag:'wx'});
  const manifest = Object.freeze(FILES.map(name => Object.freeze({path:'inputs/libraries/' + name, sha256:sha256(bytes[name]), bytes:bytes[name].length})));
  const stage = Object.freeze({schema:'aisep-harness-library-stage/1', attemptRoot:root, directory,
    contextHash:snapshot.hash, engineeringLibraryHash:snapshot.engineeringLibrary.hash, projectKnowledgeHash:snapshot.projectKnowledge.hash,
    manifest, promptSection, readCommands});
  verifyHarnessLibraryContext(stage);
  return stage;
}

/** Verify exact protected bytes, including missing, extra and redirected paths. */
export function verifyHarnessLibraryContext(stage) {
  if (stage?.schema !== 'aisep-harness-library-stage/1' || !Array.isArray(stage.manifest)
    || stage.directory !== path.join(safePath(stage.attemptRoot), 'inputs', 'libraries')) fail('HARNESS_LIBRARY_PATH_INVALID', 'The frozen library stage is invalid.');
  const bytes = directoryFiles(stage.directory, 'HARNESS_LIBRARY_CHANGED');
  const manifest = FILES.map(name => ({path:'inputs/libraries/' + name, sha256:sha256(bytes[name]), bytes:bytes[name].length}));
  if (JSON.stringify(manifest) !== JSON.stringify(stage.manifest)) fail('HARNESS_LIBRARY_CHANGED', 'Protected frozen library bytes changed.');
  const snapshot = inspect(bytes);
  if (snapshot.hash !== stage.contextHash || snapshot.engineeringLibrary.hash !== stage.engineeringLibraryHash
    || snapshot.projectKnowledge.hash !== stage.projectKnowledgeHash) fail('HARNESS_LIBRARY_CHANGED', 'Protected frozen library identities changed.');
  return true;
}

/** Use only notifications emitted by createDeepSeekAdapter's onEvent callback:
 * it filters out historical/foreign events until this exact prompt is admitted.
 * An inbox event proves admission, not semantic comprehension. Read evidence is
 * deliberately narrow: exact read command, matched successful full-file output.
 */
export function buildHarnessLibraryConsumptionReceipt({stage, sessionId, prompt, providerEvents = []} = {}) {
  verifyHarnessLibraryContext(stage);
  if (typeof sessionId !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,127}$/iu.test(sessionId) || typeof prompt !== 'string'
    || !prompt.trim() || Buffer.byteLength(prompt) > MAX_FILE_BYTES || !Array.isArray(providerEvents) || providerEvents.length > 20000) {
    fail('HARNESS_LIBRARY_RECEIPT_INVALID', 'Provide a bounded actual prompt, session identity and adapter notifications.');
  }
  const sources = Object.fromEntries(FILES.map(name => [name, fs.readFileSync(path.join(stage.directory, name), 'utf8')]));
  const includedInPrompt = prompt.includes(sources['context.md']);
  let admitted = null;
  const pending = new Map(), observed = new Map();
  for (const notification of providerEvents) {
    if (notification?.method !== 'session.event' || notification.params?.sessionId !== sessionId) continue;
    const event = notification.params.event;
    if (!admitted) {
      const inserted = event?.type === 'agent/inbox/spliced' ? event.data?.inserted : null;
      if (!Array.isArray(inserted) || inserted.length !== 1 || typeof inserted[0].id !== 'string' || !inserted[0].id) continue;
      admitted = {sessionId, messageId:inserted[0].id, eventSequence:event.seq ?? null};
      continue;
    }
    if (event?.type === 'tool/call' && event.data?.name === 'pwsh' && typeof event.data.callId === 'string') {
      let args;
      try {args = typeof event.data.arguments === 'string' ? JSON.parse(event.data.arguments) : event.data.arguments;} catch {continue;}
      const name = FILES.find(name => args?.command === stage.readCommands[name]);
      if (name) pending.set(event.data.callId, {name, callSequence:event.seq ?? null});
    }
    if (event?.type !== 'tool/result') continue;
    const message = event.data?.message, callId = message?.toolCallId, call = pending.get(callId);
    if (!call || message.isError !== false || !Array.isArray(message.content)) continue;
    const output = message.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('');
    if (output !== sources[call.name] && output !== sources[call.name] + '\n') continue;
    const relative = 'inputs/libraries/' + call.name;
    observed.set(callId, {path:relative, callId, callSequence:call.callSequence, resultSequence:event.seq ?? null,
      sha256:stage.manifest.find(file => file.path === relative).sha256});
    pending.delete(callId);
  }
  return {schema:'aisep-harness-library-consumption/1', contextHash:stage.contextHash,
    engineeringLibraryHash:stage.engineeringLibraryHash, projectKnowledgeHash:stage.projectKnowledgeHash,
    files:stage.manifest.map(file => ({...file})), staged:true, promptSha256:sha256(prompt), promptBytes:Buffer.byteLength(prompt),
    includedInPrompt, admitted, inlineSourceAdmitted:includedInPrompt && admitted !== null,
    observedReads:[...observed.values()], semanticComprehensionVerified:false};
}
