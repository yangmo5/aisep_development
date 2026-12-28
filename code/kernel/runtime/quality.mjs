// AISEP-RDL Quality Contracts (K) — Paper §3.3 Eq. (10)-(11) & Eq. (15)
// k = <metric m_k, operator, target theta_k, unit, conditions eta_k>
// Pass(k, D) = [m_k(D; eta_k) op_k theta_k]
// kappa: A -> 2^K, QualityPass(a, D) = AND_{k in kappa(a)} Pass(k, D)
// Zero external dependencies, zero domain literals.

export const QUALITY_METRICS = Object.freeze({
  http_p95_ms: { unit: 'ms', kind: 'latency' },
  http_max_ms: { unit: 'ms', kind: 'latency' },
  query_p95_ms: { unit: 'ms', kind: 'latency' },
  command_p95_ms: { unit: 'ms', kind: 'latency' },
  startup_ms: { unit: 'ms', kind: 'latency' },
  http_error_rate_pct: { unit: 'pct', kind: 'reliability' },
  auth_isolation_pass_rate: { unit: 'pct', kind: 'security' },
  acceptance_pass_rate: { unit: 'pct', kind: 'correctness' },
  custom: { unit: null, kind: 'custom' },
});

export const QUALITY_OPERATORS = Object.freeze(['lte', 'lt', 'gte', 'gt', 'eq']);
export const QUALITY_UNITS = Object.freeze(['ms', 'pct', 'rps', 'count', 'bytes']);

export function isCompatibleUnit(metric, unit) {
  const meta = QUALITY_METRICS[metric];
  if (!meta) return false;
  if (meta.unit === null) return QUALITY_UNITS.includes(unit);
  return meta.unit === unit;
}

export function compareQuality(observed, operator, target) {
  if (typeof observed !== 'number' || !Number.isFinite(observed)) return false;
  if (typeof target !== 'number' || !Number.isFinite(target)) return false;
  switch (operator) {
    case 'lte': return observed <= target;
    case 'lt': return observed < target;
    case 'gte': return observed >= target;
    case 'gt': return observed > target;
    case 'eq': return Math.abs(observed - target) <= 1e-9;
    default: return false;
  }
}

export function percentile(values, p = 95) {
  const nums = (Array.isArray(values) ? values : []).filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const rank = Math.ceil((p / 100) * nums.length) - 1;
  return Number(nums[Math.max(0, Math.min(nums.length - 1, rank))].toFixed(2));
}

export function maxValue(values) {
  const nums = (Array.isArray(values) ? values : []).filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) return null;
  return Number(Math.max(...nums).toFixed(2));
}

function measureMetric(metric, telemetry = {}) {
  switch (metric) {
    case 'http_p95_ms': return percentile(telemetry.allLatenciesMs, 95);
    case 'http_max_ms': return maxValue(telemetry.allLatenciesMs);
    case 'query_p95_ms': return percentile(telemetry.queryLatenciesMs, 95);
    case 'command_p95_ms': return percentile(telemetry.commandLatenciesMs, 95);
    case 'startup_ms': return typeof telemetry.startupMs === 'number' && Number.isFinite(telemetry.startupMs)
      ? Number(telemetry.startupMs.toFixed(2)) : null;
    case 'http_error_rate_pct': {
      const total = Number(telemetry.totalRequests ?? 0);
      if (total <= 0) return null;
      const err = Number(telemetry.unexpected5xxCount ?? 0);
      return Number(((err / total) * 100).toFixed(4));
    }
    case 'auth_isolation_pass_rate': {
      const total = Number(telemetry.authChecksTotal ?? 0);
      if (total <= 0) return null;
      const passed = Number(telemetry.authChecksPassed ?? 0);
      return Number(((passed / total) * 100).toFixed(2));
    }
    case 'acceptance_pass_rate': {
      const total = Number(telemetry.scenarioStepsTotal ?? 0);
      if (total <= 0) return null;
      const passed = Number(telemetry.scenarioStepsPassed ?? 0);
      return Number(((passed / total) * 100).toFixed(2));
    }
    case 'custom':
    default: {
      if (telemetry.custom && Object.hasOwn(telemetry.custom, metric)) {
        const val = telemetry.custom[metric];
        return typeof val === 'number' && Number.isFinite(val) ? val : null;
      }
      return null;
    }
  }
}

/**
 * Evaluates Paper Eq. (10)-(11) Pass(k, D) across all declared quality contracts K,
 * plus Eq. (15) QualityPass(a, D) for acceptance specifications A referencing K.
 */
