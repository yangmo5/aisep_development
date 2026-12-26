// server/skills/document-skill.mjs — Unified Attachment Storage + PDF/Office/Text/Vision Skill Runner
// Persists attachments cleanly under <projectDir>/attachments/ so they survive refresh
// and can be fed natively to multimodal models (text + image_url) with full provenance.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRuntimePolicy } from '../policy.mjs';
import { readJsonFile, writeJsonAtomic } from '../store.mjs';
import { estimateTokens } from '../../kernel/context/context-engine.mjs';

const SKILLS_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTRACT_PY = path.join(SKILLS_DIR, 'extract-doc.py');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const TEXT_EXTS = new Set(['.txt', '.md', '.csv']);
const PYTHON_DOC_EXTS = new Set(['.pdf', '.docx', '.xlsx']);

const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
});

function sanitizeFilename(name) {
  const base = path.basename(String(name || 'attachment').replaceAll('\\', '/')).trim();
  return base.replace(/[^\w.\-\u4e00-\u9fff()（）\s]/gu, '_').slice(0, 120) || 'attachment';
}

export function attachmentsDir(projectDir) {
  return path.join(projectDir, 'attachments');
}

export function readAttachmentIndex(projectDir) {
  const idx = readJsonFile(path.join(attachmentsDir(projectDir), 'index.json'), { items: [] });
  return Array.isArray(idx?.items) ? idx.items : [];
}

function saveAttachmentIndex(projectDir, items) {
  const dir = attachmentsDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(path.join(dir, 'index.json'), { items });
}

function skillEnabled(policy, skillId) {
  const found = (policy.skills || []).find((s) => s.id === skillId);
  return found ? found.enabled !== false : true;
}

