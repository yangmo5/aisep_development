#!/usr/bin/env node
// RIL-C 调试 CLI：
//   node rilc/cli.mjs <project-dir> [--out <dir>]
// 读取 <project-dir>/{spec.ril,data.json,requirements.md,modules/*.js}，
// 成功时把单文件 index.html + meta.json 写到 --out（默认 <project-dir>/dist）；
// 编译失败时写 diagnostics.json + meta.json（不产出 HTML），并以 exit code 1 退出。
// stdout 只输出 CompileResult JSON；人类可读的错误摘要走 stderr。

import path from 'node:path';

import { compileProject, writeArtifacts } from './build.mjs';

const USAGE = `用法：node rilc/cli.mjs <project-dir> [--out <dir>]

  <project-dir>   包含 spec.ril / data.json（可选）/ requirements.md（可选）/ modules/*.js 的目录
  --out <dir>     产物输出目录；缺省为 <project-dir>/dist

退出码：0 = 编译 ok；1 = 有 error 诊断；2 = 参数错误`;

function parseArgs(argv) {
  let projectDir = null;
  let outDir = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--out') {
      outDir = argv[i + 1];
      if (!outDir) throw new Error('--out 缺少目录参数');
      i += 1;
      continue;
    }
    if (arg.startsWith('--out=')) {
      outDir = arg.slice('--out='.length);
      if (!outDir) throw new Error('--out 缺少目录参数');
      continue;
    }
    if (arg.startsWith('-')) throw new Error(`未知参数：${arg}`);
    if (projectDir !== null) throw new Error('只接受一个项目目录参数');
    projectDir = arg;
  }
  return { projectDir, outDir };
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`参数错误：${err.message}\n\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  if (!args.projectDir) {
    console.error(USAGE);
    return 2;
  }

  const projectDir = path.resolve(process.cwd(), args.projectDir);
  const outDir = args.outDir
    ? path.resolve(process.cwd(), args.outDir)
    : path.join(projectDir, 'dist');

  let compiled;
  try {
    compiled = compileProject(projectDir);
  } catch (err) {
    console.error(`编译异常：${err && err.stack ? err.stack : err}`);
    return 1;
  }

  let artifact = null;
  try {
    const writeResult = writeArtifacts(outDir, compiled);
    artifact = writeResult.artifact;
    if (!compiled.result.ok) {
      const errors = compiled.result.diagnostics.filter((item) => item.level === 'error');
      console.error(`编译失败：${errors.length} 个 error。调试文件：${writeResult.written.join(', ')}`);
    }
  } catch (err) {
    console.error(`写入产物失败：${err && err.message ? err.message : err}`);
    return 1;
  }

  compiled.result.artifact = artifact;
  console.log(JSON.stringify(compiled.result, null, 2));
  return compiled.result.ok ? 0 : 1;
}

const code = main();
process.exitCode = code;
