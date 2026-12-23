import { isDeepStrictEqual } from 'node:util';
import { inspectLayout, transferLayout } from '../runtime/layout.mjs';

function requireState(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}
const accountRows = db => db.prepare('SELECT * FROM _accounts ORDER BY login').all();
function identities(db, contract) {
  const accounts = accountRows(db);
  const actors = accounts.map(({login,actor,salt,hash}) => {
    let user;
    try { user = JSON.parse(actor); } catch { requireState(false,'ACCOUNT'); }
    requireState(login.trim() && user?.id === login && Array.isArray(user.roles) && user.roles.length
      && user.roles.every(r => contract.roles.includes(r)) && salt instanceof Uint8Array && salt.length === 16
      && hash instanceof Uint8Array && hash.length === 64, 'ACCOUNT');
    return user;
  });
  return {actors, accounts};
}

export function inspectDatabase(db, contract) {
  const {actors, accounts} = identities(db,contract);
  const {stats} = inspectLayout(db,contract,{actors,now:new Date().toISOString()});
  return {...stats, accounts:accounts.length};
}

// Only called on the isolated VACUUM copy. Failed checks roll back DDL as well.
export function migrate(db, before, after, spec = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const {actors, accounts} = identities(db,before);
    const {actors:nextActors} = identities(db,after);
    const stats = transferLayout(db,before,after,spec,{actors,nextActors,now:new Date().toISOString()});
    requireState(isDeepStrictEqual(accountRows(db),accounts), 'ACCOUNT');
    db.exec('COMMIT');
    return {...stats,accounts:accounts.length};
  } finally { if (db.isTransaction) db.exec('ROLLBACK'); }
}
