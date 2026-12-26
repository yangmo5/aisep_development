import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateContract, validValue } from '../runtime/contract.mjs';
import { insertsSupply } from '../runtime/layout.mjs';
import { digest, readRows } from '../runtime/storage.mjs';
import { inspectDatabase, migrate } from './migration.mjs';
import { contract, filename, root, version } from './local.mjs';

const reviews = join(root,'rehearsals');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = (file, code) => {
  try { return JSON.parse(readFileSync(file,'utf8')); }
  catch (error) {
    if (code && (error?.code === 'ENOENT' || error instanceof SyntaxError)) check(false, code);
    throw error;
  }
};
const readBytes = (file, code) => {
  try { return readFileSync(file); }
  catch (error) {
    if (code && error?.code === 'ENOENT') check(false, code);
    throw error;
  }
};
const save = (file,bytes) => writeFileSync(file,bytes,{flag:'wx',mode:0o600,flush:true});
function check(ok, code) { if (!ok) throw Object.assign(new Error(code),{code}); }
function offline(file) {
  for (const suffix of ['-wal','-shm','-journal']) check(!existsSync(file+suffix),'SIDECAR');
}
function previous(directory) {
  const folder = resolve(directory);
  const file = join(folder,'data','app.sqlite');
  offline(file);
  check(lstatSync(file, { throwIfNoEntry:false })?.isFile(),'SOURCE');
  const spec = validateContract(json(join(folder,'contract.json'), 'SOURCE'));
  const base = json(join(folder,'version.json'), 'VERSION');
  check(Number.isSafeInteger(base.number) && base.number > 0 && base.number+1 === version.number &&
    base.hash === digest(spec) && version.hash === digest(contract),'VERSION');
  return {file,spec,base};
}
// A matching contract hash and a physically intact SQLite file alone do not
// establish that every row, account, reference and sequence can be restored.
export function verifySnapshot(file,spec = contract) {
  offline(file);
  using db = new DatabaseSync(file,{readOnly:true,timeout:5000});
  check(db.prepare('PRAGMA journal_mode').get().journal_mode === 'delete','JOURNAL_MODE');
  db.prepare('SELECT login,actor,salt,hash FROM _accounts LIMIT 0').all();
  return inspectDatabase(db,spec);
}
function fresh() {
  check(!existsSync(dirname(filename)), 'DESTINATION');
  check(digest(json(join(root,'version.json'))) === digest(version) && digest(json(join(root,'contract.json'))) === version.hash,'VERSION');
}

// Describe the verified copy, without exposing row values or account data.
// Only identifiers from the validated destination contract enter the count.
function migrationImpact(db,before,mapping,stats) {
  return contract.entities.map(({id:entity,fields}) => {
    const rule = Object.hasOwn(mapping,entity) ? mapping[entity] : {};
    const from = before.entities.find(e => e.id === (rule.from ?? entity));
    const added = fields.filter(f => !from?.fields.some(old => old.id === f.id));
    const counts = added.map(f => `count(*)-count("${f.id}") AS "${f.id}"`);
    const missing = counts.length && stats.rows[entity]
      ? db.prepare(`SELECT ${counts.join(',')} FROM "${entity}"`).get() : null;
    const addedFields = added.map(field => {
      const source = !from ? 'empty' : Object.hasOwn(rule.set ?? {},field.id) ? 'mapping'
        : Object.hasOwn(field,'default') ? 'default' : stats.rows[entity] ? 'null' : 'empty';
      return {id:field.id,type:field.type,source,nulls:missing?.[field.id] ?? 0};
    });
    return {entity,from:from?.id ?? null,retained:stats.rows[entity],addedFields};
  });
}

// Explain an automatic transfer only after the kernel has rejected it and
// rolled back the copy. Never guess a rename, replace a value or retry a write.
function blockedFields(db,before) {
  const state = readRows(db,before.entities), blocked = [];
  for (const {id:entity,fields} of before.entities) {
    const rows = state[entity], to = contract.entities.find(e => e.id === entity);
    const issue = (field,reason,affected=rows.length) => blocked.push({entity,field,reason,affected});
    if (!to) {
      issue(null,'ENTITY_UNMAPPED');
      continue;
    }
    for (const previous of fields) {
      const field = to.fields.find(f => f.id === previous.id);
      if (!field) issue(previous.id,'FIELD_REMOVED');
      else if (field.type !== previous.type) issue(field.id,'FIELD_TYPE_CHANGED');
      else {
        const affected = rows.reduce((n,row) => n + Number(!validValue(field,row[field.id])),0);
        if (affected) issue(field.id,'INCOMPATIBLE_VALUE',affected);
      }
    }
    for (const field of to.fields) {
      if (field.required && !Object.hasOwn(field,'default') && !fields.some(f => f.id === field.id)) {
        if (rows.length) issue(field.id,'MISSING_INITIALIZER');
        else if (!insertsSupply(contract,entity,field.id)) issue(field.id,'MISSING_INSERT_VALUE');
      }
    }
  }
  return blocked;
}

