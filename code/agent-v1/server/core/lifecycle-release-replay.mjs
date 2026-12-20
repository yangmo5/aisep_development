// Move the expensive immutable release replay off the HTTP event loop. Freshness
// and current approval are still checked by the existing lifecycle readers.
import fs from 'node:fs';
import path from 'node:path';
import {primeRequirementsReleaseReadScope, verifyRequirementsRelease} from '../requirements/space/requirements-release.mjs';
import {readSpaceRecord} from '../requirements/space/space-store.mjs';
import {workingIdentity} from '../requirements/space/hci/governance.mjs';

const baselinePattern = /^baseline\.requirements\.[a-f0-9]{24}$/u;
export async function primeLifecycleReleaseRead(projectDir, project, previousBaselineId) {
  const directory = path.join(projectDir, 'dsl', 'requirement-space', 'requirements-release', 'versions');
  let names;
  try {names = fs.readdirSync(directory);}
  catch (error) {if (error.code === 'ENOENT') return {primed:0}; throw error;}
  const adopted = project?.rdlMode?.packageIdentity?.baselineId;
  const space = readSpaceRecord(projectDir)?.space;
  const working = space ? workingIdentity(space) : null;
  // Match lifecycle ordering: working-version match first, then confirmation
  // time. File timestamps are unrelated to the confirmed requirements version.
  const metadata = names.filter(name => name.endsWith('.json') && baselinePattern.test(name.slice(0, -5)))
    .flatMap(name => {
      try {
        const {confirmation} = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
        return [{name, confirmation}];
      } catch {return [];}
    });
  const matches = item => item.confirmation?.workingRevision === working?.revision && item.confirmation?.workingHash === working?.hash;
  const selected = metadata.sort((left, right) =>
    Number(matches(right)) - Number(matches(left))
    || String(right.confirmation?.confirmedAt ?? '').localeCompare(String(left.confirmation?.confirmedAt ?? '')));
  const requestFor = name => {
    try {
      const record = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
      return {bundle:record.bundle, options:{expectedHash:record.hash, expectedBaselineId:name.slice(0, -5), allowLegacy:true}};
    } catch {return null; /* Existing lifecycle readers report unreadable release evidence. */}
  };
  let {primed} = await primeRequirementsReleaseReadScope([], {workerOnly:true, sharedReplay:true});
  // Lifecycle stops at the first valid release even when its source is stale.
  // Replay historical fallback only when that release itself fails validation.
  // Keep metadata, not full bundles, while walking arbitrary release history.
  for (const {name} of selected) {
    const request = requestFor(name);
    if (!request) continue;
    primed += (await primeRequirementsReleaseReadScope([request], {workerOnly:true, sharedReplay:true})).primed;
    if (verifyRequirementsRelease(request.bundle, request.options).valid) break;
  }
  // A change plan needs the last distinct published baseline, which may be
  // older than the latest confirmation. Its pin is checked by the reader.
  if (baselinePattern.test(previousBaselineId ?? '') && previousBaselineId !== adopted) {
    const request = requestFor(previousBaselineId + '.json');
    if (request) primed += (await primeRequirementsReleaseReadScope([request], {workerOnly:true, sharedReplay:true})).primed;
  }
  // The bounded scope may evict earlier fallback results. Prime adopted evidence
  // last so source/authorization readers always receive its exact replay too.
  if (baselinePattern.test(adopted ?? '')) {
    const request = requestFor(adopted + '.json');
    if (request) primed += (await primeRequirementsReleaseReadScope([request], {workerOnly:true, sharedReplay:true})).primed;
  }
  return {primed};
}
