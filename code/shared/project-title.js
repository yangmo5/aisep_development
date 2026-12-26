// Project navigation names are independent of requirements and business titles.
export const PROJECT_TITLE_MAX_LENGTH = 32;

export function compactProjectTitle(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

export function limitProjectTitle(value) {
  return Array.from(compactProjectTitle(value)).slice(0, PROJECT_TITLE_MAX_LENGTH).join('').trimEnd();
}

export function projectTitleTooLong(value) {
  return Array.from(compactProjectTitle(value)).length > PROJECT_TITLE_MAX_LENGTH;
}

export function displayProjectTitle(value) {
  const title = compactProjectTitle(value), characters = Array.from(title);
  return characters.length > PROJECT_TITLE_MAX_LENGTH
    ? characters.slice(0, PROJECT_TITLE_MAX_LENGTH - 1).join('').trimEnd() + '…' : title;
}

// Prefer an explicit standalone name, including Markdown headings. A title
// can name a project but is never enough to choose the supported behavior.
export function statedProjectTitle(text) {
  return text.match(/(?:^|\n)\s*[*#]*\s*(?:需求名称|应用名称|产品名称|项目名称|app name|project name|title)\s*[:：]\s*([^*\n]{1,64})[*]*\s*(?:\n|$)/iu)?.[1]?.trim() || '';
}

// The opening line is temporary. A stated name is an explicit user decision.
export function projectOpening(value) {
  const stated = statedProjectTitle(String(value ?? ''));
  if (stated) return {title: limitProjectTitle(stated)};
  const line = compactProjectTitle(value) || 'Requirements project';
  const head = line.split(/[。！？!?；;]|\.(?=\s|$)/u)[0] || line;
  return {title: limitProjectTitle(head), titleSource: 'opening'};
}
