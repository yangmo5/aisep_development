import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateContract } from '../runtime/contract.mjs';
import { digest } from '../runtime/storage.mjs';
import { inspectDatabase, migrate } from './migration.mjs';
import { contract, filename, root, version } from './local.mjs';

const reviews = join(root,'rehearsals');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file,'utf8'));
const save = (file,bytes) => writeFileSync(file,bytes,{flag:'wx',mode:0o600,flush:true});
function check(ok, code) { if (!ok) throw Object.assign(new Error(code),{code}); }
function offline(file) {
  for (const suffix of ['-wal','-shm','-journal']) check(!existsSync(file+suffix),'SIDECAR');
}
function previous(directory) {
  const folder = resolve(directory);
  const file = join(folder,'data','app.sqlite');
  offline(file);
  check(lstatSync(file).isFile(),'SOURCE');
  const spec = validateContract(json(join(folder,'contract.json')));
  const base = json(join(folder,'version.json'));
  check(Number.isSafeInteger(base.number) && base.number > 0 && base.number+1 === version.number &&
    base.hash === digest(spec) && version.hash === digest(contract),'VERSION');
  return {file,spec,base};
}
function verify(file,spec) {
  offline(file);
  using db = new DatabaseSync(file,{readOnly:true});
  return inspectDatabase(db,spec);
}
function fresh() {
  check(!existsSync(dirname(filename)), 'DESTINATION');
  check(digest(json(join(root,'version.json'))) === digest(version) && digest(json(join(root,'contract.json'))) === version.hash,'VERSION');
}

export function preview(directory,mapFile) {
  fresh();
  const {file,spec,base} = previous(directory);
  const mapping = mapFile ? json(resolve(mapFile)) : {};
  const stamp = sha(readFileSync(file));
  mkdirSync(reviews,{recursive:true,mode:0o700});
  const id = randomUUID(), folder = join(reviews,id), copy = join(folder,'app.sqlite');
  mkdirSync(folder,{mode:0o700});
  try {
    let stats;
    {
      using source = new DatabaseSync(file,{readOnly:true});
      check(source.prepare('PRAGMA journal_mode').get().journal_mode === 'delete','JOURNAL_MODE');
      inspectDatabase(source,spec);
      source.prepare('VACUUM INTO ?').run(copy);
    }
    {
      using draft = new DatabaseSync(copy);
      stats = migrate(draft,spec,contract,mapping);
    }
    check(digest(previous(directory).base) === digest(base) && stamp === sha(readFileSync(file)),'STALE');
    const review = {id,base,version,mapping,stamp,candidate:sha(readFileSync(copy)),stats};
    const proof = digest(review);
    save(join(reviews,proof+'.json'),JSON.stringify(review,null,2)+'\n');
    return {proof,from:base.number,to:version.number,stats};
  } catch (error) {
    rmSync(copy,{force:true});
    rmdirSync(folder);
    throw error;
  }
}

// Read the old file through one held descriptor. Closing a second handle during the
// transaction can release process-wide SQLite locks on POSIX systems.
export function upgrade(directory,proof) {
  fresh();
  check(/^[a-f0-9]{64}$/.test(proof),'PROOF');
  const review = json(join(reviews,proof+'.json'));
  check(digest(review) === proof && /^[a-f0-9-]{36}$/.test(review.id),'PROOF');
  const {file,spec,base} = previous(directory);
  check(digest(base) === digest(review.base) && digest(version) === digest(review.version),'VERSION');
  const copy = join(reviews,review.id,'app.sqlite');
  offline(copy);
  const candidate = readFileSync(copy);
  check(sha(candidate) === review.candidate,'CANDIDATE');
  const fd = openSync(file,'r');
  try {
    using source = new DatabaseSync(file);
    source.exec('BEGIN EXCLUSIVE');
    try {
      offline(file);
      const original = readFileSync(fd);
      check(sha(original) === review.stamp,'STALE');
      inspectDatabase(source,spec);
      const backup = `backups/V${base.number}-${randomUUID()}.sqlite`;
      mkdirSync(join(root,'backups'),{recursive:true,mode:0o700});
      const path = join(root,backup);
      save(path,original);
      verify(path,spec);
      check(sha(readFileSync(path)) === review.stamp,'BACKUP');
      // Publish a new, non-empty data directory in a single same-filesystem rename.
      // The prior release is never edited. A concurrently initialized target cannot be replaced.
      const stage = mkdtempSync(join(root,'.publish-'));
      const pending = join(stage,'app.sqlite');
      try {
        save(pending,candidate);
        const stats = verify(pending,contract);
        check(digest(stats) === digest(review.stats) && sha(readFileSync(pending)) === review.candidate,'CANDIDATE');
        fresh();
        offline(copy);
        check(digest(previous(directory).base) === digest(base),'VERSION');
        const pinned = fstatSync(fd,{bigint:true}), live = statSync(file,{bigint:true});
        check(live.dev === pinned.dev && live.ino === pinned.ino,'STALE');
        renameSync(stage,dirname(filename));
        return {version:version.number,backup,stats};
      } catch (error) {
        rmSync(pending,{force:true});
        rmdirSync(stage);
        throw error;
      }
    } finally { source.exec('ROLLBACK'); }
  } finally { closeSync(fd); }
}
