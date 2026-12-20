// Read only the existing Studio display resources. Do not resubmit any trial or model request.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {read,has,hash,put,file,now} from '../base.mjs';
const rows=[];
for(const t of read('studio.json').projects){
  assert.match(t.id,/^p_20261216_[a-f0-9]{6}$/);
  const url=`http://127.0.0.1:4355/api/projects/${t.id}/requirement-space/dsl-translations?locale=zh-CN`;
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(res.status,200);
  const tr=await res.json();assert.equal(tr.locale,'zh-CN');assert.ok(Array.isArray(tr.entries));
  rows.push({run:t.run,project:t.id,locale:tr.locale,schema:tr.schema,count:tr.entries.length,hash:tr.contentHash});
}
const screenshots=['01-clinic.jpg','02-review.jpg','03-return.jpg','04-needs.jpg','review-observations.json'];
const captures=Object.fromEntries(screenshots.map(p=>[p,hash(file('ui',p))]));
const review=read('ui/review-observations.json');
assert.ok(review.reviewText.includes('起草验收条件')&&review.needsText.includes('Confirm vaccination order')&&!review.sameLandingCopy);
const path='ui/language-snapshot.json';if(!has(path))put(path,{at:now(),rows,captures});
const initial=read(path);assert.deepEqual(captures,initial.captures);assert.deepEqual(rows,initial.rows);
console.log({sample:rows.length,resources:rows.map(t=>t.count),screenshots:screenshots.length-1,distinctReview:true});
