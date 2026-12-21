import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKernelHttp } from '../http.mjs';

const fixtureUrl = new URL('./fixtures/board/L2.json', import.meta.url);
export const uiUrl = new URL('./fixtures/board/ui/index.html', import.meta.url);
export const contract = JSON.parse(readFileSync(fixtureUrl, 'utf8'));
export const actors = {
  a: { id: 'a', roles: ['student'] },
  b: { id: 'b', roles: ['student'] },
  t: { id: 't', roles: ['teacher'] },
};
export async function started(t, spec = contract) {
  const dir = mkdtempSync(join(tmpdir(), 'rdl-k-http-'));
  const app = createKernelHttp({ contract: spec, filename: join(dir, 'board.sqlite'), uiFile: fileURLToPath(uiUrl), actors });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await app.listen(0);
  return app;
}
