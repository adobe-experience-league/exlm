import { execFileSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const files = (output) => output.split('\0').filter(Boolean);
const isSource = (file) => /^(?:models\/_[^/]+|blocks\/[^/]+\/_[^/]+)\.json$/.test(file);
const outputs = ['component-models.json', 'component-definition.json', 'component-filters.json'];
const staged = files(git('diff', '--cached', '--name-only', '--no-renames', '-z'));

if (staged.some(isSource)) {
  const unstaged = [
    ...files(git('diff', '--name-only', '-z')),
    ...files(git('ls-files', '--others', '--exclude-standard', '-z')),
  ].filter((file) => isSource(file) || outputs.includes(file));

  if (unstaged.length) {
    throw new Error(`Stage or stash all UE source/output changes before building:\n${unstaged.join('\n')}`);
  }

  const npm = (script) =>
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', script], {
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  npm('build:json');
  npm('test:ue');
  git('add', '--', ...outputs);
}
