// One-off data correction: the first B run recorded the DSH usage object with the
// runtime's camelCase field names (inputTokens/outputTokens/totalTokens/cacheReadTokens)
// before the normalization fix. Recompute the summary fields from the recorded raw usage.
// No model calls; no rerun.
import path from 'node:path';
import {DATA_ROOT, readJson, writeJson} from './lib/util.mjs';

const file = path.join(DATA_ROOT, 'b-result.json');
const record = readJson(file, null);
if (!record?.result) throw new Error('b-result.json missing');
const raw = record.result?.usage?.raw ?? {};
const usage = {
  input: record.result.usage?.input ?? raw.inputTokens ?? null,
  output: record.result.usage?.output ?? raw.outputTokens ?? null,
  total: record.result.usage?.total ?? raw.totalTokens ?? null,
  cacheHit: record.result.usage?.cacheHit ?? raw.cacheReadTokens ?? null,
  messagesWithUsage: record.result.usage?.messagesWithUsage ?? record.result.usage?.messagesWithUsage ?? null,
  raw,
};
record.result.usage = usage;
if (record.result.session) {
  record.result.session.usageSummary = {input: usage.input, output: usage.output, total: usage.total,
    cacheHit: usage.cacheHit, messagesWithUsage: usage.messagesWithUsage};
}
writeJson(file, record);
console.log(`B usage normalized: input=${usage.input} output=${usage.output} total=${usage.total} cacheHit=${usage.cacheHit}`);
