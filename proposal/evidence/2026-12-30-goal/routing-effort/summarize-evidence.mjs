// Rebuild a compact, independently checkable index without double-counting
// parallel calls, snapshots or the existing usage records.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = import.meta.dirname, studio = join(root, 'studio');
const data = join(root, 'isolated-data', 'studio');
function walk(dir) {
  return readdirSync(dir, { withFileTypes:true }).flatMap(entry => entry.isDirectory()
    ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);
}
const calls = [];
for (const file of [join(root, 'first-high', 'usage.jsonl'), ...walk(data).filter(name => name.endsWith('usage.jsonl'))]) {
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const entry = JSON.parse(line);
    if (entry.event === 'call') calls.push({ sample:file.includes('first-high') ? 'first-high' : 'studio', ...entry });
  }
}
const keys = calls.map(call => `${call.sample}:${call.level}:${call.call}`);
if (new Set(keys).size !== keys.length) throw new Error('Duplicate metered request identity');
const known = calls.reduce((sum, call) => sum + (call.tokens ?? 0), 0);
const wires = readdirSync(studio).filter(name => /^wire-\d+\.json$/u.test(name)).sort().map(name => {
  const request = JSON.parse(readFileSync(join(studio, name), 'utf8'));
  const number = Number(name.match(/\d+/u)[0]);
  const system = request.messages?.[0]?.content ?? '';
  const stage = system.includes('项目标题总结助手') ? 'title' : number === 1 ? 'productDraft'
    : number === 2 ? 'productReview' : number === 4 || number === 5 ? 'contract'
      : number === 6 ? 'expectation' : number === 7 ? 'ui' : 'unknown';
  return { number, stage, model:request.model, effort:request.reasoning_effort ?? request.thinking?.type ?? null,
    maxTokens:request.max_tokens };
});
const text = readFileSync(join(studio, 'http.jsonl'), 'utf8');
const events = text.split('\n').filter(Boolean).map(JSON.parse);
const actions = events.filter(item => item.path === 'kernel' && item.event === 'response' &&
  ['query','command'].includes(item.request?.method)).map(item => ({ at:item.at, actor:item.request.actor,
    method:item.request.method, id:item.request.id, input:item.request.input, status:item.body?.status,
    ...(item.body?.code && { code:item.body.code }), ...(item.body?.rows && { rows:item.body.rows }) }));
const booking = actions.filter(item => item.id === 'cCreateBooking');
const reads = actions.filter(item => item.id === 'qBookings');
const rejected = booking.find(item => item.input?.equipment === 1 && item.input?.startMin === 579);
const before = reads.filter(item => item.at < rejected.at).at(-1);
const after = reads.find(item => item.at > rejected.at);
const same = JSON.stringify(before?.rows) === JSON.stringify(after?.rows);
const first = JSON.parse(readFileSync(join(root, 'first-high', 'wire-01.json'), 'utf8'));
const second = JSON.parse(readFileSync(join(studio, 'wire-01.json'), 'utf8'));
const comparison = { sameModel:first.model === second.model,
  sameMessages:JSON.stringify(first.messages) === JSON.stringify(second.messages), sameSeed:first.seed === second.seed,
  sameMaxTokens:first.max_tokens === second.max_tokens, highEffort:first.reasoning_effort, lowEffort:second.reasoning_effort };
const result = { comparison, meteredCalls:calls, wireRequests:wires,
  titleCall:{ count:wires.filter(item => item.stage === 'title').length, usage:null, note:'not present in Kernel usage.jsonl' },
  knownTokens:known, totalTokens:null, unknownCalls:1, booking, beforeRejected:before, afterRejected:after,
  rejectedNoWrite:same, finalRead:reads.at(-1), humanApprovals:0 };
writeFileSync(join(root, 'verification.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ comparison, meteredRequests:calls.length, knownTokens:known,
  titleUsage:'unknown', rejectedNoWrite:same, finalBookingCount:reads.at(-1)?.rows?.length }));
