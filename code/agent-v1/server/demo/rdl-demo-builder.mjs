// agent-v1/server/demo/rdl-demo-builder.mjs
//
// 把已采纳规格的**可信语义**派生成独立的图书馆业务配置，并物化模板业务程序。
//
// 纪律：
//   * 额度、逾期阈值和拒绝文案只能从正式规格语义读取；读不到就 DEMO_UNSUPPORTED_SPEC，
//     绝不回退到写死的 3，也不从展示文案里用正则抠数字。
//   * 生成物是 template_demo：不是模型生成，也不是客户代码。
//   * 物化只写 workspace 内的相对路径；不覆盖项目外的文件。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const APP_DIR = new URL('../../demo/rdl-library/app/', import.meta.url);
export const CONFIG_SCHEMA = 'aisep-library-demo-config/1';
export const IDENTITY_SCHEMA = 'aisep-library-demo-app-identity/1';
export const GENERATED_CONTRACT_SCHEMA = 'aisep-rdl-generated-contract/1';
export const GENERATED_SERVICE_RELATIVE_PATH = 'rdl/generated/business-service.mjs';
export const GENERATED_RUNTIME_RELATIVE_PATH = 'rdl/generated/library-runtime.mjs';
export const GENERATED_CONFIG_RELATIVE_PATH = 'rdl/generated/library-config.json';
export const GENERATED_SEED_RELATIVE_PATH = 'rdl/generated/library-seed.json';
export const GENERATED_IDENTITY_RELATIVE_PATH = 'rdl/generated/library-identity.json';
export const GENERATED_CONTRACT_RELATIVE_PATH = 'rdl/generated/generated-contract.json';

const unsupported = (message) => {
  const error = new Error(message);
  error.code = 'DEMO_UNSUPPORTED_SPEC';
  return error;
};

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const serializeJson = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** 从 value-language 表达式里取出“字面文本”内容；结构不符就判不支持。 */
function literalTexts(expr, sink = []) {
  if (!expr || typeof expr !== 'object') return sink;
  if (expr.op === 'text' && Array.isArray(expr.parts)) {
    for (const part of expr.parts) literalTexts(part, sink);
    return sink;
  }
  if (expr.op === 'literal' && expr.valueType?.kind === 'text' && typeof expr.value === 'string') sink.push(expr.value);
  return sink;
}

/** 取出“字面整数”的值；结构不符返回 null。 */
function literalInt(expr) {
  if (!expr || expr.op !== 'literal' || expr.valueType?.kind !== 'integer') return null;
  return Number.isSafeInteger(expr.value) ? expr.value : null;
}

function findAction(specification, actionId) {
  const actions = specification?.model?.actions ?? [];
  return actions.find((action) => action?.id === actionId) ?? null;
}

/** 在 guard 里找 `<count-of-active-loans> < N` 形式的额度上限。 */
function deriveLimit(guard) {
  if (!guard || guard.op !== 'all' || !Array.isArray(guard.args)) return null;
  for (const clause of guard.args) {
    if (clause?.op !== 'compare' || clause.operator !== 'lt') continue;
    const right = literalInt(clause.right);
    if (right === null) continue;
    const left = JSON.stringify(clause.left ?? {});
    if (left.includes('"op":"count"') && left.includes('library.records')) return right;
  }
  return null;
}

/** 逾期限定语：elapsed >= N（N 的单位是 day）。 */
function deriveOverdueDays(queryModule) {
  const query = (queryModule?.queries ?? []).find((item) => item?.id === 'query.library.overdue');
  if (!query) return null;
  const projection = query.projection;
  if (!projection || projection.op !== 'record') return null;
  const field = projection.fields?.overdueReminderVisible;
  if (!field || field.op !== 'compare' || field.operator !== 'gte') return null;
  const value = literalInt(field.right);
  if (value === null || field.right?.valueType?.unit !== 'day') return null;
  return value;
}

/**
 * 从正式语义派生独立业务配置。
 * @param {{specification:object, packageIdentity:object}} input
 */
