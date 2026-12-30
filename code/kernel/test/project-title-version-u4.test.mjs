import assert from 'node:assert/strict';
import test from 'node:test';
import { projectTitleForWorkingVersion } from '../../server/core/project-title-summarizer.mjs';

const turns = [
  { requestId: 'questions', status: 'clarification', finishedAt: '2026-01-01T00:00:00Z',
    result: { productDraft: '# 业务理解：轻量留言板\n\n初始构想' } },
  { requestId: 'initial', status: 'prototype', initial: true, intakeRequestId: 'questions',
    finishedAt: '2026-01-01T00:01:00Z', result: { title: '留言' } },
  { requestId: 'adopted', status: 'note', finishedAt: '2026-01-01T00:02:00Z' },
  { requestId: 'pending', status: 'clarification', finishedAt: '2026-01-01T00:03:00Z' },
];
const project = { title: '班级留言板与老师审核', titleSource: 'ai', titleUpdatedAt: '2026-01-01T00:03:01Z' };
const current = { request: 'adopted', number: 2 };
const display = (p = project, ts = turns, spec = current) => projectTitleForWorkingVersion(p, ts, spec).title;

test('legacy automatic title is recovered only from the adopted opening when its source is an unadopted turn', () => {
  assert.equal(display(), '轻量留言板');
  assert.equal(display({ ...project, title: '没有领域关键词的错误标题' }), '轻量留言板');
  assert.equal(display({ ...project, titleSource: 'user' }), project.title);
  assert.equal(display({ ...project, titleBasisRequestId: 'initial' }), project.title);
  assert.equal(display({ ...project, titleUpdatedAt: '2026-01-01T00:05:00Z' }), project.title);
  assert.equal(display(project, turns, { ...current, request: 'pending' }), project.title);
  assert.equal(display(project, turns, { ...current, appearances: ['pending'] }), project.title);
  assert.equal(display(project, turns, { ...current, request: 'unknown' }), project.title);
});

test('a linked prototype title is the fallback, while an unlinked candidate is never used', () => {
  const withoutHeading = structuredClone(turns);
  delete withoutHeading[0].result.productDraft;
  assert.equal(display(project, withoutHeading), '留言');
  delete withoutHeading[1].result.title;
  withoutHeading[3].result = { title: '尚未采用的新名称' };
  assert.equal(display(project, withoutHeading), project.title);
});
