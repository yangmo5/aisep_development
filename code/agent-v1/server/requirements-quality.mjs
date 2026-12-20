// requirements-quality.mjs：需求质量启发式检查（不依赖模型，快速暴露明显缺口）。
// 目标不是判断对错，而是提示“还有哪些维度没写”，供 AI/用户继续澄清。

const DIMENSIONS = [
  {
    id: 'roles',
    label: '角色与权限',
    patterns: [/角色/g, /权限/g, /管理员|主管|经理|员工|审批人|用户类型/g],
    hint: '补充：谁使用、每个角色能做什么/不能做什么、权限边界。',
  },
  {
    id: 'flows',
    label: '流程与状态',
    patterns: [/流程/g, /状态/g, /流转|状态机|步骤|阶段/g, /审批|触发|提交|确认/g],
    hint: '补充：主流程、状态流转、触发条件、谁在什么条件下推进。',
  },
  {
    id: 'rules',
    label: '业务规则与校验',
    patterns: [/规则/g, /校验/g, /限制|不能|必须|阻止|提示|阈值|上限|条件/g],
    hint: '补充：计算口径、校验、约束、失败提示。',
  },
  {
    id: 'data',
    label: '数据与字段',
    patterns: [/字段/g, /数据/g, /实体|记录|明细|编号|金额|日期|时间/g],
    hint: '补充：核心对象、字段、枚举、必填/可空、数据来源。',
  },
  {
    id: 'exceptions',
    label: '异常与边界',
    patterns: [/异常/g, /失败|错误|驳回|不足|超时|冲突|边界|为空/g],
    hint: '补充：失败路径、边界情况、无权限/无数据时怎么办。',
  },
  {
    id: 'acceptance',
    label: '验收标准',
    patterns: [/验收/g, /测试|验证|通过|预期结果|成功|失败/g],
    hint: '补充：每条 REQ 的验收条件（Given/When/Then 或 checklist）。',
  },
  {
    id: 'nfr',
    label: '非功能需求',
    patterns: [/性能|并发|响应时间/g, /安全|合规|审计|日志/g, /可用性|稳定性|容量/g],
    hint: '补充：性能、安全、审计、合规等非功能约束（可按需后置）。',
  },
];

function countPatterns(text, patterns) {
  let count = 0;
  for (const pattern of patterns) {
    const matches = text.match(pattern);
    if (matches) count += matches.length;
  }
  return count;
}

function findAcceptanceCoverage(markdown, requirements, acceptanceInput = {}) {
  const lines = String(markdown || '').split('\n');
  let sectionStart = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^##\s*验收标准/.test(lines[i].trim())) { sectionStart = i; break; }
  }
  let sectionEnd = lines.length;
  if (sectionStart >= 0) {
    for (let i = sectionStart + 1; i < lines.length; i += 1) {
      if (/^##\s+/.test(lines[i].trim())) { sectionEnd = i; break; }
    }
  }
  const sectionText = sectionStart >= 0 ? lines.slice(sectionStart + 1, sectionEnd).join('\n') : '';
  const missing = [];
  const covered = [];
  for (const requirement of requirements || []) {
    const id = String(requirement.id || '').trim();
    if (!id) continue;
    const structured = acceptanceInput && acceptanceInput[id];
    let found = Boolean(structured && (String(structured.criteria || '').trim() || structured.status === 'accepted'));
    if (!found) found = sectionText.includes(id);
    if (!found) {
      const lineIndex = Number(requirement.line) - 1;
      if (Number.isInteger(lineIndex) && lineIndex >= 0) {
        const nearby = lines.slice(lineIndex, lineIndex + 4).join('\n');
        found = /验收|预期结果|Given|When|Then|通过|成功|失败/.test(nearby);
      }
    }
    if (found) covered.push(id);
    else missing.push(id);
  }
  return { covered, missing };
}

export function checkRequirementsQuality({ markdown = '', requirements = [], acceptance = {} } = {}) {
  const text = `${markdown}\n${(Array.isArray(requirements) ? requirements : []).map((item) => item.text || '').join('\n')}`;
  const dimensions = DIMENSIONS.map((dimension) => {
    const count = countPatterns(text, dimension.patterns);
    return {
      id: dimension.id,
      label: dimension.label,
      found: count > 0,
      count,
      hint: dimension.hint,
    };
  });
  const foundDimensions = dimensions.filter((item) => item.found).length;
  let score = Math.round((foundDimensions / dimensions.length) * 100);

  const findings = [];
  for (const dimension of dimensions) {
    if (!dimension.found) {
      findings.push({ level: 'missing', dimension: dimension.id, message: `缺少「${dimension.label}」相关内容`, hint: dimension.hint });
    }
  }

  const list = Array.isArray(requirements) ? requirements : [];
  const ids = list.map((item) => String(item.id || '').trim()).filter(Boolean);
  const seen = new Set();
  const duplicates = new Set();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  for (const id of duplicates) findings.push({ level: 'warning', dimension: 'traceability', message: `REQ id 重复：${id}` });
  if (list.length === 0) findings.push({ level: 'warning', dimension: 'traceability', message: '还没有 REQ 条目' });
  const acceptanceCheck = findAcceptanceCoverage(markdown, list, acceptance);
  if (acceptanceCheck.missing.length) {
    findings.push({
      level: 'warning',
      dimension: 'acceptance',
      message: `${acceptanceCheck.missing.length} 条 REQ 缺少验收标准（按「## 验收标准」或 REQ 附近 4 行检查）：${acceptanceCheck.missing.slice(0, 6).join('、')}${acceptanceCheck.missing.length > 6 ? '…' : ''}`,
      hint: '为每条 REQ 写可验证的验收条件；或在「## 验收标准」小节中逐条列出。',
    });
  }
  if (acceptanceCheck.missing.length) {
    score = Math.min(score, 79);
  }
  const tooShort = list.filter((item) => String(item.text || '').replace(/REQ-\d{3}/g, '').trim().length < 8);
  if (tooShort.length) {
    findings.push({ level: 'warning', dimension: 'clarity', message: `${tooShort.length} 条 REQ 描述过短，可能无法验收` });
  }

  return {
    score,
    level: score >= 80 ? 'good' : score >= 50 ? 'fair' : 'poor',
    dimensions,
    findings,
    counts: {
      requirements: list.length,
      duplicateIds: [...duplicates],
      tooShort: tooShort.length,
      acceptanceMissing: acceptanceCheck.missing,
      foundDimensions,
      totalDimensions: dimensions.length,
    },
  };
}
