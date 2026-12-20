// server/engine2/prototype-review.mjs：原型交付前的并行独立评审（需求覆盖 + 质量/可访问性）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PROTOTYPE_REVIEW_SCHEMA = 'aisep-prototype-review/1';
export const PROTOTYPE_REVIEW_FILES = Object.freeze(['requirements.md', 'PLAN.md', 'design.md', 'index.html', 'app.js', 'styles.css']);
export const REVIEW_TEXT_EXTENSIONS = Object.freeze(['.html', '.css', '.js', '.mjs', '.cjs', '.json', '.md', '.txt', '.svg']);

export function isReviewSnapshotFile(name) {
  const lower = String(name || '').toLowerCase();
  // 交付记录/检查脚本不属于原型本身：它们变化不应让评审过期。
  if (lower === 'change.md' || lower.startsWith('checks/') || lower.includes('/checks/')) return false;
  if (lower.startsWith('screens/') || lower.endsWith('.log')) return false;
  return REVIEW_TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function prototypeReviewHash({ requirements = '', files = {} } = {}) {
  const normalized = {};
  for (const name of Object.keys(files).sort()) {
    if (name === 'requirements.md') continue;
    normalized[name] = String(files[name] || '');
  }
  return crypto.createHash('sha256').update(JSON.stringify({ requirements: String(requirements || ''), files: normalized })).digest('hex');
}

export function readPrototypeReview(projectDir) {
  try {
    const review = JSON.parse(fs.readFileSync(path.join(projectDir, 'prototype-review.json'), 'utf8'));
    return review && typeof review === 'object' ? review : null;
  } catch { return null; }
}

export function writePrototypeReview(projectDir, { requirements, files, clean, blocking, raw }) {
  const review = {
    schema: PROTOTYPE_REVIEW_SCHEMA,
    hash: prototypeReviewHash({ requirements, files }),
    clean: Boolean(clean),
    blocking: Array.isArray(blocking) ? blocking : [],
    raw: typeof raw === 'string' ? raw.slice(0, 8000) : '',
    at: new Date().toISOString(),
  };
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'prototype-review.json'), JSON.stringify(review, null, 2), 'utf8');
  return review;
}

/** 硬检查：哈希匹配且存在 P0 → fail；缺失/过期 → warn；否则 info。 */
export function verifyPrototypeReview({ projectDir, currentHash, required = false }) {
  const review = readPrototypeReview(projectDir);
  if (!review) {
    return required
      ? { ok: false, level: 'fail', message: '新项目交付前必须做独立原型评审（review_prototype）。', suggestion: '发布/交付前调用 review_prototype，修复 P0。' }
      : { ok: true, level: 'warn', message: '交付前未做独立原型评审（review_prototype）。', suggestion: '发布/交付前调用 review_prototype，修复 P0。' };
  }
  const p0 = (Array.isArray(review.blocking) ? review.blocking : []).filter((item) => item && String(item.severity || '').toUpperCase() === 'P0');
  if (review.hash !== currentHash) {
    return p0.length
      ? { ok: false, level: 'fail', message: `原型评审与当前构建不一致，且上次评审仍有 ${p0.length} 个 P0；请修复后重新 review_prototype。`, suggestion: '修复 P0 后重新 review_prototype。' }
      : { ok: true, level: 'warn', message: '原型评审与当前构建不一致（可能已修改代码），建议重新 review_prototype。', suggestion: '重新 review_prototype。' };
  }
  if (p0.length) {
    return { ok: false, level: 'fail', message: `独立原型评审仍有 ${p0.length} 个 P0：${p0.slice(0, 3).map((item) => item.issue).join('；')}`, suggestion: '按评审 fix 修改后重新 review_prototype。' };
  }
  return { ok: true, level: 'info', message: '独立原型评审已通过（无 P0）。', suggestion: '' };
}
