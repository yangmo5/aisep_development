import { copyFileSync, constants, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { preview, upgrade, verifySnapshot } from './upgrade.mjs';
import { addAccount } from './accounts.mjs';
import { contract, filename, initialize, root } from './local.mjs';
import { recordReleaseMigration, releaseCheckBasis } from './release-record.mjs';

async function password() {
  const terminal = !!process.stdin.isTTY;
  const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const lines = createInterface({ input:process.stdin, output:silent, terminal, historySize:0 });
  if (terminal) process.stderr.write('密码（输入不回显） ');
  lines.once('SIGINT', () => lines.close());
  try {
    for await (const line of lines) return line;
    throw new Error();
  } finally {
    lines.close();
    if (terminal) process.stderr.write('\n');
  }
}

const [op, name, ...roles] = process.argv.slice(2);
let basis;
try {
  if (name && (op === 'preview' && roles.length <= 1 || op === 'upgrade' && roles.length === 1)) {
    basis = releaseCheckBasis(root);
    const result = op === 'preview' ? preview(name,roles[0]) : upgrade(name,roles[0]);
    recordReleaseMigration(root,basis,op,{result});
    console.log(JSON.stringify(result));
  } else if (op === 'add' && name?.trim() && roles.length && new Set(roles).size === roles.length && roles.every(r => contract.roles.includes(r))) {
    initialize(filename);
    await addAccount(filename, name, await password(), { id:name, roles });
    console.log('账号已创建。');
  } else if (['backup','restore'].includes(op) && name && !roles.length) {
    const path = resolve(name);
    const samePath = process.platform === 'win32' ? path.toLowerCase() === filename.toLowerCase() : path === filename;
    if (samePath || ['-journal','-wal','-shm'].some(s => existsSync(filename+s) || existsSync(path+s))) throw new Error();
    if (op === 'backup') {
      verifySnapshot(filename);
      copyFileSync(filename, path, constants.COPYFILE_EXCL);
      verifySnapshot(path);
    } else {
      if (!existsSync(filename) && existsSync(join(root,'rehearsals'))) throw new Error();
      // A rejected snapshot must not create data/ and block a pending cutover.
      const folder = dirname(filename);
      const pending = resolve(existsSync(folder) ? folder : dirname(folder),`.restore-${randomUUID()}`);
      try {
        copyFileSync(path, pending, constants.COPYFILE_EXCL);
        verifySnapshot(pending);
        mkdirSync(folder,{recursive:true});
        renameSync(pending, filename);
      } finally { rmSync(pending, { force:true }); }
    }
    console.log(op === 'backup' ? '备份完成。' : '恢复完成。');
  } else throw new Error();
} catch (error) {
  if (op === 'preview' || op === 'upgrade') {
    const code = /^[A-Z_]+$/.test(error.code) ? error.code : 'INVALID';
    recordReleaseMigration(root,basis,op,{code});
    console.error(JSON.stringify({op,code,ok:false,blocked:error.blocked}));
  } else console.error(op === 'add' ? '建号失败。请检查账号是否重复、角色和密码是否有效。' : '操作失败。请先停服，检查命令、备份路径和契约版本。');
  process.exitCode = 1;
}
