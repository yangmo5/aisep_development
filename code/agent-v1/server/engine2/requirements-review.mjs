// server/engine2/requirements-review.mjs：冻结前的需求语义自检产物读写。
// 只有 review 通过且哈希与当前 requirements.md 一致，才允许 freeze。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const REQUIREMENTS_REVIEW_SCHEMA = 'aisep-requirements-review/1';

export function requirementsReviewHash(markdown) {
  return crypto.createHash('sha256').update(String(markdown || '')).digest('hex');
}

export function readRequirementsReview(projectDir) {
  try {
    const review = JSON.parse(fs.readFileSync(path.join(projectDir, 'requirements-review.json'), 'utf8'));
    return review && typeof review === 'object' ? review : null;
  } catch { return null; }
}

export function writeRequirementsReview(projectDir, { markdown, clean, blocking, raw }) {
  const review = {
    schema: REQUIREMENTS_REVIEW_SCHEMA,
    hash: requirementsReviewHash(markdown),
    clean: Boolean(clean),
    blocking: Array.isArray(blocking) ? blocking : [],
    raw: typeof raw === 'string' ? raw.slice(0, 8000) : '',
    at: new Date().toISOString(),
  };
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'requirements-review.json'), JSON.stringify(review, null, 2), 'utf8');
  return review;
}

export function requirementsReviewClean(projectDir, markdown) {
  const review = readRequirementsReview(projectDir);
  if (!review) return false;
  if (review.hash !== requirementsReviewHash(markdown)) return false;
  if (review.clean !== true) return false;
  // 只有 P0 阻断 freeze；P1 作为建议返回给 agent，不阻塞（避免无限自检循环）。
  const p0 = (Array.isArray(review.blocking) ? review.blocking : []).filter((item) => item && String(item.severity || '').toUpperCase() === 'P0');
  return p0.length === 0;
}
