import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

const derive = promisify(scrypt);
const encode = (password, salt) => derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });

export function initializeAccounts(filename) {
  using db = new DatabaseSync(filename, { timeout: 5000 });
  db.exec(`CREATE TABLE IF NOT EXISTS _accounts (
    login TEXT PRIMARY KEY, actor TEXT NOT NULL, salt BLOB NOT NULL, hash BLOB NOT NULL
  ) STRICT`);
}

export async function addAccount(filename, login, password, actor) {
  if (typeof login !== 'string' || !login.trim() || login !== login.trim() || /\p{Cc}/u.test(login) ||
    typeof password !== 'string' || !password.trim() || Buffer.byteLength(password) > 4096) throw new Error('Invalid credentials');
  const salt = randomBytes(16), hash = await encode(password, salt);
  using db = new DatabaseSync(filename, { timeout: 5000 });
  db.prepare('INSERT INTO _accounts VALUES (?, ?, ?, ?)').run(login, JSON.stringify(actor), salt, hash);
}

export async function authenticate(filename, login, password) {
  if (typeof login !== 'string' || typeof password !== 'string' || Buffer.byteLength(password) > 4096) return null;
  let row;
  {
    using db = new DatabaseSync(filename, { readOnly: true, timeout: 5000 });
    row = db.prepare('SELECT actor, salt, hash FROM _accounts WHERE login=?').get(login);
  }
  const actual = await encode(password, row?.salt ?? randomBytes(16));
  return timingSafeEqual(actual, row?.hash ?? Buffer.alloc(64)) && row ? JSON.parse(row.actor) : null;
}
