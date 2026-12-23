export const desktopViewport = { width: 1440, height: 900 };
const viewports = [
  { mode: 'standalone', ...desktopViewport },
  { mode: 'embedded', width: 480, height: 720 },
  { mode: 'embedded', width: 760, height: 720 },
];
const limits = { elements: 1500, controls: 120, issues: 12, scrollRegions: 12 };
const recommendations = {
  'page-horizontal-overflow': '让页面容器和列随可用宽度收缩或换行。宽表格和图形可放在局部横向滚动区。',
  'control-clipped': '让裁切容器或控件随可用空间调整大小，必要时换行或在容器内提供滚动。',
  'control-obscured': '调整覆盖元素的位置或层叠顺序，给控件留出可点击区域。',
  'control-small-target': '扩大控件实际可点击的区域。',
};

// Executed in the loaded document. Geometry and hit testing leave focus, scroll and data alone.
async function observeViewport({ limits, commands, layoutOnly }) {
  const tolerance = 4;
  const scrollable = /^(auto|scroll|overlay)$/;
  const clips = /^(hidden|clip)$/;
  const controlsSelector = 'button,input:not([type=hidden]),select,textarea,a[href],summary,' +
    '[contenteditable]:not([contenteditable=false]),' +
    ':is([role~=button],[role~=link],[role~=textbox],[role~=combobox],[role~=checkbox],[role~=radio],' +
    '[role~=switch],[role~=slider],[role~=spinbutton],[role~=tab],[role~=menuitem])';
  const rendered = element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });

  function location(element) {
    const path = [];
    for (let current = element; current; current = current.parentElement) {
      if (current.id) {
        const selector = '#' + CSS.escape(current.id);
        if (document.querySelectorAll(selector).length === 1) {
          path.unshift(selector);
          break;
        }
      }
      let index = 1;
      for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.localName === current.localName) index++;
      }
      path.unshift(`${CSS.escape(current.localName)}:nth-of-type(${index})`);
    }
    return path.join(' > ');
  }

  function restrict(rect, box, x = true, y = true) {
    return {
      left: x ? Math.max(rect.left, box.left) : rect.left,
      right: x ? Math.min(rect.right, box.right) : rect.right,
      top: y ? Math.max(rect.top, box.top) : rect.top,
      bottom: y ? Math.min(rect.bottom, box.bottom) : rect.bottom,
    };
  }
  const widthOf = box => Math.max(0, box.right - box.left);
  const heightOf = box => Math.max(0, box.bottom - box.top);
  const substantialLoss = (expected, observed) => expected - observed >= Math.max(6, expected / 4);
  const localAncestors = function* (element) {
    for (let parent = element.parentElement; parent && parent !== document.body && parent !== document.documentElement; parent = parent.parentElement) {
      yield parent;
    }
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  const elements = [];
  let element = walker.nextNode();
  while (element && elements.length < limits.elements) {
    elements.push(element);
    element = walker.nextNode();
  }
  let limited = Boolean(element);
  const modal = elements.findLast(element => element.matches(':modal,[role=dialog][aria-modal=true],[role=alertdialog][aria-modal=true]') && rendered(element));
  const renderedControls = elements.filter(element => element.matches(controlsSelector) && rendered(element) &&
    (!modal || modal.contains(element)) &&
    !element.closest('[inert],[aria-hidden=true i],[aria-disabled=true i]'));
  const candidates = renderedControls.filter(element => !element.matches(':disabled'));
  const controls = candidates.slice(0, limits.controls);
  limited ||= candidates.length > controls.length;

  // The browser resolves actual ancestor clipping, including positioned elements that escape it.
  const intersections = new Map();
  if (controls.length) await new Promise(resolve => {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) intersections.set(entry.target, entry);
      if (intersections.size === controls.length) {
        observer.disconnect();
        resolve();
      }
    });
    for (const control of controls) observer.observe(control);
  });

  // Compare the geometry of uniquely bound controls. Text, DOM selectors and
  // synthetic record keys stay out of the review.
  function actionLayout() {
    const state = window.__uiObservation();
    if (!state.reads || state.external || state.commands.length || state.mismatches || !state.records ||
        state.quiet < 100 || scrollX || scrollY) return;
    const bound = new Map(commands.map(op => [op.id, op]));
    const groups = new Map();
    const marker = '[data-aisep-command]';
    const record = '[data-aisep-entity],[data-aisep-id]';
    const button = 'button,[role~="button"],input:is([type=button],[type=submit],[type=image])';
    const input = 'input,select,textarea,[contenteditable=true]';
    for (const node of renderedControls) {
      const area = node.closest(marker);
      const op = bound.get(area?.dataset.aisepCommand);
      if (!op || node.type === 'reset') continue;
      const isButton = node.matches(button);
      const field = node.dataset.aisepInput;
      if (!isButton && (!op.inputs.includes(field) || !node.matches(input))) continue;
      const row = node.closest(record);
      const rowKey = row && `${row.dataset.aisepEntity}:${row.dataset.aisepId}`;
      if ((row && !state.recordKeys.includes(rowKey)) || (op.entity && row?.dataset.aisepEntity !== op.entity)) continue;
      const key = JSON.stringify([op.id, rowKey]);
      if (!groups.has(key)) groups.set(key, { command: op.id, buttons: [], fields: new Map() });
      const group = groups.get(key);
      if (isButton) group.buttons.push(node);
      else {
        if (!group.fields.has(field)) group.fields.set(field, []);
        group.fields.get(field).push(node);
      }
    }
    function box(node) {
      const entry = intersections.get(node);
      if (!entry || node.closest('[data-aisep-private]') || getComputedStyle(node).pointerEvents === 'none') return;
      const { boundingClientRect: bounds, intersectionRect: shown } = entry;
      const { left, right, top, bottom, width, height } = bounds;
      if (width < 12 || height < 12 || [...localAncestors(node)].some(el => el.scrollLeft || el.scrollTop)) return;
      const visible = shown.width >= width * 0.8 && shown.height >= height * 0.8 &&
        node.contains(document.elementFromPoint(shown.x + shown.width / 2, shown.y + shown.height / 2));
      const position = visible ? 'visible' : top >= innerHeight && !shown.height ? 'below' : undefined;
      if (position) return { left, right, top, bottom, height, position };
    }
    const actions = [];
    for (const [key, group] of groups) {
      if (group.buttons.length !== 1) continue;
      const [node] = group.buttons;
      const control = box(node);
      if (!control) continue;
      const fields = [];
      for (const [id, nodes] of group.fields) {
        if (nodes.length !== 1) continue;
        const [field] = nodes;
        if (field.closest(marker) !== node.closest(marker) || (field.form ?? null) !== (node.form ?? null) ||
            (field.name && field.name !== id) || field.readOnly) continue;
        const bounds = box(field);
        if (bounds) fields.push({ input: id, box: bounds });
      }
      actions.push({ key, command: group.command, button: control, fields });
    }
    return { actions, width: innerWidth, height: innerHeight, reads: state.reads, records: state.recordKeys,
      queries: [...new Set(state.queries)] };
  }
  let layout;
  if (commands.length && !limited) {
    try { layout = actionLayout(); }
    catch { /* Keep the single-page measurements if paired evidence is unavailable. */ }
  }
  if (layoutOnly) return { layout };

  const issues = [];
  function report(code, element, evidence) {
    if (issues.length === limits.issues) {
      limited = true;
      return;
    }
    issues.push({ code, severity: 'advice', location: location(element), evidence });
  }

  const root = document.scrollingElement ?? document.documentElement;
  const { clientWidth: documentWidth, scrollWidth } = root;
  const horizontalOverflowPx = Math.max(0, scrollWidth - documentWidth);
  if (horizontalOverflowPx > tolerance) {
    const rtl = getComputedStyle(root).direction === 'rtl';
    const source = elements.find(element => {
      const { left, right, width } = element.getBoundingClientRect();
      const edge = rtl ? documentWidth - left - scrollX : right + scrollX;
      return width > 0 && Math.abs(edge - scrollWidth) <= tolerance && rendered(element) &&
        ![...localAncestors(element)].some(parent => getComputedStyle(parent).overflowX !== 'visible');
    });
    report('page-horizontal-overflow', source ?? root, { overflowPx: horizontalOverflowPx });
  }

  const scrollRegions = [];
  for (const element of elements) {
    const { clientWidth, scrollWidth } = element;
    if (!clientWidth || scrollWidth - clientWidth <= tolerance ||
        !scrollable.test(getComputedStyle(element).overflowX) || !rendered(element)) continue;
    if (scrollRegions.length === limits.scrollRegions) {
      limited = true;
      break;
    }
    scrollRegions.push({ location: location(element), clientWidth, scrollWidth });
  }

  const screen = { left: 0, top: 0, right: documentWidth, bottom: root.clientHeight };
  const points = [[0.5, 0.5], [0.18, 0.18], [0.82, 0.18], [0.18, 0.82], [0.82, 0.82]];
  let pointerControlsChecked = 0;
  for (const control of controls) {
    const { boundingClientRect: bounds, intersectionRect: shown } = intersections.get(control);
    const labels = control.matches('input:is([type=checkbox],[type=radio],[type=file])') ? [...control.labels] : [];
    const proxy = labels.some(label => rendered(label) && label.getBoundingClientRect().width >= 12 && label.getBoundingClientRect().height >= 12);
    // A styled native toggle may be intentionally tiny. Its visible label supplies the target.
    if (proxy && Math.min(bounds.width, bounds.height) < 12) continue;

    let expected = restrict(bounds, screen);
    const hardClips = [];
    if (widthOf(expected) - shown.width >= 6 || heightOf(expected) - shown.height >= 6) {
      for (const parent of localAncestors(control)) {
        const { overflowX, overflowY } = getComputedStyle(parent);
        if (overflowX === 'visible' && overflowY === 'visible') continue;
        const rect = parent.getBoundingClientRect();
        const scaleX = rect.width / (parent.offsetWidth || rect.width || 1);
        const scaleY = rect.height / (parent.offsetHeight || rect.height || 1);
        const left = rect.left + parent.clientLeft * scaleX;
        const top = rect.top + parent.clientTop * scaleY;
        const box = { left, top, right: left + parent.clientWidth * scaleX, bottom: top + parent.clientHeight * scaleY };
        expected = restrict(expected, box, scrollable.test(overflowX), scrollable.test(overflowY));
        if (clips.test(overflowX) || clips.test(overflowY)) {
          hardClips.push({ parent, box, x: clips.test(overflowX), y: clips.test(overflowY) });
        }
      }
    }
    const visible = restrict(shown, expected);
    const clipping = hardClips.find(({ box, x, y }) => {
      const remaining = restrict(expected, box, x, y);
      return (x && substantialLoss(widthOf(expected), widthOf(remaining)) && substantialLoss(widthOf(expected), widthOf(visible))) ||
        (y && substantialLoss(heightOf(expected), heightOf(remaining)) && substantialLoss(heightOf(expected), heightOf(visible)));
    });
    if (clipping) {
      report('control-clipped', control, {
        clipLocation: location(clipping.parent), widthPx: Math.round(bounds.width), heightPx: Math.round(bounds.height),
        visibleWidthPx: Math.round(widthOf(visible)), visibleHeightPx: Math.round(heightOf(visible)),
      });
      continue;
    }
    if (shown.width < 1 || shown.height < 1 || getComputedStyle(control).pointerEvents === 'none') continue;

    pointerControlsChecked++;
    const hits = points.map(([x, y]) => {
      const stack = document.elementsFromPoint(shown.left + x * shown.width, shown.top + y * shown.height);
      const targetIndex = stack.findIndex(hit => control.contains(hit) || labels.some(label => label.contains(hit)));
      // A bounding-box overlap alone cannot establish that another element takes the click.
      if (targetIndex > 0 && !stack[0].contains(control)) return stack[0];
      return targetIndex === 0 ? control : null;
    });
    const blocker = hits[0];
    const blockedSamples = hits.filter(hit => hit && blocker?.contains(hit)).length;
    if (blocker && blocker !== control && blockedSamples >= 4 && !blocker.closest(':popover-open')) {
      report('control-obscured', control, { blockerLocation: location(blocker), blockedSamples, samplePoints: points.length });
    } else if (!proxy && hits.includes(control) && Math.min(bounds.width, bounds.height) < 12 &&
        !control.matches('a:not([role])')) {
      report('control-small-target', control, { widthPx: Math.round(bounds.width), heightPx: Math.round(bounds.height) });
    }
  }

  return { limited, issues, layout, observations: {
    documentWidth, scrollWidth, horizontalOverflowPx, controlsChecked: controls.length, pointerControlsChecked, scrollRegions,
  } };
}

