// Rank only rows that the current view already permits. A match describes a
// caption, never a database key, a uniqueness constraint or an instruction to act.
export function searchText(value) {
  return String(value ?? '').normalize('NFKC').trim().toLowerCase();
}
export function businessNumberField(field) {
  const label = field.label ?? field.name ?? '';
  return /(?:编号|号|编码|代码|条码|条形码|车牌|\b(?:number|code|id|no\.?|plate|barcode|sku|ref|reference))$/iu.test(label);
}
export function captionAllowed(field) {
  return !/密码|口令|密钥|证件号|身份证|手机|电话|银行卡|验证码|password|secret|credential|passcode|token|phone|email|e-mail|邮箱/iu.test(field.label ?? field.name ?? '');
}
export function recordMatch(values, token, fields = []) {
  let rank = 4, exact;
  if (token) for (const [i, value] of values.entries()) {
    const text = searchText(value);
    if (!text.includes(token)) continue;
    const score = text === token ? (fields[i] && businessNumberField(fields[i]) ? 0 : 1) : text.startsWith(token) ? 2 : 3;
    if (score < rank) {
      rank = score;
      if (score < 2) exact = fields[i];
      if (!rank) break;
    }
  }
  return {rank, exact};
}
