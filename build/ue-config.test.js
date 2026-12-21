import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { merge } from 'merge-json-cli';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const kinds = ['definition', 'models', 'filters'];
const outputs = kinds.map((kind) => `component-${kind}.json`);
const readJSON = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('all generated UE JSONs match their manifests, including entry and field order', async () => {
  await Promise.all(
    kinds.map(async (kind) => {
      const generated = await merge(join(root, 'models', `_component-${kind}.json`));
      assert.deepEqual(generated, readJSON(join(root, `component-${kind}.json`)));
    }),
  );
});

test('every block/shared source entry is included exactly once in the generated configuration', () => {
  const entries = { definitions: [], models: [], filters: [] };
  const collect = (directory) => {
    readdirSync(directory)
      .filter((name) => /^_.*\.json$/.test(name) && !name.startsWith('_component-'))
      .forEach((name) => {
        const partial = readJSON(join(directory, name));
        Object.keys(entries).forEach((kind) => {
          assert.ok(Array.isArray(partial[kind]), `${name}: missing ${kind} array`);
          entries[kind].push(...partial[kind]);
        });
      });
  };
  collect(join(root, 'models'));
  readdirSync(join(root, 'blocks'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .forEach((entry) => collect(join(root, 'blocks', entry.name)));

  const generated = {
    definitions: readJSON(join(root, 'component-definition.json')).groups.flatMap((group) => group.components),
    models: readJSON(join(root, 'component-models.json')),
    filters: readJSON(join(root, 'component-filters.json')),
  };
  Object.keys(entries).forEach((kind) => {
    const ids = entries[kind].map((entry) => entry.id);
    assert.equal(new Set(ids).size, ids.length, `Duplicate ${kind} source IDs`);
    const sort = (items) => [...items].sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(sort(entries[kind]), sort(generated[kind]), `Missing or repeated ${kind} entries`);
  });
});

test('model and filter manifests discover new block entries without individual registration', async (t) => {
  const cwd = mkdtempSync(join(root, 'build', '.ue-discovery-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync(join(root, 'models'), join(cwd, 'models'), { recursive: true });
  const block = join(cwd, 'blocks', 'new-component');
  mkdirSync(block, { recursive: true });
  const model = { id: 'new-component', fields: [{ component: 'text', name: 'title', label: 'Title' }] };
  const filter = { id: 'new-component', components: ['text', 'image'] };
  writeFileSync(
    join(block, '_new-component.json'),
    JSON.stringify({ definitions: [], models: [model], filters: [filter] }),
  );
  const emptyBlock = join(cwd, 'blocks', 'empty-component');
  mkdirSync(emptyBlock);
  writeFileSync(join(emptyBlock, '_empty-component.json'), '{"definitions":[],"models":[],"filters":[]}');

  await Promise.all(
    ['models', 'filters'].map(async (kind) => {
      const generated = await merge(join(cwd, 'models', `_component-${kind}.json`));
      const entries = generated.filter((entry) => entry.id === 'new-component');
      assert.deepEqual(entries, [kind === 'models' ? model : filter]);
    }),
  );
});

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'exlm-ue-hook-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const write = (file, content) => writeFileSync(join(cwd, file), content);
  const source = 'blocks/teaser/_teaser.json';
  mkdirSync(join(cwd, 'blocks', 'teaser'), { recursive: true });
  write(source, '{"value":"before"}\n');
  outputs.forEach((file) => write(file, '{"value":"before"}\n'));
  write('package.json', JSON.stringify({ scripts: { 'build:json': 'node build.cjs', 'test:ue': 'node test.cjs' } }));
  write(
    'build.cjs',
    `const fs = require('node:fs');
const source = ${JSON.stringify(source)};
const data = fs.existsSync(source) ? fs.readFileSync(source) : '[]\\n';
${JSON.stringify(outputs)}.forEach(file => fs.writeFileSync(file, data));\n`,
  );
  write(
    'test.cjs',
    `const fs = require('node:fs');
const assert = require('node:assert/strict');
const source = ${JSON.stringify(source)};
const data = fs.existsSync(source) ? fs.readFileSync(source, 'utf8') : '[]\\n';
${JSON.stringify(outputs)}.forEach(file => {
  assert.equal(fs.readFileSync(file, 'utf8'), data);
});
fs.writeFileSync('tests-passed.txt', 'passed');\n`,
  );
  git('init', '--quiet');
  git('add', '.');
  git(
    '-c',
    'user.name=UE Test',
    '-c',
    'user.email=ue-test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '-m',
    'fixture',
  );
  const run = () => spawnSync(process.execPath, [join(root, '.husky', 'pre-commit.mjs')], { cwd, encoding: 'utf8' });
  const stagedOutputs = () =>
    git('diff', '--cached', '--name-only')
      .trim()
      .split('\n')
      .filter((file) => outputs.includes(file));
  return { cwd, git, write, source, run, stagedOutputs };
}

test('pre-commit rebuilds and stages all outputs for staged block changes', (t) => {
  const f = fixture(t);
  f.write(f.source, '{"value":"after"}\n');
  f.git('add', f.source);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(f.cwd, 'tests-passed.txt'), 'utf8'), 'passed');
  assert.equal(f.stagedOutputs().length, 3);
  outputs.forEach((file) => assert.equal(f.git('show', `:${file}`).trim(), '{"value":"after"}'));
});

test('pre-commit detects deleted sources', (t) => {
  const f = fixture(t);
  f.git('rm', f.source);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(f.stagedOutputs().length, 3);
  outputs.forEach((file) => assert.equal(f.git('show', `:${file}`).trim(), '[]'));
});

test('pre-commit rejects partial staging without including unstaged source content', (t) => {
  const f = fixture(t);
  f.write(f.source, '{"value":"staged"}\n');
  f.git('add', f.source);
  f.write(f.source, '{"value":"unstaged"}\n');
  const result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Stage or stash all UE source\/output changes/);
  assert.deepEqual(f.stagedOutputs(), []);
});

