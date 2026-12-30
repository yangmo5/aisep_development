// Pure, zero-dependency formatters that project ProjectGuidancePack (T_p^(r)) slices
// into bounded, domain-neutral prompt blocks for Module A stages.
// Returns '' whenever guidancePack is absent or has no applicable entries.

const cleanText = (value) => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');
export const GUIDANCE_PROJECTION_REVISION = 'business-evidence/2';

function extractRuleLines(items, { engineeringOnly = false } = {}) {
  if (!Array.isArray(items) || !items.length) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (engineeringOnly && (item?.kind !== 'engineering-method' || !item?.provenance?.id ||
      !item.provenance.version || !item.provenance.hash)) continue;
    const raw = typeof item === 'string' ? item : item?.text;
    const text = cleanText(raw);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const kind = typeof item === 'object' && item !== null ? cleanText(item.kind) : '';
    out.push({ text, kind });
  }
  return out;
}

function buildBoundedBlock(header, lines, maxChars) {
  if (!lines.length || header.length >= maxChars) return '';
  let result = header;
  let added = 0;
  for (const line of lines) {
    const bullet = `\n- ${line}`;
    if (result.length + bullet.length <= maxChars) {
      result += bullet;
      added++;
      continue;
    }
    // A clipped instruction can lose its applicability or exception.
    // Try later complete lines rather than forwarding a partial one.
    continue;
  }
  return added > 0 ? result : '';
}

/**
 * Formats ProjectGuidancePack contractRules for contract authoring (<= 900 chars).
 * User decisions are interpreted in chronological order within their scope.
 * Shared practice is an engineering reference, never a business decision.
 */
export function formatContractGuidance(guidancePack) {
  if (guidancePack?.projectionRevision !== GUIDANCE_PROJECTION_REVISION) return '';
  const rules = extractRuleLines(guidancePack?.slices?.contractRules, { engineeringOnly: true });
  if (!rules.length) return '';
  const header = '【项目工程指导 T_p】\n依据原话和实答落实已确定或唯一推导的决定；后续明确改口只替代其适用范围，其他决定保留。以下是按适用条件检查的工程方法，不是用户选择或业务政策。低影响、可撤销的暂定项应标明并允许纠正；权限、资金、审批、数据归属或不可逆行为有重大未决分歧时先澄清。';
  return buildBoundedBlock(header, rules.map((r) => r.text), 900);
}

/**
 * Formats concise boundary & dependency hints for cold-start wave planning (<= 300 chars).
 */
export function formatWavePlanGuidance(guidancePack) {
  if (guidancePack?.projectionRevision !== GUIDANCE_PROJECTION_REVISION) return '';
  const rules = extractRuleLines(guidancePack?.slices?.contractRules, { engineeringOnly: true });
  if (!rules.length) return '';
  const prioritized = [
    ...rules.filter((r) => r.kind === 'boundary' || r.kind === 'adaptation'),
    ...rules.filter((r) => r.kind !== 'boundary' && r.kind !== 'adaptation'),
  ];
  const header = '【分波次指导 T_p】仅辅助合理划分边界与依赖，严禁新增未提及实体：';
  return buildBoundedBlock(header, prioritized.map((r) => r.text), 300);
}

/**
 * Formats ProjectGuidancePack verificationChecks for independent black-box verification (<= 900 chars).
 */
export function formatVerificationGuidance(guidancePack) {
  if (!Array.isArray(guidancePack?.slices?.verificationChecks) || !guidancePack.slices.verificationChecks.length) return '';
  // Do not pass the pack's business-specific checks to the expectation author:
  // the same source may already have influenced the candidate being judged.
  return '【验收重点指导 T_p：证据与方法】\n生成和检查可能共享工程指导，不能把共享指导当成独立业务预期。按原话和真实实答及其生效范围单独确定预期；后续明确改口只替代适用范围内的旧决定。推荐、暂定项、候选规格和试用结果均不是用户实答。未确认的重大业务选择记为未决，低风险暂定只作为试用观察，不作正式验收依据。针对有依据的成功、拒绝和变更，核对实际读回及未改动的对照；无法确定的结果标未知。';
}

/**
 * Formats ProjectGuidancePack uiHints for native Presentation (P) & UI generation (<= 500 chars).
 */
export function formatUiGuidance(guidancePack) {
  const hints = guidancePack?.slices?.uiHints;
  if (!hints || typeof hints !== 'object') return '';
  const lines = [];
  const preserved = hints.preservedLayout && typeof hints.preservedLayout === 'object' ? hints.preservedLayout : null;
  if (preserved) {
    const preservedParts = [
      cleanText(preserved.navigation) ? `navigation=${cleanText(preserved.navigation)}` : '',
      cleanText(preserved.themePreset) ? `preset=${cleanText(preserved.themePreset)}` : '',
      cleanText(preserved.accent) ? `accent=${cleanText(preserved.accent)}` : '',
      cleanText(preserved.density) ? `density=${cleanText(preserved.density)}` : '',
      cleanText(preserved.radius) ? `radius=${cleanText(preserved.radius)}` : '',
    ].filter(Boolean);
    if (preservedParts.length) {
      lines.push(`用户要求保留的布局/风格：${preservedParts.join('、')}`);
    }
  }
  const shellParts = [
    cleanText(hints.navigationHint) ? `navigation=${cleanText(hints.navigationHint)}` : '',
    cleanText(hints.themePreset) ? `preset=${cleanText(hints.themePreset)}` : '',
    cleanText(hints.accent) ? `accent=${cleanText(hints.accent)}` : '',
    cleanText(hints.density) ? `density=${cleanText(hints.density)}` : '',
    cleanText(hints.radius) ? `radius=${cleanText(hints.radius)}` : '',
  ].filter(Boolean);
  if (shellParts.length) {
    lines.push(`建议布局参考（可按任务调整）：${shellParts.join('、')}`);
  }
  const patterns = Array.isArray(hints.patterns) ? [...new Set(hints.patterns.map(cleanText).filter(Boolean))] : [];
  if (patterns.length) {
    lines.push(`交互模式：${patterns.join('、')}`);
  }
  const guidelines = Array.isArray(hints.layoutGuidelines)
    ? [...new Set(hints.layoutGuidelines.map(cleanText).filter(Boolean))]
    : [];
  for (const guide of guidelines) lines.push(guide);
  if (!lines.length) return '';
  const header = '【界面与表现层参考 T_p（按任务自主设计；用户显式要求与已采用设计优先）】';
  return buildBoundedBlock(header, lines, 500);
}
