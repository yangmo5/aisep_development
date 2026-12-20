// A locator identifies a rendered element for conversation context. It grants no
// business scope: the canonical feedback resolver still validates every object.
export function validPresentationLocator(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = ['pageId', 'elementId', 'label', 'kind'];
  if (Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key))) return false;
  if (!['pageId', 'elementId'].every(key => typeof value[key] === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,239}$/u.test(value[key]))) return false;
  return typeof value.label === 'string' && value.label.trim().length > 0 && value.label.length <= 1000 && !value.label.includes('\0')
    && typeof value.kind === 'string' && /^[a-z][a-z-]{0,47}$/u.test(value.kind);
}
