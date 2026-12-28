// Stage 4 Release Runtime & Delivery Manager for AISEP Studio.
// Manages standalone exported app lifecycles (start/stop/status), local account creation,
// aisep-handoff/1 inspection, and Track A / Track B acceptance verification.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readHandoffManifest, runReleaseAcceptance } from '../../kernel/export/handoff.mjs';

const RELEASE_ID_RE = /^V[1-9]\d*-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const ALLOWED_HANDOFF_FILES = new Set([
  'HANDOFF.md',
  'ACCEPTANCE.md',
  'handoff-manifest.json',
  'compiled-workflow.json',
  'quality-contracts.json',
  'contract.json',
  'presentation.json',
  'harness-receipt.json',
]);

function makeErr(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

export function resolveReleaseDir(projectDir, releaseId) {
  if (typeof releaseId !== 'string' || !RELEASE_ID_RE.test(releaseId)) {
    throw makeErr('RELEASE_ID_INVALID', '无效的导出版本编号。', 400);
  }
  const dir = path.join(path.resolve(projectDir), 'exports', releaseId);
  let stat;
  try { stat = fs.lstatSync(dir); } catch { stat = null; }
  if (!stat || !stat.isDirectory()) {
    throw makeErr('RELEASE_NOT_FOUND', '未找到指定的导出应用目录。', 404);
  }
  return dir;
}

export function readReleaseReceipt(releaseDir) {
  try {
    const file = path.join(path.resolve(releaseDir), 'handoff', 'harness-receipt.json');
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function readReleaseHandoffFile(projectDir, releaseId, fileName) {
  if (typeof fileName !== 'string' || !ALLOWED_HANDOFF_FILES.has(fileName)) {
    throw makeErr('HANDOFF_FILE_INVALID', '不支持读取该交接文件。', 400);
  }
  const dir = resolveReleaseDir(projectDir, releaseId);
  const target = path.join(dir, 'handoff', fileName);
  if (!fs.existsSync(target)) {
    throw makeErr('HANDOFF_FILE_MISSING', `未找到交接文件 ${fileName}。`, 404);
  }
  return {
    releaseId,
    file: `handoff/${fileName}`,
    text: fs.readFileSync(target, 'utf8'),
  };
}

export function createReleaseManager() {
  // key: `${projectDir}::${releaseId}` -> { projectId, releaseId, directory, url, port, pid, startedAt, child }
  const running = new Map();

  const keyOf = (projectDir, releaseId) => `${path.resolve(projectDir)}::${releaseId}`;

  function publicRuntime(entry) {
    if (!entry) return { running: false };
    return {
      running: true,
      releaseId: entry.releaseId,
      url: entry.url,
      port: entry.port,
      pid: entry.pid,
      startedAt: entry.startedAt,
    };
  }

  function listRunningForProject(projectDir) {
    const prefix = `${path.resolve(projectDir)}::`;
    const out = {};
    for (const [key, entry] of running.entries()) {
      if (key.startsWith(prefix)) {
        out[entry.releaseId] = publicRuntime(entry);
      }
    }
    return out;
  }

  function getRuntime(projectDir, releaseId) {
    return publicRuntime(running.get(keyOf(projectDir, releaseId)));
  }

  async function startRelease(projectDir, releaseId, { port = 0 } = {}) {
    const key = keyOf(projectDir, releaseId);
    const existing = running.get(key);
    if (existing) return publicRuntime(existing);

    const directory = resolveReleaseDir(projectDir, releaseId);
    const parsedPort = Number.isInteger(Number(port)) && Number(port) >= 0 && Number(port) <= 65535
      ? Number(port)
      : 0;

    return new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(process.execPath, ['app/server.mjs', '--port', String(parsedPort)], {
        cwd: directory,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      let settled = false;
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { child.kill(); } catch {}
        rejectPromise(makeErr('RELEASE_START_TIMEOUT', '独立应用启动超时。', 504));
      }, 8000);

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
        if (settled) return;
        const m = /http:\/\/127\.0\.0\.1:(\d+)/u.exec(stdout);
        if (m) {
          settled = true;
          clearTimeout(timer);
          const url = m[0];
          const actualPort = Number(m[1]);
          const entry = {
            releaseId,
            directory,
            url,
            port: actualPort,
            pid: child.pid,
            startedAt: new Date().toISOString(),
            child,
          };
          running.set(key, entry);
          resolvePromise(publicRuntime(entry));
        }
      });

      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-2000);
      });

      child.once('error', (err) => {
        running.delete(key);
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejectPromise(makeErr('RELEASE_START_FAILED', String(err), 500));
      });

      child.once('close', (code) => {
        running.delete(key);
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejectPromise(makeErr('RELEASE_START_FAILED', stderr.trim() || `独立应用退出（code=${code}）。`, 500));
      });
    });
  }

  async function stopRelease(projectDir, releaseId) {
    const key = keyOf(projectDir, releaseId);
    const entry = running.get(key);
    if (!entry) return { running: false, stopped: false };
    running.delete(key);
    await new Promise((resolvePromise) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolvePromise(); } };
      entry.child.once('close', finish);
      try { entry.child.kill(); } catch { finish(); }
      setTimeout(finish, 2500);
    });
    return { running: false, stopped: true, releaseId };
  }

  async function stopAll() {
    const tasks = [];
    for (const [key, entry] of [...running.entries()]) {
      running.delete(key);
      tasks.push(new Promise((resolvePromise) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolvePromise(); } };
        entry.child.once('close', finish);
        try { entry.child.kill(); } catch { finish(); }
        setTimeout(finish, 2000);
      }));
    }
    await Promise.all(tasks);
  }

  async function createAccount(projectDir, releaseId, { login, password, roles = [] } = {}) {
    const cleanLogin = typeof login === 'string' ? login.trim() : '';
    const cleanPass = typeof password === 'string' ? password : '';
    const cleanRoles = Array.isArray(roles)
      ? [...new Set(roles.filter((r) => typeof r === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/u.test(r.trim())).map((r) => r.trim()))]
      : [];
    if (!cleanLogin || !/^[A-Za-z0-9_.-]{1,64}$/u.test(cleanLogin)) {
      throw makeErr('ACCOUNT_INVALID', '账号名仅支持 1-64 位字母、数字、点、下划线或连字符。', 400);
    }
    if (cleanPass.length < 4 || cleanPass.length > 128 || /[\r\n]/u.test(cleanPass)) {
      throw makeErr('PASSWORD_INVALID', '密码长度需为 4-128 位且不含换行。', 400);
    }
    if (!cleanRoles.length) {
      throw makeErr('ROLES_REQUIRED', '请至少选择一个业务角色。', 400);
    }
    const directory = resolveReleaseDir(projectDir, releaseId);
    return new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(process.execPath, ['app/cli.mjs', 'add', cleanLogin, ...cleanRoles], {
        cwd: directory,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        rejectPromise(makeErr('ACCOUNT_TIMEOUT', '创建本地账号超时。', 504));
      }, 15_000);
      child.stdout.on('data', (c) => { stdout += c.toString('utf8'); });
      child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
      child.once('error', (err) => {
        clearTimeout(timer);
        rejectPromise(makeErr('ACCOUNT_CREATE_FAILED', String(err), 500));
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolvePromise({ ok: true, login: cleanLogin, roles: cleanRoles, output: stdout.trim() });
        } else {
          rejectPromise(makeErr('ACCOUNT_CREATE_FAILED', (stderr || stdout).trim() || `建号失败（code=${code}）`, 400));
        }
      });
      // Pass password only via stdin, never in argv or logs
      child.stdin.write(cleanPass + '\n');
      child.stdin.end();
    });
  }

  async function verifyRelease(projectDir, releaseId) {
    const directory = resolveReleaseDir(projectDir, releaseId);
    const result = await runReleaseAcceptance(directory, { timeoutMs: 90_000 });
    return {
      releaseId,
      ...result,
      handoff: readHandoffManifest(directory),
      receipt: readReleaseReceipt(directory),
    };
  }

  return {
    listRunningForProject,
    getRuntime,
    startRelease,
    stopRelease,
    stopAll,
    createAccount,
    verifyRelease,
    readReleaseHandoffFile,
  };
}
