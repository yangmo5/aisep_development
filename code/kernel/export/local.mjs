import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { digest } from '../runtime/storage.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { initializeAccounts } from './accounts.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const filename = join(root, 'data', 'app.sqlite');
export const externDir = join(root, 'extern');
export const contract = validateContract(JSON.parse(readFileSync(join(root, 'contract.json'), 'utf8')));
export const version = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
if (digest(contract) !== version.hash) throw new Error('Contract mismatch');

export function verifyDatabase(file) {
  using db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      db.prepare('SELECT hash FROM _meta').get()?.hash !== version.hash ||
      db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Invalid database');
  db.prepare('SELECT login, actor, salt, hash FROM _accounts LIMIT 0').all();
  for (const e of contract.entities) db.prepare(`SELECT _id FROM "${e.id}" LIMIT 0`).all();
}

export function initialize(file) {
  if (file === filename && !existsSync(file) && existsSync(join(root,'rehearsals'))) throw new Error('Upgrade pending');
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file)) verifyDatabase(file);
  openKernel(contract, { filename:file, externDir }).close();
  initializeAccounts(file);
}
