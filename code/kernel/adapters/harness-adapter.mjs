// Zero-dependency, domain-agnostic pluggable Coding Harness adapter interface and registry.

export const HARNESS_STATUS = Object.freeze({
  ACTIVE: 'active',
  READY: 'ready',
  PLANNED: 'planned',
});

const VALID_STATUSES = new Set(Object.values(HARNESS_STATUS));

function normalizeCapabilities(raw = {}) {
  return Object.freeze({
    canEditFiles: Boolean(raw.canEditFiles),
    canRunChecks: Boolean(raw.canRunChecks),
    canStreamThinking: Boolean(raw.canStreamThinking),
    supportsSandbox: Boolean(raw.supportsSandbox),
    supportsInterrupt: Boolean(raw.supportsInterrupt),
  });
}

function publicMetaOf(adapter) {
  return {
    id: adapter.id,
    label: adapter.label,
    labelEn: adapter.labelEn,
    status: adapter.status,
    description: adapter.description,
    descriptionEn: adapter.descriptionEn,
    capabilities: { ...adapter.capabilities },
  };
}

function notImplementedError(id) {
  const err = new Error(`Harness adapter "${id}" is not implemented yet.`);
  err.code = 'HARNESS_NOT_IMPLEMENTED';
  err.harnessId = id;
  err.status = HARNESS_STATUS.PLANNED;
  return err;
}

/**
 * Build a standardized placeholder adapter for planned external coding harnesses.
 */
export function createPlannedHarnessAdapter(meta = {}) {
  const id = typeof meta.id === 'string' ? meta.id.trim() : '';
  if (!id) throw new TypeError('Harness adapter requires a non-empty string id.');
  const label = typeof meta.label === 'string' && meta.label.trim() ? meta.label.trim() : id;
  const labelEn = typeof meta.labelEn === 'string' && meta.labelEn.trim() ? meta.labelEn.trim() : label;
  const description = typeof meta.description === 'string' ? meta.description.trim() : '接口已预留，待接入具体运行时。';
  const descriptionEn = typeof meta.descriptionEn === 'string' ? meta.descriptionEn.trim() : 'Interface reserved; runtime adapter pending implementation.';
  const status = VALID_STATUSES.has(meta.status) ? meta.status : HARNESS_STATUS.PLANNED;
  const capabilities = normalizeCapabilities(meta.capabilities);

  return Object.freeze({
    id,
    label,
    labelEn,
    status,
    description,
    descriptionEn,
    capabilities,
    async execute() {
      throw notImplementedError(id);
    },
    async checkHealth() {
      return {
        ok: false,
        id,
        status,
        reason: 'HARNESS_NOT_IMPLEMENTED',
      };
    },
  });
}

function createDeepSeekHarnessAdapter({ detected = false } = {}) {
  const id = 'deepseek-harness';
  const status = detected ? HARNESS_STATUS.ACTIVE : HARNESS_STATUS.READY;
  const capabilities = normalizeCapabilities({
    canEditFiles: true,
    canRunChecks: true,
    canStreamThinking: true,
    supportsSandbox: true,
    supportsInterrupt: true,
  });

  return Object.freeze({
    id,
    label: 'DeepSeek Harness',
    labelEn: 'DeepSeek Harness',
    status,
    description: detected
      ? '主力编码执行器（已检测到本机 dsh 运行时，基于 DeepSeek Harness 协议适配，不自造轮子）。'
      : '主力编码执行器（基于 DeepSeek Harness 协议适配；需本机安装 dsh 运行时以执行外部工程编码）。',
    descriptionEn: detected
      ? 'Primary coding harness (local dsh runtime detected; adapts DeepSeek Harness protocol directly).'
      : 'Primary coding harness (adapts DeepSeek Harness protocol; requires local dsh runtime for external coding).',
    capabilities,
    async execute(task = {}, options = {}) {
      if (options?.signal?.aborted) {
        const err = new Error('Execution interrupted by caller signal.');
        err.code = 'HARNESS_ABORTED';
        err.harnessId = id;
        throw err;
      }
      if (typeof options?.runner === 'function') {
        const output = await options.runner(task, { signal: options.signal || null, harnessId: id });
        return { ok: true, harnessId: id, mode: 'executed', output };
      }
      return {
        ok: true,
        harnessId: id,
        mode: detected ? 'runtime-ready' : 'adapter-ready',
        task: task && typeof task === 'object' ? { ...task } : { value: task },
      };
    },
    async checkHealth() {
      return {
        ok: detected,
        id,
        status,
        detected,
        sandbox: true,
        interrupt: true,
      };
    },
  });
}

