import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

export const evidenceRoot = import.meta.dirname;
export const repo = resolve(evidenceRoot, '../../..');
export const groups = ['A', 'B', 'C', 'D'];
export const draftArchive = 'diagnosis/new-draft';
export const openCountArchive = 'diagnosis/open-count';
export const openCountDraft = '1-draft';
export const openCountReviews = ['2-review', '3-combined'];
export const pilotIds = Object.freeze(['05', '06', '07', '09', '13', '16']);
export const pilotDraftSha256 = '338098dfdb0ff4c0b71ba11e9baa622ddb06738e6b9285ef3319fb48de6eaf9d';
export const requestProfile = Object.freeze({ model: 'deepseek-flash', effort: 'high', maxTokens: 32768 });
export const transportProfile = Object.freeze({ baseUrl: 'https://api.deepseek.com', timeoutMs: 120000, maxRetries: 0 });
export const transportFiles = ['code/kernel/gen/usage.mjs', 'code/agent-v1/server/model.mjs'];
export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const knownCount = value => Number.isSafeInteger(value) && value >= 0;
export const main = url => Boolean(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === url);
export const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

function optional(read, file) {
  try { return read(file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const optionalJson = file => optional(readJson, file);

const scopeName = /^([a-z0-9]+(?:[-_][a-z0-9]+)*)\/(dev|hold)$/u;

export function parseScope(scope) {
  if (scope === draftArchive || scope === openCountArchive) return { batch: 'diagnosis', split: 'dev' };
  const match = scopeName.exec(scope ?? '');
  if (!match) throw new Error('Expected batch/dev or batch/hold');
  return { batch: match[1], split: match[2] };
}

function requireFrozenHold(root, split, allowHold) {
  if (split === 'hold' && (!allowHold || !existsSync(join(root, 'final-candidate.json')))) throw new Error('Explicit hold access and a frozen candidate are required');
}

export function readCases(root, split, selection = 'all', { allowHold = false } = {}) {
  parseScope(`cases/${split}`);
  requireFrozenHold(root, split, allowHold);
  const file = `${split}.json`;
  const bytes = readFileSync(join(root, file));
  if (sha256(bytes) !== readJson(join(root, 'freeze.json')).sha256[file]) throw new Error(`Study changed: ${file}`);
  const rows = JSON.parse(bytes);
  if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== 'string' || !/^\d+$/u.test(row.id) || row.split !== split ||
    typeof row.text !== 'string' || !row.text.trim()) || new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new Error(`Invalid cases in ${file}`);
  }
  if (selection === 'all') return rows;
  const ids = new Set(selection.split(','));
  const selected = rows.filter(row => ids.has(row.id));
  if (!selected.length || selected.length !== ids.size) throw new Error('Unknown case selection');
  return selected;
}

function scopePath(root, scope) {
  parseScope(scope);
  return join(root, scope === draftArchive ? 'diagnosis' : scope);
}

export const scopeGroups = scope => scope === draftArchive ? ['new-draft'] : scope === openCountArchive ? [openCountDraft, ...openCountReviews] : groups;

export function caseDir(root, scope, group, id) {
  if (!scopeGroups(scope).includes(group) || typeof id !== 'string' || !/^\d+$/u.test(id) ||
    scope === openCountArchive && !pilotIds.includes(id)) throw new Error('Invalid group or case ID');
  return join(scopePath(root, scope), group, id);
}

export function readReceipt(root, scope, group, id, { allowHold = false } = {}) {
  requireFrozenHold(root, parseScope(scope).split, allowHold);
  const dir = caseDir(root, scope, group, id);
  const names = optional(readdirSync, dir) ?? [];
  const result = optionalJson(join(dir, 'result.json'));
  const inputs = new Map();
  const failures = new Set();
  const usage = [];
  // Individual reuse records survive an interrupted run, before result.json exists.
  const pins = new Map();
  const conflictingPins = new Set();
  function remember(num, pin) {
    if (pins.has(num) && !isDeepStrictEqual(pins.get(num), pin)) conflictingPins.add(num);
    pins.set(num, pin);
  }
  for (const pin of result?.shared ?? []) remember(pin.num, pin);
  for (const name of names) {
    const input = /^input-(\d+)\.json$/u.exec(name);
    const reuse = /^reuse-(\d+)\.json$/u.exec(name);
    const failure = /^(.+)-failure-(\d+)\.json$/u.exec(name);
    if (/^(?:launch|meter-stop)-\d+\.json$/u.test(name)) usage.push(readJson(join(dir, name)));
    if (input) inputs.set(Number(input[1]), readJson(join(dir, name)));
    if (reuse) remember(Number(reuse[1]), readJson(join(dir, name)));
    if (failure) failures.add(`${failure[1]}/${Number(failure[2]) - 1}`);
  }
  let invalidUsageLines = 0;
  const jsonl = optional(file => readFileSync(file, 'utf8'), join(dir, 'usage.jsonl')) ?? '';
  for (const line of jsonl.split(/\r?\n/u).filter(line => line.trim())) {
    try {
      const row = JSON.parse(line);
      if (!['start', 'call', 'stop'].includes(row?.event)) invalidUsageLines++;
      else usage.push(row);
    } catch {
      invalidUsageLines++;
    }
  }

  const byNumber = new Map();
  const disputed = new Set();
  for (const row of usage.filter(row => row.event === 'call')) {
    if (!knownCount(row.call) || row.call < 1) {
      invalidUsageLines++;
    } else if (byNumber.has(row.call)) {
      invalidUsageLines++;
      if (!isDeepStrictEqual(byNumber.get(row.call), row)) disputed.add(row.call);
    } else byNumber.set(row.call, row);
  }
  const calls = [...byNumber.values()].filter(row => !disputed.has(row.call)).sort((a, b) => a.call - b.call);
  const starts = usage.filter(row => row.event === 'start');
  const unsettled = starts.filter(row => !calls.some(call => call.call === row.call && call.stage === row.stage &&
    call.retry === row.retry && (call.inputSha256 === undefined || call.inputSha256 === row.inputSha256)));
  const available = calls.slice();
  const history = scope === draftArchive || scope === openCountArchive ? result?.history : undefined;
  const attempts = [...inputs].sort(([a], [b]) => a - b).map(([num, input]) => {
    const { stage, retry } = input;
    const failedValidation = failures.has(`${stage}/${retry}`);
    if (pins.has(num)) return { num, input, pin: pins.get(num), failedValidation };
    // Actual call numbers have no gaps for reuse. Stage/retry identify an attempt
    // even when a saved input was stopped before it reached the provider.
    const index = available.findIndex(row => {
      if (row.level !== id || row.stage !== stage || row.retry !== retry) return false;
      if (row.inputSha256 !== undefined && row.inputSha256 !== sha256(JSON.stringify(input))) return false;
      if (scope === openCountArchive) {
        const entries = Array.isArray(history) ? history.filter(entry => entry.call === num) : [];
        const [entry] = entries;
        return entries.length === 1 && num === row.call && entry.stage === stage && entry.retry === retry &&
          entry.inputSha256 === sha256(JSON.stringify(input));
      }
      if (!Array.isArray(history)) return true;
      const entries = history.filter(entry => entry.num === num);
      if (entries.length !== 1) return false;
      const [entry] = entries;
      return entry.call === row.call && entry.stage === stage && entry.retry === retry &&
        entry.sha256 === sha256(JSON.stringify([input.instruction, JSON.stringify(input.data)]));
    });
    const [usage] = index < 0 ? [] : available.splice(index, 1);
    return { num, input, usage, failedValidation };
  });
  return { scope, group, id, dir, result, pins, conflictingPins, attempts, calls, starts, failures, invalidUsageLines, unsettled,
    stops: usage.filter(row => row.event === 'stop'), source: optionalJson(join(dir, 'source.json')) };
}

export function readRaw(receipt, usage) {
  if (!knownCount(usage?.call) || usage.call < 1 || usage.output !== `raw/${String(usage.call).padStart(2, '0')}.txt`) return;
  return optional(file => readFileSync(file, 'utf8'), join(receipt.dir, usage.output));
}

function recorded(receipt, attempt, maxTokens, mode) {
  const { usage, input } = attempt ?? {};
  if (!usage || usage.mode !== mode || usage.level !== receipt.id || usage.error ||
    usage.model !== requestProfile.model || usage.reasoningEffort !== requestProfile.effort || usage.maxTokens !== maxTokens ||
    !knownCount(usage.tokens)) return;
  const raw = readRaw(receipt, usage);
  if (typeof raw !== 'string' || usage.rawSha256 !== undefined && sha256(raw) !== usage.rawSha256) return;
  return {
    raw, usage, input,
    proof: { scope: receipt.scope, group: receipt.group, id: receipt.id, sourceCall: usage.call,
      sourceInput: attempt.num, stage: input.stage, retry: input.retry, tokens: usage.tokens, maxTokens,
      inputSha256: sha256(JSON.stringify(input)), rawSha256: sha256(raw) },
  };
}

function original(receipt, attempt, maxTokens) {
  const hit = recorded(receipt, attempt, maxTokens, 'live');
  if (!hit || attempt.failedValidation || hit.usage.finish !== 'stop' || !hit.raw.trim()) return;
  const { input, raw } = hit;
  // The pipeline writes these checkpoints after accepting each product phase.
  // A later failure or missing final result does not invalidate that checkpoint.
  if (['C', 'D', 'new-draft', openCountDraft, ...openCountReviews].includes(receipt.group)) {
    if (input.stage === 'productDraft') {
      const draft = optional(file => readFileSync(file, 'utf8'), join(receipt.dir, 'product-draft.md')) ?? receipt.result?.productDraft;
      if (raw !== draft) return;
    } else if (input.stage === 'productReview') {
      const intake = optionalJson(join(receipt.dir, 'intake.json')) ?? receipt.result;
      let reviewed;
      try { reviewed = JSON.parse(raw); } catch { return; }
      if (!intake?.brief || typeof reviewed?.brief !== 'string' || reviewed.brief.trim() !== intake.brief) return;
      const questions = value => value?.decisions?.map?.(question => [question?.text, question?.options, question?.reason]);
      if (!Array.isArray(reviewed.decisions) || !isDeepStrictEqual(questions(reviewed), questions(intake))) return;
    }
  }
  return hit;
}

export function receiptReader(root, { allowHold = false } = {}) {
  const receipts = new Map();
  return (scope, group, id) => {
    if (parseScope(scope).split === 'hold' && !allowHold) return;
    const key = `${scope}/${group}/${id}`;
    if (!receipts.has(key)) receipts.set(key, readReceipt(root, scope, group, id, { allowHold }));
    return receipts.get(key);
  };
}

export function resolveReuse(read, receipt, attempt) {
  const { pin, num, input } = attempt;
  if (!pin || receipt.conflictingPins.has(num) || pin.num !== num || pin.stage !== input.stage || pin.retry !== input.retry) return;
  const scope = pin.scope ?? receipt.scope;
  const id = pin.id ?? receipt.id;
  if (!(scope === draftArchive || scope === openCountArchive || scopeName.test(scope)) || !scopeGroups(scope).includes(pin.group) ||
    typeof id !== 'string' || !/^\d+$/u.test(id) || scope === openCountArchive && !pilotIds.includes(id)) return;
  const source = read(scope, pin.group, id);
  const from = source?.attempts.find(row => row.usage?.call === pin.sourceCall);
  if (JSON.stringify(from?.input) !== JSON.stringify(input)) return;
  const max = pin.maxTokens ?? requestProfile.maxTokens;
  let hit;
  if (pin.kind === 'paired') {
    if (receipt.group !== 'D' || pin.group !== 'C' || receipt.scope !== scope || receipt.id !== id ||
      !receipt.source?.batch || !isDeepStrictEqual(source.source, receipt.source)) return;
    hit = recorded(source, from, max, source.source.mode);
  } else {
    hit = original(source, from, max);
  }
  if (hit && pin.tokens === hit.proof.tokens && pin.rawSha256 === hit.proof.rawSha256 &&
    (pin.sourceInput === undefined || pin.sourceInput === hit.proof.sourceInput) &&
    (pin.inputSha256 === undefined || pin.inputSha256 === hit.proof.inputSha256)) return hit;
}

// C and D share the same draw even when the parser rejects it. The frozen
// reader sees the original finish reason and follows its normal repair path.
export function pairedReply(read, receipt, input) {
  const attempt = receipt.attempts.find(row => JSON.stringify(row.input) === JSON.stringify(input));
  if (!attempt) return;
  if (attempt.pin) return resolveReuse(read, receipt, attempt);
  const hit = recorded(receipt, attempt, requestProfile.maxTokens, receipt.source.mode);
  if (hit) return { ...hit, proof: { ...hit.proof, kind: 'paired' } };
}

export function successfulReply(read, receipt, input, maxTokens = requestProfile.maxTokens) {
  const serial = JSON.stringify(input);
  for (const attempt of receipt.attempts) {
    if (attempt.failedValidation || JSON.stringify(attempt.input) !== serial) continue;
    const hit = attempt.pin ? resolveReuse(read, receipt, attempt) : original(receipt, attempt, maxTokens);
    if (hit?.proof.maxTokens === maxTokens) return hit;
  }
}

export function archives(root, scope, { allowHold = false } = {}) {
  requireFrozenHold(root, parseScope(scope).split, allowHold);
  if (scope === openCountArchive) return pilotIds.map(id => ({ scope, group: openCountDraft, id }));
  return (scope === draftArchive ? ['new-draft'] : ['C', 'D']).flatMap(group => {
    const dir = join(scopePath(root, scope), group);
    const entries = optional(file => readdirSync(file, { withFileTypes: true }), dir) ?? [];
    return entries.filter(entry => entry.isDirectory() && /^\d+$/u.test(entry.name))
      .map(entry => ({ scope, group, id: entry.name }));
  });
}
