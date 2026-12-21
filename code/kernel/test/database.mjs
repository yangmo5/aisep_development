import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export { rowHashes } from '../row-hashes.mjs';

export function tempFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rdl-k-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'test.sqlite');
}
