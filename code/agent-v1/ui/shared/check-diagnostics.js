// Exact system-message templates only; source receipts remain immutable.
const messages = [
  [/^页面已加载（visible text (\d+) 字符）。$/u, 'Page loaded (visible text $1 characters).'],
  [/^页面未正常加载或没有可见文本。$/u, 'The page did not load correctly or has no visible text.'],
  [/^没有 console error \/ 未捕获异常。$/u, 'No console errors or uncaught exceptions.'],
  [/^检测到 (\d+) 条 console error \/ 未捕获异常。$/u, '$1 console errors or uncaught exceptions detected.'],
  [/^1440\/900\/640 三个断点均无横向溢出。$/u, 'No horizontal overflow at 1440/900/640px.'],
  [/^([\d/px]+) 断点出现横向溢出。$/u, 'Horizontal overflow at $1.'],
  [/^横向溢出探测不完整（部分断点未测得）。$/u, 'Horizontal overflow probing is incomplete; some breakpoints were not measured.'],
  [/^已产出 (\d+) 张断点截图。$/u, '$1 breakpoint screenshots saved.'],
  [/^断点截图未全部产出。$/u, 'Some breakpoint screenshots were not produced.'],
  [/^没有加载外部 http\(s\) 资源（离线约束满足）。$/u, 'No external HTTP(S) resources loaded; the offline constraint is satisfied.'],
  [/^检测到 (\d+) 个外部资源引用（离线约束要求 0 个）。$/u, '$1 external resource references detected; the offline constraint requires 0.'],
  [/^无法读取页面网络资源（资源探测失败）。$/u, 'Page network resources could not be read; resource probing failed.'],
  [/^辅助\/说明文字均不小于 12px。$/u, 'All helper text is at least 12px.'],
  [/^有 (\d+) 处 10-12px 的辅助文字（warn，不阻断；建议 >=12px）。$/u, '$1 helper text instances use 10-12px (warning, non-blocking; >=12px recommended).'],
  [/^没有小于 10px 的可见文字。$/u, 'No visible text is smaller than 10px.'],
  [/^有 (\d+) 处小于 10px 的可见文字（warn，不阻断）。$/u, '$1 visible text instances are smaller than 10px (warning, non-blocking).'],
  [/^所有 (\d+) 个可交互元素都有可访问名称。$/u, 'All $1 interactive elements have accessible names.'],
  [/^(\d+) 个可交互元素缺少可访问名称。$/u, '$1 interactive elements lack accessible names.'],
  [/^所有 (\d+) 张图片都有非空 alt 或 role=presentation。$/u, 'All $1 images have nonempty alt text or role=presentation.'],
  [/^(\d+) 张图片缺少非空 alt。$/u, '$1 images lack nonempty alt text.'],
  [/^标题结构正常（(\d+) 个标题，h1 数量 (\d+)）。$/u, 'Heading structure is valid ($1 headings, $2 h1).'],
  [/^标题结构有 (\d+) 个问题（warn，不阻断）。$/u, 'Heading structure has $1 issues (warning, non-blocking).'],
  [/^采样 (\d+) 个文本节点（(\d+) 个可计算），对比度达到 WCAG AA。$/u, '$1 text nodes sampled ($2 computable); contrast meets WCAG AA.'],
  [/^(\d+)\/(\d+) 处正文文本低于 WCAG AA 对比度阈值（warn，不阻断）。$/u, '$1/$2 body text samples fall below WCAG AA contrast (warning, non-blocking).'],
  [/^对比度检查未完成（1440px 断点未取得数据）。$/u, 'Contrast checking is incomplete; no data was collected at 1440px.'],
  [/^640px 断点下 (\d+) 个可交互元素均不小于 (\d+×\d+)px。$/u, 'All $1 interactive elements are at least $2px at 640px.'],
  [/^(\d+) 个可交互元素在 640px 断点下小于 (\d+×\d+)px（warn，不阻断）。$/u, '$1 interactive elements are smaller than $2px at 640px (warning, non-blocking).'],
  [/^640px 断点下未取得可交互元素尺寸（检查未完成）。$/u, 'Interactive element dimensions were not collected at 640px; checking is incomplete.'],
  [/^焦点可见性正常（采样 (\d+)\/(\d+)，聚焦后样式变化 (\d+) 个）。$/u, 'Focus visibility is valid ($1/$2 sampled; $3 changed styles after focus).'],
  [/^样式表禁用了 outline 且没有 :focus\/:focus-visible 替代（warn，不阻断）。$/u, 'Styles disable outlines without a :focus/:focus-visible replacement (warning, non-blocking).'],
  [/^焦点可见性检查未完成。$/u, 'Focus visibility checking is incomplete.'],
  [/^没有重复 id（共 (\d+) 个 id）。$/u, 'No duplicate IDs ($1 IDs total).'],
  [/^发现 (\d+) 个重复 id。$/u, '$1 duplicate IDs found.'],
  [/^没有占位\/空链接（共 (\d+) 个链接）。$/u, 'No placeholder or empty links ($1 links total).'],
  [/^(\d+) 个链接使用 href="#" 或 javascript:（warn，不阻断）。$/u, '$1 links use href="#" or javascript: (warning, non-blocking).'],
  [/^占位链接检查未完成。$/u, 'Placeholder link checking is incomplete.'],
  [/^未声明变更范围合同（首版\/普通迭代）。$/u, 'No change-scope contract declared (initial version or ordinary iteration).'],
  [/^存在历史版本\/锁定操作，但缺少 CHANGE.md 变更记录。$/u, 'Historical versions or locking operations exist, but CHANGE.md is missing.'],
  [/^首版交付，无需 CHANGE.md。$/u, 'Initial delivery; CHANGE.md is not required.'],
  [/^未声明功能模块（跳过锁定校验）。$/u, 'No functional modules declared; lock verification was skipped.'],
  [/^未使用参考资产管线（无 assets\/manifest.json）。$/u, 'Reference asset pipeline not used; assets/manifest.json is absent.'],
  [/^计划与当前已验证开发包绑定（specHash=([^，]+)，inputHash=([^）]+)）。$/u, 'The plan is bound to the current verified development package (specHash=$1, inputHash=$2).'],
  [/^rdl 项目模式已启用（developmentInputHash=([^）]+)）。$/u, 'RDL project mode is enabled (developmentInputHash=$1).'],
  [/^开发输入自检通过（packageId=([^，]+)，specHash=([^）]+)）。$/u, 'Development input self-check passed (packageId=$1, specHash=$2).'],
  [/^已确认需求发布仍对应当前工作版（([^）]+)）。$/u, 'The confirmed requirements release still matches the current working version ($1).'],
  [/^服务端固定发布已独立重验；内嵌 V4 保持 draft，实现和外部验收尚待验证。$/u, 'The server-pinned release was independently reverified; embedded V4 remains draft, and implementation and external acceptance remain unverified.'],
  [/^生成物合同已读取（([^，]+)，sha256=([^）]+)）。$/u, 'Generated contract read ($1, sha256=$2).'],
  [/^生成物文件证据通过（(\d+) 个文件，SHA-256 全部一致）。$/u, 'Generated file evidence passed ($1 files; all SHA-256 hashes match).'],
  [/^绑定 (\S+) 指向真实入口 (\S+)（bindingHash=([^）]+)）。$/u, 'Binding $1 points to actual entry $2 (bindingHash=$3).'],
  [/^独立场景 (\S+) 通过（(\d+) 步真实执行生成物入口，完整状态\/通知\/查询行逐字段一致）。$/u, 'Independent scenario $1 passed ($2 actual generated-entry steps; complete state, notifications and query rows match field by field).'],
  [/^独立场景 (\S+) 执行失败：(\d+) 处与包内声明预期不一致。$/u, 'Independent scenario $1 failed: $2 mismatches with declared package expectations.'],
  [/^全部 (\d+) 个声明 checkId 都被真实执行覆盖。$/u, 'Actual execution covered all $1 declared checkIds.'],
  [/^数据绑定 (\S+) 的全部 (\d+) 个字段都已在场景后态中逐字段比较。$/u, 'All $2 fields of data binding $1 were compared field by field in scenario post-state.'],
];

export function displayCheckDiagnostic(value, locale = 'en') {
  const original = String(value ?? '');
  if (locale === 'zh-CN' || !/[\u3400-\u9fff]/u.test(original)) return original;
  for (const [pattern, replacement] of messages) {
    if (pattern.test(original)) {
      const translated = original.replace(pattern, replacement);
      if (!/[\u3400-\u9fff]/u.test(translated)) return translated;
    }
  }
  const translated = original
    .replaceAll('浏览器硬检查失败：', 'Browser checks failed: ')
    .replaceAll('等待 Chrome CDP 启动超时', 'Timed out waiting for Chrome CDP startup')
    .replaceAll('（', ' (').replaceAll('）', ')').replaceAll('，', ', ');
  return /[\u3400-\u9fff]/u.test(translated)
    ? 'See the run record for the original diagnostic.'
    : translated;
}
