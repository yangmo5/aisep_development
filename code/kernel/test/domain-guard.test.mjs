import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const domain = /留言|公告|班级|老师|学生|维修|报修|工单|报名|board|message|teacher|student|repair|ticket|signup|enrollment/iu;

test('runtime and gen contain no fixture vocabulary', () => {
  const violations = [];
  for (const dir of ['runtime', 'gen']) {
    for (const entry of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      const name = relative(root, path);
      if (domain.test(name)) violations.push(name);
      readFileSync(path, 'utf8').split(/\r?\n/).forEach((line, index) => {
        const match = domain.exec(line);
        if (match) violations.push(`${name}:${index + 1} ${match[0]}`);
      });
    }
  }
  assert.deepEqual(violations, []);
});
