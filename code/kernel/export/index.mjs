import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateContract } from '../runtime/contract.mjs';
import { digest } from '../runtime/storage.mjs';
import { checkResources } from '../client/page.mjs';
import { describeRelease, manifestFile, releasePaths } from './release-record.mjs';
export { resealReleaseManifest } from './release-record.mjs';
import { HANDOFF_STRATEGIES, readHandoffManifest, runReleaseAcceptance, writeHandoffBundle } from './handoff.mjs';
export { HANDOFF_FORMAT, HANDOFF_STRATEGIES, readHandoffManifest, runReleaseAcceptance, writeHandoffBundle } from './handoff.mjs';

const json = data => JSON.stringify(data, null, 2) + '\n';

function releaseExpectations(verification) {
  const scenarios = verification?.scenarios.filter(s => verification.passedIds.includes(s.id)) ?? [];
  const cited = new Set(scenarios.flatMap(s => s.sources));
  // Preserve the origin of a corrected refusal without exporting trial data,
  // failed rows or unverified scenarios as executable acceptance tests.
  const denialDifferences = (verification?.denialDifferences ?? []).map(({scenario,step,expected,actual}) =>
    ({scenario,step,expectedCode:expected.code,actualCode:actual.code}));
  const unresolvedScenarios = (verification?.scenarios ?? []).filter(s => !verification.passedIds.includes(s.id))
    .map(({id}) => ({scenario:id,steps:(verification.disagreements ?? []).filter(d => d.scenario===id)
      .map(d => d.step).filter(Number.isSafeInteger)}));
  return {
    now:verification?.now,
    sources:verification?.sources.filter(s => cited.has(s.id)) ?? [], scenarios,
    unresolved:unresolvedScenarios.length,
    ...(unresolvedScenarios.length && {unresolvedScenarios}),
    ...(denialDifferences.length && {denialDifferences}),
    ...((verification?.strictAligned===false || denialDifferences.length || unresolvedScenarios.length) && {strictAligned:false}),
  };
}

// Browsing and delivery resolve exactly the same source bytes without copying a trial directory.
export function releaseSources({ number, contract, html, extern = {}, verification }) {
  const hash = digest(contract);
  const paths = releasePaths(contract);
  const sources = new Map([
    ['contract.json', json(contract)], ['ui/index.html', html],
    ['tests/expectations.json', json(releaseExpectations(verification))],
    ['version.json', json({ number, hash })],
    ['README.md', readFileSync(new URL('README.md', import.meta.url), 'utf8')
      .replace('{{number}}', String(number)).replace('{{hash}}', hash)
      .replace('{{roles}}', contract.roles.map(id => '`' + id + '`').join('、')).replace('{{first}}', contract.roles[0])],
  ]);
  for (const [path, origin] of paths) {
    if (origin === 'reused') {
      const [folder, name] = path.split('/');
      const relative = folder === 'runtime' ? `../runtime/${name}` : folder === 'ui' ? `../client/${name}` : name;
      sources.set(path, readFileSync(new URL(relative, import.meta.url)));
    } else if (path.startsWith('extern/')) {
      const id = path.slice('extern/'.length, -'.mjs'.length);
      if (!Object.hasOwn(extern, id) || typeof extern[id] !== 'string' || !extern[id].trim())
        throw new Error('External source mismatch');
      sources.set(path, extern[id]);
    }
  }
  const manifest = describeRelease(number, hash, paths, path => sources.get(path));
  return { manifest, sources };
}

export function exportApplication(spec, destination, options = {}) {
  const { number, contract, html, extern = {} } = spec;
  validateContract(contract);
  checkResources(html);
  if (!Number.isSafeInteger(number) || number < 1 || contract.gaps.length || !/<html\b/iu.test(html) || !/<body\b/iu.test(html))
    throw new Error('Invalid release');
  const names = new Set([...contract.commands, ...contract.queries].flatMap(op => op.impl ? [op.impl.extern] : []));
  if (Object.keys(extern).length !== names.size) throw new Error('External source mismatch');
  const { manifest, sources } = releaseSources(spec);
  const directory = resolve(destination);
  const write = (path,data) => writeFileSync(join(directory,path),data,{flag:'wx'});
  mkdirSync(directory);
  try {
    for (const dir of ['runtime', 'ui', 'app', 'tests', ...(names.size ? ['extern'] : [])]) mkdirSync(join(directory, dir));
    for (const [path, bytes] of sources) write(path, bytes);
    write(manifestFile, json(manifest));
    const handoff = options.includeHandoff
      ? writeHandoffBundle(spec, directory, {
          strategy: options.strategy ?? HANDOFF_STRATEGIES.KERNEL_BACKED,
          customPrompt: options.customPrompt ?? '',
        })
      : null;
    const { hash, pageHash, uiHash, externHash, releaseHash } = manifest;
    return { directory, number, hash, pageHash, uiHash, externHash, releaseHash,
      ...(handoff ? { handoff: handoff.manifest } : {}),
      start: 'node app/server.mjs', acceptance: 'node tests/acceptance.mjs' };
  } catch (error) {
    rmSync(directory,{recursive:true,force:true});
    throw error;
  }
}
