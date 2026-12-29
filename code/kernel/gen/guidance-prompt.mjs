// Pure, zero-dependency formatters that project ProjectGuidancePack (T_p^(r)) slices
// into bounded, domain-neutral prompt blocks for Module A stages.
// Returns '' whenever guidancePack is absent or has no applicable entries.

const cleanText = (value) => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');

function extractRuleLines(items) {
  if (!Array.isArray(items) || !items.length) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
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
    const remaining = maxChars - result.length - 4;
    if (added === 0 && remaining >= 12) {
      result += `\n- ${line.slice(0, remaining)}…`;
      added++;
    }
    break;
  }
  return added > 0 ? result : '';
}

/**
 * Formats ProjectGuidancePack contractRules for contract authoring (<= 900 chars).
 * Enforces strict 4-level precedence: L1 user text > L2 user answers > L3 guidance > L4 defaults.
 */
export function formatContractGuidance(guidancePack) {
  const rules = extractRuleLines(guidancePack?.slices?.contractRules);
  if (!rules.length) return '';
  const header = '【项目工程指导 T_p（优先级：L1原话 > L2实答 > L3工程指导 > L4默认补全）】\n仅用于补强未定边界与健壮性，绝不据 L3 虚构原话未提及的业务流程、实体或写入 sources：';
  return buildBoundedBlock(header, rules.map((r) => r.text), 900);
}

/**
 * Formats concise boundary & dependency hints for cold-start wave planning (<= 300 chars).
 */
export function formatWavePlanGuidance(guidancePack) {
  const rules = extractRuleLines(guidancePack?.slices?.contractRules);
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
  const checks = extractRuleLines(guidancePack?.slices?.verificationChecks);
  if (!checks.length) return '';
  const header = '【验收重点指导 T_p（仅作用于原话已支持的承诺）】\n针对以下工程边界补充反例与拒绝后读回核验，严禁为原话未提及的功能虚构场景：';
  return buildBoundedBlock(header, checks.map((c) => c.text), 900);
}

/**
 * Formats ProjectGuidancePack uiHints for native Presentation (P) & UI generation (<= 500 chars).
 */
export function formatUiGuidance(guidancePack) {
  const hints = guidancePack?.slices?.uiHints;
  if (!hints || typeof hints !== 'object') return '';
  const lines = [];
  const shellParts = [
    cleanText(hints.navigationHint) ? `navigation=${cleanText(hints.navigationHint)}` : '',
    cleanText(hints.themePreset) ? `preset=${cleanText(hints.themePreset)}` : '',
    cleanText(hints.accent) ? `accent=${cleanText(hints.accent)}` : '',
    cleanText(hints.density) ? `density=${cleanText(hints.density)}` : '',
    cleanText(hints.radius) ? `radius=${cleanText(hints.radius)}` : '',
  ].filter(Boolean);
  if (shellParts.length) {
    lines.push(`${hints.lockShell ? '锁定壳层基准' : '参考壳层基准'}：${shellParts.join('、')}`);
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
  const header = '【界面与表现层指导 T_p（用户显式风格要求优先于 L3）】';
  return buildBoundedBlock(header, lines, 500);
}
