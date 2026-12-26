import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export const root = import.meta.dirname;
const evidence = resolve(root, '../..');
export const read = path => readFileSync(path, 'utf8');
export const json = path => JSON.parse(read(path));
export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const archived = (name, request) => join(evidence, 'studio', name, 'requests', request, 'generation');

const inputs = [
  { id: 'lab-r2', dir: archived('lab-r2', '7763cf33-3191-41f8-9148-26ca0e6ab1ae'),
    baseline: 'ui-before-alignment/ui/index.html', baselineDesignMatches: false },
  { id: 'points-r5', dir: archived('points-r5-live', '28772d21-5002-42e1-93c4-8e5c8b9ab832'),
    baseline: 'ui/index.html', baselineDesignMatches: true },
];

export function loadCases() {
  return inputs.map(({ id, dir, baseline, baselineDesignMatches }) => {
    const contractFile = join(dir, 'contract.json');
    const designFile = join(dir, 'design.json');
    const labelFile = resolve(dir, '../snapshot/labels.json');
    const externDir = join(dir, 'extern');
    return {
      id, baselineDesignMatches, baseline: join(dir, baseline),
      contract: json(contractFile), design: json(designFile),
      ...(existsSync(labelFile) && { labels: json(labelFile) }),
      ...(existsSync(externDir) && { externDir }),
      inputs: Object.fromEntries([contractFile, designFile, labelFile].filter(existsSync).map(path =>
        [relative(evidence, path).replaceAll('\\', '/'), sha256(readFileSync(path))])),
    };
  });
}
