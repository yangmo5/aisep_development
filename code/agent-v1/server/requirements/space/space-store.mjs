// Minimal space path + read helper used by rdl-v2/storage.mjs and trial-backend.mjs.
import fs from 'node:fs';
import path from 'node:path';

export const SPACE_SCHEMA = 'aisep-rdl-space/1';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (code, message) => Object.assign(new Error(message), { code });

export function spaceDir(projectDir) {
  if (typeof projectDir !== 'string' || !projectDir.length) {
    throw new TypeError('spaceDir requires a project directory');
  }
  return path.join(projectDir, 'dsl', 'requirement-space');
}

export function readSpaceRecord(projectDir) {
  const file = path.join(spaceDir(projectDir), 'space.json');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw fail('SPACE_CORRUPT', 'space.json is not valid JSON');
  }
  const space = isPlainObject(raw) && isPlainObject(raw.space) ? raw.space : raw;
  if (!isPlainObject(space) || space.schema !== SPACE_SCHEMA) {
    throw fail('SPACE_CORRUPT', 'space.json does not contain an aisep-rdl-space/1 record');
  }
  const revision = Number.isSafeInteger(space.revision) ? space.revision : null;
  if (revision === null) throw fail('SPACE_CORRUPT', 'space.revision must be a safe integer');
  return { space, revision };
}
