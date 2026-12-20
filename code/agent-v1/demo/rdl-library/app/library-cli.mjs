// agent-v1/demo/rdl-library/app/library-cli.mjs
//
// 独立业务模块的 Node 包装（模板实现）。浏览器不 import 这个文件。
//
// 用法（与 generated entry 合同一致）：
//   node library-cli.mjs <command|query> --id <id> --input <payload.json> --output <out.json> [--config <config.json>]
//
// payload: {schema, kind, id, world, input, actorRoles, actorId}
// 输出：  command -> {status, state, reasonCodes, notices}
//         query   -> {status, rows, reasonCodes, notices}（不含 state）
// 退出码：0 = 正常业务结果（包含业务拒绝）；2 = 未知入口/畸形输入/加载异常。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { executeLibrary } from './library-runtime.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function argOf(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && index + 1 < process.argv.length ? process.argv[index + 1] : null;
}

function fail(message, outputPath) {
  const payload = { __entryError: String(message) };
  if (outputPath) {
    fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } else {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  }
  return 2;
}

function main() {
  const kind = process.argv[2];
  const inputPath = argOf('input');
  const outputPath = argOf('output');
  const explicitId = argOf('id');
  const explicitConfig = argOf('config');
  if (!['command', 'query'].includes(kind)) return fail('usage: library-cli.mjs <command|query> --id <id> --input <file> --output <file>', outputPath);
  if (!inputPath || !fs.existsSync(inputPath)) return fail('missing --input payload', outputPath);
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  } catch (error) {
    return fail(`input payload is not valid JSON: ${error.message}`, outputPath);
  }
  if (!payload || typeof payload !== 'object') return fail('input payload must be a JSON object', outputPath);
  const id = explicitId || payload.id;
  if (typeof id !== 'string' || !id) return fail('missing entry id', outputPath);
  if (payload.kind !== undefined && payload.kind !== kind) return fail(`payload kind ${String(payload.kind)} does not match argv ${kind}`, outputPath);
  const configPath = explicitConfig || path.join(HERE, 'library-config.json');
  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    return fail(`cannot load library config (${configPath}): ${error.message}`, outputPath);
  }
  let result;
  try {
    result = executeLibrary({
      kind,
      id,
      world: payload.world,
      input: payload.input ?? {},
      actorRoles: payload.actorRoles ?? [],
      actorId: payload.actorId ?? null,
    }, config);
  } catch (error) {
    return fail(`execution failed: ${error.message}`, outputPath);
  }
  if (result.status === 'blocked' && Array.isArray(result.reasonCodes) && result.reasonCodes.includes('UNKNOWN_ENTRY')) {
    return fail(`unimplemented entry ${kind}/${id}`, outputPath);
  }
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (outputPath) fs.writeFileSync(outputPath, text, 'utf8');
  else process.stdout.write(text);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main();
}