const DEFAULT_PLANNED_HARNESSES = Object.freeze([
  Object.freeze({
    id: 'codex-cli',
    label: 'Codex CLI',
    labelEn: 'Codex CLI',
    description: 'Codex 命令行编码代理适配器（接口已预留，待接入）。',
    descriptionEn: 'Codex CLI coding agent adapter (interface reserved).',
    capabilities: { canEditFiles: true, canRunChecks: true, canStreamThinking: true, supportsSandbox: true, supportsInterrupt: true },
  }),
  Object.freeze({
    id: 'claude-code',
    label: 'Claude Code',
    labelEn: 'Claude Code',
    description: 'Claude Code 编码代理适配器（接口已预留，待接入）。',
    descriptionEn: 'Claude Code coding agent adapter (interface reserved).',
    capabilities: { canEditFiles: true, canRunChecks: true, canStreamThinking: true, supportsSandbox: true, supportsInterrupt: true },
  }),
  Object.freeze({
    id: 'antigravity-agent',
    label: 'Antigravity',
    labelEn: 'Antigravity',
    description: 'Antigravity 编码代理适配器（接口已预留，待接入）。',
    descriptionEn: 'Antigravity coding agent adapter (interface reserved).',
    capabilities: { canEditFiles: true, canRunChecks: true, canStreamThinking: true, supportsSandbox: true, supportsInterrupt: true },
  }),
]);

/**
 * Create a pluggable Coding Harness registry.
 * DeepSeek Harness is the primary coding harness; other external coding agents are reserved slots.
 */
export function createHarnessRegistry({ deepseekDetected = false } = {}) {
  const adapters = new Map();
  let defaultId = 'deepseek-harness';

  function register(adapter) {
    if (!adapter || typeof adapter !== 'object' || typeof adapter.id !== 'string' || !adapter.id.trim()) {
      throw new TypeError('Harness adapter must provide a non-empty string id.');
    }
    if (typeof adapter.execute !== 'function' || typeof adapter.checkHealth !== 'function') {
      throw new TypeError(`Harness adapter "${adapter.id}" must implement execute() and checkHealth().`);
    }
    const id = adapter.id.trim();
    adapters.set(id, adapter);
    return publicMetaOf(adapter);
  }

  register(createDeepSeekHarnessAdapter({ detected: deepseekDetected }));
  for (const spec of DEFAULT_PLANNED_HARNESSES) {
    register(createPlannedHarnessAdapter(spec));
  }

  return {
    register,
    get(id) {
      if (typeof id !== 'string') return null;
      return adapters.get(id.trim()) ?? null;
    },
    has(id) {
      return typeof id === 'string' && adapters.has(id.trim());
    },
    list() {
      return [...adapters.values()].map(publicMetaOf);
    },
    getDefaultId() {
      return defaultId;
    },
    setDefaultId(id) {
      const key = typeof id === 'string' ? id.trim() : '';
      if (!adapters.has(key)) {
        const err = new Error(`Unknown harness adapter "${key}".`);
        err.code = 'HARNESS_NOT_FOUND';
        err.harnessId = key;
        throw err;
      }
      defaultId = key;
      return defaultId;
    },
    async execute(id, task, options) {
      const targetId = id || defaultId;
      const adapter = adapters.get(targetId);
      if (!adapter) {
        const err = new Error(`Unknown harness adapter "${targetId}".`);
        err.code = 'HARNESS_NOT_FOUND';
        err.harnessId = targetId;
        throw err;
      }
      return adapter.execute(task, options);
    },
    async checkHealth(id) {
      const targetId = id || defaultId;
      const adapter = adapters.get(targetId);
      if (!adapter) {
        return { ok: false, id: targetId, status: 'missing', reason: 'HARNESS_NOT_FOUND' };
      }
      return adapter.checkHealth();
    },
  };
}
