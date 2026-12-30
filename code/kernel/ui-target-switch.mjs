import { isDeepStrictEqual } from 'node:util';
import { openKernel } from './runtime/runtime.mjs';
import { queryArgs } from './client/protocol.mjs';

function bindsParent(expr, field, input) {
  if (!Array.isArray(expr)) return false;
  const [op, ...args] = expr;
  if (op === 'and') return args.some(expr => bindsParent(expr, field, input));
  return op === 'eq' && args.some((arg, index) => isDeepStrictEqual(arg, ['row', field]) &&
    isDeepStrictEqual(args[1 - index], ['input', input]));
}

function scopes(contract, command) {
  const { entity, by } = command.target;
  return contract.entities.flatMap(child => child.fields.flatMap(field => {
    const parent = field.type.startsWith('ref(') && field.type.slice(4, -1);
    if (!parent || parent === child.id) return [];
    const childTarget = entity === child.id;
    if (!childTarget && (entity !== parent || !command.effects?.some(effect => effect.entity === child.id))) return [];
    const relatedInput = (input, expr) => input.type === field.type ||
      (input.type === 'integer' && bindsParent(expr, field.id, input.id));
    const queries = contract.queries.filter(q => q.entity === child.id && q.fields.includes('_id') && q.fields.includes(field.id) &&
      q.input?.some(input => relatedInput(input, q.where)));
    if (!queries.length) return [];
    // A different reference to this entity can be a destination or another
    // independent choice. Only a required row-to-input equality proves scope.
    const refs = command.input.filter(input => input.id !== by && relatedInput(input, command.guard) &&
      bindsParent(command.guard, field.id, input.id));
    if (childTarget && refs.length > 1) return [];
    return [{ parent, child: child.id, field: field.id, queries, relatedInput, childTarget, parentKey: refs[0]?.id }];
  }));
}

function scoped(read, scope, parent) {
  return read.id === undefined && scope.queries.includes(read.query) &&
    read.query.input.some(field => scope.relatedInput(field, read.query.where) && read.input[field.id] === parent) &&
    read.rows.every(row => row[scope.field] === parent);
}

function supportsInput(query, input) {
  return (query.input ?? []).every(field => !field.required || 'default' in field || Object.hasOwn(input, field.id));
}

function setup(contract, kernel, scope, sample, command) {
  const { actor } = sample;
  const parents = new Set(contract.queries.filter(q => q.entity === scope.parent && q.fields.includes('_id') && supportsInput(q, {}))
    .flatMap(q => kernel.query(q.id, actor).rows?.map(row => row._id) ?? []));
  if (parents.size < 2) return;
  const cap = kernel.caps(actor).commands.find(op => op.id === command.id);
  if (!cap?.ids?.length) return;
  const candidates = new Map();
  for (const id of parents) {
    const rows = scope.queries.flatMap(query => {
      const fields = query.input.filter(field => scope.relatedInput(field, query.where));
      if (fields.length !== 1) return [];
      const input = { [fields[0].id]: id };
      if (!supportsInput(query, input)) return [];
      return kernel.query(query.id, actor, input).rows ?? [];
    });
    const ids = scope.childTarget ? rows.filter(row => row[scope.field] === id).map(row => row._id) : [id];
    const allowed = [...new Set(ids)].filter(id => cap.ids.includes(id));
    if (allowed.length) candidates.set(id, allowed.map(target => ({ ...sample.input, [command.target.by]: target,
      ...(scope.childTarget && scope.parentKey && { [scope.parentKey]: id }) })));
  }
  if (candidates.size >= 2) return { cap, candidates };
}

function stepResult(kernel, step) {
  return step.command ? kernel.command(step.command, step.actor, step.input) :
    kernel.query(step.query, step.actor, step.input, { id: step.id });
}

function witness(contract, kernel, scope, sample, command, steps) {
  let changed = true;
  for (let i = 0; i <= steps.length; i++) {
    const match = changed && setup(contract, kernel, scope, sample, command);
    if (match) return { ...match, prefix: steps.slice(0, i) };
    const step = steps[i];
    if (!step || !isDeepStrictEqual(stepResult(kernel, step), step.expect)) return;
    changed = Boolean(step.command && step.expect.status === 'ok');
  }
}

function targetError(code, evidence, reason) {
  throw Object.assign(new TypeError(reason), { code, diagnostic: { code, ...evidence, reason } });
}

function recordSelector(entity, id) {
  return `[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`;
}

async function actionButton(page, command, id) {
  const marker = `[data-aisep-command="${command.id}"]`;
  const buttons = page.getByRole('button').and(page.locator(`${marker}, ${marker} *`));
  const candidates = await buttons.evaluateAll((nodes, { marker, command, id }) => nodes.flatMap((node, index) => {
    if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || node.closest('[inert]')) return [];
    const area = node.closest('[data-aisep-command]');
    if (!area?.matches(marker) || node.type === 'reset') return [];
    const row = area.closest(`[data-aisep-entity="${command.target.entity}"][data-aisep-id]`);
    const control = area.querySelector(`[data-aisep-input="${command.target.by}"]`);
    const binding = row?.dataset.aisepId ?? control?.value;
    return binding === undefined || binding === String(id) ? [{ index, keyed: binding !== undefined }] : [];
  }), { marker, command, id });
  const keyed = candidates.filter(candidate => candidate.keyed);
  const bindings = keyed.length ? keyed : candidates;
  return { count: bindings.length, button: bindings.length === 1 ? buttons.nth(bindings[0].index) : undefined };
}

