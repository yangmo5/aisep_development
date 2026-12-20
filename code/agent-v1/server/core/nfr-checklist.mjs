// server/core/nfr-checklist.mjs
// NFR 检查表：四类基础非功能要求 + 可验证性。
export const NFR_DIMENSIONS = [
  {
    key: 'performance',
    label: '性能',
    terms: ['性能', 'performance', '响应', '延迟', '吞吐'],
    question: '首屏/关键操作允许多慢？在什么数据量下测量？',
    example: '首屏 < 1s；100 条预约下列表 < 500ms；用 Chrome Performance 测量。',
  },
  {
    key: 'security',
    label: '安全',
    terms: ['安全', 'security', '隐私', '权限', '鉴权'],
    question: '有哪些权限边界、敏感数据和不许发生的外部请求？',
    example: '只读示例数据；不访问外部网络；无登录/密码；角色切换仅用于演示。',
  },
  {
    key: 'compatibility',
    label: '兼容性',
    terms: ['兼容', 'compatibility', '浏览器', 'chrome', 'edge'],
    question: '电脑浏览器有特定的兼容要求吗？',
    example: '桌面浏览器，1440×900 与 1280×800，鼠标与键盘。',
  },
  {
    key: 'availability',
    label: '可用性',
    terms: ['可用', 'availability', '稳定', '恢复', '加载'],
    question: '失败/刷新/断网时应该怎样？',
    example: '静态单文件可重复打开；刷新后保留演示数据；无外部依赖。',
  },
];

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function matchesDimension(item, dimension) {
  const haystack = `${text(item && item.dimension)} ${text(item && item.statement)}`.toLowerCase();
  return dimension.terms.some((term) => haystack.includes(term));
}

export function buildNfrChecklist(ir) {
  const items = asArray(ir && ir.nfr);
  return NFR_DIMENSIONS.map((dimension) => {
    const matches = items.filter((item) => matchesDimension(item, dimension));
    const present = matches.length > 0;
    const verified = present && matches.every((item) => Boolean(text(item.verification)));
    const target = present && matches.some((item) => Boolean(text(item.target) || text(item.metric) || text(item.measure)));
    return {
      key: dimension.key,
      label: dimension.label,
      question: dimension.question,
      example: dimension.example,
      present,
      verified,
      target,
      items: matches.map((item) => ({
        id: item.id,
        statement: item.statement || '',
        verification: item.verification || '',
        target: item.target || item.metric || item.measure || '',
      })),
    };
  });
}

export function nfrProblems(ir) {
  const checklist = buildNfrChecklist(ir);
  const problems = [];
  for (const item of checklist) {
    if (!item.present) problems.push(`缺少 ${item.label} NFR`);
    else if (!item.verified) problems.push(`${item.label} NFR 没有 verification`);
    else if (!item.target) problems.push(`${item.label} NFR 没有可测量 target`);
  }
  return { checklist, problems };
}
