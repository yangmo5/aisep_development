// No networking or project commands. Select only known synthetic rows and boolean comparisons.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, bodies, source, requireFact } from './trial-scope.mjs';
const phase = process.argv[2];
requireFact(['before','after'].includes(phase), 'expected-before-or-after');
const { project, dataRoot } = await source('advice');
const file = join(dataRoot,'projects',project.id,'kernel','working.sqlite');
requireFact(realpathSync.native(file) === file,'unexpected-database-path');
const stable = () => {
  requireFact(['-wal','-shm','-journal'].every(suffix => !existsSync(file+suffix)), 'database-in-use');
  const {size,mtimeMs,ino} = statSync(file);
  return [size,mtimeMs,ino].join('/');
};
const before = stable();
const db = new DatabaseSync(file, {readOnly:true,allowExtension:false});
let records;
try {
  const compare = db.prepare(`SELECT _id, body = ? AS bodyMatches, _createdBy = ? AS creatorMatches,
    LENGTH(_createdBy)>0 AS creatorStored FROM feedback WHERE _id = ?`);
  records = bodies.map((text, i) => {
    const actor = `member-${i+1}`;
    const row = compare.get(text, actor, i+1);
    return row ? { id:row._id, bodyMatches:row.bodyMatches===1, creatorStored:row.creatorStored===1,
      creatorMatches:row.creatorMatches===1, ...(row.creatorMatches===1 && {syntheticActor:actor}) } : {id:i+1, absent:true};
  });
} finally { db.close(); }
requireFact(stable() === before,'file-changed-during-check');
const report = { source:'read-only-synthetic-trial-sqlite', caseId:'advice', projectId:project.id, at:new Date().toISOString(),
  phase, browser:false, network:false, readOnly:true, unchangedSizeTimeAndFileId:true, table:'feedback', fields:['_id','body','_createdBy'],
  checks:'Only test whether the two known synthetic bodies and actors match. No other tables or rows.',records };
writeFileSync(join(root,'trials','advice',`storage-${phase}-${Date.now()}.json`),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
