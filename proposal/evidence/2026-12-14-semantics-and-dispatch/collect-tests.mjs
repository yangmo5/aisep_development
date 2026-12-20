// Preserve the interrupted suite, targeted retest and full rerun as distinct observations.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
function summary(name) {
  const bytes=fs.readFileSync(path.join(process.env.TEMP,`aisep-v4-${name}.log`));
  const text=bytes.toString();
  const counts=Object.fromEntries([...text.matchAll(/^ℹ (\w+) ([0-9.]+)/gm)].map(m=>[m[1],+m[2]]));
  const exceptions=text.split(/\r?\n/).filter(x=>x.startsWith('﹣')||x.startsWith('✖ agent-v1'));
  return {sha256:createHash('sha256').update(bytes).digest('hex'),counts,exceptions};
}
const results={interrupted:summary('final3'),targeted:summary('v3-retest'),suite:summary('final4'),
  independent:summary('forum-hide'),delayedHttp:summary('http-long'),compatibility:summary('case-regression')};
fs.writeFileSync(new URL('regression.json',import.meta.url),JSON.stringify(results,null,2)+'\n',{flag:'wx'});
