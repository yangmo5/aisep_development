import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCaptureSvg,
  formatUiElementContext,
  formatUiElementLabel,
  renderCaptureToDataUrl,
  sanitizeCapturedCss,
  sanitizeCapturedHtml,
  svgToDataUrl,
} from '../src/proto-capture.mjs'

test('sanitizeCapturedCss strips @import and external url() while neutralizing style breakouts', () => {
  const input = `@import url("https://cdn.example.com/a.css"); body { background: url(https://evil.example/bg.png); color: #111; } /* </style> ]]> */`
  const out = sanitizeCapturedCss(input)
  assert.doesNotMatch(out, /@import/i)
  assert.doesNotMatch(out, /https?:\/\//i)
  assert.doesNotMatch(out, /<\/style/i)
  assert.doesNotMatch(out, /\]\]>/)
  assert.match(out, /color:\s*#111/)
})

test('sanitizeCapturedHtml strips active tags, inline handlers and external src/href while keeping data URIs', () => {
  const input = `<body xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script><iframe src="/x"></iframe><img src="https://cdn.example/a.png" onclick="boom()" /><img src="data:image/png;base64,AAAA" alt="ok" /><p onload="bad()">Hello</p></body>`
  const out = sanitizeCapturedHtml(input)
  assert.doesNotMatch(out, /<script/i)
  assert.doesNotMatch(out, /<iframe/i)
  assert.doesNotMatch(out, /onclick=/i)
  assert.doesNotMatch(out, /onload=/i)
  assert.doesNotMatch(out, /https:\/\/cdn\.example/)
  assert.match(out, /data:image\/png;base64,AAAA/)
  assert.match(out, /Hello/)
})

test('buildCaptureSvg generates full-viewport and cropped foreignObject SVGs with safe backgrounds', () => {
  const full = buildCaptureSvg({
    html: '<body xmlns="http://www.w3.org/1999/xhtml"><button>Save</button></body>',
    css: 'button { color: blue; }',
    width: 960,
    height: 640,
    scrollX: 0,
    scrollY: 120,
    background: 'rgba(0, 0, 0, 0)',
  })
  assert.equal(full.width, 960)
  assert.equal(full.height, 640)
  assert.equal(full.cropped, false)
  assert.match(full.svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="960" height="640"/)
  assert.match(full.svg, /<foreignObject/)
  assert.match(full.svg, /fill="#ffffff"/)
  assert.match(full.svg, /translate\(0px, -120px\)/)

  const crop = buildCaptureSvg({
    html: '<body xmlns="http://www.w3.org/1999/xhtml"><button>Save</button></body>',
    css: '',
    width: 800,
    height: 600,
    rect: { x: 100, y: 50, width: 120, height: 36 },
    background: '#f8fafc',
  })
  assert.equal(crop.cropped, true)
  assert.equal(crop.width, 140)
  assert.equal(crop.height, 56)
  assert.match(crop.svg, /fill="#f8fafc"/)
  assert.match(crop.svg, /translate\(-90px, -40px\)/)
})

test('renderCaptureToDataUrl outputs PNG when canvas succeeds and falls back to SVG when unavailable or tainted', async () => {
  const payload = {
    html: '<body xmlns="http://www.w3.org/1999/xhtml"><p>Demo</p></body>',
    css: 'p { margin: 0; }',
    width: 320,
    height: 180,
  }
  const fallbackNoDom = await renderCaptureToDataUrl(payload, { document: null, Image: null })
  assert.equal(fallbackNoDom.format, 'svg')
  assert.ok(fallbackNoDom.dataUrl.startsWith('data:image/svg+xml;charset=utf-8,'))

  class FakeImage {
    set src(value) {
      this._src = value
      queueMicrotask(() => this.onload?.())
    }
  }
  const fakeDocOk = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toDataURL: (type) => (type === 'image/png' ? 'data:image/png;base64,iVBORw0KGgo=' : ''),
      }
    },
  }
  const pngRes = await renderCaptureToDataUrl(payload, { document: fakeDocOk, Image: FakeImage, scale: 1 })
  assert.equal(pngRes.format, 'png')
  assert.equal(pngRes.dataUrl, 'data:image/png;base64,iVBORw0KGgo=')

  const fakeDocTainted = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toDataURL() {
          throw new Error('SecurityError')
        },
      }
    },
  }
  const fallbackTainted = await renderCaptureToDataUrl(payload, { document: fakeDocTainted, Image: FakeImage, scale: 1 })
  assert.equal(fallbackTainted.format, 'svg')
  assert.equal(fallbackTainted.dataUrl, svgToDataUrl(buildCaptureSvg(payload).svg))
})

test('formatUiElementLabel and formatUiElementContext render clean Chinese and English descriptions', () => {
  const btn = {
    tag: 'button',
    role: '',
    label: '发布内容',
    textSnippet: '发布内容',
    cssPath: '#editorForm > button.primary',
    field: '',
  }
  assert.equal(formatUiElementLabel(btn, true), '按钮 · 「发布内容」')
  assert.equal(formatUiElementLabel(btn, false), 'Button · "发布内容"')
  assert.equal(formatUiElementContext(btn, true), '[选中元素: 按钮 · 「发布内容」 | 路径: #editorForm > button.primary]')

  const input = {
    tag: 'input',
    role: 'searchbox',
    label: 'Search items',
    textSnippet: 'alpha beta gamma',
    cssPath: 'input[name="q"]',
    field: 'q',
  }
  assert.equal(formatUiElementLabel(input, false), 'Search · "Search items"')
  assert.match(formatUiElementContext(input, false), /\[Selected element: Search · "Search items" \| Path: input\[name="q"\] \| Field: q \| Text: alpha beta gamma\]/)
})
