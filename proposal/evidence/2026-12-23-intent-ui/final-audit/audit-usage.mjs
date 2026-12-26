import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(fileURLToPath(new URL('../../../../', import.meta.url)));
const evidence = 'proposal/evidence/2026-12-23-intent-ui';
const scratch = 'tmp/intent-ui';
const startedAt = new Date().toISOString();
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !['--summary', '--delta', '--expectation-interim'].includes(args[0]))) {
  throw new Error('Usage: node audit-usage.mjs [--summary|--delta|--expectation-interim]');
}
const expectationOnly = args[0] === '--expectation-interim';
const expectationSegments = ['expectation-input/live-correction', 'expectation-input/time-only'];
const firstStudio = ['frame', 'advice', 'points'];
const secondStudio = ['shipment', 'practice', 'lab', 'expense', 'tools'];
const r2 = ['points-r2', 'lab-r2', 'advice-r2'];
const visualReruns = {
  'task-first': { claims: 'claims' },
  'render-recovery': { claims: 'live/claims' },
};
const issue = [];
const unknown = [];
const sources = {};
const cache = new Map();
const tally = (rows, field) => rows.reduce((sum, row) => sum + (row[field] ?? 0), 0);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const evidencePath = file => evidence + '/' + file;
const cellPath = file => file.split('/').slice(0, -1).join('/');
const entryRef = (file, line) => file + ':' + line;
const omitDir = /^(?:\.|final-audit$|chrome|browser|node_modules$|vite-cache$|raw$|code$|frozen$|baseline$)/i;

function absolute(file) {
  const allowed = [evidence, scratch].some(dir => file === dir || file.startsWith(dir + '/'));
  if (!allowed || file.split('/').some(part => part === '..' || part.startsWith('.')) ||
      /\\|:/.test(file)) throw new Error('Path is outside the audit scope');
  return resolve(root, file);
}

function inPlace(file) {
  const path = absolute(file);
  return existsSync(path) && relative(path, realpathSync(path)) === '';
}

function list(dir) {
  return inPlace(dir) ? readdirSync(absolute(dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) : [];
}

function inventory(dir) {
  return list(dir).flatMap(entry => {
    const file = dir + '/' + entry.name;
    if (entry.isDirectory() && !omitDir.test(entry.name)) return inventory(file);
    return entry.isFile() && !entry.name.startsWith('.') ? [file] : [];
  });
}

function load(file, format, optional = false) {
  if (cache.has(file)) return cache.get(file);
  if (!inPlace(file)) {
    if (!optional) unknown.push({ type: 'missing-source', source: file });
    return null;
  }
  let parsed = null;
  try {
    const bytes = readFileSync(absolute(file));
    sources[file] = { bytes: bytes.length, sha256: digest(bytes) };
    const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
    if (format === 'jsonl') {
      parsed = [];
      for (const [index, line] of text.split(/\r?\n/).entries()) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error();
          parsed.push({ row, ref: entryRef(file, index + 1) });
        } catch {
          unknown.push({ type: 'unreadable-line', source: entryRef(file, index + 1) });
        }
      }
    } else {
      parsed = JSON.parse(text);
    }
  } catch {
    unknown.push({ type: 'unreadable-source', source: file });
  }
  cache.set(file, parsed);
  return parsed;
}

const read = (file, optional) => load(file, 'json', optional);
const readLines = file => load(file, 'jsonl') ?? [];
const auditDirs = expectationOnly ? expectationSegments.map(segment => evidencePath(segment + '/live')) : [evidence];
const allEvidence = auditDirs.flatMap(inventory);
const files = expectationOnly ? allEvidence : [...allEvidence, ...inventory(scratch + '/concise'),
  ...inventory(scratch + '/pilot-meter-check-XsMAas'), ...inventory(scratch + '/outcome-review')];
const sampleFinish = evidencePath('third/dev/sample-finished.json');
const remainingFinish = evidencePath('third/dev/remaining-finished.json');
const offlineReplay = evidencePath('outcome-review/archive-replay.json');
const outcomeBatches = new Map(allEvidence.filter(file =>
  /^outcome-review\/[^/]+\/outcome-started\.json$/.test(file.slice(evidence.length + 1))).flatMap(start => {
  const data = read(start);
  if (data?.mode !== 'live' || !Array.isArray(data.selection)) return [];
  const directory = cellPath(start);
  const finish = directory + '/outcome-finished.json';
  return [[directory, { start, finish, startedAt: data.startedAt, cases: data.selection, done: read(finish, true) }]];
}));
const readingsBatches = new Map(allEvidence.filter(file =>
  /^two-readings\/(?:initial|transfer)\/started\.json$/.test(file.slice(evidence.length + 1))).flatMap(start => {
  const data = read(start);
  const directory = cellPath(start);
  if (data?.phase !== directory.split('/').at(-1) || !Array.isArray(data.cases)) return [];
  const finish = directory + '/finished.json';
  return [[directory, { start, finish, startedAt: data.startedAt, cases: data.cases, done: read(finish, true) }]];
}));
const platformModes = {
  'live-compare-001': 'live',
  'short-live-lab-r3-001': 'independent live increment',
  'joint-review-001': 'live',
};
const platformCells = new Map();
const platformBatches = [];
for (const [name, mode] of expectationOnly ? [] : Object.entries(platformModes)) {
  const segment = 'platform-facts/' + name;
  const directory = evidencePath(segment);
  const start = directory + '/run-started.json';
  const finish = directory + '/run-finished.json';
  const data = read(start);
  const single = name === 'short-live-lab-r3-001';
  const ids = single ? [data?.case] : data?.selection ?? data?.planned?.map(row => row.id);
  if (data?.mode !== mode || !ids?.length || ids.some(id => !/^[\w-]+$/.test(id ?? '')) ||
      new Set(ids).size !== ids.length) {
    unknown.push({ type: 'platform-start-unverified', source: start });
    continue;
  }
  const cases = ids.map(id => ({ id, cell: single ? directory : directory + '/' + id }));
  for (const { cell } of cases) platformCells.set(cell, segment);
  platformBatches.push({ segment, start, finish, cases, single, data, done: read(finish) });
}
const sample = new Set((expectationOnly ? [] : read(sampleFinish)?.cases ?? []).map(({ group, id }) => group + '/' + id));
const isolatedProject = /^p_\d{8}_[a-f0-9]+$/i;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const projectCases = new Map();
const requests = new Map();