export function deriveLibraryConfig({ specification, packageIdentity } = {}) {
  if (!specification || typeof specification !== 'object') throw unsupported('a composed specification is required to derive the library configuration');
  if (!packageIdentity || typeof packageIdentity.packageId !== 'string' || typeof packageIdentity.specHash !== 'string') {
    throw unsupported('the adopted package identity is required (packageId + specHash)');
  }
  if (specification.model?.schema !== 'aisep-requirements-model/2') throw unsupported('the demo supports the aisep-requirements-model/2 library subset only');
  const borrow = findAction(specification, 'library.borrow');
  const giveBack = findAction(specification, 'library.return');
  const setDay = findAction(specification, 'library.set-simulated-current-day');
  if (!borrow || !giveBack || !setDay) throw unsupported('the specification must declare library.borrow, library.return and library.set-simulated-current-day');
  const maxActiveLoans = deriveLimit(borrow.guard);
  if (maxActiveLoans === null) throw unsupported('cannot locate the active-loan limit in library.borrow.guard; the demo only supports the declared count-based cap');
  const overdueAfterDays = deriveOverdueDays(specification.queryModule);
  if (overdueAfterDays === null) throw unsupported('cannot locate the overdue threshold in query.library.overdue.projection; the demo only supports the elapsed-day comparison');
  // 归还 guard 必须同时比较书、借阅人和未归还状态。
  const returnGuard = JSON.stringify(giveBack.guard ?? {});
  for (const token of ['bookId', 'borrowerId', 'returned']) {
    if (!returnGuard.includes(token)) throw unsupported(`library.return.guard does not compare ${token}; the demo requires book + borrower + not-returned`);
  }
  // 拒绝文案从规格自己的 notices 读取，不从页面标签抄。
  const borrowNotices = (borrow.notices ?? []).filter((notice) => notice?.status === 'denied');
  const capNotice = borrowNotices.map((notice) => ({ notice, texts: literalTexts(notice.message) })).find((entry) => entry.texts.some((text) => text.includes(String(maxActiveLoans))));
  const unavailableNotice = borrowNotices.map((notice) => ({ notice, texts: literalTexts(notice.message) })).find((entry) => entry !== capNotice && entry.texts.length > 0);
  const returnNotices = (giveBack.notices ?? []).filter((notice) => notice?.status === 'denied').map((notice) => ({ notice, texts: literalTexts(notice.message) }));
  if (!capNotice || !unavailableNotice) throw unsupported('library.borrow must declare the cap and unavailable denial messages as literal text');
  if (returnNotices.length !== 1) throw unsupported('library.return must declare exactly one denial message');
  const loanCapGoal = (specification.model.goals ?? []).find((goal) => goal?.id === 'goal.library.loan-cap');
  return {
    schema: CONFIG_SCHEMA,
    implementationMode: 'template_demo',
    packageIdentity: {
      packageId: packageIdentity.packageId,
      revision: packageIdentity.revision ?? null,
      stage: packageIdentity.stage ?? null,
      specHash: packageIdentity.specHash,
      implementationHash: packageIdentity.verifiedPins?.implementationHash ?? packageIdentity.implementationHash ?? null,
    },
    maxActiveLoans,
    overdueAfterDays,
    policySourceRefs: [...(loanCapGoal?.sourceRefs ?? [])],
    messages: {
      cap: capNotice.texts.join(''),
      unavailable: unavailableNotice.texts.join(''),
      noActiveLoan: returnNotices[0].texts.join(''),
    },
    derivedFrom: {
      actionId: 'library.borrow',
      guard: 'all[availability == 可借, count(active loans of borrower) < maxActiveLoans]',
      overdueQueryId: 'query.library.overdue',
      note: '只用正式语义里的约束与拒绝文案；展示文案不影响额度。',
    },
  };
}

function templateFile(name) {
  return fs.readFileSync(new URL(name, APP_DIR));
}

