import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export const evidence = import.meta.dirname;
export const workspace = resolve(evidence, '..');
export const repo = resolve(evidence, '../../../..');
export const slot = join(repo, 'tmp/workspace-final');
export const dataRoot = join(slot, 'studio');
export const oldStudio = join(repo, 'tmp/workspace-4386/studio');
export const oldKernel = join(oldStudio, 'projects/p_20261223_b010f7/kernel');
export const read = file => JSON.parse(readFileSync(file, 'utf8'));
export const raw = file => readFileSync(file, 'utf8');
export const sha = content => createHash('sha256').update(content).digest('hex');
export const hash = file => sha(readFileSync(file));
export const rel = file => relative(repo, file).replaceAll('\\', '/');
export const save = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag:'wx' });
export const folder = (id) => {
  if (!/^p_\d{8}_[a-f0-9]{6}$/u.test(id)) throw new Error('Invalid isolated project ID');
  return join(dataRoot, 'projects', id);
};

export const archived = {
  threshold: { run:'c847e363-38af-475c-bd5b-183e7c9271ba', raw:'d53358c1-5e9b-4a07-a623-2b98cf40b351', first:1 },
  noteFirst: { run:'79f4853b-41be-48c9-8286-1570dab187d8', raw:'fc0bbea5-2d6f-4625-a6b7-b29d7a5803ce', first:1 },
  note: { run:'176ebfc4-0db0-4054-a2d3-8ed2dd373ded', raw:'fc0bbea5-2d6f-4625-a6b7-b29d7a5803ce', first:4 },
};

export function archive(key) {
  const { run, raw:batch, first } = archived[key];
  const dir = join(oldKernel, run);
  const responseFiles = [0, 1, 2].map(index => join(oldKernel, batch, 'raw', `${String(first + index).padStart(2, '0')}.txt`));
  const input = join(dir, 'expectation-input.json');
  const request = join(dir, 'request.json');
  const [contractOutput, expectationOutput, revisionOutput] = responseFiles.map(raw);
  const hashes = Object.fromEntries([...responseFiles, input, request].map(path => [rel(path), hash(path)]));
  return { text:read(request).text, publicInput:read(input), contractOutput, expectationOutput, revisionOutput, hashes };
}
