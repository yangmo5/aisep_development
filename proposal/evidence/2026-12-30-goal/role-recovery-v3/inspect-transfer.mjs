// Diagnostic only. Apply the saved, still-blocked candidate layout to an
// isolated SQLite copy to observe old records and role behavior. This is not a
// Studio preview, a policy decision, adoption, or user approval.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { transferLayout } from '../../../../code/kernel/runtime/layout.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const ev=dirname(fileURLToPath(import.meta.url)), read=file=>JSON.parse(readFileSync(file,'utf8'));
const source=read(join(ev,'../role-recovery/copy-inspection.json')).copy;
const original=join(source,'kernel','working.sqlite');
const candidate=read(join(source,'kernel','5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a','contract.json'));
const before=version(original).contract;
const root=join('E:/AISEP_New/tmp/goal-20261230/role-recovery-v3',`transfer-${randomUUID()}`);
mkdirSync(root,{recursive:true});
const filename=join(root,'isolated.sqlite');
{
  using db=new DatabaseSync(original,{readOnly:true});
  db.prepare('VACUUM INTO ?').run(filename);
}
const actors={author:{id:'member-1',roles:['member']},other:{id:'member-2',roles:['member']},
  teacher:{id:'teacher-1',roles:['teacher']},outsider:{id:'outsider-1',roles:['outsider']}};
const now='2026-12-30T00:00:00.000Z';
const oldRows={};
{
  using k=openKernel(before,{filename});
  for (const role of ['author','other','outsider']) oldRows[role]=k.query('listMessages',actors[role],{});
}
let layout;
{
  using db=new DatabaseSync(filename);
  db.exec('BEGIN IMMEDIATE');
  try {
    layout=transferLayout(db,before,candidate,{}, {actors:[actors.author,actors.other,actors.outsider],
      nextActors:Object.values(actors),now,trial:true});
    db.exec('COMMIT');
  } finally { if (db.isTransaction) db.exec('ROLLBACK'); }
}
const readNew=(k,who,id)=>k.query('listMessages',actors[who],{},...(id===undefined?[]:[{id}]));
const result={mode:'diagnostic transfer of a blocked candidate to an isolated database copy; no Studio preview or user approval',
  filename,layout,oldRows,after:{}};
{
  using k=openKernel(candidate,{filename});
  for (const role of Object.keys(actors)) result.after[role]=readNew(k,role);
  result.outsiderCommands={remove:k.command('deleteMessage',actors.outsider,{id:1}),
    post:k.command('postMessage',actors.outsider,{content:'隔离班外尝试'}),after:readNew(k,'other')};
  const post=k.command('postMessage',actors.author,{content:'隔离新留言'});
  result.newMessage={post,otherBefore:readNew(k,'other',post.id),
    authorPending:k.query('listMyPending',actors.author,{}, {id:post.id}),
    teacherQueue:k.query('listPendingForReview',actors.teacher,{}, {id:post.id}),
    otherDelete:k.command('deleteMessage',actors.other,{id:post.id})};
  result.newMessage.afterDenied=k.query('listPendingForReview',actors.teacher,{}, {id:post.id});
  result.newMessage.approve=k.command('approveMessage',actors.teacher,{id:post.id});
  result.newMessage.otherAfter=readNew(k,'other',post.id);
  result.newMessage.oldAfter=readNew(k,'other');
}
assert.deepEqual(oldRows.author.rows.map(row=>row._id),[1,2,3]);
assert.deepEqual(result.after.author.rows.map(row=>row._id),[1,2,3]);
assert.deepEqual(result.after.other.rows.map(row=>row._id),[1,2,3]);
assert.deepEqual(result.after.teacher.rows.map(row=>row._id),[1,2,3]);
assert.ok(result.after.author.rows.every(row=>row.status===null));
assert.equal(result.after.outsider.code,'ROLE');
assert.equal(result.outsiderCommands.remove.code,'ROLE');
assert.equal(result.outsiderCommands.post.code,'ROLE');
assert.deepEqual(result.outsiderCommands.after.rows,result.after.other.rows);
assert.deepEqual(result.newMessage.otherBefore.rows,[]);
assert.equal(result.newMessage.authorPending.rows.length,1);
assert.equal(result.newMessage.teacherQueue.rows.length,1);
assert.notEqual(result.newMessage.otherDelete.status,'ok');
assert.deepEqual(result.newMessage.afterDenied.rows,result.newMessage.teacherQueue.rows);
assert.equal(result.newMessage.approve.status,'ok');
assert.equal(result.newMessage.otherAfter.rows.length,1);
assert.equal(result.newMessage.oldAfter.rows.length,4);
const file=join(ev,`transfer-${randomUUID()}.json`);
writeFileSync(file,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({file,filename,oldIds:result.after.author.rows.map(row=>row._id),
  oldStatus:result.after.author.rows.map(row=>row.status),outsider:result.after.outsider.code,
  outsiderRemove:result.outsiderCommands.remove.code,outsiderPost:result.outsiderCommands.post.code,
  newId:result.newMessage.post.id,before:result.newMessage.otherBefore.rows.length,
  after:result.newMessage.otherAfter.rows.length,delete:result.newMessage.otherDelete.code},null,2));
