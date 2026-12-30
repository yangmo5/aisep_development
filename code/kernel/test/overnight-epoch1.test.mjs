import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { replyForTurn, localizeTargetLabels } from '../../studio-prototype/src/kernel-conversation-reply.mjs';

const runtimeSource = readFileSync(fileURLToPath(new URL('../render/native-runtime.js', import.meta.url)), 'utf8');
const cssSource = readFileSync(fileURLToPath(new URL('../render/native-app.css', import.meta.url)), 'utf8');

function createMiniDom(spec) {
  class MiniStyle {
    constructor() {
      this._props = new Map();
    }
    setProperty(k, v) { this._props.set(k, String(v)); }
    getPropertyValue(k) { return this._props.get(k) || ''; }
  }

  class MiniClassList {
    constructor(node) { this._node = node; }
    _set() { return new Set(String(this._node.className || '').split(/\s+/u).filter(Boolean)); }
    contains(c) { return this._set().has(c); }
    add(...cs) {
      const s = this._set();
      cs.forEach((c) => s.add(c));
      this._node.className = [...s].join(' ');
    }
  }

  class MiniNode {
    constructor(tag, { isSvg = false, text = null } = {}) {
      this.tagName = tag ? tag.toUpperCase() : '#TEXT';
      this.isSvg = isSvg;
      this._text = text;
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = new MiniStyle();
      this.className = '';
      this.classList = new MiniClassList(this);
      this.listeners = new Map();
    }
    get textContent() {
      if (this._text !== null) return this._text;
      return this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this._text = String(v);
      this.children = [];
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'class') this.className = String(v);
    }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    appendChild(child) {
      if (!child) return child;
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    replaceChildren(...nodes) {
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchClick(target = this) {
      for (const fn of this.listeners.get('click') || []) {
        fn({ target, currentTarget: this, preventDefault() {} });
      }
    }
    closest(selector) {
      const tokens = selector.split(',').map((s) => s.trim());
      let cur = this;
      while (cur) {
        if (tokens.some((tok) => matchSimple(cur, tok))) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c._text === null && matchSimple(c, selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }

  class MiniSVGElement extends MiniNode {
    constructor(tag) { super(tag, { isSvg: true }); }
  }

  function matchSimple(node, sel) {
    if (!node || node._text !== null) return false;
    const s = sel.trim();
    if (s.startsWith('.')) return node.classList.contains(s.slice(1));
    if (s.startsWith('[') && s.endsWith(']')) {
      const inner = s.slice(1, -1);
      const eqIdx = inner.indexOf('=');
      if (eqIdx === -1) return node.attributes.has(inner);
      const key = inner.slice(0, eqIdx).trim();
      const val = inner.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/gu, '');
      if (key.startsWith('data-')) {
        const camel = key.slice(5).replace(/-([a-z])/gu, (_, ch) => ch.toUpperCase());
        if (node.dataset[camel] === val) return true;
      }
      return node.getAttribute(key) === val;
    }
    return node.tagName.toLowerCase() === s.toLowerCase();
  }

  const specNode = new MiniNode('script');
  specNode.textContent = JSON.stringify(spec);
  const mount = new MiniNode('div');

  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    getElementById(id) {
      if (id === 'aisep-native-spec') return specNode;
      if (id === 'aisep-root') return mount;
      return null;
    },
    createElement(tag) { return new MiniNode(tag); },
    createElementNS(_ns, tag) { return new MiniSVGElement(tag); },
    createTextNode(text) { return new MiniNode(null, { text: String(text) }); },
  });

  return { document, mount, SVGElement: MiniSVGElement };
}

async function runNativeRuntime({ spec, caps, queryRows = {} }) {
  const { document, mount, SVGElement } = createMiniDom(spec);
  const aisep = {
    async caps() { return caps; },
    async query(id) { return { status: 'ok', rows: queryRows[id] || [] }; },
    async command() { return { status: 'ok', id: 99 }; },
  };
  const sandbox = {
    document,
    window: Object.assign(new EventTarget(), { aisep }),
    SVGElement,
    setTimeout,
    clearTimeout,
    console,
  };
  vm.runInNewContext(runtimeSource, sandbox);
  await new Promise((r) => setTimeout(r, 15));
  return { mount, document };
}

test('D1: view header CSS inherits color and styleOverrides penetrate header/title/bg/size/weight/radius', async () => {
  // Verify CSS contract: .dsl-view-header has default ink color and h1 inherits it
  assert.match(cssSource, /\.dsl-view-header\s*\{[^}]*color:\s*var\(--ink,\s*#0f172a\)/u);
  assert.match(cssSource, /\.dsl-view-header h1\s*\{[^}]*color:\s*inherit/u);
  assert.match(cssSource, /\.dsl-card-head h3\s*\{[^}]*color:\s*inherit/u);

  const baseSpec = {
    lang: 'zh-CN',
    contract: {
      entities: [{ id: 'item', fields: [{ id: 'code', type: 'text' }] }],
      queries: [{ id: 'list_items', entity: 'item', roles: ['viewer'], fields: ['_id', 'code'] }],
      commands: [],
    },
    presentation: {
      version: 'p/1',
      navigation: 'single',
      brandTitle: '主台账',
      views: [
        {
          id: 'items',
          title: '主台账',
          root: {
            id: 'root_stack',
            type: 'stack',
            dir: 'v',
            children: [
              { id: 'tbl_items', type: 'table', query: 'list_items', columns: [{ field: 'code', label: '编码' }] },
            ],
          },
        },
      ],
      overrides: [
        {
          id: 'ovr_header',
          target: 'view.items::header',
          style: { color: '#0f766e', bg: '#f0fdfa', fontSize: 'xl', fontWeight: 'bold', radius: 'soft' },
        },
      ],
    },
  };

  const { mount } = await runNativeRuntime({
    spec: baseSpec,
    caps: { queries: [{ id: 'list_items' }], commands: [] },
    queryRows: { list_items: [{ _id: 1, code: 'SKU-001' }] },
  });

  const header = mount.querySelector('.dsl-view-header');
  assert.ok(header, 'view header should render');
  assert.equal(header.style.color, '#0f766e');
  assert.equal(header.style.getPropertyValue('--accent'), '#0f766e');
  assert.equal(header.style.backgroundColor, '#f0fdfa');
  assert.equal(header.style.borderRadius, '14px');
  assert.equal(header.dataset.dslLabel, '页头 · 主台账');

  const h1 = header.querySelector('h1');
  assert.ok(h1, 'h1 should render inside view header');
  assert.equal(h1.style.fontSize, '21px');
  assert.equal(h1.style.fontWeight, '750');

  // Also test ::title override syncing view header accent color
  const titleOverrideSpec = structuredClone(baseSpec);
  titleOverrideSpec.presentation.overrides = [
    { id: 'ovr_title', target: 'view.items::title', style: { color: '#0f766e' } },
  ];
  const { mount: mount2 } = await runNativeRuntime({
    spec: titleOverrideSpec,
    caps: { queries: [{ id: 'list_items' }], commands: [] },
    queryRows: { list_items: [{ _id: 1, code: 'SKU-001' }] },
  });
  const header2 = mount2.querySelector('.dsl-view-header');
  const h1_2 = header2.querySelector('h1');
  assert.equal(h1_2.style.color, '#0f766e');
  assert.equal(header2.style.getPropertyValue('--accent'), '#0f766e');
});

test('D2: modal and drawer triggers recursively prune when none of their nested commands are in caps.commands', async () => {
  const spec = {
    lang: 'zh-CN',
    contract: {
      entities: [{ id: 'item', fields: [{ id: 'code', type: 'text' }] }],
      queries: [{ id: 'list_items', entity: 'item', roles: ['viewer', 'editor'], fields: ['_id', 'code'] }],
      commands: [
        { id: 'create_item', roles: ['editor'], input: [{ id: 'code', type: 'text', required: true }], effects: [{ op: 'insert', entity: 'item' }] },
        { id: 'archive_item', roles: ['admin'], input: [], effects: [] },
      ],
    },
    presentation: {
      version: 'p/1',
      navigation: 'single',
      views: [
        {
          id: 'items',
          title: '台账',
          root: {
            id: 'r',
            type: 'stack',
            dir: 'v',
            children: [
              {
                id: 'toolbar',
                type: 'stack',
                dir: 'h',
                children: [
                  {
                    id: 'modal_create',
                    type: 'modal',
                    title: '新建记录',
                    triggerLabel: '新建记录',
                    content: {
                      id: 'nested_stack',
                      type: 'stack',
                      dir: 'v',
                      children: [
                        { id: 'form_create', type: 'form', command: 'create_item', submitLabel: '提交' },
                      ],
                    },
                  },
                  {
                    id: 'drawer_archive',
                    type: 'drawer',
                    title: '归档操作',
                    triggerLabel: '归档操作',
                    content: {
                      id: 'nested_card',
                      type: 'card',
                      children: [
                        { id: 'btn_archive', type: 'button', command: 'archive_item', label: '确认归档' },
                      ],
                    },
                  },
                  {
                    id: 'modal_readonly',
                    type: 'modal',
                    title: '规则说明',
                    triggerLabel: '规则说明',
                    content: {
                      id: 'help_text',
                      type: 'text',
                      text: '只读提示弹窗',
                    },
                  },
                ],
              },
              { id: 'tbl_items', type: 'table', query: 'list_items', columns: [{ field: 'code', label: '编码' }] },
            ],
          },
        },
      ],
    },
  };

  // Viewer role: zero command permissions -> nested-command modals/drawers must NOT render (including empty-state CTA)
  const viewerRun = await runNativeRuntime({
    spec,
    caps: { queries: [{ id: 'list_items' }], commands: [] },
    queryRows: { list_items: [] },
  });
  const viewerButtons = viewerRun.mount.querySelectorAll('button').map((b) => b.textContent);
  assert.ok(!viewerButtons.some((txt) => txt.includes('新建记录')), `viewer should not see create trigger: ${viewerButtons}`);
  assert.ok(!viewerButtons.some((txt) => txt.includes('归档操作')), `viewer should not see archive trigger: ${viewerButtons}`);
  assert.ok(viewerButtons.includes('规则说明'), 'read-only modal without commands should still render');

  // Editor role: has create_item -> sees create trigger, still does NOT see archive_item trigger
  const editorRun = await runNativeRuntime({
    spec,
    caps: { queries: [{ id: 'list_items' }], commands: [{ id: 'create_item', availability: 'available' }] },
    queryRows: { list_items: [{ _id: 1, code: 'SKU-001' }] },
  });
  const editorButtons = editorRun.mount.querySelectorAll('button').map((b) => b.textContent);
  assert.ok(editorButtons.includes('新建记录'), 'editor should see create trigger');
  assert.ok(!editorButtons.includes('归档操作'), 'editor should not see archive trigger');
});

test('D6: 2-hop foreign key summary resolves parent codes cleanly in table & detail drawer with cycle guard', async () => {
  const spec = {
    lang: 'zh-CN',
    contract: {
      entities: [
        { id: 'vendor', fields: [{ id: 'code', type: 'text' }, { id: 'name', type: 'text' }] },
        { id: 'part', fields: [{ id: 'code', type: 'text' }, { id: 'name', type: 'text' }] },
        { id: 'order_doc', fields: [{ id: 'vendor_id', type: 'ref(vendor)' }, { id: 'part_id', type: 'ref(part)' }, { id: 'qty', type: 'integer' }] },
        { id: 'inspection', fields: [{ id: 'order_doc_id', type: 'ref(order_doc)' }, { id: 'result', type: 'enum', values: ['passed', 'failed'] }] },
        { id: 'cyc_a', fields: [{ id: 'b_id', type: 'ref(cyc_b)' }, { id: 'code', type: 'text' }] },
        { id: 'cyc_b', fields: [{ id: 'a_id', type: 'ref(cyc_a)' }, { id: 'code', type: 'text' }] },
      ],
      queries: [
        { id: 'q_vendors', entity: 'vendor', roles: ['qa'], fields: ['_id', 'code', 'name'] },
        { id: 'q_parts', entity: 'part', roles: ['qa'], fields: ['_id', 'code', 'name'] },
        { id: 'q_orders', entity: 'order_doc', roles: ['qa'], fields: ['_id', 'vendor_id', 'part_id', 'qty'] },
        { id: 'q_inspections', entity: 'inspection', roles: ['qa'], fields: ['_id', 'order_doc_id', 'result'] },
        { id: 'q_cyc_a', entity: 'cyc_a', roles: ['qa'], fields: ['_id', 'b_id', 'code'] },
        { id: 'q_cyc_b', entity: 'cyc_b', roles: ['qa'], fields: ['_id', 'a_id', 'code'] },
      ],
      commands: [],
    },
    labels: {
      values: { 'inspection.result.passed': '合格' },
    },
    presentation: {
      version: 'p/1',
      navigation: 'single',
      views: [
        {
          id: 'inspections',
          title: '检验台账',
          root: {
            id: 'insp_root',
            type: 'stack',
            dir: 'v',
            children: [
              {
                id: 'tbl_insp',
                type: 'table',
                query: 'q_inspections',
                columns: [
                  { field: 'order_doc_id', label: '关联单据' },
                  { field: 'result', label: '结果', kind: 'badge' },
                ],
              },
              {
                id: 'tbl_cyc',
                type: 'table',
                query: 'q_cyc_a',
                columns: [{ field: 'b_id', label: '循环关联' }],
              },
            ],
          },
        },
      ],
    },
  };

  const { mount } = await runNativeRuntime({
    spec,
    caps: {
      queries: [
        { id: 'q_vendors' },
        { id: 'q_parts' },
        { id: 'q_orders' },
        { id: 'q_inspections' },
        { id: 'q_cyc_a' },
        { id: 'q_cyc_b' },
      ],
      commands: [],
    },
    queryRows: {
      q_vendors: [{ _id: 1, code: 'SUP-SZ-001', name: '华南供应' }],
      q_parts: [{ _id: 1, code: 'MAT-MCU-32', name: '核心芯片' }],
      q_orders: [{ _id: 1, vendor_id: 1, part_id: 1, qty: 30 }],
      q_inspections: [{ _id: 1, order_doc_id: 1, result: 'passed' }],
      q_cyc_a: [{ _id: 1, b_id: 1, code: 'CYC-A1' }],
      q_cyc_b: [{ _id: 1, a_id: 1, code: 'CYC-B1' }],
    },
  });

  const fkCell = mount.querySelector('[data-aisep-field="order_doc_id"]');
  assert.ok(fkCell, '2-hop FK cell should render');
  assert.equal(fkCell.textContent, '#1 · SUP-SZ-001 · MAT-MCU-32 · 30');

  // Open detail drawer by clicking the row
  const row = mount.querySelector('.dsl-row-clickable');
  assert.ok(row, 'clickable row should render');
  row.dispatchClick(fkCell);
  const detailVals = mount.querySelectorAll('.dsl-detail-val').map((n) => n.textContent);
  assert.ok(detailVals.includes('#1 · SUP-SZ-001 · MAT-MCU-32 · 30'), `detail drawer should show 2-hop summary: ${detailVals}`);

  // Cycle guard: cyclic FK terminates and resolves readable codes safely
  const cycCell = mount.querySelector('[data-aisep-field="b_id"]');
  assert.ok(cycCell, 'cyclic FK cell should render without infinite recursion');
  assert.equal(cycCell.textContent, '#1 · CYC-A1 · CYC-B1');
});

test('D7: short code chips and badge columns enforce white-space: nowrap in CSS and DOM classes', async () => {
  assert.match(cssSource, /\.dsl-code-chip\s*\{[^}]*white-space:\s*nowrap/u);
  assert.match(cssSource, /\.dsl-badge\s*\{[^}]*white-space:\s*nowrap/u);
  assert.match(cssSource, /\.dsl-table td\.dsl-cell-nowrap[\s\S]*?white-space:\s*nowrap/u);

  const spec = {
    lang: 'zh-CN',
    contract: {
      entities: [{ id: 'stock', fields: [{ id: 'code', type: 'text' }, { id: 'status', type: 'enum', values: ['active'] }] }],
      queries: [{ id: 'q_stock', entity: 'stock', roles: ['ops'], fields: ['_id', 'code', 'status'] }],
      commands: [],
    },
    presentation: {
      version: 'p/1',
      navigation: 'single',
      views: [
        {
          id: 'stock',
          title: '库存',
          root: {
            id: 't_stock',
            type: 'table',
            query: 'q_stock',
            columns: [
              { field: 'code', label: '编码' },
              { field: 'status', label: '状态', kind: 'badge' },
            ],
          },
        },
      ],
    },
  };

  const { mount } = await runNativeRuntime({
    spec,
    caps: { queries: [{ id: 'q_stock' }], commands: [] },
    queryRows: { q_stock: [{ _id: 1, code: 'MAT-MCU-32', status: 'active' }] },
  });

  const codeTd = mount.querySelector('[data-dsl-target="t_stock::col.code"]');
  const statusTd = mount.querySelector('[data-dsl-target="t_stock::col.status"]');
  assert.ok(codeTd?.classList.contains('dsl-cell-nowrap'), 'short code column td should carry dsl-cell-nowrap');
  assert.ok(codeTd?.querySelector('.dsl-code-chip'), 'short code should render with dsl-code-chip');
  assert.ok(statusTd?.classList.contains('dsl-cell-nowrap'), 'status badge column td should carry dsl-cell-nowrap');
  assert.ok(statusTd?.querySelector('.dsl-badge'), 'status cell should render with dsl-badge');
});

test('D9b: conversation replies localize internal English target prefixes to Chinese', () => {
  const zh = (a) => a;
  const en = (_, b) => b;
  const turn = {
    requestId: 'req-style-1',
    status: 'note',
    result: {
      presentationOnly: true,
      message: '已直接更新「View Header · 物料台账」的外观样式，如有需要可随时回退。',
    },
  };
  const kernel = {
    current: { number: 2, request: 'req-style-1' },
    history: [],
  };

  const zhReply = replyForTurn(turn, kernel, zh, [turn], { hasVersionFootnote: true });
  assert.equal(zhReply, '已直接更新「页头 · 物料台账」的外观样式，如有需要可随时回退。\n\n界面调整已纳入工作版 V2。');
  assert.doesNotMatch(zhReply, /View Header/u);

  assert.equal(localizeTargetLabels('已更新「Column Header · 编码」与「Metric Value · 总量」', true), '已更新「表头 · 编码」与「指标数值 · 总量」');
  assert.equal(localizeTargetLabels('Updated "View Header · Materials"', false), 'Updated "View Header · Materials"');
});
