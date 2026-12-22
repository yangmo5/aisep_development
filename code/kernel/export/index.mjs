import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateContract } from '../runtime/contract.mjs';
import { digest } from '../runtime/storage.mjs';
import { checkResources } from '../client/page.mjs';

// Only source artifacts listed here can enter a release. The caller supplies the adopted snapshot.
const runtime = ['contract.mjs','contract.schema.json','expression.mjs','extern.mjs','extern-worker.mjs','replay.mjs','runtime.mjs','storage.mjs','layout.mjs'];
const ui = ['aisep-base.css','aisep-client.js','page.mjs','protocol.mjs'];
const app = ['server.mjs','worker.mjs','accounts.mjs','local.mjs','cli.mjs','pages.mjs','login.html','migration.mjs','upgrade.mjs'];
export function exportApplication({ number, contract, html, extern = {}, verification }, destination) {
  validateContract(contract);
  checkResources(html);
  if (!Number.isSafeInteger(number) || number < 1 || contract.gaps.length || !/<html\b/iu.test(html) || !/<body\b/iu.test(html)) throw new Error('Invalid release');
  const names = new Set([...contract.commands,...contract.queries].flatMap(op=>op.impl ? [op.impl.extern] : []));
  if (Object.keys(extern).length !== names.size || [...names].some(id=>!Object.hasOwn(extern,id) || typeof extern[id] !== 'string' || !extern[id].trim())) throw new Error('External source mismatch');
  const directory = resolve(destination), hash = digest(contract);
  const scenarios = verification?.scenarios.filter(s => verification.passedIds.includes(s.id)) ?? [];
  const cited = new Set(scenarios.flatMap(s => s.sources));
  // Preserve the origin of a corrected refusal without exporting trial data,
  // failed rows or unverified scenarios as executable acceptance tests.
  const denialDifferences = (verification?.denialDifferences ?? []).map(({scenario,step,expected,actual}) =>
    ({scenario,step,expectedCode:expected.code,actualCode:actual.code}));
  const unresolvedScenarios = (verification?.scenarios ?? []).filter(s => !verification.passedIds.includes(s.id))
    .map(({id}) => ({scenario:id,steps:(verification.disagreements ?? []).filter(d => d.scenario===id)
      .map(d => d.step).filter(Number.isSafeInteger)}));
  const independent = {
    now:verification?.now,
    sources:verification?.sources.filter(s => cited.has(s.id)) ?? [], scenarios,
    unresolved:unresolvedScenarios.length,
    ...(unresolvedScenarios.length && {unresolvedScenarios}),
    ...(denialDifferences.length && {denialDifferences}),
    ...((verification?.strictAligned===false || denialDifferences.length || unresolvedScenarios.length) && {strictAligned:false}),
  };
  const copy = (src,path) => copyFileSync(new URL(src,import.meta.url),join(directory,path));
  const write = (path,data) => writeFileSync(join(directory,path),data,{flag:'wx'});
  const json = (path,data) => write(path,JSON.stringify(data,null,2)+'\n');
  mkdirSync(directory);
  try {
    for (const dir of ['runtime','ui','app','tests']) mkdirSync(join(directory,dir));
    for (const name of runtime) copy(`../runtime/${name}`,`runtime/${name}`);
    for (const name of ui) copy(`../client/${name}`,`ui/${name}`);
    for (const name of app) copy(name,`app/${name}`);
    copy('acceptance.mjs','tests/acceptance.mjs');
    json('tests/expectations.json',independent);
    if (names.size) mkdirSync(join(directory,'extern'));
    for (const id of names) write(`extern/${id}.mjs`,extern[id]);
    json('contract.json',contract);
    json('version.json',{number,hash});
    write('ui/index.html',html);
    const guide = readFileSync(new URL('README.md',import.meta.url),'utf8');
    write('README.md',guide.replace('{{number}}',String(number)).replace('{{hash}}',hash)
      .replace('{{roles}}',contract.roles.map(id=>'`'+id+'`').join('、')).replace('{{first}}',contract.roles[0]));
    return {directory,number,hash,start:'node app/server.mjs',acceptance:'node tests/acceptance.mjs'};
  } catch (error) {
    rmSync(directory,{recursive:true,force:true});
    throw error;
  }
}