function studioBatch(caseId) {
  if (firstStudio.includes(caseId)) return 'studio/batch-1/' + caseId;
  if (secondStudio.includes(caseId)) return 'studio/batch-2/' + caseId;
  if (r2.includes(caseId)) return 'studio/r2/' + caseId;
  if (caseId === 'points-r3') return 'studio/r3';
  if (caseId === 'points-r4') return 'studio/r4';
  if (caseId === 'points-r5') return 'studio/r5/opening';
  if (caseId === 'points-r5-live') return 'studio/r5/answer';
  return 'studio/additional/' + caseId;
}

function addStudio(project, request, caseId, entry, ref) {
  if (!isolatedProject.test(project ?? '') || !uuid.test(request ?? '')) return;
  const key = project + '/' + request;
  const info = requests.get(key) ?? { project, request, caseId, events: [], inspections: [] };
  if (entry.kind === 'opening' || entry.kind === 'answer') info.kind = entry.kind;
  const status = typeof entry.status === 'string' ? entry.status : null;
  info.events.push({ source: ref, event: entry.event ?? 'receipt', status, at: entry.at ?? entry.checkedAt ?? null,
    studioPid: count(entry.studioPid),
    ...(typeof entry.failure?.code === 'string' && { failure: entry.failure.code, httpStatus: count(entry.failure.status) }),
  });
  if (entry.meter?.modes?.includes('live')) {
    info.inspections.push({
      source: ref, status, calls: count(entry.meter.calls), tokens: count(entry.meter.knownTokens),
      unknownCalls: count(entry.meter.unknownCalls), complete: entry.meter.complete === true,
    });
  }
  requests.set(key, info);
  if (!projectCases.has(project)) projectCases.set(project, caseId);
}

const studioReceipts = allEvidence.filter(file => /^studio\/[^/]+\/receipt\.json$/.test(file.slice(evidence.length + 1)));
for (const file of studioReceipts) {
  const receipt = read(file);
  if (receipt?.trialOnly !== true || !isolatedProject.test(receipt.projectId ?? '')) {
    unknown.push({ type: 'studio-isolation-unverified', source: file });
    continue;
  }
  const caseId = file.split('/').at(-2);
  projectCases.set(receipt.projectId, projectCases.get(receipt.projectId) ?? caseId);
  for (const request of receipt.requests ?? []) addStudio(receipt.projectId, request.requestId, caseId, request, file);
  if (caseId === 'poll-slots-reanswer') {
    const dispatchFile = cellPath(file) + '/dispatch.json';
    const dispatch = read(dispatchFile);
    const { projectId, requestId, originalQuestionRequest, previousAnswerRequest } = receipt;
    const dispatchMatches = dispatch?.projectId === projectId && dispatch.requestId === requestId &&
      dispatch.kind === 'answer' && dispatch.body?.requestId === requestId &&
      dispatch.body?.intakeRequestId === originalQuestionRequest &&
      dispatch.originalQuestionRequest === originalQuestionRequest && dispatch.previousAnswerRequest === previousAnswerRequest;
    if (dispatchMatches) {
      addStudio(projectId, requestId, caseId, { event: 'dispatch', kind: 'answer', at: dispatch.createdAt }, dispatchFile);
    } else {
      issue.push({ type: 'studio-reanswer-dispatch-mismatch', source: dispatchFile, receipt: file });
    }
    addStudio(projectId, requestId, caseId, { ...receipt, kind: 'answer' }, file);
    const info = requests.get(projectId + '/' + requestId);
    if (info) info.related = { originalQuestionRequest, previousAnswerRequest };
  }
}

const progressName = /\/studio-progress-([\w-]+)\.jsonl$/;
const progress = allEvidence.filter(file => file.startsWith(evidencePath('studio/logs/')) && progressName.test(file));
for (const entry of expectationOnly ? [] : list(scratch)) {
  if (entry.isFile() && progressName.test('/' + entry.name)) progress.push(scratch + '/' + entry.name);
}
for (const file of progress) {
  const caseId = file.match(progressName)[1];
  const entries = readLines(file);
  const creationIds = new Set(entries.filter(({ row }) => row.kind === 'create').map(({ row }) => row.requestId));
  // The isolated Studio runner records the HTTP write. A send of that write is not a meter launch.
  for (const { row, ref } of entries) {
    if (creationIds.has(row.requestId)) {
      if (row.event === 'confirmed' && isolatedProject.test(row.projectId ?? '')) {
        projectCases.set(row.projectId, projectCases.get(row.projectId) ?? caseId);
      }
    } else if (['sending', 'inspected', 'confirmed', 'failed'].includes(row.event) &&
        (row.kind === 'opening' || row.kind === 'answer' || requests.has(row.projectId + '/' + row.requestId))) {
      addStudio(row.projectId, row.requestId, caseId, row, ref);
    }
  }
}

const studioProjects = scratch + '/studio/projects';
for (const dir of expectationOnly ? [] : list(studioProjects)) {
  if (!dir.isDirectory() || !isolatedProject.test(dir.name)) continue;
  if (!projectCases.has(dir.name)) {
    unknown.push({ type: 'unverified-project-directory', source: studioProjects + '/' + dir.name });
    continue;
  }
  const kernel = studioProjects + '/' + dir.name + '/kernel';
  for (const run of list(kernel)) {
    const file = kernel + '/' + run.name + '/usage.jsonl';
    if (run.isDirectory() && uuid.test(run.name) && inPlace(file)) files.push(file);
  }
}

