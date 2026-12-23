import { parseUnique } from '../parse-unique.mjs';

export const viewRevisionGuidance = `previousHtml 是最近一次成功的页面。以它为编辑底稿。request 是本轮要求，revision.changes 标出变化的业务编号，当前 contract 决定接口与行为。已有页面的构图、比例、配色、语言、操作顺序、快捷方式与反馈须保留，除非本轮明确要求修改，或接口变化使该部分无法沿用。新增的 design 可以指导新增区域，不能覆盖旧稿里已经落实的布局和交互。
若本轮只改变未来发生的规则，更新已过时的规则说明和新操作反馈。旧记录的显示与后续办理仍按实际回读和当前能力。
只修改受影响的 CSS、标记、数据绑定和文案。新增字段时，先对照原按钮与关键输入的位置、相对关系和键盘顺序，在原操作组内或下一行补字段，避免把提交按钮推离原组。接口变化后重新核对旧动作、状态、拒绝反馈和刷新结果。已存状态从服务端读回，不能用本轮新规则重新推算旧记录。
优先返回一份局部替换 JSON，例如 {"edits":[{"find":"原 HTML 中可唯一定位的短片段","replace":"替换文本"}]}。所有 find 都取自本轮 previousHtml，必须全页唯一、互不重叠，勿对同一片段连做多次替换。只改颜色、字号或间距时编辑原 style 块内的声明。需要插入内容时用含邻接标记的一小段作锚点。最多 16 处，不需回传未修改部分。需要大幅调整时也可返回完整 HTML，未触及部分照原稿保留。修正失败稿时仍对 previousHtml 定位。`;

function invalidEdit(reason, index) {
  const code = 'UI_EDIT_INVALID';
  return Object.assign(new TypeError(code), { diagnostic: { code, reason, index } });
}

// Offsets always refer to the verified base, never to text produced by a preceding edit.
export function applyViewEdits(previousHtml, raw) {
  let value;
  try { value = parseUnique(raw); }
  catch { throw invalidEdit('返回有效的局部替换 JSON 或完整 HTML。'); }
  if (!value || Object.keys(value).length !== 1 || !Array.isArray(value.edits) ||
      !value.edits.length || value.edits.length > 16) {
    throw invalidEdit('edits 必须包含 1 至 16 处局部替换。');
  }
  const spans = value.edits.map((edit, index) => {
    const { find, replace } = edit ?? {};
    if (typeof find !== 'string' || !find.length || typeof replace !== 'string' || find === replace) {
      throw invalidEdit('每项需要实际改变文本的 find 和 replace。', index);
    }
    const start = previousHtml.indexOf(find);
    if (start < 0 || previousHtml.indexOf(find, start + 1) >= 0) {
      throw invalidEdit('find 必须逐字来自 previousHtml 且全页唯一。', index);
    }
    return { start, end: start + find.length, replace, index };
  }).sort((a, b) => a.start - b.start);
  let cursor = 0, html = '';
  for (const { start, end, replace, index } of spans) {
    if (start < cursor) throw invalidEdit('替换位置重叠。请合并这些替换。', index);
    html += previousHtml.slice(cursor, start) + replace;
    cursor = end;
  }
  return html + previousHtml.slice(cursor);
}
