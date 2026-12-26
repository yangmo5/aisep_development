import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { digest } from '../../../../code/kernel/runtime/storage.mjs';
import { checkedInstance, deepLink, evidence, iso, journal, kernelDir, manifest, origin, projectDir, query,
  read, repo, report, sha, slot, usage, workbench, workingFile } from './fieldwork.mjs';

const [label] = process.argv.slice(2);
assert.match(label,/^[a-z][a-z0-9-]+$/u);
const instance = await checkedInstance();
const expected = ['live','before','expense','points','booking','fixed'];
const projects = {};
for (const key of expected) {
  if (!existsSync(join(slot,`${key}.json`))) continue;
  const { id, sources } = manifest(key);
  const view = await workbench(id);
  const spec = version(workingFile(id));
  const history = journal(id);
  const last = history.preview?.at(-1);
  const previewCopy = last && join(kernelDir(id),'previews',`${last.token}.sqlite`);
  const html = await fetch(deepLink(id),{ signal:AbortSignal.timeout(10_000) });
  const exports = join(projectDir(id),'exports');
  const examined = await html.text();
  assert.equal(html.status,200);
  assert.match(examined,/<div id="root">/u);
  const rows = ['before','live','fixed'].includes(key) ? Object.fromEntries(await Promise.all([
    ['claimant','colleague-1','myClaims'],['other','colleague-2','myClaims'],['manager','manager-1','pendingApprovals'],
  ].map(async ([name,actor,operation])=>[name,(await query(id,actor,operation)).rows]))) : undefined;
  projects[key] = { id, url:deepLink(id), basis:view.working, appearances:view.current.appearances ?? [],
    contract:digest(spec.contract), page:sha(spec.html), workingDb:sha(readFileSync(workingFile(id))),
    preview:view.preview && { request:view.preview.request, version:view.preview.number, contract:digest(view.preview.contract),
      page:sha(last.spec.html), database:sha(readFileSync(previewCopy)) },
    rows, modelCalls:usage(id).filter(item=>item.event==='call').length,
    exported:existsSync(exports) ? readdirSync(exports) : [],
    archiveMismatches:Object.entries(sources).filter(([file,hash])=>!existsSync(join(repo,file)) || sha(readFileSync(join(repo,file)))!==hash).map(([file])=>file),
  };
}
const rawLedger = usage(manifest('live').id);
const ledger = rawLedger.map(({ mode,level,stage,group,event,call,model,ms,retry,tokens,promptTokens,completionTokens,
  reasoningTokens,finish,error,transport,responseFailure,status,stop }) => ({ mode,level,stage,group,event,call,model,ms,
  retry,tokens,promptTokens,completionTokens,reasoningTokens,finish,error,transport,responseFailure,status,stop }));
const calls = ledger.filter(row=>row.event==='call');
const usageSummary = Object.fromEntries([...new Set(calls.map(row=>row.level))].map(level=>{
  const rows = calls.filter(row=>row.level===level);
  return [level,{ count:rows.length, retries:rows.filter(row=>row.retry>0).length,
    knownTokens:rows.reduce((sum,row)=>sum+(row.tokens ?? 0),0), unknown:rows.filter(row=>!Number.isInteger(row.tokens)).length,
    modelMs:rows.reduce((sum,row)=>sum+(row.ms ?? 0),0) }];
}));
const previousFile = join(evidence,'audit-before-recycle.json');
const previous = label !== 'before-recycle' && existsSync(previousFile) ? read(previousFile) : undefined;
const matchesPrevious = previous && Object.fromEntries(Object.entries(projects).map(([key,value])=>{
  const old = previous.projects[key];
  return [key,old.contract===value.contract && old.page===value.page && old.workingDb===value.workingDb &&
    digest(old.preview ?? null)===digest(value.preview ?? null) && digest(old.rows ?? null)===digest(value.rows ?? null)];
}));
report(`audit-${label}.json`,{ at:iso(),origin,instance,projects,matchesPrevious,usageSummary,ledger });
if (matchesPrevious) assert.ok(Object.values(matchesPrevious).every(Boolean),JSON.stringify(matchesPrevious));
assert.ok(Object.values(projects).every(project=>project.exported.length===0));
console.log(JSON.stringify({ origin, instance, users:Object.values(projects).map(({ id, url, basis, preview, modelCalls })=>
  ({ id,url,basis,preview:preview?.request,modelCalls })), matchesPrevious, usageSummary,
  knownTokens:calls.reduce((sum,row)=>sum+(row.tokens ?? 0),0) }));
