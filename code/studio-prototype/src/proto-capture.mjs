// Same-origin DOM snapshot -> SVG/foreignObject -> PNG thumbnail helper.
// Avoids external URLs inside SVG so canvas export is never tainted.

const UNSAFE_TAGS = /<(script|iframe|object|embed|noscript|link)\b[^>]*>[\s\S]*?<\/\1\s*>|<(script|iframe|object|embed|noscript|link)\b[^>]*\/?>/giu
const INLINE_HANDLER = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu
const EXTERNAL_URL_CSS = /url\(\s*(['"]?)(?:https?:)?\/\/[^)'"]*\1\s*\)/giu
const CSS_IMPORT = /@import\b[^;]*;/giu
const EXTERNAL_ATTR = /\b(src|href|xlink:href)\s*=\s*(["'])\s*(?:https?:)?\/\/[^"']*\2/giu

const TAG_LABELS = {
  button: ['按钮', 'Button'],
  a: ['链接', 'Link'],
  input: ['输入框', 'Input'],
  textarea: ['多行输入框', 'Textarea'],
  select: ['下拉选择', 'Select'],
  label: ['标签', 'Label'],
  h1: ['主标题', 'Heading'],
  h2: ['标题', 'Heading'],
  h3: ['小标题', 'Subheading'],
  h4: ['小标题', 'Subheading'],
  h5: ['小标题', 'Subheading'],
  h6: ['小标题', 'Subheading'],
  table: ['表格', 'Table'],
  tr: ['表格行', 'Row'],
  td: ['单元格', 'Cell'],
  th: ['表头', 'Header cell'],
  form: ['表单', 'Form'],
  nav: ['导航', 'Nav'],
  header: ['页眉', 'Header'],
  footer: ['页脚', 'Footer'],
  section: ['区块', 'Section'],
  article: ['卡片', 'Card'],
  aside: ['侧栏', 'Aside'],
  ul: ['列表', 'List'],
  ol: ['列表', 'List'],
  li: ['列表项', 'Item'],
  img: ['图片', 'Image'],
  svg: ['图标', 'Icon'],
  span: ['徽章/文本', 'Badge/Text'],
  p: ['段落', 'Paragraph'],
  div: ['容器', 'Container'],
}

const ROLE_LABELS = {
  button: ['按钮', 'Button'],
  tab: ['标签页', 'Tab'],
  status: ['状态', 'Status'],
  alert: ['提示', 'Alert'],
  dialog: ['弹窗', 'Dialog'],
  searchbox: ['搜索框', 'Search'],
  textbox: ['输入框', 'Input'],
  checkbox: ['复选框', 'Checkbox'],
  radio: ['单选框', 'Radio'],
  switch: ['开关', 'Switch'],
  link: ['链接', 'Link'],
  navigation: ['导航', 'Nav'],
}

export function sanitizeCapturedCss(css) {
  if (typeof css !== 'string') return ''
  return css
    .replace(CSS_IMPORT, '')
    .replace(EXTERNAL_URL_CSS, 'none')
    .replace(/\]\]>/g, ']]\\3e ')
    .replace(/<\/style/giu, '<\\/style')
}

export function sanitizeCapturedHtml(html) {
  if (typeof html !== 'string') return ''
  return html
    .replace(UNSAFE_TAGS, '')
    .replace(INLINE_HANDLER, '')
    .replace(EXTERNAL_ATTR, '$1=$2$2')
    .replace(EXTERNAL_URL_CSS, 'none')
}

function escapeXmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function clampCrop(rect, viewW, viewH, pad = 10) {
  if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 2 || rect.height < 2) {
    return { x: 0, y: 0, width: viewW, height: viewH, cropped: false }
  }
  const x = Math.max(0, Math.floor(rect.x - pad))
  const y = Math.max(0, Math.floor(rect.y - pad))
  const right = Math.min(viewW, Math.ceil(rect.x + rect.width + pad))
  const bottom = Math.min(viewH, Math.ceil(rect.y + rect.height + pad))
  const width = Math.max(16, right - x)
  const height = Math.max(16, bottom - y)
  return { x, y, width, height, cropped: true }
}

export function buildCaptureSvg(payload = {}) {
  const viewW = Math.max(1, Math.min(4096, Math.round(Number(payload.width) || 800)))
  const viewH = Math.max(1, Math.min(4096, Math.round(Number(payload.height) || 600)))
  const scrollX = Math.round(Number(payload.scrollX) || 0)
  const scrollY = Math.round(Number(payload.scrollY) || 0)
  const bg = typeof payload.background === 'string' && payload.background && payload.background !== 'rgba(0, 0, 0, 0)' && payload.background !== 'transparent'
    ? payload.background
    : '#ffffff'
  const safeCss = sanitizeCapturedCss(payload.css || '')
  const safeHtml = sanitizeCapturedHtml(payload.html || '<body xmlns="http://www.w3.org/1999/xhtml"></body>')
  const crop = clampCrop(payload.rect, viewW, viewH)
  const offsetX = -(scrollX + crop.x)
  const offsetY = -(scrollY + crop.y)
  const baseStyle = [
    `width:${viewW}px`,
    `min-height:${viewH}px`,
    `margin:0`,
    `background:${escapeXmlAttr(bg)}`,
    `transform:translate(${offsetX}px, ${offsetY}px)`,
    `transform-origin:0 0`,
    `box-sizing:border-box`,
    `overflow:hidden`,
  ].join(';')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${crop.width}" height="${crop.height}" viewBox="0 0 ${crop.width} ${crop.height}">` +
    `<rect width="${crop.width}" height="${crop.height}" fill="${escapeXmlAttr(bg)}"/>` +
    `<foreignObject x="0" y="0" width="${crop.width}" height="${crop.height}">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${crop.width}px;height:${crop.height}px;overflow:hidden;position:relative;background:${escapeXmlAttr(bg)};">` +
    `<style type="text/css">*,*::before,*::after{box-sizing:border-box;}html,body{margin:0;padding:0;}${safeCss}</style>` +
    `<div style="${baseStyle}">${safeHtml}</div>` +
    `</div>` +
    `</foreignObject>` +
    `</svg>`
  return { svg, width: crop.width, height: crop.height, cropped: crop.cropped }
}

export function svgToDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export async function renderCaptureToDataUrl(payload, options = {}) {
  const { svg, width, height, cropped } = buildCaptureSvg(payload)
  const fallbackUrl = svgToDataUrl(svg)
  const doc = options.document ?? (typeof document !== 'undefined' ? document : null)
  const ImageCtor = options.Image ?? (typeof Image !== 'undefined' ? Image : null)
  if (!doc || !ImageCtor) {
    return { dataUrl: fallbackUrl, width, height, format: 'svg', cropped }
  }
  const maxDim = options.maxWidth ?? 1400
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const rawScale = options.scale ?? dpr
  const scale = width * rawScale > maxDim ? Math.max(0.5, maxDim / width) : rawScale
  const targetW = Math.max(1, Math.round(width * scale))
  const targetH = Math.max(1, Math.round(height * scale))
  try {
    const img = new ImageCtor()
    img.crossOrigin = 'anonymous'
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('IMAGE_TIMEOUT')), 2500)
      img.onload = () => {
        clearTimeout(timer)
        resolve()
      }
      img.onerror = (err) => {
        clearTimeout(timer)
        reject(err || new Error('IMAGE_ERROR'))
      }
      img.src = fallbackUrl
    })
    const canvas = doc.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) return { dataUrl: fallbackUrl, width, height, format: 'svg', cropped }
    ctx.drawImage(img, 0, 0, targetW, targetH)
    const png = canvas.toDataURL('image/png')
    if (typeof png === 'string' && png.startsWith('data:image/png;base64,')) {
      return { dataUrl: png, width, height, format: 'png', cropped }
    }
  } catch {
    // Fall back safely to inline SVG data URL when canvas rasterization is unavailable or tainted.
  }
  return { dataUrl: fallbackUrl, width, height, format: 'svg', cropped }
}

