import fs from 'node:fs';
import path from 'node:path';
import {canonicalHash, HASH_TEXT} from '../../identity.mjs';
import {writeJsonAtomic} from '../../../store.mjs';
import {spaceDir} from '../space-store.mjs';

const schema = 'aisep-requirements-image-evidence/1';
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const maxBytes = 5 * 1024 * 1024;
const maxTotalBytes = 10 * 1024 * 1024;
const mimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const fail = (code, message) => Object.assign(new Error(message), {status: 400, code});
const invalid = message => {throw fail('CONVERSATION_IMAGE_INVALID', message);};
const safeText = (value, max) => typeof value === 'string' && value.length <= max && !value.includes('\0');

function dimensions(bytes, type) {
  if (type === 'image/png' && bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
      bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND') {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  if (type === 'image/gif' && bytes.length >= 14 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6)) && bytes.at(-1) === 0x3b) {
    return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)];
  }
  if (type === 'image/jpeg' && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9) {
    let offset = 2;
    while (offset + 3 < bytes.length) {
      if (bytes[offset++] !== 0xff) return null;
      while (bytes[offset] === 0xff) offset += 1;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (offset + 2 > bytes.length) return null;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) return null;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && length >= 8) {
        return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
      }
      offset += length;
    }
  }
  if (type === 'image/webp' && bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) === bytes.length - 8) {
    const kind = bytes.toString('ascii', 12, 16);
    if (kind === 'VP8X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
    if (kind === 'VP8L' && bytes[20] === 0x2f) {
      const bits = bytes.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    if (kind === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
    }
  }
  return null;
}

/** Original bytes and notes are retained; circles must already use the editor's normalized coordinates. */
export function normalizeConversationImages(value = []) {
  if (!Array.isArray(value) || value.length > 4) invalid('Attach at most four images.');
  const ids = new Set();
  let totalBytes = 0;
  return value.map(item => {
    const allowed = ['id','name','type','dataUrl','annotations','note','evidenceHash','width','height','byteLength'];
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(key => !allowed.includes(key)) ||
        typeof item.id !== 'string' || !idPattern.test(item.id) || ids.has(item.id) || !safeText(item.name, 180) || !item.name.trim() ||
        !mimeTypes.has(item.type) || typeof item.dataUrl !== 'string' || !safeText(item.note ?? '', 4000)) {
      invalid('Each image needs a unique ID, name, supported media type, original bytes and a valid note.');
    }
    ids.add(item.id);
    const prefix = `data:${item.type};base64,`;
    if (!item.dataUrl.startsWith(prefix) || item.dataUrl.length > prefix.length + Math.ceil(maxBytes / 3) * 4) invalid('Each image must be at most 5 MiB.');
    const encoded = item.dataUrl.slice(prefix.length);
    if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) invalid('The image data URL is invalid.');
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.toString('base64') !== encoded || bytes.length > maxBytes || (totalBytes += bytes.length) > maxTotalBytes) invalid('Image bytes exceed the per-image or total limit.');
    const size = dimensions(bytes, item.type);
    if (!size || size.some(number => !Number.isInteger(number) || number < 1 || number > 16384) || size[0] * size[1] > 40000000) invalid('The image header or dimensions are invalid.');
    if (!Array.isArray(item.annotations ?? []) || (item.annotations ?? []).length > 50) invalid('Each image supports at most fifty circles.');
    const annotations = (item.annotations ?? []).map(circle => {
      if (!circle || typeof circle !== 'object' || Object.keys(circle).some(key => !['x','y','r'].includes(key)) ||
          ![circle.x,circle.y,circle.r].every(number => typeof number === 'number' && Number.isFinite(number)) ||
          circle.x < 0 || circle.x > 1 || circle.y < 0 || circle.y > 1 || circle.r < .01 || circle.r > .5) invalid('Image circles must use normalized x/y and radius values.');
      return {x: circle.x, y: circle.y, r: circle.r};
    });
    const original = {id:item.id, name:item.name, type:item.type, dataUrl:item.dataUrl, annotations, note:item.note ?? ''};
    const metadata = {evidenceHash:canonicalHash(original), width:size[0], height:size[1], byteLength:bytes.length};
    for (const key of Object.keys(metadata)) if (item[key] !== undefined && item[key] !== metadata[key]) invalid('Image metadata does not match the original evidence.');
    return {...original, ...metadata};
  });
}

