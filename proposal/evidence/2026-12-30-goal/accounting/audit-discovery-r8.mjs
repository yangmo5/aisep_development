// Verify why discovered historical and inherited records are excluded.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '../../../..');
const label = process.argv[2];
if (!/^[a-z0-9-]+$/u.test(label ?? '') || process.argv.length !== 3) throw new Error('Provide the capture label');
const output = join(here, `r8-${label}`);
const discovery = JSON.parse(readFileSync(join(output, 'discovery.json'), 'utf8'));
const kept = readFileSync(join(output, 'per-request.jsonl'), 'utf8').split(/\r?\n/u).filter(Boolean).map(JSON.parse);
const byKey = new Map(kept.map(row => [row.key, row]));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const audits = [], issues = [];
for (const row of discovery.entries) {
  if (row.category === 'same-project-run-call-and-record') continue;
  if (row.category === 'unreviewed-live-record') {
    const match = row.path.match(/\/(proposal\/evidence\/2026-12-21-[^/]+\/.*\/usage\.jsonl)$/u);
    const source = match?.[1];
    if (!source || !existsSync(resolve(root, source))) { issues.push({ path:row.path, reason:'historical-source-not-found' }); continue; }
    const sourceSha256 = hash(readFileSync(resolve(root, source)));
    if (sourceSha256 !== row.sourceSha256) { issues.push({ path:row.path, source, reason:'historical-file-differs' }); continue; }
    audits.push({ path:row.path, line:row.line, source, sourceSha256, reason:'exact copy of dated 2026-12-21 archive' });
  } else if (row.category === 'same-record-hash-provenance-unconfirmed') {
    const original = byKey.get(row.matchingKnownKey);
    const archivePath = /^tmp\/goal-20261230\/(?:evolution-v3\/archive|role-recovery\/copy-[^/]+)\//u.test(row.path);
    if (!original || !archivePath || original.sourceSha256 !== row.sourceSha256) {
      issues.push({ path:row.path, reason:'copy-provenance-unconfirmed' }); continue;
    }
    audits.push({ path:row.path, line:row.line, source:original.source, sourceSha256:original.sourceSha256,
      reason:'complete ledger identical in documented archive/copy', knownKey:original.key });
  } else issues.push({ path:row.path, reason:row.category });
}
const result = { capturedAt:new Date().toISOString(), auditedRecords:audits.length,
  historicalRecords:audits.filter(x => x.reason.startsWith('exact copy')).length,
  inheritedRecords:audits.filter(x => x.reason.startsWith('complete ledger')).length,
  sources:['proposal/evidence/2026-12-30-goal/evolution-v3/receipt.md', 'proposal/evidence/2026-12-30-goal/role-recovery/receipt.md'],
  issues, audits };
writeFileSync(join(output, 'discovery-exclusions.json'), JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
console.log(JSON.stringify({ auditedRecords:result.auditedRecords, historicalRecords:result.historicalRecords,
  inheritedRecords:result.inheritedRecords, issues }, null, 2));
if (issues.length) process.exitCode = 1;
