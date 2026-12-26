import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

export const repo = resolve(import.meta.dirname, '../../../..');
export const evidence = dirname(import.meta.dirname);
export const archive = join(evidence, 'product/actor-repair-01');
export const hash = value => createHash('sha256').update(value).digest('hex');
export const json = path => JSON.parse(readFileSync(path, 'utf8'));
export const shaFile = path => hash(readFileSync(path));
export const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

const isBelow = (root, file) => {
  const path = relative(root, file);
  return path && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};
const include = path => path.startsWith('code/') &&
  !/^code\/(data|agent-v1\/(data|tests\/\.tmp)|studio-prototype\/dist)(\/|$)/u.test(path) &&
  !/\.(sqlite[\w-]*|db|dmp)$/iu.test(path) &&
  path.split('/').every(part => !/^(\.git|\.npmrc|node_modules|\.g3-.*|\.env(?:\..*)?)$/iu.test(part) || part === '.env.example');

function copyChecked(source, destination, entries) {
  for (const { path, sha256 } of entries) {
    const location = join(source, path), target = join(destination, path);
    assert.ok(isBelow(source, realpathSync(location)) && lstatSync(location).isFile(), path);
    assert.equal(shaFile(location), sha256, `Source changed: ${path}`);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(location, target);
    assert.equal(shaFile(target), sha256, `Copy changed: ${path}`);
  }
}

function sourceFiles(root) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const paths = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'code').split('\0');
  const files = [...new Set(paths)].sort().filter(path => include(path) && existsSync(join(root, path)))
    .map(path => ({ path, sha256: shaFile(join(root, path)), bytes: lstatSync(join(root, path)).size }));
  return { head: git('rev-parse', 'HEAD').trim(), files };
}

export function verifyCopies(freeze) {
  return Object.fromEntries(['old', 'candidate'].map(arm => {
    const { source, root, files } = freeze[arm];
    const copyMismatch = files.filter(({ path, sha256 }) => shaFile(join(root, path)) !== sha256);
    const sourceMismatch = files.filter(({ path, sha256 }) => shaFile(join(source, path)) !== sha256);
    assert.deepEqual(copyMismatch, [], `${arm} copy drift`);
    return [arm, { files: files.length, copyMismatch: [], sourceMismatch: sourceMismatch.map(e => e.path) }];
  }));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const prior = join(repo, 'tmp/closeout-20261223/final-sol/studio-refresh-20261223T004538292-214508');
  const manifestPath = join(prior, 'source-before.json');
  const manifest = json(manifestPath);
  assert.equal(hash(JSON.stringify(manifest.files)), manifest.digest);
  const old = realpathSync(json(join(prior, 'environment.json')).workspace);
  const base = mkdtempSync(join(parse(repo).root, 'ap-'));
  const candidate = sourceFiles(repo);
  const arms = {
    old: { source: old, head: manifest.head, root: join(base, 'o'), files: manifest.files.filter(e => e.sha256 && include(e.path)) },
    candidate: { source: repo, head: candidate.head, root: join(base, 'n'), files: candidate.files },
  };
  const keys = ['code/agent-v1/server/index.mjs', 'code/agent-v1/server/core/kernel-trial.mjs',
    'code/kernel/gen/pipeline.mjs', 'code/kernel/gen/expectation.mjs', 'code/kernel/gen/change.mjs', 'code/kernel/runtime/runtime.mjs'];
  for (const arm of Object.values(arms)) {
    copyChecked(arm.source, arm.root, arm.files);
    arm.digest = hash(JSON.stringify(arm.files));
    arm.keyFiles = Object.fromEntries(keys.map(path => [path, arm.files.find(e => e.path === path).sha256]));
    for (const name of ['acorn', 'playwright', 'playwright-core']) {
      const path = `code/node_modules/${name}`;
      const dependency = join(repo, path);
      cpSync(dependency, join(arm.root, path), { recursive: true, filter: file => {
        assert.ok(!lstatSync(file).isSymbolicLink(), file);
        return !relative(dependency, file).split(sep).some(part => /^(\.env($|\.)|\.npmrc$|\.cache$)/iu.test(part));
      } });
      (arm.runtimeDependencies ??= {})[name] = { version: json(join(arm.root, path, 'package.json')).version,
        packageSha256: shaFile(join(arm.root, path, 'package.json')) };
    }
  }
  const freeze = { base, createdAt: new Date().toISOString(), node: process.version,
    oldManifest: { path: relative(repo, manifestPath), sha256: shaFile(manifestPath), digest: manifest.digest }, ...arms };
  freeze.firstReadback = verifyCopies(freeze);
  save(join(base, 'freeze.json'), freeze);
  console.log(JSON.stringify({ base, oldManifest: freeze.oldManifest, old: arms.old.digest, candidate: arms.candidate.digest, copies: freeze.firstReadback }));
}
