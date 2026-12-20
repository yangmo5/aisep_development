#!/usr/bin/env node
// space/evidence-worker.mjs — 独立 Node 子进程回读证据（CONTRACT §10）。
//
// 真实进程边界：父进程（evidence.mjs）把候选 model/queryModule/specification、
// 轨迹终态与尾部查询请求序列化到 os.tmpdir() 的 JSON；本文件在新进程里重新 import
// 引擎、重新编译 specification、核对 spec 身份与模型内容哈希、执行尾部查询，把
// rows/status/哈希写到结果 JSON。父进程比较两侧输出。无网络、无数据库、无持久介质。
//
// 用法：node evidence-worker.mjs <requestPath> <resultPath>
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {canonicalHash} from '../identity.mjs';
import {compileRequirementSpecification} from '../specification.mjs';
import {executeQuery} from '../query-executor.mjs';

export const EVIDENCE_WORKER_SCHEMA = 'aisep-rdl-evidence-worker/1';
export const EVIDENCE_REQUEST_SCHEMA = 'aisep-rdl-evidence-request/1';

const issue = (code, message, path = '', diagnostics = []) => ({code, message, path, diagnostics});

function writeResult(resultPath, result) {
  fs.writeFileSync(resultPath, JSON.stringify(result));
}

function main() {
  const requestPath = process.argv[2];
  const resultPath = process.argv[3];
  if (!requestPath || !resultPath) {
    process.stderr.write('evidence-worker requires <requestPath> <resultPath>\n');
    process.exitCode = 2;
    return;
  }
  const base = {
    schema: EVIDENCE_WORKER_SCHEMA,
    ok: false,
    pid: process.pid,
    nodeVersion: process.version,
    modelCanonicalHash: null,
    specHash: null,
    finalStateHash: null,
    queries: [],
    diagnostics: [],
  };
  let request = null;
  try {
    request = JSON.parse(fs.readFileSync(requestPath, 'utf8'));
  } catch (error) {
    writeResult(resultPath, {...base, diagnostics: [issue('REQUEST_UNREADABLE', `Cannot read request JSON: ${String(error?.message ?? error)}`)]});
    return;
  }
  try {
    if (request?.schema !== EVIDENCE_REQUEST_SCHEMA) {
      writeResult(resultPath, {...base, diagnostics: [issue('REQUEST_SCHEMA_UNSUPPORTED', `Expected ${EVIDENCE_REQUEST_SCHEMA}`)]});
      return;
    }
    const specification = request.candidate?.specification;
    const finalState = request.finalState;
    if (!specification || typeof specification !== 'object') {
      writeResult(resultPath, {...base, diagnostics: [issue('SPECIFICATION_MISSING', 'Serialized candidate specification is required')]});
      return;
    }
    if (!finalState || typeof finalState !== 'object') {
      writeResult(resultPath, {...base, diagnostics: [issue('WORLD_MISSING', 'Serialized terminal world state is required')]});
      return;
    }
    const compiled = compileRequirementSpecification(specification);
    if (!compiled.valid) {
      writeResult(resultPath, {
        ...base,
        diagnostics: [issue('SPECIFICATION_INVALID', 'Recompiled specification is invalid in the isolated process', '/specification', compiled.diagnostics)],
      });
      return;
    }
    const modelCanonicalHash = canonicalHash(specification.model);
    const specHash = compiled.identity.specHash;
    const finalStateHash = canonicalHash(finalState);
    const diagnostics = [];
    if (typeof request.modelCanonicalHash === 'string' && request.modelCanonicalHash !== modelCanonicalHash) {
      diagnostics.push(issue('MODEL_HASH_MISMATCH', `Serialized model canonical hash ${modelCanonicalHash} differs from the parent hash ${request.modelCanonicalHash}`, '/model'));
    }
    if (typeof request.expectedSpecHash === 'string' && request.expectedSpecHash !== specHash) {
      diagnostics.push(issue('SPEC_HASH_MISMATCH', `Recompiled specHash ${specHash} differs from the parent specHash ${request.expectedSpecHash}`, '/specIdentity/specHash'));
    }
    const queries = [];
    for (const [index, query] of (Array.isArray(request.queries) ? request.queries : []).entries()) {
      if (!query || typeof query.queryId !== 'string') {
        diagnostics.push(issue('QUERY_REQUEST_INVALID', 'Query request must declare a queryId', `/queries/${index}`));
        continue;
      }
      const result = executeQuery(query.queryId, {
        specification,
        world: finalState,
        input: query.input ?? {},
        actorRoles: query.actorRoles ?? [],
        actorId: null,
        specIdentity: compiled.identity,
      });
      queries.push({
        queryId: query.queryId,
        status: result.status,
        rows: result.rows,
        reasonCodes: [...result.reasonCodes],
        hash: canonicalHash({status: result.status, rows: result.rows}),
        diagnostics: result.diagnostics,
      });
    }
    writeResult(resultPath, {
      ...base,
      ok: diagnostics.length === 0,
      modelCanonicalHash,
      specHash,
      finalStateHash,
      queries,
      diagnostics,
    });
  } catch (error) {
    writeResult(resultPath, {
      ...base,
      diagnostics: [issue(error?.code ?? 'WORKER_EXCEPTION', String(error?.message ?? error), '', Array.isArray(error?.diagnostics) ? error.diagnostics : [])],
    });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

export {main};
