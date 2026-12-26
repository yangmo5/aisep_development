import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { startTrial } from '../../../../code/kernel/gen/change.mjs';
import { digest } from '../../../../code/kernel/runtime/storage.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { evidence, hash, raw, read, rel, repo, save, sha, slot, workspace } from './paths.mjs';
import { bench, create, instance, journalFile, seed, working } from './studio.mjs';

const visual = join(workspace,'visual');
const provenance = read(join(visual,'second/candidate.json'));
const earlier = read(join(visual,'candidates/index.json'));
const previous = join(repo,'proposal/evidence/2026-12-23-intent-ui/studio');
const options = {
  expense:{ title:'部门报销本 · 视觉候选', original:'expense', source:provenance.origin,
    path:join(repo,provenance.snapshot), html:provenance.htmlSha256, contract:provenance.contractDigest,
    reference:join(visual,'second/candidate.json') },
  points:{ title:'乒乓球计分 · 视觉参考稿', original:'points-r5-live', source:'author-reference',
    ...earlier.find(item => item.name === 'score-design'),
    reference:join(visual,'candidates/index.json') },
  booking:{ title:'共享仪器预约 · 视觉参考稿', original:'lab-r3', source:'author-reference',
    ...earlier.find(item => item.name === 'booking-design'),
    reference:join(visual,'candidates/index.json') },
};

const fixtures = {
  expense:[],
  points:[],
  booking:[
    ['lab_member-1','registerInstrument',{name:'离心机 A'}],
    ['lab_member-1','registerInstrument',{name:'显微镜 B'}],
    ['lab_member-1','bookInstrument',{instrument:1,startTime:'2026-12-24T01:00:00.000Z',endTime:'2026-12-24T02:00:00.000Z'}],
  ],
};

await instance();
for (const [key, entry] of Object.entries(options)) {
  const destination = join(slot,`${key}.project.json`);
  const snapshot = key === 'expense' ? entry.path : join(visual,entry.path);
  const paths = ['contract','labels','design'].map(name=>join(snapshot,`${name}.json`));
  const [contract,labels,design] = paths.map(read);
  const page = join(snapshot,'ui/index.html');
  assert.equal(hash(page),entry.html);
  assert.equal(key === 'expense' ? digest(contract) : sha(JSON.stringify(contract)),entry.contract);
  if (existsSync(destination)) {
    const saved = read(destination);
    assert.equal((await bench(saved.id)).working.hash,digest(contract));
    console.log(JSON.stringify({key,link:saved.link,reused:true}));
    continue;
  }
  let verificationPaths;
  if (key === 'expense') {
    verificationPaths = [join(snapshot,'verification.json')];
    for (const [file, expected] of Object.entries(provenance.files)) assert.equal(hash(join(snapshot,file)),expected);
  } else {
    const verificationInputs = entry.archivedVerification.inputs;
    verificationPaths = Object.keys(verificationInputs).map(file => join(repo,file));
    for (const file of verificationPaths) assert.equal(hash(file),verificationInputs[rel(file)]);
  }
  const verification = Object.assign({},...verificationPaths.map(read));
  assert.ok(Array.isArray(verification.scenarios) && Array.isArray(verification.passedIds));
  const original = join(previous,entry.original);
  const turns = read(join(original,'receipt.json')).requests.map(({requestId}) => join(original,'requests',requestId,'turn.json'));
  const archived = turns.map(read);
  const record = await create(entry.title);
  const {id} = record;
  openKernel(contract,{filename:working(id)}).close();
  startTrial(working(id),{contract,labels,design,verification,html:raw(page)});
  save(journalFile(id),{authoring:'rdl',turns:archived});
  await seed(id,fixtures[key]);
  const view = await bench(id);
  assert.equal(view.current.number,1);
  assert.equal(view.current.request,archived.find(t=>t.initial).requestId);
  assert.equal(view.working.hash,digest(contract));
  const sourceFiles = [entry.reference,page,...paths,...verificationPaths,...turns];
  const manifest = {...record,sources:Object.fromEntries(sourceFiles.map(file=>[rel(file),hash(file)])),
    authoredBy:key === 'expense' ? 'DeepSeek draft with manual recovery' : 'author reference',
    archivedVerification:view.current.verification, sourceNote:key === 'points' ? 'second score draft did not complete the Chrome click' : undefined,
    calls:0,userConfirmation:false};
  save(destination,manifest);
  save(join(evidence,`visual-${key}.json`),manifest);
  console.log(JSON.stringify({key,link:record.link,passed:verification.passedIds.length,total:verification.scenarios.length}));
}
