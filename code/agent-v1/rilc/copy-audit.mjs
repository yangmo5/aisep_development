// 原型文案审计：找出运行在用户面前的元信息/实现说明文字。
// 只做 warning，让 agent 在 compile_prototype 中看到并清理；不擅自改用户文案。

const META_PATTERNS = [
  { re: /粗原型|原型说明|本原型|原型范围/, reason: '原型说明/范围' },
  { re: /当前为示例|示例数据|演示数据|演示用户|仅供演示|仅用于演示/, reason: '演示/示例说明' },
  { re: /无真实登录|无真实后端|无后端|刷新后恢复|刷新会恢复|刷新恢复初始/, reason: '实现限制说明' },
  { re: /需求范围|验收标准|验收用例|实现说明|开发说明|技术说明|AI\s*暂定|REQ-\d+/, reason: '需求/实现元信息' },
  { re: /^\s*说明\s*[:：]/, reason: '脚注式说明' },
];

function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function checkField(issues, node, field, value) {
  const text = textOf(value);
  if (!text) return;
  for (const pattern of META_PATTERNS) {
    if (pattern.re.test(text)) {
      issues.push({
        level: 'warn',
        code: 'prototype-meta-copy',
        nodeId: node.id || null,
        nodeType: node.type || '',
        line: node.line || 0,
        field,
        text: text.slice(0, 200),
        reason: pattern.reason,
        suggestion: '把说明/范围/实现限制移到 requirements.md 或聊天回复；原型里只保留用户操作需要的文案。',
      });
      return;
    }
  }
  if (text.length > 140 && (field === 'description' || node.type === 'ui.text')) {
    issues.push({
      level: 'warn',
      code: 'prototype-copy-long',
      nodeId: node.id || null,
      nodeType: node.type || '',
      line: node.line || 0,
      field,
      text: text.slice(0, 200),
      reason: '长段说明文字',
      suggestion: '原型文案控制在 1 句内；长说明移到 requirements.md。',
    });
  }
}

export function auditPrototypeCopy(ast) {
  const issues = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ui.text') {
      checkField(issues, node, 'text', node.props && (node.props.text !== undefined ? node.props.text : node.label));
    }
    if (node.type === 'ui.section' || node.type === 'ui.modal' || node.type === 'ui.drawer') {
      checkField(issues, node, 'description', node.props && node.props.description);
    }
    if (node.type === 'ui.page') {
      checkField(issues, node, 'description', node.props && node.props.description);
    }
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child);
  };
  for (const root of Array.isArray(ast && ast.roots) ? ast.roots : []) walk(root);
  return { issues, count: issues.length };
}