async function parentPicker(page, entity, previous, next) {
  const row = page.getByRole('button').and(page.locator(recordSelector(entity, next)));
  if (await row.count() === 1 && await row.isVisible()) return () => row.click({ timeout: 1000 });
  const selects = page.locator('select');
  const indices = await selects.evaluateAll((nodes, { previous, next }) => nodes.flatMap((select, index) =>
    select.checkVisibility() && select.value === String(previous) && [...select.options].some(option =>
      option.value === String(next) && !option.disabled) ? [index] : []), { previous, next });
  if (indices.length === 1) return () => selects.nth(indices[0]).selectOption(String(next), { timeout: 1000 });
}

async function settle(page) {
  const handle = await page.waitForFunction(() => window.__aisepTargetQuiet(), undefined, { timeout: 1200 });
  await handle.dispose();
}

async function fillAction(button, command, keys, input) {
  for (const field of command.input) {
    if (Object.hasOwn(keys, field.id) || !Object.hasOwn(input, field.id) || input[field.id] === null) continue;
    const locator = `[data-aisep-input="${field.id}"]`;
    const area = button.locator('xpath=ancestor-or-self::*[@data-aisep-command][1]');
    const control = area.locator(locator).filter({ visible: true });
    if (await control.count() !== 1) {
      if (field.required && !Object.hasOwn(field, 'default')) return false;
      continue;
    }
    const { tag, type } = await control.evaluate(el => ({ tag: el.tagName, type: el.type }));
    const value = input[field.id];
    if (tag === 'SELECT') await control.selectOption(String(value), { timeout: 700 });
    else if (type === 'checkbox' && typeof value === 'boolean') await control.setChecked(value, { timeout: 700 });
    else if (tag === 'TEXTAREA' || ['text', 'number'].includes(type)) await control.fill(String(value), { timeout: 700 });
    else return false;
  }
  return button.isEnabled();
}