function runPythonExtractor(kind, filePath, visualDir, maxVisualPages, maxChars) {
  const raw = execFileSync(
    'python',
    [EXTRACT_PY, kind, filePath, visualDir || '', String(maxVisualPages), String(maxChars)],
    { encoding: 'utf8', timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(raw.trim());
}

/**
 * Persists an uploaded attachment (base64 or dataUrl) into <projectDir>/attachments/,
 * runs the appropriate Document/PDF/Vision skill, and returns structured metadata.
 */
export function ingestProjectAttachment({ projectDir, projectId, name, mimeType = '', dataBase64 = '', dataUrl = '', policy = loadRuntimePolicy() }) {
  const safeName = sanitizeFilename(name);
  let ext = path.extname(safeName).toLowerCase();
  let rawBase64 = String(dataBase64 || '');

  if (!rawBase64 && typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
    const match = /^data:([^;,]+);base64,([\s\S]+)$/iu.exec(dataUrl);
    if (!match) throw Object.assign(new Error('Invalid data URL'), { code: 'INVALID_ATTACHMENT', status: 400 });
    if (!mimeType) mimeType = match[1].toLowerCase();
    rawBase64 = match[2];
  }
  if (!ext && mimeType) {
    if (mimeType.includes('png')) ext = '.png';
    else if (mimeType.includes('jpeg') || mimeType.includes('jpg')) ext = '.jpg';
    else if (mimeType.includes('webp')) ext = '.webp';
    else if (mimeType.includes('pdf')) ext = '.pdf';
    else if (mimeType.includes('csv')) ext = '.csv';
    else if (mimeType.includes('markdown')) ext = '.md';
    else if (mimeType.includes('text')) ext = '.txt';
  }

  const allowed = new Set(policy.attachments.allowedExtensions || []);
  if (!ext || !allowed.has(ext)) {
    throw Object.assign(new Error(`不支持的文件类型：${ext || '未知'}`), { code: 'UNSUPPORTED_ATTACHMENT_TYPE', status: 400 });
  }
  if (!rawBase64) {
    throw Object.assign(new Error('附件内容为空'), { code: 'EMPTY_ATTACHMENT', status: 400 });
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  const isImage = IMAGE_EXTS.has(ext);
  const maxBytes = (isImage ? policy.attachments.maxImageMB : policy.attachments.maxDocMB) * 1024 * 1024;
  if (buffer.length > maxBytes) {
    throw Object.assign(
      new Error(`文件超过当前策略上限（${isImage ? policy.attachments.maxImageMB : policy.attachments.maxDocMB} MB）`),
      { code: 'ATTACHMENT_TOO_LARGE', status: 413 },
    );
  }

  const id = `att_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
  const dir = attachmentsDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const storedFile = `${id}${ext}`;
  const fullPath = path.join(dir, storedFile);
  fs.writeFileSync(fullPath, buffer);

  const meta = {
    id,
    name: safeName,
    ext,
    mimeType: MIME_BY_EXT[ext] || mimeType || 'application/octet-stream',
    kind: isImage ? 'image' : 'document',
    bytes: buffer.length,
    storedFile,
    createdAt: new Date().toISOString(),
    previewUrl: `/api/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(id)}`,
  };

  if (isImage) {
    if (!skillEnabled(policy, 'vision-image')) {
      meta.warning = '图片视觉技能当前已在开发者策略中关闭。';
    }
    meta.skill = 'vision-image';
    meta.estimatedTokens = 1000;
  } else if (TEXT_EXTS.has(ext)) {
    const rawText = buffer.toString('utf8');
    const maxChars = policy.attachments.maxExtractedChars;
    const truncated = rawText.length > maxChars;
    const extracted = truncated ? `${rawText.slice(0, maxChars)}\n\n[...内容较长已按策略上限截断]` : rawText;
    const textFile = `${id}.extracted.txt`;
    fs.writeFileSync(path.join(dir, textFile), extracted, 'utf8');
    meta.skill = 'text-reader';
    meta.extractedFile = textFile;
    meta.truncated = truncated;
    meta.charCount = extracted.length;
    meta.estimatedTokens = estimateTokens(extracted);
  } else if (PYTHON_DOC_EXTS.has(ext)) {
    const kind = ext.slice(1); // pdf | docx | xlsx
    const requiredSkill = kind === 'pdf' ? 'pdf-reader' : 'office-reader';
    if (!skillEnabled(policy, requiredSkill)) {
      throw Object.assign(new Error(`技能 ${requiredSkill} 当前已停用`), { code: 'SKILL_DISABLED', status: 400 });
    }
    const visualDir = kind === 'pdf' ? path.join(dir, `${id}_pages`) : '';
    const extracted = runPythonExtractor(
      kind,
      fullPath,
      visualDir,
      policy.attachments.maxPdfVisualPages,
      policy.attachments.maxExtractedChars,
    );
    if (!extracted?.ok) {
      throw Object.assign(new Error(`文档解析失败：${extracted?.error || 'unknown'}`), { code: 'ATTACHMENT_PARSE_FAILED', status: 422 });
    }
    meta.skill = extracted.skill || requiredSkill;
    if (Number.isInteger(extracted.pages)) meta.pages = extracted.pages;
    if (Array.isArray(extracted.sheets)) meta.sheets = extracted.sheets;
    if (Number.isInteger(extracted.paragraphs)) meta.paragraphs = extracted.paragraphs;
    if (extracted.scanned) meta.scanned = true;
    if (extracted.truncated) meta.truncated = true;

    const textContent = String(extracted.text || '').trim();
    if (textContent) {
      const textFile = `${id}.extracted.txt`;
      fs.writeFileSync(path.join(dir, textFile), textContent, 'utf8');
      meta.extractedFile = textFile;
      meta.charCount = textContent.length;
      meta.estimatedTokens = estimateTokens(textContent);
    } else {
      meta.estimatedTokens = 0;
    }

    if (Array.isArray(extracted.visualImages) && extracted.visualImages.length > 0) {
      meta.visualPages = extracted.visualImages.map((img) => ({
        page: img.page,
        relFile: `${id}_pages/${img.file}`,
        width: img.width,
        height: img.height,
      }));
      meta.estimatedTokens += extracted.visualImages.length * 1000;
    }
  }

  const items = readAttachmentIndex(projectDir);
  items.push(meta);
  saveAttachmentIndex(projectDir, items);
  return meta;
}

export function resolveAttachmentFile(projectDir, attId) {
  const items = readAttachmentIndex(projectDir);
  const found = items.find((item) => item.id === attId);
  if (!found || !found.storedFile) return null;
  const fullPath = path.join(attachmentsDir(projectDir), found.storedFile);
  if (!fs.existsSync(fullPath)) return null;
  return { meta: found, fullPath };
}

/**
 * Loads persisted attachment payloads for a conversation turn:
 * - `documentBlocks`: formatted provenance text blocks for text/PDF/DOCX/XLSX attachments
 * - `imageDataUrls`: native multimodal data URLs for images & scanned PDF visual pages
 * - `records`: sanitized public metadata stored onto turn.attachments
 */
export function loadTurnAttachments(projectDir, rawAttachments = []) {
  if (!Array.isArray(rawAttachments) || !rawAttachments.length) {
    return { documentBlocks: [], imageDataUrls: [], records: [] };
  }
  const index = new Map(readAttachmentIndex(projectDir).map((item) => [item.id, item]));
  const dir = attachmentsDir(projectDir);
  const documentBlocks = [];
  const imageDataUrls = [];
  const records = [];

  for (const ref of rawAttachments) {
    const id = typeof ref === 'string' ? ref : ref?.id;
    const meta = id ? index.get(id) : null;
    if (!meta) continue;
    records.push({
      id: meta.id,
      name: meta.name,
      ext: meta.ext,
      kind: meta.kind,
      bytes: meta.bytes,
      skill: meta.skill,
      previewUrl: meta.previewUrl,
      ...(meta.pages !== undefined && { pages: meta.pages }),
      ...(meta.sheets && { sheets: meta.sheets }),
      ...(meta.scanned && { scanned: true }),
      ...(meta.visualPages?.length && { visualPageCount: meta.visualPages.length }),
      ...(meta.estimatedTokens !== undefined && { estimatedTokens: meta.estimatedTokens }),
    });

    if (meta.kind === 'image') {
      const full = path.join(dir, meta.storedFile);
      if (fs.existsSync(full)) {
        const b64 = fs.readFileSync(full).toString('base64');
        imageDataUrls.push({ name: meta.name, url: `data:${meta.mimeType};base64,${b64}` });
      }
    } else {
      if (meta.extractedFile) {
        const fullTxt = path.join(dir, meta.extractedFile);
        if (fs.existsSync(fullTxt)) {
          const text = fs.readFileSync(fullTxt, 'utf8').trim();
          if (text) {
            documentBlocks.push(`[附件资料：${meta.name}${meta.pages ? `（共 ${meta.pages} 页）` : ''}]\n${text}`);
          }
        }
      }
      for (const vp of meta.visualPages || []) {
        const fullImg = path.join(dir, vp.relFile);
        if (fs.existsSync(fullImg)) {
          const b64 = fs.readFileSync(fullImg).toString('base64');
          imageDataUrls.push({ name: `${meta.name} 第 ${vp.page} 页`, url: `data:image/png;base64,${b64}` });
        }
      }
    }
  }
  return { documentBlocks, imageDataUrls, records };
}