function sourceGroup(file) {
  const cell = cellPath(file);
  if (platformCells.has(cell)) return platformCells.get(cell);
  const path = cell.startsWith(evidence + '/') ? cell.slice(evidence.length + 1) : cell;
  const correction = expectationSegments.find(segment => path === segment + '/live');
  if (correction) return correction;
  const intent = /^(first\/dev|second\/dev|third\/dev|candidate\/hold|hold-increment\/hold)\/([A-D])\/(\d{2})$/.exec(path);
  if (intent) return intent[1] + '/' + intent[2];
  if (/^diagnosis\/(no-draft|new-draft|decision-first|role-review)\//.test(path) ||
      /^diagnosis\/open-count\/[123]-[^/]+\//.test(path)) return cellPath(path);
  if (/^diagnosis\/concise\/dev\/D\/\d{2}$/.test(path)) return 'diagnosis/concise';
  if (/^visual\/(?:live-X02Z7O|live-second-tmsabS)\/[^/]+\/[ABC]$/.test(path)) return cellPath(cellPath(path));
  if (/^visual\/brief-comparison\/live-rGyXjt\/[^/]+\/[BC]$/.test(path)) return 'visual/brief-comparison';
  const outcomeBatch = outcomeBatches.get(cellPath(cell));
  if (outcomeBatch?.cases.includes(cell.split('/').at(-1))) {
    if (!path.startsWith('outcome-review/live/')) return 'outcome-review/' + path.split('/')[1];
    return /^outcome-review\/live\/\d{2}$/.test(path) ? 'outcome-review/review-only' : 'outcome-review/new-cases';
  }
  const readingsBatch = readingsBatches.get(cellPath(cell));
  if (readingsBatch?.cases.includes(cell.split('/').at(-1))) return cellPath(path);
  const visual = /^visual\/([\w-]+)\/live\/([\w-]+)$/.exec(path);
  if (visual && Object.hasOwn(visualReruns, visual[1])) return 'visual/' + visual[1];
  return null;
}

function excludedGroup(file) {
  const path = file.startsWith(evidence + '/') ? file.slice(evidence.length + 1) : file;
  if (/^visual\/dry-[^/]+\//.test(path)) return path.split('/').slice(0, 2).join('/');
  if (/^tmp\/intent-ui\/concise\/preflight-[^/]+\/fake-repair\//.test(path)) return cellPath(file);
  if (path === scratch + '/pilot-meter-check-XsMAas/usage.jsonl') return 'pilot-meter-fixture';
  return null;
}

function studioIdentity(file, row) {
  const archived = /^studio\/([^/]+)\/requests\/([^/]+)\/model\/([^/]+)\/usage\.jsonl$/.exec(file.slice(evidence.length + 1));
  if (archived) {
    const [, caseId, request, run] = archived;
    const fromProgress = [...requests.values()].filter(info => info.request === request && info.caseId === caseId);
    const project = read(evidencePath('studio/' + caseId + '/receipt.json'), true)?.projectId ??
      (fromProgress.length === 1 ? fromProgress[0].project : null);
    if (row.level !== request || !uuid.test(run) || !requests.has(project + '/' + request)) return null;
    return { project, request, run, caseId, archived: true };
  }
  if (!file.startsWith(studioProjects + '/')) return null;
  const [project, , run] = file.slice(studioProjects.length + 1).split('/');
  if (!uuid.test(row.level ?? '') || !uuid.test(run) || !projectCases.has(project)) return null;
  const info = requests.get(project + '/' + row.level);
  return { project, request: row.level, run, caseId: info?.caseId ?? projectCases.get(project), archived: false };
}

const physical = new Map();
const canonical = new Map();
const excluded = [];
let usageFiles = 0;
let usageRows = 0;
for (const file of files.filter(file => file.endsWith('/usage.jsonl')).sort()) {
  usageFiles++;
  const fixture = excludedGroup(file);
  const group = sourceGroup(file);
  const entries = readLines(file);
  usageRows += entries.length;
  if (!entries.length && !fixture && !group) unknown.push({ type: 'empty-unclassified-usage', source: file });
  for (const { row, ref } of entries) {
    const studio = studioIdentity(file, row);
    const segment = studio ? studioBatch(studio.caseId) : group;
    if (fixture || row.mode === 'simulated') {
      excluded.push({ source: ref, group: fixture ?? segment ?? 'simulation', mode: row.mode, tokens: count(row.tokens) });
      continue;
    }
    if (!segment || row.mode !== 'live' || !count(row.call)) {
      unknown.push({ type: 'unclassified-usage', source: ref, mode: row.mode ?? null, stage: row.stage ?? null,
        call: count(row.call), reportedTokens: count(row.tokens) });
      continue;
    }
    const cell = cellPath(file);
    const physicalId = cell + '#' + row.call;
    const id = studio ? 'studio/' + [studio.project, studio.request, studio.run, row.call].join('/') : physicalId;
    const phase = group?.startsWith('third/dev/') ? (sample.has(cell.split('/').slice(-2).join('/')) ? 'sample' : 'remaining') : null;
    const data = {
      event: row.event ?? null, stage: row.stage ?? null, retry: count(row.retry), model: row.model ?? null,
      finish: row.finish ?? null, tokens: count(row.tokens), promptTokens: count(row.promptTokens),
      completionTokens: count(row.completionTokens), reasoningTokens: count(row.reasoningTokens), ms: count(row.ms),
      effort: row.reasoningEffort ?? null,
    };
    physical.set(physicalId, id);
    const prior = canonical.get(id);
    if (prior) {
      if (prior.refs.some(source => source.file === file) || !studio) {
        unknown.push({ type: 'repeated-execution-number', source: ref, id });
      }
      if (JSON.stringify(data) !== JSON.stringify(prior.meter)) {
        prior.conflict = true;
        issue.push({ type: 'ledger-conflict', id, source: ref, comparedWith: prior.refs[0].ref });
      }
      prior.refs.push({ file, ref, origin: studio?.archived ? 'archive' : 'original' });
      continue;
    }
    canonical.set(id, {
      id, segment, phase, call: row.call, meter: data, ref,
      refs: [{ file, ref, origin: studio?.archived ? 'archive' : 'original' }],
      ...(studio ? { studio } : {}),
    });
  }
}

const launches = [];
const stops = [];
const visualClaimPath = evidencePath('visual/live-requests/');
const visualRerunClaim = /^visual\/([\w-]+)\/(live\/claims|claims)\/[a-f0-9]{64}\.json$/;
for (const file of files) {
  const launch = /\/launch-(\d+)\.json$/.exec(file);
  const stop = /\/meter-stop-(\d+)\.json$/.exec(file);
  const claim = file.startsWith(visualClaimPath) && /^[a-f0-9]{64}\.json$/.test(file.slice(visualClaimPath.length));
  const rerunClaim = visualRerunClaim.exec(file.slice(evidence.length + 1));
  if (!launch && !stop && !claim && !rerunClaim) continue;
  const data = read(file);
  if (!data) continue;
  let cell = cellPath(file);
  let number = count(data.call);
  if (claim) {
    cell = typeof data.run === 'string' && data.run.startsWith(evidencePath('visual/')) ? data.run : null;
    number = count(data.attempt);
  }
  if (rerunClaim) {
    const [, family, claimDir] = rerunClaim;
    const verifiedFamily = Object.hasOwn(visualReruns, family) && visualReruns[family].claims === claimDir;
    cell = verifiedFamily && /^[\w-]+$/.test(data.case ?? '') ? evidencePath('visual/' + family + '/live/' + data.case) : null;
    // The ordinal is across the whole visual batch. Each case has its own meter with one first attempt.
    number = 1;
  }
  const segment = cell && sourceGroup(cell + '/usage.jsonl');
  const fixture = excludedGroup(file);
  if (stop) {
    stops.push({ source: file, segment, stage: data.stage ?? null, code: data.stop ?? null, inputSha256: data.inputSha256 ?? null });
    continue;
  }
  const id = cell && physical.get(cell + '#' + number);
  const status = fixture ? 'synthetic' : id ? 'matched' : segment ? 'unsettled' : 'unclassified';
  launches.push({ source: file, segment, kind: claim || rerunClaim ? 'visual-claim' : 'meter-launch', status, id: id ?? null,
    stage: data.stage ?? null, at: data.time ?? data.at ?? null,
    requestSha256: claim ? file.slice(visualClaimPath.length, -5)
      : data.inputSha256 ?? data.offWireSha256 ?? data.wireSha256 ?? data.requestSha256 ?? null,
    ...(Object.hasOwn(data, 'transportRetries') && { transportRetries: count(data.transportRetries) }),
    ...(rerunClaim ? { ordinal: count(data.ordinal), wireThinking: data.thinking ?? null,
      wireReasoningEffort: data.reasoningEffortSent ?? null } : {}),
  });
  if (status === 'unsettled' || status === 'unclassified') unknown.push({ type: status + '-launch', source: file, segment });
  if (id && (data.stage && canonical.get(id).meter.stage !== data.stage ||
      Number.isInteger(data.retry) && canonical.get(id).meter.retry !== data.retry ||
      launch && number !== Number(launch[1]))) issue.push({ type: 'launch-meter-mismatch', source: file, id });
}

const reuses = [];
function recordReuse(file, pin, scope, id, to = cellPath(file)) {
  const from = evidencePath(scope + '/' + pin.group + '/' + id);
  const sourceId = physical.get(from + '#' + pin.sourceCall);
  const meter = canonical.get(sourceId)?.meter;
  const verified = meter?.stage === pin.stage && meter?.retry === pin.retry &&
    meter?.tokens === count(pin.tokens) && meter?.event === 'call';
  reuses.push({ source: file, cell: to, stage: pin.stage, original: sourceId ?? null,
    reusedTokens: count(pin.tokens), verified });
  if (!verified) unknown.push({ type: 'reuse-source-unverified', source: file, originalCell: from });
}

const replay = expectationOnly ? null : read(offlineReplay);
for (const [directory, batch] of outcomeBatches) {
  for (const row of batch.done?.results ?? []) {
    if (row.draftReused !== true) continue;
    const pin = replay?.cases?.find(candidate => candidate.id === row.id)?.draft;
    if (pin) recordReuse(offlineReplay, pin, pin.scope, pin.id, directory + '/' + row.id);
    else unknown.push({ type: 'outcome-draft-source-unverified', source: batch.finish, case: row.id });
  }
}

for (const file of allEvidence) {
  const group = sourceGroup(file);
  if (!group) continue;
  if (/\/(?:reuse-\d+|supplied-draft)\.json$/.test(file)) {
    const pin = read(file);
    if (pin) recordReuse(file, pin, pin.scope, pin.id);
  } else if (file.endsWith('/result.json') && /^(first\/dev\/D|diagnosis\/(?:no-draft|decision-first|role-review))$/.test(group)) {
    const result = read(file);
    const scope = group === 'first/dev/D' || group === 'diagnosis/no-draft' ? 'first/dev' : 'diagnosis';
    for (const pin of result?.shared ?? []) recordReuse(file, pin, scope, file.split('/').at(-2));
  }
}

const visualReplay = [];
const secondVisual = evidencePath('visual/live-second-tmsabS/summary.json');
const recordedVisualCells = expectationOnly ? [] : read(secondVisual)?.cells ?? [];
for (const { case: caseId, arm, status } of recordedVisualCells.filter(cell => cell.mode === 'round-one-archive')) {
  const file = evidencePath('visual/live-second-tmsabS/' + caseId + '/' + arm + '/result.json');
  const prior = read(file);
  visualReplay.push({ source: file, status, original: prior?.archive ?? null, newCalls: 0 });
}

const attempts = [...canonical.values()].sort((a, b) => a.id.localeCompare(b.id));
const archiveOnly = [];
const unarchived = [];
const failures = [];
for (const attempt of attempts) {
  const { id, refs, meter, studio } = attempt;
  const original = refs.find(source => source.origin === 'original');
  const archived = refs.find(source => source.origin === 'archive');
  attempt.ref = (original ?? archived).ref;
  attempt.confirmed = !attempt.conflict && (meter.event === 'call' || meter.tokens !== null);
  attempt.launches = [];
  if (!attempt.confirmed || meter.tokens === null) unknown.push({
    type: attempt.confirmed ? 'token-usage-unknown' : 'charge-unconfirmed', source: attempt.ref, id,
  });
  if (studio && archived && !original) archiveOnly.push(id);
  if (studio && !archived) unarchived.push(id);
  if (meter.finish === 'length' || meter.event !== 'call') failures.push({ id, source: attempt.ref, status: meter.finish ?? meter.event });
}
for (const launch of launches) if (launch.id) canonical.get(launch.id).launches.push(launch.source);

const paid = attempts.filter(row => row.confirmed);
const failureName = /\/(?:ui|productReview)-failure-(\d+)\.json$/;
const validationFailures = allEvidence.filter(file => failureName.test(file) && sourceGroup(file))
  .map(source => {
    const failure = read(source);
    const id = physical.get(cellPath(source) + '#' + source.match(failureName)[1]);
    return { source, segment: sourceGroup(source), id: id ?? null,
      code: failure?.failure?.code ?? failure?.code ?? (source.includes('/productReview-') ? 'PRODUCT_REVIEW_VALIDATION' : null) };
  });
function totals(rows) {
  const meters = rows.map(row => row.meter);
  return {
    calls: rows.length, knownTokens: tally(meters, 'tokens'), unknownTokenCalls: meters.filter(row => row.tokens === null).length,
    knownInputTokens: tally(meters, 'promptTokens'), knownOutputTokens: tally(meters, 'completionTokens'),
    knownReasoningTokens: tally(meters, 'reasoningTokens'), unknownReasoningCalls: meters.filter(row => row.reasoningTokens === null).length,
    retries: meters.filter(row => row.retry > 0).length, truncations: meters.filter(row => row.finish === 'length').length,
  };
}

for (const row of paid) {
  const { tokens, promptTokens, completionTokens, reasoningTokens } = row.meter;
  if (tokens !== null && promptTokens !== null && completionTokens !== null && tokens !== promptTokens + completionTokens ||
      reasoningTokens !== null && completionTokens !== null && reasoningTokens > completionTokens) {
    issue.push({ type: 'provider-token-disagreement', source: row.ref });
  }
}

const segmentNames = new Set(paid.map(row => row.segment));
for (const file of files.filter(file => file.endsWith('/usage.jsonl'))) {
  const segment = sourceGroup(file);
  if (segment) segmentNames.add(segment);
}
const sections = Object.fromEntries([...segmentNames].sort().map(segment => {
  const rows = paid.filter(row => row.segment === segment);
  return [segment, { ...totals(rows), usageFiles: [...new Set(rows.map(row => row.ref.replace(/:\d+$/, '')))].length }];
}));
const comparisons = [];
function compare(label, source, reported, rows, tokenSource = source) {
  const expected = { calls: count(reported?.calls), knownTokens: count(reported?.knownTokens ?? reported?.tokens) };
  const actual = totals(rows);
  const matches = expected.calls === actual.calls && expected.knownTokens === actual.knownTokens;
  comparisons.push({ label, source, tokenSource, expected, actual: { calls: actual.calls, knownTokens: actual.knownTokens }, matches });
  if (!matches) issue.push({ type: 'summary-mismatch', label, source, expected, actual: { calls: actual.calls, knownTokens: actual.knownTokens } });
}
const select = prefix => paid.filter(row => row.segment === prefix || row.segment.startsWith(prefix + '/'));
const expectationCorrections = expectationSegments.map(segment => {
  const directory = evidencePath(segment + '/live');
  const ledger = directory + '/usage.jsonl';
  const summary = directory + '/summary.json';
  const doc = read(summary, true);
  const rows = select(segment);
  const measured = attempts.filter(row => row.segment === segment);
  const runLaunches = launches.filter(row => row.segment === segment);
  if (doc?.meter?.complete === true) compare(segment, summary, doc.meter, rows);
  if (!doc) unknown.push({ type: 'expectation-summary-unavailable', source: summary, segment });
  const originalFailure = directory + '/expectation-failure-1.json';
  const diagnostic = read(originalFailure, true);
  return {
    segment, ledger: inPlace(ledger) ? ledger : null, summary: doc ? summary : null,
    actual: totals(rows), launches: runLaunches,
    pendingLaunches: runLaunches.filter(row => row.status === 'unsettled').map(row => row.source),
    unconfirmedAttempts: measured.filter(row => !row.confirmed).map(row => row.id),
    failures: failures.filter(failure => measured.some(row => row.id === failure.id)),
    replayedOriginalReplies: count(doc?.originalRepliesReplayed ?? doc?.authorRepliesReplayed),
    replayedOriginalFailure: diagnostic ? { source: originalFailure, diagnostics: count(diagnostic.diagnostics?.length) } : null,
    transportDispatches: count(doc?.transportDispatches), contractRevisionsSuppressed: count(doc?.contractRevisionSuppressed),
    verification: doc?.verification ? { passed: doc.verification.passed, total: doc.verification.total } : null,
    error: doc?.error ?? null,
  };
});
if (expectationOnly) {
  const baseline = evidencePath('final-audit/stage.json');
  const stage = read(baseline);
  if (stage?.schema !== 'aisep-intent-ui-meter-audit/1') throw new Error('Missing or unsupported stage.json baseline');
  const staged = new Set(stage.attempts.filter(row => row.confirmed).map(row => row.id));
  const added = paid.filter(row => !staged.has(row.id));
  const addedTotals = totals(added);
  const partialTotals = Object.fromEntries(['calls', 'knownTokens', 'unknownTokenCalls'].map(key =>
    [key, stage.totals[key] + addedTotals[key]]));
  writeFileSync(1, JSON.stringify({
    schema: 'aisep-intent-ui-expectation-interim/1', startedAt, finishedAt: new Date().toISOString(),
    frozenBaseline: { source: baseline, finishedAt: stage.finishedAt, totals: stage.totals,
      unresolvedEntries: stage.unknown.length, issues: stage.issue.length },
    expectationCorrections, currentCorrectionTotals: totals(paid),
    added: addedTotals, addedIds: added.map(row => row.id), partialTotals,
    allOtherIncrementsDeferred: true, monetaryAmount: null, comparisons, unknown, issue, attempts, sources,
  }, null, 2) + '\n');
  process.exit(0);
}
for (const [prefix, rel] of [
  ['first/dev', 'first/dev/stats.json'], ['second/dev', 'stats-second-dev.json'],
  ['third/dev', 'third/dev/summary.json'], ['candidate/hold', 'hold-summary.json'],
]) {
  const path = evidencePath(rel);
  const doc = read(path);
  for (const [arm, stats] of Object.entries(doc?.batches?.[0]?.groups ?? doc?.groups ?? {})) {
    const label = prefix + '/' + arm;
    compare(label, path, stats.actual, select(label));
  }
}
for (const [prefix, rel, access] of [
  ['candidate/hold', 'candidate/hold/hold-finished.json', d => d?.total],
  ['hold-increment/hold', 'hold-increment/continuation-finished.json', d => d?.total],
  ['diagnosis/decision-first', 'diagnosis/decision-first/summary.json', d => d?.actual],
  ['diagnosis/role-review', 'diagnosis/role-review/summary.json', d => d?.actual],
  ['diagnosis/open-count', 'diagnosis/open-count/summary.json', d => d?.total?.actual],
  ['diagnosis/concise', 'diagnosis/concise/summary.json', d => d?.actual],
]) {
  const path = evidencePath(rel);
  compare(prefix, path, access(read(path)), select(prefix));
}
const previousFirst = evidencePath('stats-first-dev-phase2.json');
for (const [arm, stats] of Object.entries(read(previousFirst)?.batches?.[0]?.groups ?? {})) {
  compare('first/dev/phase2-summary/' + arm, previousFirst, stats.actual, select('first/dev/' + arm));
}
const outcomeTotals = [];
for (const [directory, batch] of outcomeBatches) {
  const label = 'outcome-review/' + directory.split('/').at(-1);
  const rows = select('outcome-review').filter(row => row.refs[0].file.startsWith(directory + '/'));
  if (batch.done) compare(label, batch.finish, batch.done.total, rows);
  outcomeTotals.push({ label, start: batch.start, finish: batch.done ? batch.finish : null, startedAt: batch.startedAt,
    finishedAt: batch.done?.finishedAt ?? null, actual: totals(rows) });
}
const guidance = outcomeBatches.get(evidencePath('outcome-review/guidance-probe'));
if (guidance?.done?.cumulative) compare('outcome-review/cumulative-through-guidance', guidance.finish, guidance.done.cumulative,
  paid.filter(row => row.segment === 'outcome-review/guidance-probe' ||
    ['outcome-review/review-only', 'outcome-review/new-cases'].includes(row.segment)));
const readingsTotals = [];
for (const [directory, batch] of readingsBatches) {
  const label = directory.slice(evidence.length + 1);
  const rows = select(label);
  const finished = batch.done;
  const failures = allEvidence.filter(file => file.startsWith(directory + '/') && file.endsWith('/result-status.json'))
    .map(source => ({ source, code: read(source, true)?.error })).filter(row => row.code);
  const batchLaunches = launches.filter(row => row.segment === label);
  if (finished) {
    compare(label, batch.finish, { calls: finished.accounting?.settled, knownTokens: finished.total?.knownTokens }, rows);
    for (const result of finished.results ?? []) {
      compare(label + '/' + result.id, batch.finish, result,
        rows.filter(row => cellPath(row.refs[0].file) === directory + '/' + result.id));
    }
    if (count(finished.accounting?.uniqueLaunched) !== batchLaunches.length) {
      issue.push({ type: 'readings-launch-count-mismatch', source: batch.finish, found: batchLaunches.length });
    }
  }
  readingsTotals.push({ label, start: batch.start, finish: finished ? batch.finish : null, startedAt: batch.startedAt,
    finishedAt: finished?.finishedAt ?? null, actual: totals(rows), launchCount: batchLaunches.length,
    pendingLaunches: batchLaunches.filter(row => row.status === 'unsettled').map(row => row.source),
    plannedCases: batch.cases.length, failures,
  });
}
const readingsPlan = evidencePath('two-readings/plan.json');
const readingsGate = evidencePath('two-readings/gate.json');
const transferDirectory = evidencePath('two-readings/transfer');
const transferEvidence = allEvidence.filter(file => file.startsWith(transferDirectory + '/') &&
  /\/(?:started\.json|launch-\d+\.json|usage\.jsonl)$/.test(file));
const transferAllowed = read(readingsGate)?.proceed ?? null;
const plannedTransfer = read(readingsPlan)?.transfer?.map(({ id }) => id) ?? [];
if (transferAllowed === false && transferEvidence.length) {
  issue.push({ type: 'readings-transfer-evidence-after-block', source: readingsGate, transferEvidence });
}
const readingsTransfer = {
  plan: readingsPlan, gate: readingsGate, cases: plannedTransfer, proceed: transferAllowed, transferEvidence,
  status: transferAllowed === false && !transferEvidence.length ? 'blocked-before-dispatch' : 'see-batch-evidence',
  actual: totals(select('two-readings/transfer')),
};
const platformFacts = platformBatches.map(({ segment, start, finish, data, done, cases, single }) => {
  const rows = select(segment);
  const batchLaunches = launches.filter(row => row.segment === segment);
  if (done) compare(segment, finish, done.total ?? done, rows);
  const details = cases.map(({ id, cell }) => {
    const caseRows = rows.filter(row => cellPath(row.refs[0].file) === cell);
    const reported = single ? done : done?.rows?.find(row => row.id === id);
    const caseFile = cell + '/case-finished.json';
    const caseSummary = read(caseFile, true);
    if (!single && reported) compare(segment + '/' + id, finish, reported.meter, caseRows);
    if (caseSummary) compare(segment + '/' + id + '/case-summary', caseFile, caseSummary.meter, caseRows);
    if (!reported) unknown.push({ type: 'platform-case-settlement-unavailable', source: finish, case: id });
    const planned = data.planned?.find(row => row.id === id);
    return {
      id, ledger: cell + '/usage.jsonl', actual: totals(caseRows), caseSummary: caseSummary ? caseFile : null,
      summaryStatus: reported?.status ?? null, error: reported?.error?.code ?? null,
      launches: batchLaunches.filter(row => cellPath(row.source) === cell).map(row => row.source),
      plannedFingerprint: planned?.fingerprint ?? null,
      expectedRequestSha256: single ? data.expectedRequestSha256 ?? null : null,
      reviewDataSha256: planned?.dataSha256 ?? reported?.reviewRequest?.dataSha256 ?? null,
    };
  });
  return {
    segment, start, finish: done ? finish : null,
    startedAt: data.startedAt ?? null, finishedAt: done?.finishedAt ?? null,
    actual: totals(rows), cases: details,
    archiveReuse: data.draftReuse ?? count(done?.archivedDraftsReused) ??
      (single && typeof data.draftSha256 === 'string' ? 'archived draft referenced by SHA-256' : null),
  };
});
for (const file of allEvidence.filter(path => /^outcome-review\/[^/]+\/[^/]+\/case-finished\.json$/.test(path.slice(evidence.length + 1)))) {
  const cell = cellPath(file);
  if (!sourceGroup(file)) continue;
  compare('outcome-case/' + cell.split('/').slice(-2).join('/'), file, read(file),
    select('outcome-review').filter(row => cellPath(row.refs[0].file) === cell));
}
const diagnosisSummary = evidencePath('diagnosis/summary.json');
compare('diagnosis/no-draft+new-draft', diagnosisSummary, read(diagnosisSummary)?.actual,
  [...select('diagnosis/no-draft'), ...select('diagnosis/new-draft')]);
const thirdPhases = Object.fromEntries([['sample', sampleFinish], ['remaining', remainingFinish]].map(([phase, path]) => {
  const rows = select('third/dev').filter(row => row.phase === phase);
  compare('third/dev/' + phase, path, read(path)?.total, rows);
  return [phase, totals(rows)];
}));
const visualFirst = evidencePath('visual/live-X02Z7O/summary.json');
const visualBrief = evidencePath('visual/brief-comparison/live-rGyXjt/summary.json');
const archiveVisual = evidencePath('visual/task-first/archived-usage.json');
const olderUi = read(archiveVisual, true);
for (const [label, path, key] of [
  ['visual/live-X02Z7O', visualFirst, 'visualFirst'], ['visual/live-second-tmsabS', secondVisual, 'visualSecond'],
]) {
  const counts = olderUi?.counts?.[key];
  compare(label, path, { calls: read(path)?.actualCalls, knownTokens: counts ? tally(Object.values(counts), 'knownTokens') : null },
    select(label), archiveVisual);
}
const brief = read(visualBrief);
compare('visual/brief-comparison', visualBrief, {
  calls: brief?.measuredRequests, knownTokens: brief?.results ? tally(brief.results.map(row => row.serviceUsage), 'totalTokens') : null,
}, select('visual/brief-comparison'));
const rerunVisualTotals = Object.keys(visualReruns).flatMap(family => {
  const label = 'visual/' + family;
  const summary = evidencePath(label + '/live/summary.json');
  const doc = read(summary, true);
  const rows = select(label);
  if (!doc && !rows.length) return [];
  if (doc) compare(label, summary, { calls: doc.requests, knownTokens: doc.knownTokens }, rows);
  return [{
    label, summary: doc ? summary : null, actual: totals(rows),
    cases: rows.map(row => {
      const result = cellPath(row.refs[0].file) + '/result.json';
      const caseResult = read(result, true);
      const status = caseResult?.status ?? null;
      if (status !== null && status !== 'html' && !validationFailures.some(failure => failure.id === row.id)) {
        validationFailures.push({ source: result, segment: label, id: row.id, code: status });
      }
      return { id: row.id, result: caseResult ? result : null, status, httpStatus: count(caseResult?.httpStatus) };
    }),
  }];
});

const studioRows = new Map();
for (const row of paid.filter(row => row.studio)) {
  const key = row.studio.project + '/' + row.studio.request;
  const rows = studioRows.get(key) ?? [];
  rows.push(row);
  studioRows.set(key, rows);
}
for (const [key, info] of requests) {
  const rows = studioRows.get(key) ?? [];
  info.actual = totals(rows);
  const requestPath = evidencePath('studio/' + info.caseId + '/requests/' + info.request);
  if (inPlace(requestPath + '/turn.json') && !inPlace(requestPath + '/result.json')) {
    info.missingClientResult = true;
  }
  const settled = info.inspections.filter(entry => entry.complete);
  const last = settled.at(-1);
  if (last) compare('studio-request/' + key, last.source, last, rows);
  if (!last && info.events.some(event => event.event === 'sending' || event.status === 'running')) {
    unknown.push({ type: 'studio-http-write-without-terminal-meter', request: key, source: info.events[0].source });
  }
  if (settled.some(value => value.calls !== last.calls || value.tokens !== last.tokens || value.unknownCalls !== last.unknownCalls)) {
    issue.push({ type: 'studio-terminal-snapshots-disagree', request: key, sources: [...new Set(settled.map(value => value.source))] });
  }
  if (info.related) {
    const { originalQuestionRequest, previousAnswerRequest } = info.related;
    const opening = requests.get(info.project + '/' + originalQuestionRequest);
    const priorAnswer = requests.get(info.project + '/' + previousAnswerRequest);
    if (opening?.kind !== 'opening' || priorAnswer?.kind !== 'answer' ||
        new Set([info.request, originalQuestionRequest, previousAnswerRequest]).size !== 3) {
      issue.push({ type: 'studio-reanswer-lineage-mismatch', request: key, source: info.events[0].source });
    }
    const inspectionSource = requestPath + '/inspection.json';
    const resultSource = requestPath + '/result.json';
    const inspection = read(inspectionSource);
    const result = read(resultSource);
    const terminal = info.events.findLast(event => event.event === 'receipt');
    if (inspection?.requestId === info.request && inspection.meter?.complete === true) {
      compare('studio-request-inspection/' + key, inspectionSource, inspection.meter, rows);
    }
    if (inspection?.requestId !== info.request || inspection?.meter?.complete !== true ||
        result?.state !== terminal.status || inspection?.status !== terminal.status ||
        result?.failure?.code !== terminal.failure || inspection?.failure?.code !== terminal.failure ||
        count(result?.failure?.status) !== terminal.httpStatus || count(inspection?.failure?.status) !== terminal.httpStatus) {
      issue.push({ type: 'studio-reanswer-terminal-mismatch', request: key, inspectionSource, resultSource });
    }
  }
}
const openingText = new Map();
for (const info of requests.values()) {
  if (info.kind !== 'opening') continue;
  const source = evidencePath('studio/' + info.caseId + '/requests/' + info.request + '/intent.json');
  const intent = read(source, true);
  if (typeof intent?.body?.text !== 'string') continue;
  const hash = digest(intent.body.text);
  const appearances = openingText.get(hash) ?? [];
  appearances.push({ request: info.request, project: info.project, source, calls: info.actual.calls, tokens: info.actual.knownTokens });
  openingText.set(hash, appearances);
}
const repeatedOpeningText = [...openingText].filter(([, appearances]) => appearances.length > 1)
  .map(([sha256, appearances]) => ({ sha256, appearances }));

const processStarts = [...allEvidence, scratch + '/studio-launch.jsonl'].filter(file =>
  /\/studio-launch(?:-\d+(?:-before-stop)?)?\.jsonl$/.test(file) && inPlace(file))
  .map(source => ({ source, events: readLines(source).map(({ row, ref }) => ({
    source: ref, at: row.at ?? null, event: row.event ?? null, instance: row.id ?? null, pid: count(row.pid),
  })) }));
const blockedSource = evidencePath('visual/live-second-kXclTB/blocked.json');
const blocked = read(blockedSource);
const newPlan = evidencePath('outcome-review/new-requests.json');
const newRequests = read(newPlan);
const browserAnswer = scratch + '/live-4385/points-r5-answer-attempt.json';
const answer = read(browserAnswer);

const report = {
  schema: 'aisep-intent-ui-meter-audit/1', startedAt, finishedAt: new Date().toISOString(),
  monetaryAmount: null, totals: totals(paid), sections, thirdPhases, comparisons, expectationCorrections, platformFacts,
  coverage: {
    usageFiles, usageRows, matchedLaunches: launches.filter(row => row.status === 'matched').length,
    studioMirroredRows: paid.filter(row => row.refs.some(ref => ref.origin === 'archive') &&
      row.refs.some(ref => ref.origin === 'original')).length,
    studioArchiveOnlyRows: archiveOnly.length, studioUnarchivedRows: unarchived.length,
    excludedRows: excluded.length, explicitReuseRows: reuses.length, matchedReuseRows: reuses.filter(row => row.verified).length,
  },
  openWork: {
    newPlan, plannedCases: Array.isArray(newRequests) ? newRequests.length : null,
    offlineReplay, offlineNewCalls: count(replay?.newCalls),
    outcome: outcomeTotals,
    twoReadings: readingsTotals,
    twoReadingsTransfer: readingsTransfer,
    visualReruns: rerunVisualTotals,
    blockedVisual: { source: blockedSource, status: blocked?.status ?? null, actualCalls: count(blocked?.actualCalls) },
  },
  browserAnswer: { source: browserAnswer, project: answer?.project ?? null, cardId: answer?.cardId ?? null, at: answer?.at ?? null,
    simulated: answer?.simulatedAnswer === true },
  unknown, issue, attempts, failures, validationFailures, excluded, reuses, visualReplay, launches, stops,
  studio: { requests: [...requests.values()], processStarts, archiveOnly, unarchived, repeatedOpeningText }, sources,
};

if (args[0] === '--delta') {
  const stage = read(evidencePath('final-audit/stage.json'));
  if (stage?.schema !== report.schema) throw new Error('Missing or unsupported stage.json baseline');
  const old = new Map(stage.attempts.map(row => [row.id, row]));
  const current = new Map(attempts.map(row => [row.id, row]));
  const added = paid.filter(row => !old.get(row.id)?.confirmed);
  const removed = stage.attempts.filter(row => row.confirmed && !current.get(row.id)?.confirmed);
  const changed = paid.filter(row => old.get(row.id)?.confirmed && JSON.stringify(row.meter) !== JSON.stringify(old.get(row.id).meter))
    .map(row => ({ id: row.id, before: old.get(row.id).meter, after: row.meter }));
  const archiveUpdates = paid.filter(row => old.get(row.id)?.confirmed &&
    JSON.stringify(row.refs) !== JSON.stringify(old.get(row.id).refs)).map(row => ({ id: row.id, refs: row.refs }));
  const addedBySegment = Object.fromEntries([...new Set(added.map(row => row.segment))].sort()
    .map(segment => [segment, totals(added.filter(row => row.segment === segment))]));
  const resolvedUnknown = stage.unknown.filter(entry => !unknown.some(other =>
    other.type === entry.type && other.source === entry.source && other.id === entry.id));
  report.delta = { baselineAt: stage.finishedAt, baselineTotals: stage.totals, added: totals(added), addedBySegment,
    addedIds: added.map(row => row.id), removed, changed, archiveUpdates, resolvedUnknown };
}
if (args[0] === '--summary') {
  const { attempts: _attempts, sources: _sources, studio, excluded: _excluded, reuses: _reuses, launches: _launches, ...summary } = report;
  console.log(JSON.stringify({ ...summary, studioRequests: studio.requests.map(({ project, request, caseId, kind, actual, missingClientResult, related, events }) =>
    ({ project, request, caseId, kind, actual, missingClientResult, related,
      lastReportedFailure: events.findLast(event => event.failure) })), processStarts: studio.processStarts }, null, 2));
} else {
  console.log(JSON.stringify(report, null, 2));
}