export function preview(directory,mapFile) {
  fresh();
  const {file,spec,base} = previous(directory);
  const mapping = mapFile ? json(resolve(mapFile), 'MAPPING') : {};
  const stamp = sha(readBytes(file, 'SOURCE'));
  mkdirSync(reviews,{recursive:true,mode:0o700});
  const id = randomUUID(), folder = join(reviews,id), copy = join(folder,'app.sqlite');
  mkdirSync(folder,{mode:0o700});
  try {
    let stats,impact;
    {
      using source = new DatabaseSync(file,{readOnly:true});
      check(source.prepare('PRAGMA journal_mode').get().journal_mode === 'delete','JOURNAL_MODE');
      inspectDatabase(source,spec);
      source.prepare('VACUUM INTO ?').run(copy);
    }
    {
      using draft = new DatabaseSync(copy);
      try {
        stats = migrate(draft,spec,contract,mapping);
      } catch (error) {
        if (['TYPE','MAPPING'].includes(error.code) && mapping && !Object.keys(mapping).length) {
          const blocked = blockedFields(draft,spec);
          if (blocked.length) error.blocked = blocked;
        }
        throw error;
      }
      impact = migrationImpact(draft,spec,mapping,stats);
    }
    check(digest(previous(directory).base) === digest(base) && stamp === sha(readBytes(file, 'SOURCE')),'STALE');
    const review = {id,base,version,mapping,stamp,candidate:sha(readBytes(copy, 'CANDIDATE')),stats,impact};
    const proof = digest(review);
    save(join(reviews,proof+'.json'),JSON.stringify(review,null,2)+'\n');
    return {proof,from:base.number,to:version.number,stats,impact};
  } catch (error) {
    rmSync(folder,{recursive:true,force:true});
    throw error;
  }
}

// Read the old file through one held descriptor. Closing a second handle during the
// transaction can release process-wide SQLite locks on POSIX systems.
export function upgrade(directory,proof) {
  fresh();
  check(/^[a-f0-9]{64}$/.test(proof),'PROOF');
  const review = json(join(reviews,proof+'.json'), 'PROOF');
  check(digest(review) === proof && /^[a-f0-9-]{36}$/.test(review.id),'PROOF');
  const {file,spec,base} = previous(directory);
  check(digest(base) === digest(review.base) && digest(version) === digest(review.version),'VERSION');
  const copy = join(reviews,review.id,'app.sqlite');
  offline(copy);
  const candidate = readBytes(copy, 'CANDIDATE');
  check(sha(candidate) === review.candidate,'CANDIDATE');
  const fd = openSync(file,'r');
  try {
    using source = new DatabaseSync(file);
    source.exec('BEGIN EXCLUSIVE');
    let backupPath;
    try {
      offline(file);
      const pinned = fstatSync(fd,{bigint:true});
      const sameFile = () => {
        const live = statSync(file,{bigint:true});
        return live.dev === pinned.dev && live.ino === pinned.ino;
      };
      check(sameFile(),'STALE');
      const original = readFileSync(fd);
      check(sha(original) === review.stamp,'STALE');
      inspectDatabase(source,spec);
      const backup = `backups/V${base.number}-${randomUUID()}.sqlite`;
      mkdirSync(join(root,'backups'),{recursive:true,mode:0o700});
      const path = join(root,backup);
      save(path,original);
      backupPath = path;
      verifySnapshot(path,spec);
      check(sha(readFileSync(path)) === review.stamp,'BACKUP');
      // Publish a new, non-empty data directory in a single same-filesystem rename.
      // The prior release is never edited. A concurrently initialized target cannot be replaced.
      const stage = mkdtempSync(join(root,'.publish-'));
      const pending = join(stage,'app.sqlite');
      try {
        save(pending,candidate);
        const stats = verifySnapshot(pending);
        check(digest(stats) === digest(review.stats) && sha(readFileSync(pending)) === review.candidate,'CANDIDATE');
        fresh();
        offline(copy);
        check(digest(previous(directory).base) === digest(base),'VERSION');
        check(sameFile(),'STALE');
        renameSync(stage,dirname(filename));
        backupPath = undefined;
        return {version:version.number,backup,stats};
      } catch (error) {
        rmSync(stage,{recursive:true,force:true});
        throw error;
      }
    } catch (error) {
      if (backupPath) rmSync(backupPath,{force:true});
      throw error;
    } finally { source.exec('ROLLBACK'); }
  } finally { closeSync(fd); }
}
