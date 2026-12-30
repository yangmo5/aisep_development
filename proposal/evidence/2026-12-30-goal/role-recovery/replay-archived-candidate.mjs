// Offline recovery of the saved L2 candidate from the read-only L1 copy.
// Both verifier responses below are hand-authored synthetic controls, not model
// calls or user approval; the old and new contracts execute in real Kernels.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { createCoordLedger } from '../../../../code/kernel/gen/coord-ledger.mjs';
import { healPreservationRegression } from '../../../../code/kernel/gen/plan-and-revise.mjs';
import { reusableRoleCommands } from '../../../../code/kernel/gen/expectation-role-evidence.mjs';
import { createMeter } from '../../../../code/kernel/gen/usage.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const evidence = dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const copy = read(join(evidence,'copy-inspection.json')).copy;
const dir = join('E:/AISEP_New/tmp/goal-20261230/role-recovery', `archived-replay-${randomUUID()}`);
mkdirSync(dir);
const live = process.argv.includes('--live');
const meter = live ? createMeter(dir) : null;
const askLive = meter?.forLevel('H5-archived-role-recovery');
const failed = join(copy,'kernel','5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a');
const previous = version(join(copy,'kernel','working.sqlite'));
const plan = read(join(failed,'expectations.json'));
const comparison = read(join(failed,'comparison.json'));
const candidate = { contract:read(join(failed,'contract.json')), extern:{}, report:read(join(failed,'replay.json')),
  verification:{ ...plan, ...comparison } };
const sources = plan.sources.map(({ text, kind }) => ({ text, ...(kind && { kind }) }));
const currentIds = read(join(failed,'preservation-expectation-input.json')).focus.currentSourceIds;
const originals = currentIds.map(id => plan.sources.find(source => source.id === id).text);
let error;
try { preserveBusiness(previous,candidate,{ originals }); } catch (caught) { error = caught; }
if (error?.diagnostic?.reason !== 'UNVERIFIED_ROLE' || error.diagnostic.rule !== 'commands.deleteMessage')
  throw Error(`Original candidate reached a different boundary: ${error?.code ?? 'none'} ${JSON.stringify(error?.diagnostic)}`);
const current = id => plan.sources.find(source => source.id === id).text;
const extra = { actors:{ teacher:{ roles:['teacher'] }, student:{ roles:['member'] } },
  roleEvidence:[{ role:'teacher', effect:'allow', source:'s6', quote:'作者可以删自己的留言，不能删别人的。' }],
  scenarios:[{ id:'teacherAuthorReadback', sources:['s6',...currentIds], steps:[
    { actor:'teacher', command:'postMessage', input:{ content:'老师自己的待审留言' }, expect:{ id:1 } },
    { actor:'student', command:'postMessage', input:{ content:'另一位作者的待审留言' }, expect:{ id:2 } },
    { actor:'teacher', command:'deleteMessage', input:{ id:2 }, expect:{ reject:'GUARD' } },
    { actor:'teacher', query:'listPendingForReview', expect:{ rows:[
      { _id:1, content:'老师自己的待审留言', _createdBy:'teacher', status:'pending' },
      { _id:2, content:'另一位作者的待审留言', _createdBy:'student', status:'pending' },
    ] } },
    { actor:'teacher', query:'listMyPending', expect:{ rows:[
      { _id:1, content:'老师自己的待审留言', _createdBy:'teacher', status:'pending' },
    ] } },
    { actor:'teacher', command:'deleteMessage', input:{ id:1 }, expect:{ id:1 } },
    { actor:'teacher', query:'listMyPending', expect:{ rows:[] } },
    { actor:'teacher', query:'listPendingForReview', expect:{ rows:[
      { _id:2, content:'另一位作者的待审留言', _createdBy:'student', status:'pending' },
    ] } },
  ] }] };
const base = { role:'teacher', operation:'deleteMessage', effects:[{ op:'delete', entity:'Message' }] };
const review = { policies:[
  { ...base, decision:'allow', scope:['eq',['row','_createdBy'],['actor.id']],
    citations:[{ source:'s6', quote:'作者可以删自己的留言，不能删别人的。' }] },
  { ...base, decision:'deny', scope:['ne',['row','_createdBy'],['actor.id']],
    citations:[{ source:'s6', quote:'不能删别人的。' }] },
  ...currentIds.map(id => ({ ...base, decision:'unchanged', citations:[{ source:id, quote:current(id) }] })),
], identities:[{ role:'teacher', citations:[{ source:'s7', quote:'学生和老师都可以发' },
  { source:'s11', quote:'新增“老师”角色' }] }] };
const calls = [], preservation = { status:'rejected', reason:error };
const reusable = reusableRoleCommands(previous,candidate,error.diagnostic);
const started = Date.now();
const result = await healPreservationRegression({ preservation, ledger:createCoordLedger(), lane:'lane-3-local-rule',
  totalPeerFixes:0, maxFixRounds:1, checked:candidate, initial:candidate, previous, sources, dir,
  orchestration:{ preserve:checked => preserveBusiness(previous,checked,{ originals }) },
  execution:{ ask:() => async (...args) => {
    const [_stage,_instruction,input] = args;
    if (calls.length >= 2) throw Object.assign(Error('H5_REVIEW_LIMIT'),{ code:'H5_REVIEW_LIMIT' });
    calls.push(input.kind ?? 'supplemental-expectations');
    if (live) return askLive(...args);
    return JSON.stringify(input.kind === 'role-command-source-review' ? review : extra);
  } }, async revise() { throw Error('Archived candidate must not be revised.'); },
});
const receipt = { mode:live ? 'archived candidate and L1 SQLite backup; live model via standard Studio meter, not user approval'
  : 'offline archived candidate and L1 SQLite backup; verifier and review responses are synthetic',
  copy, runDirectory:dir, originalDiagnostic:error.diagnostic, reusable,
  calls, wallMs:Date.now() - started, ...(meter && { usage:meter.summary() }),
  healed:result.healed, diagnostic:preservation.reason.diagnostic,
  addedPassed:result.checked?.verification?.passedIds?.includes('teacherAuthorReadback') ?? false,
  sourceReview:result.checked?.verification?.preservationRoleReview ?? null,
  preservation:result.preservation?.value?.preservation ?? null };
const output = live ? 'archived-live-review.json' : 'archived-candidate-replay-v2.json';
writeFileSync(join(evidence,output),JSON.stringify(receipt,null,2)+'\n',{ flag:'wx' });
console.log(JSON.stringify(receipt));
