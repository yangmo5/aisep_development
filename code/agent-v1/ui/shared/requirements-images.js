// This identity matches server/requirements/space/hci/image-evidence.mjs.
function canonical(value) {
  if (value === null || ['string','boolean'].includes(typeof value)) return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (!value || typeof value !== 'object') throw new TypeError('Image evidence must contain JSON values.');
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

export async function prepareRequirementImages(images = [], descriptions = {}) {
  const prepared = [], imageDescriptions = [];
  for (const image of images) {
    const original = {id:image.id, name:image.name, type:image.type, dataUrl:image.dataUrl,
      annotations:structuredClone(image.annotations ?? []), note:image.note ?? ''};
    const bytes = new TextEncoder().encode(canonical(original));
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    const evidenceHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
    prepared.push({...original,evidenceHash});
    const description = descriptions instanceof Map ? descriptions.get(image.id) : descriptions[image.id];
    if (typeof description === 'string' && description.trim()) imageDescriptions.push({imageId:image.id,evidenceHash,text:description});
  }
  return {images:prepared,imageDescriptions};
}

// Engineering still receives original image bytes and typed overlays. The text
// provides the same normalized geometry to vision models without burning it in.
export function engineeringImageContext(images = [], descriptions = []) {
  if (!images.length) return '';
  return '\n\nUser image evidence (coordinates normalized; radius relative to the shorter image edge):\n' + JSON.stringify(images.map(image => ({
    imageId:image.id,name:image.name,annotations:image.annotations ?? [],note:image.note ?? '',
    description:descriptions.find(item => item.imageId === image.id)?.text ?? '',
  })));
}
