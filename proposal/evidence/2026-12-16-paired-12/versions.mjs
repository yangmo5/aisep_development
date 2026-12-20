import {read,put,data} from './base.mjs';import path from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
const samples=[];for(const k of ['P1nA','U3nA']){
 const r=read(`runs/${k}.json`);const dir=path.join(data,'studio',k,'projects',r.project,'dsl/requirement-space');const v=JSON.parse(fs.readFileSync(path.join(dir,'conversation.json'),'utf8')).turns.at(-1).result.meta.trialView;
 const raw=JSON.parse(r.requests[1].answer),issued=v.declaration.version,returned=raw.version;const diff=[...issued].flatMap((x,i)=>x===returned[i]?[]:[i+1]);const probe={run:k,issued,returned,differingPositions:diff,ok:v.ok,error:v.error?.code??null,generatedChars:{html:raw.html.length,css:raw.css.length,js:raw.js.length},responseTokens:r.requests[1].total};samples.push(probe);console.log(k,probe.error,probe.differingPositions)}
assert.deepEqual(samples.map(s=>s.differingPositions),[[64],[]]);put('view-version.json',samples);