function writeFile(workspaceDir, relative, content) {
  const target = path.join(workspaceDir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  fs.writeFileSync(target, bytes);
  return { path: relative, sha256: sha256(bytes), bytes: bytes.length };
}

/**
 * 物化独立业务程序到 workspace。
 * @param {{workspaceDir:string, developmentInput:object, specification:object, generatedAt?:string,
 *   workbenchReturn?:string|null, displayIdentity?:object|null}} input
 */
export function materializeLibraryApp({ workspaceDir, developmentInput, specification, generatedAt = new Date().toISOString(), workbenchReturn = null, displayIdentity = null } = {}) {
  if (typeof workspaceDir !== 'string' || !workspaceDir) throw new TypeError('materializeLibraryApp requires workspaceDir');
  if (!developmentInput || typeof developmentInput !== 'object') throw new TypeError('materializeLibraryApp requires the adopted developmentInput');
  const identity = developmentInput.packageIdentity;
  const config = deriveLibraryConfig({ specification, packageIdentity: identity });
  const buildKey = `${identity.packageId}/${identity.specHash}/${developmentInput.inputHash ?? ''}`;
  const seed = JSON.parse(fs.readFileSync(new URL('../../demo/rdl-library/seed.json', import.meta.url), 'utf8'));
  const librarySeed = {
    schema: 'aisep-library-demo-seed/1',
    source: 'agent-v1/demo/rdl-library/seed.json',
    world: seed.world,
    actors: seed.actors,
    defaultActorKey: seed.defaultActorKey,
  };
  const appIdentity = {
    schema: IDENTITY_SCHEMA,
    implementationMode: 'template_demo',
    generatedAt,
    buildKey,
    packageId: identity.packageId,
    packageRevision: identity.revision ?? null,
    packageStage: identity.stage ?? null,
    specHash: identity.specHash,
    implementationHash: identity.verifiedPins?.implementationHash ?? identity.implementationHash ?? null,
    developmentInputHash: developmentInput.inputHash ?? null,
    // 只保存同源相对路径；导航信息不是业务规则，独立程序运行时也不依赖 Demo 控制器。
    workbenchReturn: typeof workbenchReturn === 'string' && workbenchReturn.startsWith('/') && !workbenchReturn.startsWith('//')
      ? workbenchReturn
      : null,
    displayIdentity: displayIdentity && typeof displayIdentity === 'object'
      ? {
          sessionId: displayIdentity.sessionId ?? null,
          mode: displayIdentity.mode ?? null,
          modeLabel: displayIdentity.modeLabel ?? null,
        }
      : null,
    notice: '模板生成的示例业务程序；不是模型生成代码，也不是客户验收。',
  };

  const files = [];
  files.push(writeFile(workspaceDir, GENERATED_RUNTIME_RELATIVE_PATH, templateFile('library-runtime.mjs')));
  files.push(writeFile(workspaceDir, GENERATED_SERVICE_RELATIVE_PATH, templateFile('library-cli.mjs')));
  files.push(writeFile(workspaceDir, GENERATED_CONFIG_RELATIVE_PATH, serializeJson(config)));
  files.push(writeFile(workspaceDir, GENERATED_SEED_RELATIVE_PATH, serializeJson(librarySeed)));
  files.push(writeFile(workspaceDir, GENERATED_IDENTITY_RELATIVE_PATH, serializeJson(appIdentity)));
  files.push(writeFile(workspaceDir, 'index.html', templateFile('index.html')));
  files.push(writeFile(workspaceDir, 'app.js', templateFile('app.js')));
  files.push(writeFile(workspaceDir, 'app.css', templateFile('app.css')));

  const bindings = (developmentInput.contractBindings ?? []).map((binding) => ({
    bindingId: binding.id,
    requirementObjectId: binding.requirementObjectId,
    kind: binding.kind,
    specHash: binding.specHash,
    artifactPath: binding.artifactPath,
    entryPoint: binding.entryPoint,
    checkIds: [...(binding.checkIds ?? [])],
    bindingHash: binding.bindingHash,
  }));
  if (!bindings.length) {
    const error = new Error('the adopted development input declares no contract bindings');
    error.code = 'DEMO_UNSUPPORTED_SPEC';
    throw error;
  }
  // 每个声明的 action/query 都必须由这份业务模块实现；data 绑定由配置/种子数据承载，
  // 不是可执行入口（硬检查用场景后态逐字段覆盖它）。没有实现的入口显式列入 unimplemented。
  const runtime = templateFile('library-runtime.mjs').toString('utf8');
  const unimplemented = [];
  for (const binding of bindings) {
    const entryPoint = String(binding.entryPoint ?? '');
    const [, kind, id] = /^(command|query):(.+)$/.exec(entryPoint) ?? [];
    if (!kind) {
      if (binding.kind === 'data') continue;
      unimplemented.push({ bindingId: binding.bindingId, requirementObjectId: binding.requirementObjectId, reason: `unsupported binding entry point ${entryPoint || '(missing)'}` });
      continue;
    }
    const marker = `'${id}': `;
    if (!runtime.includes(marker)) unimplemented.push({ bindingId: binding.bindingId, requirementObjectId: binding.requirementObjectId, reason: `template runtime has no handler for ${entryPoint}` });
  }

  const contract = {
    schema: GENERATED_CONTRACT_SCHEMA,
    generatedAt,
    generator: 'aisep-rdl-demo-builder/1',
    synthetic: true,
    implementationMode: 'template_demo',
    note: 'Template-generated library demo; not model-generated code, not customer acceptance, not a deployment.',
    packageIdentity: {
      packageId: identity.packageId,
      revision: identity.revision ?? null,
      stage: identity.stage ?? null,
      specHash: identity.specHash,
      implementationHash: identity.verifiedPins?.implementationHash ?? identity.implementationHash ?? null,
    },
    bindings,
    files,
    unimplemented,
  };
  const contractFile = writeFile(workspaceDir, GENERATED_CONTRACT_RELATIVE_PATH, serializeJson(contract));
  return {
    implementationMode: 'template_demo',
    buildKey,
    config,
    files: [...files, contractFile],
    contract,
    contractPath: GENERATED_CONTRACT_RELATIVE_PATH,
    unimplemented,
  };
}