export async function inspectDisplay(page, { commands = [], layoutOnly = false } = {}) {
  const limitations = [
    '使用隔离的 Chrome 页面和合成记录，嵌入尺寸模拟 Studio 中 iframe 的可用空间。',
    '观察初始化和调整尺寸后的界面，指针检查限于当前视口内的采样点。',
    '滚动后、交互后出现的界面和完整键盘流程需要另行走查。',
  ];
  const results = [];
  const samples = [];
  for (const viewport of viewports) {
    const { mode, width, height } = viewport;
    const size = `${width}×${height}`;
    try {
      let stable = true;
      if (mode === 'embedded') {
        await page.setViewportSize({ width, height });
        const started = await page.evaluate(() => performance.now());
        try {
          await page.waitForFunction(since => performance.now() - since >= 120 && window.__uiObservation().quiet >= 100,
            started, { timeout: 420, polling: 25 });
        } catch (error) {
          if (error.name !== 'TimeoutError') throw error;
          stable = false;
          limitations.push(`${size} 在等待上限内未稳定，以下是当时的布局快照。`);
        }
      }
      const { issues, observations, limited, layout } = await page.evaluate(observeViewport,
        { limits, commands: stable ? commands : [], layoutOnly });
      if (layout?.width === width && layout.height === height) samples.push({ ...layout, mode });
      else if (commands.length) samples.push({ ...viewport, reason: '缺少稳定的同尺寸快照' });
      if (layoutOnly) continue;
      if (limited) limitations.push(`${size} 达到检查数量上限，结果仅包含部分元素或问题。`);
      results.push({ ...viewport, observations, issues: issues.map(issue => ({ ...issue, recommendation: recommendations[issue.code] })) });
    } catch {
      if (commands.length) samples.push({ ...viewport, reason: '缺少稳定的同尺寸快照' });
      limitations.push(`${size} 未能完成布局测量。`);
      results.push({ ...viewport, observations: null, issues: [] });
    }
  }
  return { display: { viewports: results, limitations }, samples };
}
