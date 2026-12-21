import { readFileSync } from 'node:fs';
import { openStorage } from '../runtime/storage.mjs';
import { now } from './example.mjs';

export const fixture = new URL('./fixtures/board/', import.meta.url);
export const contract = JSON.parse(readFileSync(new URL('L2.json', fixture), 'utf8'));
export const actors = [{ id: 'b', roles: ['student'] }, { id: 't', roles: ['teacher'] }];

export function seed(filename, count) {
  const store = openStorage(contract, filename);
  try {
    store.transaction(() => {
      for (let id = 1; id <= count; id++) {
        const published = id <= count * 0.8;
        store.write('insert', 'message', undefined, {
          _id: id, _rev: published ? 2 : 1, _createdBy: 'a', _createdAt: now,
          body: `留言 ${id}`, status: published ? 'published' : 'pending',
        });
      }
    }, { write: true });
  } finally { store.close(); }
}
