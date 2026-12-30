import assert from 'node:assert/strict';
import test from 'node:test';
import { archivePlanForCurrentSources, archiveSourceMap } from '../ladder/l4/archive-source-map.mjs';

const current = [
  { id: 'cur-request', text: 'make a tool' },
  { id: 'cur-question', text: 'who can use it?' },
  { id: 'cur-answer', text: 'the owner can use it\nadmins can review it' },
];
const archived = [
  { id: 'old-request', text: 'make a tool' },
  { id: 'old-question', text: 'who can use it?' },
  { id: 'old-answer', text: 'the owner can use it\nadmins can review it' },
];

test('maps exact historical sources and remaps plans to current ids without assuming s1 names', () => {
  const map = archiveSourceMap(current, archived);
  assert.deepEqual([...map.entries()], [
    ['old-request', [0]],
    ['old-question', [1]],
    ['old-answer', [2]],
  ]);
  const plan = archivePlanForCurrentSources(JSON.stringify({
    scenarios: [{ id: 'one', sources: ['old-answer', 'old-request'] }],
  }), map, current);
  assert.deepEqual(JSON.parse(plan), {
    scenarios: [{ id: 'one', sources: ['cur-request', 'cur-answer'] }],
  });
});

test('maps the one known grouped answer source losslessly', () => {
  const groupedCurrent = [
    { id: 's1', text: 'request' },
    { id: 's2', text: 'question one' },
    { id: 's3', text: 'answer one' },
    { id: 's4', text: 'question two' },
    { id: 's5', text: 'answer two' },
  ];
  const groupedArchived = [
    { id: 'request', text: 'request' },
    { id: 'question-1', text: 'question one' },
    { id: 'answers', text: 'answer one\nquestion two\nanswer two' },
  ];
  const map = archiveSourceMap(groupedCurrent, groupedArchived);
  assert.deepEqual([...map.entries()], [
    ['request', [0]],
    ['question-1', [1]],
    ['answers', [2, 3, 4]],
  ]);
});

test('rejects ambiguous or lossy source lists', () => {
  assert.equal(archiveSourceMap(
    [{ id: 'a', text: 'same' }, { id: 'b', text: 'same' }],
    [{ id: 'old', text: 'same' }],
  ), null);
  assert.equal(archiveSourceMap(
    [{ id: 'a', text: 'one' }, { id: 'b', text: 'two' }],
    [{ id: 'old', text: 'one' }],
  ), null);
  assert.equal(archiveSourceMap(
    [{ id: 'a', text: 'one', options: [] }],
    [{ id: 'old', text: 'one' }],
  ), null);
  assert.equal(archiveSourceMap(
    [{ id: 'a', text: 'one' }],
    [{ id: 'old', text: 'one' }, { id: 'old', text: 'two' }],
  ), null);
});

test('fails closed on unknown, duplicate or multiply mapped archived ids', () => {
  const map = archiveSourceMap(current, archived);
  assert.throws(() => archivePlanForCurrentSources(
    JSON.stringify({ scenarios: [{ sources: ['missing'] }] }), map, current,
  ), /Unknown archived source id/);
  assert.throws(() => archivePlanForCurrentSources(
    JSON.stringify({ scenarios: [{ sources: ['old-request', 'old-request'] }] }), map, current,
  ), /duplicate/);
  assert.throws(() => archivePlanForCurrentSources(
    JSON.stringify({ scenarios: [{ sources: 'old-request' }] }), map, current,
  ), /sources/);
});

const sources = texts => texts.map((text, i) => ({id:`s${i+1}`, text}));
const pairs = [{question:'who?', answer:'owner'}, {question:'when?', answer:'after a review'}];
const then = sources(['request','who?','when?','owner\nafter a review','follow-up','revision']);
const now = sources(['request','who?','owner','when?','after a review','follow-up','revision']);

test('a grouped reply maps only to the answers of the recorded questions, keeping later revisions in order',()=>{
  const map=archiveSourceMap(now,then,pairs);
  assert.deepEqual([...map],[['s1',[0]],['s2',[1]],['s3',[3]],['s4',[2,4]],['s5',[5]],['s6',[6]]]);
  const raw=JSON.stringify({scenarios:[{id:'one',sources:['s4','s6']}]});
  assert.deepEqual(JSON.parse(archivePlanForCurrentSources(raw,map,now)).scenarios[0].sources,['s3','s5','s7']);
});

test('question provenance is accepted only at the recorded question positions',()=>{
  const tagged=now.map((source,i)=>i===1 || i===3 ? {...source,kind:'question'} : source);
  const map=archiveSourceMap(tagged,then,pairs);
  assert.deepEqual([...map],[['s1',[0]],['s2',[1]],['s3',[3]],['s4',[2,4]],['s5',[5]],['s6',[6]]]);
  const raw=JSON.stringify({scenarios:[{sources:['s4']}]});
  assert.deepEqual(JSON.parse(archivePlanForCurrentSources(raw,map,tagged)).scenarios[0].sources,['s3','s5']);
  assert.equal(archiveSourceMap(tagged,then),null);
  assert.equal(archiveSourceMap(tagged.map((item,i)=>i===2?{...item,kind:'question'}:item),then,pairs),null);
  assert.equal(archiveSourceMap(tagged.map((item,i)=>i===1?{...item,kind:'answer'}:item),then,pairs),null);
});

test('matching the same bag of words cannot validate changed question order, answers, or later feedback',()=>{
  const swap=(list,a,b)=>{const copy=structuredClone(list);[copy[a].text,copy[b].text]=[copy[b].text,copy[a].text];return copy;};
  for (const [actual,old,context] of [
    [now,swap(now,5,6)], [now,then], [now,swap(then,1,2),pairs], [swap(now,5,6),then,pairs],
    [swap(now,1,3),then,pairs], [now,then,pairs.slice(0,1)], [now,then,[...pairs].reverse()],
    [now,sources(['request','who?','owner\nwhen?\nafter a review','follow-up','revision']),pairs],
    [now,sources(['request','who?','when?','owner\nafter a review\nfollow-up','revision']),pairs],
    [now,then.map((s,i)=>i===3?{...s,extra:'changed'}:s),pairs],
  ]) assert.equal(archiveSourceMap(actual,old,context),null);
});

test('remapping a plan cannot silently remove duplicate JSON keys or accept invalid source indexes',()=>{
  const map=archiveSourceMap(current,archived);
  assert.throws(()=>archivePlanForCurrentSources('{"scenarios":[{"sources":["bad"],"sources":["old-request"]}]}',map,current),/Duplicate/);
  for (const indexes of [[],['0'],[-1],[1,1],[3]]) {
    const raw=JSON.stringify({scenarios:[{sources:['a']}]});
    assert.throws(()=>archivePlanForCurrentSources(raw,new Map([['a',indexes]]),current),/mapping/);
  }
});