export function evaluateQualityContracts(qualityContracts = [], telemetry = {}, scenarios = []) {
  const list = Array.isArray(qualityContracts) ? qualityContracts : [];
  const results = [];
  let passedCount = 0;
  let failedCount = 0;
  let unmeasuredCount = 0;

  for (const k of list) {
    const observed = k.metric === 'custom'
      ? (telemetry.custom && Object.hasOwn(telemetry.custom, k.id) ? telemetry.custom[k.id] : null)
      : measureMetric(k.metric, telemetry);
    let status = 'unmeasured';
    if (typeof observed === 'number' && Number.isFinite(observed)) {
      const ok = compareQuality(observed, k.operator, k.target);
      status = ok ? 'passed' : 'failed';
      if (ok) passedCount++;
      else failedCount++;
    } else {
      unmeasuredCount++;
    }
    results.push({
      id: k.id,
      ...(k.label && { label: k.label }),
      metric: k.metric,
      operator: k.operator,
      target: k.target,
      unit: k.unit,
      ...(k.conditions && { conditions: k.conditions }),
      observed,
      status,
    });
  }

  const byId = new Map(results.map(r => [r.id, r]));
  const scenarioQuality = [];
  for (const sc of Array.isArray(scenarios) ? scenarios : []) {
    const refs = Array.isArray(sc.qualityRefs) ? sc.qualityRefs : [];
    if (!refs.length) continue;
    const checks = refs.map(id => byId.get(id)).filter(Boolean);
    const allPassed = checks.length === refs.length && checks.every(c => c.status === 'passed');
    const anyFailed = checks.some(c => c.status === 'failed');
    scenarioQuality.push({
      scenarioId: sc.id,
      qualityRefs: refs,
      status: anyFailed ? 'failed' : allPassed ? 'passed' : 'unmeasured',
    });
  }

  const baselineTelemetry = {
    startupMs: measureMetric('startup_ms', telemetry),
    httpP95Ms: measureMetric('http_p95_ms', telemetry),
    httpMaxMs: measureMetric('http_max_ms', telemetry),
    queryP95Ms: measureMetric('query_p95_ms', telemetry),
    commandP95Ms: measureMetric('command_p95_ms', telemetry),
    httpErrorRatePct: measureMetric('http_error_rate_pct', telemetry),
    totalRequests: Number(telemetry.totalRequests ?? 0),
  };

  return {
    passed: failedCount === 0,
    total: list.length,
    measured: passedCount + failedCount,
    passedCount,
    failedCount,
    unmeasuredCount,
    results,
    ...(scenarioQuality.length && { scenarioQuality }),
    telemetry: baselineTelemetry,
  };
}

/**
 * Derives baseline measurable quality contracts K for a contract when none were explicitly authored,
 * strictly tagged as derived defaults rather than user-stated requirements.
 */
export function deriveBaselineQualityContracts(contract) {
  const sourceId = contract?.sources?.[0]?.id;
  if (!sourceId) return [];
  const hasMultiRole = (contract?.roles?.length ?? 0) >= 2;
  const list = [
    {
      id: 'apiLatencyP95',
      label: 'API P95 响应延迟 ≤ 250ms',
      sources: [sourceId],
      metric: 'http_p95_ms',
      operator: 'lte',
      target: 250,
      unit: 'ms',
      conditions: { workload: 'local_acceptance_replay', derivedDefault: true },
    },
    {
      id: 'coldStartReady',
      label: '服务冷启动就绪 ≤ 2000ms',
      sources: [sourceId],
      metric: 'startup_ms',
      operator: 'lte',
      target: 2000,
      unit: 'ms',
      conditions: { workload: 'local_http_boot', derivedDefault: true },
    },
    {
      id: 'zeroServerErrorRate',
      label: '服务端意外 5xx 错误率 = 0%',
      sources: [sourceId],
      metric: 'http_error_rate_pct',
      operator: 'eq',
      target: 0,
      unit: 'pct',
      conditions: { workload: 'local_acceptance_replay', derivedDefault: true },
    },
  ];
  if (hasMultiRole) {
    list.push({
      id: 'authIsolationFullPass',
      label: '多角色与匿名访问隔离通过率 = 100%',
      sources: [sourceId],
      metric: 'auth_isolation_pass_rate',
      operator: 'eq',
      target: 100,
      unit: 'pct',
      conditions: { workload: 'independent_http_auth_checks', derivedDefault: true },
    });
  }
  return list;
}
