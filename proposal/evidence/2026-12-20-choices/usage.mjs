import {readdirSync} from 'node:fs';import {load,save,dir} from './common.mjs';
const all=readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>load(f.slice(0,-5)));
const calls=all.filter(x=>x.liveCalls>0).map(x=>({tag:x.tag,revision:x.revision,requests:x.liveCalls,total:x.knownTokens,missing:x.calls.filter(c=>c.tokens==null).length,ms:x.ms,status:x.turns.at(-1)?.status??x.error}));
const gemini=all.filter(x=>x.model?.startsWith('gemini-4-')).map(x=>({record:x.request,model:x.model,status:x.status,seconds:x.seconds,reported:x.usage?.total_tokens,turns:x.num_turns,continued:!!x.continued}));
const tally=rows=>({requests:rows.reduce((s,x)=>s+x.requests,0),tokens:rows.reduce((s,x)=>s+x.total,0),unknown:rows.reduce((s,x)=>s+x.missing,0),ms:rows.reduce((s,x)=>s+x.ms,0)});
const totals={development:tally(calls.filter(x=>/^(dev|scope|answerscope|retry)-/.test(x.tag))),holdout:tally(calls.filter(x=>/^(fresh|answerfresh)-/.test(x.tag))),opened:tally(calls.filter(x=>/^(words|answerwords|repeat)-/.test(x.tag))),all:tally(calls)};
console.log(totals,gemini.length);save(process.argv[2]??'usage',{totals,calls,gemini,notes:'Each real chat counted once. No prior-call costs added again. Summed per-stage times may overlap. Failed requests without usage stay unknown. Gemini continuation totals may include earlier turns and are reported separately.'});