export function normalizeImageDescriptions(value = [], images = []) {
  if (!Array.isArray(value) || value.length > images.length) throw fail('CONVERSATION_IMAGE_DESCRIPTION_INVALID', 'Describe only images attached to this turn.');
  const ids = new Set();
  return value.map(item => {
    const image = images.find(image => image.id === item?.imageId);
    if (!item || Object.keys(item).some(key => !['imageId','evidenceHash','text'].includes(key)) || !image || ids.has(item.imageId) ||
        item.evidenceHash !== image.evidenceHash || !safeText(item.text, 4000) || !item.text.trim()) {
      throw fail('CONVERSATION_IMAGE_DESCRIPTION_INVALID', 'Each image description must match its exact image evidence hash and contain user text.');
    }
    ids.add(item.imageId);
    return {imageId:item.imageId, evidenceHash:item.evidenceHash, text:item.text};
  });
}

const evidenceFile = (projectDir, hash) => path.join(spaceDir(projectDir), 'image-evidence', `${hash}.json`);
export function readImageEvidence(projectDir, hash) {
  if (!HASH_TEXT.test(hash ?? '')) throw fail('CONVERSATION_IMAGE_EVIDENCE_INVALID', 'The image evidence address is invalid.');
  let record;
  try { record = JSON.parse(fs.readFileSync(evidenceFile(projectDir, hash), 'utf8')); }
  catch {throw fail('CONVERSATION_IMAGE_EVIDENCE_INVALID', 'The saved image evidence is missing or unreadable.');}
  try {
    const [image] = normalizeConversationImages([record.image]);
    if (record.schema !== schema || image.evidenceHash !== hash || record.hash !== hash) throw new Error('mismatch');
  } catch {throw fail('CONVERSATION_IMAGE_EVIDENCE_INVALID', 'The saved image evidence no longer matches its address.');}
  return record;
}

export function saveImageEvidence(projectDir, images) {
  for (const image of images) {
    const file = evidenceFile(projectDir, image.evidenceHash);
    if (fs.existsSync(file)) readImageEvidence(projectDir, image.evidenceHash);
    else writeJsonAtomic(file, {schema, hash:image.evidenceHash, image});
  }
}

export function imageEvidenceBindings(images = [], descriptions = [], {requestId, interpretationSourceId = null, interpretationQuestionId = null} = {}) {
  return images.map(image => ({id:image.id, evidenceHash:image.evidenceHash, name:image.name, type:image.type,
    width:image.width, height:image.height, byteLength:image.byteLength, requestId,
    visualStatus:'uninterpreted', interpretationStatus:interpretationSourceId || descriptions.some(item => item.imageId === image.id) ? 'user-described' : 'pending-description',
    ...(interpretationSourceId ? {interpretationSourceId, ...(interpretationQuestionId ? {interpretationQuestionId} : {})} : {}),
    ...(descriptions.some(item => item.imageId === image.id) ? {descriptionText:descriptions.find(item => item.imageId === image.id).text} : {})}));
}

export function imageDescriptionMaterials(input) {
  return (input.imageDescriptions ?? []).map((item, index) => ({id:`${input.requestId}.image-description.${index + 1}`,
    name:`${input.images.find(image => image.id === item.imageId).name}.description.md`, text:item.text}));
}

export function imageDescriptionQuestion() {
  return {id:'images', text:'Describe the image details and circled areas that should become requirements. The images are saved but have not been visually interpreted; only your confirmed text will be used.', required:true};
}

export function imageDescriptionClarification(requestId, images, descriptions = []) {
  const pending = images.filter(image => !descriptions.some(item => item.imageId === image.id));
  if (!pending.length) return null;
  return {code:'IMAGE_EVIDENCE_DESCRIPTION_REQUIRED', requestId,
    question:'The images and circles are saved but have not been visually interpreted. Describe their relevant requirement details before continuing.',
    images:imageEvidenceBindings(pending, [], {requestId})};
}