function shortText(text, max = 28) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

export function formatUiElementLabel(el, zh = true) {
  if (!el || typeof el !== 'object') return ''
  if (el.dslTarget) {
    const dslLabel = shortText(el.dslLabel || el.label, 26)
    return dslLabel && dslLabel !== el.dslTarget ? `${el.dslTarget} · ${dslLabel}` : el.dslTarget
  }
  const tag = String(el.tag || '').toLowerCase()
  const role = String(el.role || '').toLowerCase()
  const entry = (role && ROLE_LABELS[role]) || TAG_LABELS[tag] || [tag || '元素', tag || 'Element']
  const kind = zh ? entry[0] : entry[1]
  const rawLabel = shortText(el.label || el.textSnippet || el.field, 24)
  if (!rawLabel) return kind
  return zh ? `${kind} · 「${rawLabel}」` : `${kind} · "${rawLabel}"`
}

export function formatUiElementContext(el, zh = true) {
  if (!el || typeof el !== 'object') return ''
  const parts = []
  const label = formatUiElementLabel(el, zh)
  if (label) parts.push(label)
  if (el.dslTarget) parts.push(`DSL: ${el.dslTarget}`)
  else if (el.cssPath) parts.push(`${zh ? '路径' : 'Path'}: ${el.cssPath}`)
  if (el.field) parts.push(`${zh ? '字段' : 'Field'}: ${el.field}`)
  const snippet = shortText(el.textSnippet, 80)
  if (snippet && snippet !== shortText(el.label, 24)) {
    parts.push(`${zh ? '文本' : 'Text'}: ${snippet}`)
  }
  if (!parts.length) return ''
  return zh ? `[选中元素: ${parts.join(' | ')}]` : `[Selected element: ${parts.join(' | ')}]`
}
