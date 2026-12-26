// Independent checks, scoped to the two frozen synthetic receipts. No project URLs for other cases.
import { readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
export const root = import.meta.dirname;
export const bodies = ['试用-mxz0se72-甲：茶水区希望补一把折叠椅。', '橙签 · 会后请把材料收回储物柜。'];
export const people = {
  frame: { 'maker-1': ['林夏', '画框师傅'], 'maker-2': ['陈晨', '画框师傅'] },
  advice: { 'member-1': ['林夏', '组员'], 'member-2': ['陈晨', '组员'], 'host-1': ['周宁', '主持人'], 'host-2': ['苏晴', '主持人'] },
};
export const readJson = async (...parts) => JSON.parse(await readFile(join(root,...parts), 'utf8'));
export function requireFact(ok, code) {
  if (!ok) { const error = new Error(code); error.trialCode = code; throw error; }
}
export async function source(caseId) {
  const pin = { frame: ['p_20261222_00c4f7','画框用料计算'], advice: ['p_20261222_8a1d08','意见箱'] }[caseId];
  requireFact(Array.isArray(pin), 'scope');
  const receipt = await readJson('studio',caseId,'receipt.json');
  const archived = await readJson('studio-process.json');
  requireFact(receipt.caseId === caseId && receipt.trialOnly === true && receipt.status === 'prototype' &&
    receipt.currentVersion === 1 && pin[0] === receipt.projectId && pin[1] === receipt.title, 'unexpected-receipt');
  const last = receipt.requests.at(-1);
  requireFact(last.status === 'prototype' && /^[a-f0-9-]{36}$/.test(last.requestId), 'unexpected-revision');
  const dir = join('studio',caseId,'requests',last.requestId);
  const intent = await readJson(dir,'intent.json');
  const dataRoot = resolve(root, '../../../tmp/intent-ui/studio');
  requireFact(intent.projectId === pin[0] && intent.studio?.pid === archived.pid && intent.studio?.id === archived.id &&
    intent.studio?.source?.sha256 === archived.source.sha256 && archived.origin === 'http://127.0.0.1:4385' &&
    archived.pid === 197020 && resolve(archived.dataRoot) === dataRoot && await realpath(dataRoot) === dataRoot, 'unexpected-studio');
  return { project: {id: pin[0], title: pin[1]}, archived, intent, dir, dataRoot };
}
export async function checkService(archived) {
  const response = await fetch('http://127.0.0.1:4385/__intent-ui-instance', {redirect:'error',signal:AbortSignal.timeout(3000)});
  requireFact(response.ok && response.headers.get('content-type')?.startsWith('application/json'),'instance-unavailable');
  const value = await response.json();
  requireFact(value.id === archived.id && value.schema === archived.schema && value.pid === archived.pid && value.closing === false, 'wrong-instance');
  return { at: new Date().toISOString(), origin: archived.origin, pid:value.pid, readyAt:value.readyAt,
    sameInstanceAsLaunchAndIntent:true, closing:value.closing };
}
