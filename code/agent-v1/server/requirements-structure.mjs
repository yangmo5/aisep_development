// requirements-structure.mjs：结构化需求字段（角色/权限、逐条验收标准、签收状态）。
// 纯函数：不读写文件；server 负责持久化 requirements-structure.json。

const STATUSES = new Set(['pending', 'accepted', 'question']);

function nowIso() {
  return new Date().toISOString();
}

function sectionText(markdown, headingPattern) {
  const lines = String(markdown || '').split('\n');
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (headingPattern.test(lines[i].trim())) {
      start = i;
      break;
    }
  }
  if (start < 0) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i].trim())) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n');
}

function deriveAcceptance(requirement, markdown) {
  const id = String(requirement.id || '').trim();
  if (!id) return '';
  const lines = String(markdown || '').split('\n');
  const acceptanceSection = sectionText(markdown, /^##\s*验收标准/);
  if (acceptanceSection) {
    const sectionLines = acceptanceSection.split('\n');
    for (let i = 0; i < sectionLines.length; i += 1) {
      if (sectionLines[i].includes(id)) {
        const cleaned = sectionLines[i]
          .replace(new RegExp(`^[-*\\d.、\\s]*${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[：:]?\\s*`), '')
          .trim();
        if (cleaned) return cleaned.slice(0, 1000);
      }
    }
  }
  const lineIndex = Number(requirement.line) - 1;
  if (Number.isInteger(lineIndex) && lineIndex >= 0 && lineIndex < lines.length) {
    // 只向后找，不能包含上一条 REQ 的验收行；遇到下一条 REQ 立即停止，避免验收错位。
    const end = Math.min(lines.length, lineIndex + 6);
    for (let i = lineIndex; i < end; i += 1) {
      const line = lines[i];
      if (i > lineIndex && /^\s*[-*]?\s*REQ-\d+/.test(line)) break;
      if (/验收|预期结果|Given|When|Then/.test(line)) {
        return line.replace(/^[-*\d.、\s]+/, '').trim().slice(0, 1000);
      }
    }
  }
  return '';
}

function normalizePermissions(value) {
  if (Array.isArray(value)) {
    return [...new Set(value.map((item) => String(item).trim()).filter(Boolean))].slice(0, 30);
  }
  return [...new Set(String(value || '').split(/[,，、;/]+/).map((item) => item.trim()).filter(Boolean))].slice(0, 30);
}

function deriveRoles(markdown) {
  const text = sectionText(markdown, /^##\s*角色与权限/);
  if (!text) return [];
  const roles = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || /^#/.test(line)) continue;
    if (!/^[-*]/.test(line) && !/^\d+[.、]/.test(line)) continue;
    const body = line.replace(/^[-*\d.、\s]+/, '').trim();
    if (!body) continue;
    const [namePart, ...rest] = body.split(/[：:]/);
    const name = namePart.trim().slice(0, 80);
    if (!name) continue;
    const description = rest.join('：').trim().slice(0, 500);
    const permissions = normalizePermissions(
      (description.match(/权限[：:]\s*([^。；;]+)/) || [])[1] || '',
    );
    roles.push({
      id: `role_${roles.length + 1}`,
      name,
      description,
      permissions,
    });
    if (roles.length >= 20) break;
  }
  return roles;
}

function normalizeItem(input, previous, now) {
  const criteria = String((input && input.criteria) != null ? input.criteria : (previous && previous.criteria) || '')
    .trim()
    .slice(0, 4000);
  const note = String((input && input.note) != null ? input.note : (previous && previous.note) || '')
    .trim()
    .slice(0, 2000);
  const status = STATUSES.has(String(input && input.status)) ? String(input.status) : String((previous && previous.status) || 'pending');
  const changed =
    !previous ||
    previous.criteria !== criteria ||
    previous.note !== note ||
    previous.status !== status ||
    !previous.updatedAt;
  return {
    criteria,
    status: STATUSES.has(status) ? status : 'pending',
    note,
    updatedAt: changed ? now : (previous && previous.updatedAt) || now,
  };
}

/**
 * 生成/合并结构化需求。
 * @param {object} args
 * @param {Array} args.requirements
 * @param {string} args.markdown
 * @param {object|null} args.existing
 */
export function buildRequirementsStructure({ requirements = [], markdown = '', existing = null } = {}) {
  const previous = existing && typeof existing === 'object' ? existing : {};
  const previousItems = previous.items && typeof previous.items === 'object' ? previous.items : {};
  const previousRoles = Array.isArray(previous.roles) ? previous.roles : [];
  const now = nowIso();
  const items = {};
  for (const requirement of requirements) {
    const id = String(requirement.id || '').trim();
    if (!id) continue;
    const prior = previousItems[id];
    const criteria = prior && prior.criteria ? prior.criteria : deriveAcceptance(requirement, markdown);
    items[id] = normalizeItem({ criteria, status: prior && prior.status, note: prior && prior.note }, prior, now);
  }
  const roles = previousRoles.length
    ? previousRoles.map((role, index) => ({
        id: String(role.id || `role_${index + 1}`),
        name: String(role.name || '').trim().slice(0, 80),
        description: String(role.description || '').trim().slice(0, 500),
        permissions: normalizePermissions(role.permissions),
      })).filter((role) => role.name)
    : deriveRoles(markdown);
  return {
    version: Number(previous.version || 0) || 1,
    updatedAt: now,
    roles: roles.slice(0, 20),
    items,
  };
}

/** 校验并规范化 PUT 请求里的结构；只接受已知 REQ id。 */
export function normalizeRequirementsStructure(input, requirements = [], markdown = '') {
  const known = new Set(requirements.map((item) => String(item.id || '').trim()).filter(Boolean));
  const source = input && typeof input === 'object' ? input : {};
  const now = nowIso();
  const roles = (Array.isArray(source.roles) ? source.roles : [])
    .slice(0, 20)
    .map((role, index) => ({
      id: String(role && role.id ? role.id : `role_${index + 1}`).slice(0, 80),
      name: String((role && role.name) || '').trim().slice(0, 80),
      description: String((role && role.description) || '').trim().slice(0, 500),
      permissions: normalizePermissions(role && role.permissions),
    }))
    .filter((role) => role.name);
  const items = {};
  const sourceItems = source.items && typeof source.items === 'object' ? source.items : {};
  for (const [id, item] of Object.entries(sourceItems)) {
    if (!known.has(id)) continue;
    items[id] = normalizeItem(item, null, now);
  }
  for (const requirement of requirements) {
    const id = String(requirement.id || '').trim();
    if (!id) continue;
    if (!items[id]) {
      items[id] = { criteria: '', status: 'pending', note: '', updatedAt: now };
    }
  }
  return { version: Number(source.version || 0) + 1 || 1, updatedAt: now, roles, items };
}

export function acceptanceMap(structure) {
  const items = structure && structure.items && typeof structure.items === 'object' ? structure.items : {};
  const map = {};
  for (const [id, item] of Object.entries(items)) {
    if (item && (String(item.criteria || '').trim() || item.status === 'accepted')) map[id] = item;
  }
  return map;
}
