// Offline diagnostic of the exact saved failed candidate. This is not a Studio preview or user approval.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const root = 'E:/AISEP_New/tmp/goal-20261230/board-round3';
const evidence = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/board-round3';
const candidate = `${root}/studio/projects/p_20261229_758d69/kernel/5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a/contract.json`;
const contract = JSON.parse(fs.readFileSync(candidate, 'utf8'));
const { openKernel } = await import(pathToFileURL(`${root}/snapshot-01/code/kernel/runtime/runtime.mjs`));
const teacher = { id: 'teacher-1', roles: ['teacher'] };
const author = { id: 'member-1', roles: ['member'] };
const other = { id: 'member-2', roles: ['member'] };
const outsider = { id: 'outsider-1', roles: ['outsider'] };
const k = openKernel(contract);
const post = (actor, content) => k.command('postMessage', actor, { content });
const read = (query, actor, id) => k.query(query, actor, {}, { id });
const teacherRecord = post(teacher, 'teacher pending');
const studentRecord = post(author, 'student pending');
const control = post(author, 'other pending');
const teacherId = teacherRecord.id, studentId = studentRecord.id, controlId = control.id;
const before = {
  teacherOwn: read('listMyPending', teacher, teacherId),
  otherStudent: read('listMessages', other, studentId),
  authorOwn: read('listMyPending', author, studentId),
  teacherStudent: read('listPendingForReview', teacher, studentId),
  outsider: read('listMessages', outsider, studentId),
};
const nonAuthorDelete = k.command('deleteMessage', other, { id: studentId });
const teacherDeleteOwn = k.command('deleteMessage', teacher, { id: teacherId });
const approve = k.command('approveMessage', teacher, { id: studentId });
const after = {
  otherStudent: read('listMessages', other, studentId),
  otherControl: read('listMessages', other, controlId),
  authorControl: read('listMyPending', author, controlId),
  teacherDeleted: read('listPendingForReview', teacher, teacherId),
};
k.close();
const report = { mode: 'offline replay of saved candidate; not a real preview', candidate,
  actors: { teacher, author, other, outsider }, created: { teacherRecord, studentRecord, control },
  before, nonAuthorDelete, teacherDeleteOwn, approve, after };
fs.writeFileSync(`${evidence}/l2-candidate-replay.json`, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ teacherDeleteOwn, nonAuthorDelete, approve, before, after }));
