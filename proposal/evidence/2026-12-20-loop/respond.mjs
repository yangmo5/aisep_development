import {load,save,dir} from './common.mjs';import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';import {join} from 'node:path';
const [tag,selectors]=process.argv.slice(2);const r=load(tag),item=load(r.dataset).items.find(i=>i.key===r.key),questions=r.turns[0].questions.map(q=>q.text);
const chosen=selectors.split(',');assert.equal(chosen.length,questions.length);
const texts=chosen.map(n=>n==='-'?'没有其他要求。':n==='='?item.first:n.split('+').map(i=>item.facts[Number(i)-1].answer).join(' '));
save(tag+'-answers',{key:item.key,questions,texts,selectors,notes:'Sealed answers only. No unasked facts or examples. = verbatim restatement, - no further requirements.'});console.log(tag,questions.map((q,i)=>q+': '+texts[i]));