test('pre-commit rejects untracked UE sources and unstaged generated outputs', (t) => {
  const f = fixture(t);
  f.write(f.source, '{"value":"after"}\n');
  f.git('add', f.source);
  f.write('blocks/teaser/_new.json', '{}\n');
  f.write(outputs[0], '{"value":"manual edit"}\n');
  const result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /_new\.json/);
  assert.match(result.stderr, /component-definition\.json/);
  assert.deepEqual(f.stagedOutputs(), []);
});

test('pre-commit propagates build failures without staging generated outputs', (t) => {
  const f = fixture(t);
  f.write(f.source, '{"value":"after"}\n');
  f.git('add', f.source);
  f.write('build.cjs', 'process.exit(1);\n');
  const result = f.run();
  assert.notEqual(result.status, 0);
  assert.deepEqual(f.stagedOutputs(), []);
  assert.throws(() => readFileSync(join(f.cwd, 'tests-passed.txt')), { code: 'ENOENT' });
});

test('pre-commit blocks test failures without staging newly generated outputs', (t) => {
  const f = fixture(t);
  f.write(f.source, '{"value":"after"}\n');
  f.git('add', f.source);
  f.write('test.cjs', 'process.exit(1);\n');
  const result = f.run();
  assert.notEqual(result.status, 0);
  outputs.forEach((file) => assert.equal(readFileSync(join(f.cwd, file), 'utf8').trim(), '{"value":"after"}'));
  assert.deepEqual(f.stagedOutputs(), []);
});

test('pre-commit skips generation for unrelated staged changes', (t) => {
  const f = fixture(t);
  f.write('unrelated.txt', 'change\n');
  f.write('build.cjs', 'process.exit(1);\n');
  f.write('test.cjs', 'process.exit(1);\n');
  f.git('add', 'unrelated.txt');
  assert.equal(f.run().status, 0);
  assert.deepEqual(f.stagedOutputs(), []);
});
