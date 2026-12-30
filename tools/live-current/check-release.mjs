// Compare a stopped, copied release against the actual currently running Studio.
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [rootArg, releaseArg, projectId, portArg = '4338'] = process.argv.slice(2);
if (!rootArg || !releaseArg || !/^p_\d{8}_[a-f0-9]{6}$/.test(projectId || '') || !/^\d+$/.test(portArg)) {
  throw new Error('Usage: node check-release.mjs RUNTIME RELEASE PROJECT_ID [STUDIO_PORT]');
}
const root = path.resolve(rootArg);
const release = path.resolve(releaseArg);
const modulePath = path.join(root, 'source', 'code', 'kernel', 'export', 'release-record.mjs');
const { inspectRelease } = await import(pathToFileURL(modulePath).href);
const inspected = inspectRelease(release);
if (inspected.integrity !== 'verified') throw new Error(`Release integrity is ${inspected.integrity}.`);
const response = await fetch(`http://127.0.0.1:${portArg}/api/projects/${projectId}/requirement-space/kernel?view=sources`,
  { signal: AbortSignal.timeout(10000) });
if (!response.ok) throw new Error('Cannot read the current Studio release identity.');
const studio = await response.json();
const expected = { number: studio.revision?.number, hash: studio.revision?.hash,
  pageHash: studio.revision?.pageHash, uiHash: studio.manifest?.uiHash,
  externHash: studio.manifest?.externHash, releaseHash: studio.manifest?.releaseHash };
const keys = Object.keys(expected);
const mismatches = keys.filter(key => !expected[key] || expected[key] !== inspected.manifest[key]);
if (mismatches.length) throw new Error(`Release does not match current Studio: ${mismatches.join(', ')}.`);
console.log(JSON.stringify({ integrity: inspected.integrity, ...expected }));
