import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../../server/index.mjs';
import { deriveFallbackPresentation } from '../dsl/presentation.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { exportApplication } from '../export/index.mjs';
import { fileHash } from '../export/release-record.mjs';
import { exportCurrent, ids, journal, postJson, previewChain, seedLibrary } from './kernel-library-fixture.mjs';

for (const native of [true, false]) test(`delivery matches actual ${native ? 'native presentation' : 'HTML'} bytes and keeps other versions and pages separate`, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-delivery-match-'));
  const app = createApp({ dataRoot:temp.path, engine:'v2', newTrialBackend:'kernel', loadEnv:false,
    modelClient:{ chat:async () => { throw Error('Unexpected model call'); } } });
  await app.listen({ port:0 });
  try {
    const project = (await (await postJson(app.baseUrl + '/api/projects', { title:'交付匹配对照' })).json()).project;
    const directory = app.store.projectDir(project.id);
    const fixture = seedLibrary(directory);
    if (native) {
      using db = new DatabaseSync(fixture.database);
      const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
      spec.labels = { title:'原生对照' };
      spec.presentation = deriveFallbackPresentation(spec.contract, spec.labels);
      // The saved HTML is intentionally stale: the export actually renders presentation.
      db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec));
    }
    const endpoint = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
    const sources = async params => {
      const response = await fetch(`${endpoint}/kernel?${new URLSearchParams({ view:'sources', ...params })}`);
      assert.equal(response.status, 200);
      return response.json();
    };
    const exported = await exportCurrent(endpoint, postJson);
    const actualHtml = readFileSync(join(exported.directory, 'ui', 'index.html'), 'utf8');
    const stored = (() => {
      using db = new DatabaseSync(fixture.database, { readOnly:true });
      return JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
    })();
    const expectedHtml = native ? renderPresentationHtml(stored) : stored.html;
    assert.equal(actualHtml, expectedHtml);
    if (native) assert.notEqual(actualHtml, stored.html);
    else assert.equal(actualHtml, stored.html);
    const folder = join(directory, 'exports');
    mkdirSync(folder, { recursive:true });
    const otherPage = exportApplication({ ...stored, number:1, html:actualHtml.replace('</body>', '<p>另一页面</p></body>') },
      join(folder, `V1-${randomUUID()}`));
    const otherVersion = exportApplication({ ...stored, number:2, html:actualHtml }, join(folder, `V2-${randomUUID()}`));
    const listing = await sources({});
    const page = await sources({ file:'ui/index.html' });
    assert.equal(fileHash(page.text), fileHash(actualHtml));
    assert.equal(page.hash, fileHash(actualHtml));
    assert.equal(listing.revision.pageHash, exported.pageHash);
    assert.equal(listing.manifest.releaseHash, exported.releaseHash);
    const matched = Object.fromEntries(listing.releases.map(release => [release.releaseHash, release.matches]));
    assert.equal(matched[exported.releaseHash], true);
    assert.equal(matched[otherPage.releaseHash], false);
    assert.equal(matched[otherVersion.releaseHash], false);
    assert.equal((await sources({ requestId:ids.adopted })).revision.pageHash, exported.pageHash);
    if (native) {
      const recipes = previewChain(fixture);
      const preview = recipes[0];
      preview.spec.labels = { title:'预览标签' };
      preview.spec.presentation = deriveFallbackPresentation(preview.spec.contract, preview.spec.labels);
      journal(fixture, { preview:recipes });
      const previewHtml = renderPresentationHtml(preview.spec);
      const previewPage = await sources({ requestId:ids.firstPreview, file:'ui/index.html', compare:'1' });
      assert.equal(fileHash(previewPage.text), fileHash(previewHtml));
      assert.equal(fileHash(previewPage.before), exported.pageHash);
      const changedPresentation = structuredClone(stored.presentation);
      changedPresentation.brandTitle = '另一原生页面';
      using db = new DatabaseSync(fixture.database);
      db.exec('CREATE TABLE IF NOT EXISTS _appearances(seq INTEGER PRIMARY KEY, version INTEGER NOT NULL, request TEXT NOT NULL UNIQUE, html TEXT NOT NULL, presentation TEXT) STRICT');
      db.prepare('INSERT INTO _appearances(version,request,html,presentation) VALUES(1,?,?,?)')
        .run(ids.appearance, stored.html, JSON.stringify(changedPresentation));
      const appearance = await sources({});
      assert.equal(appearance.revision.pageHash, fileHash(renderPresentationHtml({ ...stored, presentation:changedPresentation })));
      assert.notEqual(appearance.revision.pageHash, exported.pageHash);
      assert.equal(appearance.releases.find(release => release.releaseHash === exported.releaseHash).matches, false);
      assert.equal((await sources({ requestId:ids.adopted })).releases.find(release => release.releaseHash === exported.releaseHash).matches, true);
    }
  } finally {
    await app.close();
  }
});
