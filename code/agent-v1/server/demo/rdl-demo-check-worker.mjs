// agent-v1/server/demo/rdl-demo-check-worker.mjs
//
// 在**异步子进程**里调用同一个正式 RDL 检查器，避免 spawnSync 阻塞主 HTTP 进程。
//
// 纪律：
//   * 子进程只调用 `runRdlDevelopmentChecks`（与普通工具完全同一个检查器），
//     写同一个证据路径 rdl/checks/rdl-checks.json；不复制任何业务检查逻辑。
//   * 不加载 .env、不装载 provider、不发起模型/外部请求；只接收内部解析出的演示项目路径。
//   * 子进程用 stdio: 'ignore' + 临时结果文件通信（避免管道死锁，也不依赖父进程读 stdout）。
//   * 有明确超时与退出错误；父进程只把结果当数据读回，再交给原有的报告/事件封装。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER_FILE = fileURLToPath(import.meta.url);
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

const workerError = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

function argValue(argv, name) {
  const index = argv.indexOf(`--${name}`);
  return index > 0 && index + 1 < argv.length ? argv[index + 1] : null;
}

/** 子进程入口：运行正式检查器，把报告写到 out-file。 */
async function runChild() {
  const projectDir = argValue(process.argv, 'project-dir');
  const workspaceDir = argValue(process.argv, 'workspace-dir');
  const metaFile = argValue(process.argv, 'meta-file');
  const outFile = argValue(process.argv, 'out-file');
  if (!projectDir || !workspaceDir || !metaFile || !outFile) {
    throw workerError('DEMO_CHECK_WORKER_ARGS', '检查子进程缺少必要参数');
  }
  const projectMeta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const { runRdlDevelopmentChecks } = await import('../engine2/hard-checks.mjs');
  const report = runRdlDevelopmentChecks({ projectDir, workspaceDir, projectMeta });
  fs.writeFileSync(outFile, `${JSON.stringify(report)}\n`, 'utf8');
}

/**
 * 异步执行正式 RDL 硬检查。
 * @param {{projectDir:string, workspaceDir:string, projectMeta:object, timeoutMs?:number}} input
 * @returns {Promise<object>} 与 runRdlDevelopmentChecks 完全同形的报告
 */
export async function runDemoRdlChecksAsync({ projectDir, workspaceDir, projectMeta, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof projectDir !== 'string' || !projectDir) throw workerError('DEMO_CHECK_WORKER_ARGS', '缺少 projectDir');
  if (typeof workspaceDir !== 'string' || !workspaceDir) throw workerError('DEMO_CHECK_WORKER_ARGS', '缺少 workspaceDir');
  if (!projectMeta || typeof projectMeta !== 'object') throw workerError('DEMO_CHECK_WORKER_ARGS', '缺少 projectMeta');
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-rdl-check-'));
  const metaFile = path.join(workDir, 'project-meta.json');
  const outFile = path.join(workDir, 'rdl-checks-report.json');
  fs.writeFileSync(metaFile, `${JSON.stringify(projectMeta)}\n`, 'utf8');
  const token = crypto.randomBytes(4).toString('hex');
  try {
    const exit = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        WORKER_FILE,
        '--worker',
        '--project-dir', projectDir,
        '--workspace-dir', workspaceDir,
        '--meta-file', metaFile,
        '--out-file', outFile,
      ], {
        cwd: path.dirname(WORKER_FILE),
        // 不读 .env、不装载 provider；环境只保留运行检查器必需的最小集合。
        env: {
          PATH: process.env.PATH ?? '',
          SystemRoot: process.env.SystemRoot ?? '',
          TEMP: process.env.TEMP ?? os.tmpdir(),
          TMP: process.env.TMP ?? os.tmpdir(),
          NODE_ENV: process.env.NODE_ENV ?? '',
          AISEP_RDL_CHECK_WORKER: token,
        },
        stdio: 'ignore',
        windowsHide: true,
      });
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* 已退出 */ }
        reject(workerError('DEMO_CHECK_WORKER_TIMEOUT', `检查子进程超时（${Math.round(timeoutMs / 1000)} 秒）`));
      }, timeoutMs);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(workerError('DEMO_CHECK_WORKER_FAILED', `无法启动检查子进程：${error.message}`, { cause: error }));
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    });
    if (exit.code !== 0) {
      throw workerError(
        'DEMO_CHECK_WORKER_FAILED',
        `检查子进程异常退出（code=${exit.code}${exit.signal ? `, signal=${exit.signal}` : ''}）`,
        { exit },
      );
    }
    if (!fs.existsSync(outFile)) throw workerError('DEMO_CHECK_WORKER_NO_RESULT', '检查子进程没有产出报告文件');
    const report = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    if (!report || typeof report !== 'object' || !Array.isArray(report.checks)) {
      throw workerError('DEMO_CHECK_WORKER_BAD_RESULT', '检查子进程的报告形状不合法');
    }
    return report;
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
  }
}

// 直接被执行时进入子进程模式；被 import 时只导出函数。
if (process.argv.includes('--worker')) {
  try {
    await runChild();
    process.exit(0);
  } catch (error) {
    console.error(`[rdl-check-worker] ${String(error?.message ?? error)}`);
    process.exit(1);
  }
}