// Only the proved click may write, into this disposable scenario. An exact
// server read and a real control on the first parent anchor the second check.
async function probe(browser, prototype, contract, kernel, scope, sample, command, cap, candidates, prove) {
  const page = await browser.newPage({ acceptDownloads: false, serviceWorkers: 'block' });
  const { actor } = sample;
  const origin = 'https://target-preview.invalid';
  const reads = [];
  let expectedKeys, submitted, result, postCount = 0, served = false;
  try {
    await page.addInitScript(() => {
      let last = performance.now();
      new MutationObserver(() => { last = performance.now(); }).observe(document,
        { subtree: true, childList: true, attributes: true, characterData: true });
      Object.defineProperty(window, '__aisepTargetQuiet', { value: () => performance.now() - last >= 150 });
    });
    await page.context().route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (!served && url.pathname === '/' && req.isNavigationRequest()) {
        served = true;
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: prototype, headers: {
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; sandbox allow-scripts allow-same-origin; form-action 'none'; base-uri 'none'",
        } });
      }
      if (req.method() === 'POST' && url.pathname === `/api/cmd/${command.id}` && expectedKeys) {
        postCount++;
        if (postCount > 1) return route.abort();
        try { submitted = req.postDataJSON(); }
        catch { submitted = undefined; }
        if (!submitted || Object.entries(expectedKeys).some(([key, value]) => submitted[key] !== value)) {
          return route.fulfill({ json: { code: 'TARGET' }, status: 403 });
        }
        result = kernel.command(command.id, actor, submitted);
        return route.fulfill({ json: result, status: result.status === 'ok' ? 200 : 403 });
      }
      if (req.method() !== 'GET') return route.abort();
      if (url.pathname === '/api/caps') return route.fulfill({ json: { ...kernel.caps(actor), roles: [...actor.roles] } });
      const query = contract.queries.find(q => url.pathname === `/api/q/${q.id}`);
      if (!query) return route.abort();
      const { input, id } = queryArgs(query, url.searchParams);
      const read = kernel.query(query.id, actor, input, { id });
      if (read.status === 'ok') reads.push({ query, id, input, rows: read.rows, afterWrite: result?.status === 'ok' });
      return route.fulfill({ json: read, status: read.status === 'ok' ? 200 : 403 });
    });
    await page.goto(origin, { waitUntil: 'load', timeout: 3000 });
    await settle(page);
    const by = command.target.by;
    for (const [previousParent, previousInputs] of candidates) {
      const initialDetail = reads.find(read => scoped(read, scope, previousParent));
      if (!initialDetail) continue;
      let anchored = false;
      for (const input of previousInputs) {
        if (scope.childTarget && !initialDetail.rows.some(row => row._id === input[by])) continue;
        if ((await actionButton(page, command, input[by])).button) { anchored = true; break; }
      }
      if (!anchored) continue;
      for (const [parent, inputs] of candidates) {
        if (parent === previousParent || !reads.some(read => read.query.entity === scope.parent &&
          read.rows.some(row => row._id === parent) && read.rows.some(row => row._id === previousParent))) continue;
        const input = inputs.find(prove);
        if (!input) continue;
        const pick = await parentPicker(page, scope.parent, previousParent, parent);
        if (!pick) continue;
        const start = reads.length;
        await pick();
        await settle(page);
        const detail = reads.slice(start).find(read => scoped(read, scope, parent) &&
          (!scope.childTarget || read.rows.some(row => row._id === input[by])));
        if (!detail) return;
        const evidence = { command: command.id, actor: actor.id, parentEntity: scope.parent, previousParent, parent,
          target: input[by], query: detail.query.id, capabilityIds: cap.ids.slice(0, 20) };
        const { count, button } = await actionButton(page, command, input[by]);
        if (!count) {
          if (scope.childTarget && !await page.locator(recordSelector(scope.child, input[by])).filter({ visible: true }).count()) return;
          targetError('UI_TARGET_SWITCH', evidence,
            '切换父项后已授权并读到明细，但该操作没有对应可见控件。DOM 编号是字符串，先用 aisep.recordFromDom 取回当前授权行，再用原类型的 _id 核对能力、父子归属和读回。保留其他父项各自的权限与入口。');
        }
        if (!button) return;
        const keys = { [by]: input[by], ...(scope.childTarget && scope.parentKey && { [scope.parentKey]: parent }) };
        if (!await fillAction(button, command, keys, input)) return;
        expectedKeys = keys;
        const response = page.waitForResponse(response => response.request().method() === 'POST' &&
          new URL(response.url()).pathname === `/api/cmd/${command.id}`, { timeout: 1200 });
        await Promise.all([response, button.click({ timeout: 900 })]);
        await settle(page);
        if (Object.entries(keys).some(([key, value]) => submitted?.[key] !== value)) {
          targetError('UI_TARGET_INPUT', { ...evidence, expected: keys, actual: Object.fromEntries(Object.keys(keys)
            .filter(key => Object.hasOwn(submitted ?? {}, key)).map(key => [key, submitted[key]])) },
          '实际提交的键与当前父项和已授权的目标行不匹配。按原类型提交契约声明的键，提交前以当前明细核对该行归属。');
        }
        if (postCount !== 1 || result?.status !== 'ok') return;
        const saved = kernel.query(detail.query.id, actor, detail.input).rows ?? [];
        const before = new Map(detail.rows.map(row => [row._id, row]));
        const after = new Map(saved.map(row => [row._id, row]));
        const changed = [...new Set([...before.keys(), ...after.keys()])].filter(id => !isDeepStrictEqual(before.get(id), after.get(id)));
        const actual = reads.filter(read => read.afterWrite && read.query.entity === scope.child);
        const reread = actual.some(read => read.query === detail.query && read.id === undefined &&
          isDeepStrictEqual(read.input, detail.input) && isDeepStrictEqual(read.rows, saved)) ||
          (changed.length > 0 && changed.every(id => actual.some(read => read.id === id && read.rows.length === Number(after.has(id)))));
        if (changed.length && !reread) targetError('UI_TARGET_READBACK', evidence,
          '操作已保存且当前父项的授权查询结果已变化。页面需要实际读回该父项或相关记录，并用真实返回值同步当前显示。');
        return { ...evidence, input: keys, readback: reread };
      }
    }
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
  } finally { await page.context().close(); }
}

export async function checkTargetSwitch(browser, prototype, contract, externDir) {
  const scenarios = [...contract.scenarios.filter(scenario => scenario.initial), ...contract.scenarios.filter(scenario => !scenario.initial)];
  const success = contract.scenarios.flatMap(scenario => scenario.steps.filter(step => step.command && step.expect.status === 'ok'));
  const observations = [];
  const now = new Date().toISOString();
  let probes = 0;
  for (const command of contract.commands.filter(op => op.target && !op.impl)) {
    for (const scope of scopes(contract, command)) {
      const examples = success.filter(step => step.command === command.id).slice(0, 4);
      for (const scenario of scenarios) {
        for (const sample of examples) {
          const options = { scenarioId: scenario.id, now, externDir };
          using kernel = openKernel(contract, options);
          const observed = witness(contract, kernel, scope, sample, command, scenario.steps.slice(0, 24));
          if (!observed) continue;
          const { cap, candidates, prefix } = observed;
          const observation = await probe(browser, prototype, contract, kernel, scope, sample, command, cap, candidates, input => {
            using isolated = openKernel(contract, options);
            for (const step of prefix) stepResult(isolated, step);
            return isolated.command(command.id, sample.actor, input).status === 'ok';
          });
          probes++;
          if (observation) observations.push({ scenario: scenario.id, afterSteps: prefix.length, ...observation });
          if (probes === 4) return observations;
          break;
        }
        if (observations.some(observation => observation.command === command.id && observation.parentEntity === scope.parent)) break;
      }
    }
  }
  return observations;
}
