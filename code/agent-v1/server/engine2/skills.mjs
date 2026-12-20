// server/engine2/skills.mjs：技能目录（SKILL.md 按需加载），借鉴 DSH 的 skill 机制。
// 扫描：agent-v1/skills（内置）、项目 workspace/skills、workspace/.aisep/skills。
// 只把 name/description 放进系统提示；正文在模型调用 skill 工具时才加载。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILTIN_SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills');

const SKILL_FILE = 'SKILL.md';

function parseFrontmatter(text) {
  const match = String(text || '').match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: String(text || '') };
  const meta = {};
  for (const line of match[1].split('\n')) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    value = value.replace(/^["']|["']$/g, '');
    if (key) meta[key] = value;
  }
  return { meta, body: match[2].trim() };
}

function skillPaths(workspaceDir) {
  const roots = [
    BUILTIN_SKILLS_DIR,
    path.join(workspaceDir || '', 'skills'),
    path.join(workspaceDir || '', '.aisep', 'skills'),
  ];
  return roots.filter((root) => root && fs.existsSync(root));
}

function discoverInRoot(root, source) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute, depth + 1);
      else if (entry.isFile() && entry.name === SKILL_FILE) {
        try {
          const text = fs.readFileSync(absolute, 'utf8');
          const { meta, body } = parseFrontmatter(text);
          const name = String(meta.name || path.basename(dir)).trim();
          if (!/^[a-z][a-z0-9-]{1,60}$/.test(name)) continue;
          found.push({ name, description: String(meta.description || '').trim().slice(0, 240), source, path: absolute, body });
        } catch { /* ignore unreadable skill */ }
      }
    }
  };
  walk(root, 0);
  return found;
}

/** 列出技能目录（去重：项目级优先于内置）。 */
export function listSkills({ workspaceDir = '' } = {}) {
  const skills = new Map();
  for (const root of skillPaths(workspaceDir)) {
    const source = root.includes(`${path.sep}skills`) && root.includes('.aisep') ? 'project' : 'builtin';
    for (const skill of discoverInRoot(root, source)) skills.set(skill.name, skill);
  }
  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** 读取一个技能的完整正文（限制大小，防止上下文爆炸）。 */
export function readSkill({ workspaceDir = '', name = '' } = {}) {
  const wanted = String(name || '').trim().toLowerCase();
  if (!wanted) return null;
  const skill = listSkills({ workspaceDir }).find((item) => item.name === wanted);
  if (!skill) return null;
  return { name: skill.name, description: skill.description, body: skill.body.slice(0, 12000), path: skill.path };
}

/** 系统提示里的技能目录（只列名字/描述，不加载正文）。 */
export function readAgentInstructions({ workspaceDir = '' } = {}) {
  const blocks = [];
  const files = [
    path.join(os.homedir(), '.aisep', 'AGENTS.md'),
    path.join(workspaceDir || '', 'AGENTS.md'),
  ];
  for (const file of files) {
    try {
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8').trim();
      if (text) blocks.push({ file, text: text.slice(0, 20000) });
    } catch { /* ignore */ }
  }
  return blocks;
}

export function agentInstructionsBlock(blocks) {
  const list = Array.isArray(blocks) ? blocks : [];
  if (!list.length) return '';
  return ['# 项目/用户指令（AGENTS.md）', ...list.map((item) => `## ${path.basename(path.dirname(item.file)) || path.basename(item.file)}\n${item.text}`)].join('\n\n');
}

export function skillCatalogBlock(skills) {
  const list = Array.isArray(skills) ? skills : [];
  if (!list.length) return '';
  const lines = [
    '# 可用技能（按需加载）',
    '需要某类任务的详细流程时，调用 `skill({name})` 加载正文；不要凭印象跳过。',
  ];
  for (const skill of list) lines.push(`- ${skill.name}：${skill.description || '（无描述）'}`);
  return lines.join('\n');
}
