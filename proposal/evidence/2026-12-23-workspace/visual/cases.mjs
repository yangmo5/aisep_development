import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export const root = import.meta.dirname;
export const repo = resolve(root, '../../../..');
const archive = join(repo, 'proposal/evidence/2026-12-23-intent-ui/studio');

export const read = path => readFileSync(path, 'utf8');
export const json = path => JSON.parse(read(path));
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag:'wx' });
export const local = path => relative(repo, path).replaceAll('\\', '/');

const cases = {
  score: ['points-r5-live', '28772d21-5002-42e1-93c4-8e5c8b9ab832'],
  expense: ['expense', '97b82c3a-bf2c-469c-b4ff-b006c5e6f815'],
  booking: ['lab-r3', 'df5b9193-23ff-4f9e-8329-267bd29f7f20'],
  practice: ['practice', '29346148-5f38-4ba5-bbc9-4a3e5de720f1'],
  shipment: ['shipment', 'cca7f8a6-3a45-4e05-82be-c083abea5a3d'],
  tools: ['tools', '55382544-ee04-42ae-b36b-ad9fc19a448a'],
};

export function archived(id) {
  const [project, request] = cases[id];
  const dir = join(archive, project, 'requests', request);
  const files = Object.fromEntries(['contract', 'labels', 'design']
    .map(key => [key, join(dir, 'snapshot', `${key}.json`)]).filter(([, file]) => existsSync(file)));
  const plan = join(dir, 'generation/expectations.json');
  const comparison = join(dir, 'generation/comparison.json');
  const verification = existsSync(plan) && existsSync(comparison) ? { ...json(plan), ...json(comparison) } : undefined;
  const uiFile = join(dir, 'generation/ui/index.html');
  return {
    id, uiFile, html:read(uiFile), ...(verification && {verification}),
    ...Object.fromEntries(Object.entries(files).map(([key, file]) => [key,json(file)])),
    inputs:Object.fromEntries([...Object.values(files), uiFile, plan, comparison].filter(existsSync)
      .map(path => [local(path), sha(readFileSync(path))])),
  };
}

export function snapshot(dir, item, uiFile) {
  mkdirSync(dir);
  for (const key of ['contract', 'labels', 'design', 'verification']) {
    if (item[key] !== undefined) save(join(dir, `${key}.json`), item[key]);
  }
  mkdirSync(join(dir, 'ui'));
  copyFileSync(uiFile, join(dir, 'ui/index.html'));
}

export function loadSnapshot(dir) {
  const uiFile = join(dir, 'ui/index.html');
  const files = ['contract', 'labels', 'design', 'verification']
    .map(key => [key, join(dir, `${key}.json`)]).filter(([, file]) => existsSync(file));
  return { uiFile, html:read(uiFile), ...Object.fromEntries(files.map(([key, file]) => [key, json(file)])) };
}

export const layoutRequest = '把金额输入加大，把「提交报销」放在金额右侧，保持一组。480 和 760 像素宽都留在同一行。其他区域与交互保持。';
export const fieldRequest = '在报销中加一个选填备注，放在金额和提交键那一行的下一行。同事可看自己的备注，待办的负责人可看对应备注。历史单保留原样，金额和提交键的位置照刚才的布局。';

// A frozen, compatible contract variation isolates the renderer from contract authoring.
export function withOptionalField(base) {
  const item = structuredClone(base);
  const field = { id:'note', type:'text', required:false };
  const submit = item.contract.commands.find(op => op.id === 'submitClaim');
  item.contract.entities[0].fields.push(field);
  submit.input.push(field);
  submit.effects[0].set.note = ['input', 'note'];
  submit.modifies.push('claim.note');
  item.contract.sources.push({ id:'s_visual_note', text:fieldRequest });
  submit.sources.push('s_visual_note');
  for (const query of item.contract.queries) query.fields.push('note');
  for (const scenario of item.contract.scenarios) {
    for (const step of scenario.steps) {
      for (const row of step.expect.rows ?? []) row.note = null;
    }
  }
  // The archived assertions belong to the archived contract and output columns.
  delete item.verification;
  return item;
}
