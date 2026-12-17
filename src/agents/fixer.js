import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { delegate } from '../omega/crew.js';

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|SYSTEMROOT|HOME|USERPROFILE|TEMP|TMP|LOCALAPPDATA|APPDATA|PATHEXT|COMSPEC)$/i.test(key)));
export function run(cwd, command, args) {
  return execFileSync(command, args, { cwd, encoding: 'utf8', windowsHide: true,
    env: { ...env, GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000 }).trim();
}
export const git = (cwd, ...args) => run(cwd, 'git', args);
export const hash = text => createHash('sha256').update(text).digest('hex');

export function checkPatch(root, item) {
  const diff = (...args) => git(root, 'diff', ...args, item.base, '--');
  if (git(root, 'branch', '--show-current') !== item.branch || git(root, 'rev-parse', 'HEAD') !== item.base ||
      git(root, 'ls-files', '--others', '--exclude-standard') || diff('--name-only') !== item.file ||
      diff('--summary') || !lstatSync(join(root, item.file)).isFile()) throw Error('scope rejected');
  const [adds, removes] = diff('--numstat').split('\t').map(Number);
  const patch = diff('-U0');
  if (!(adds + removes <= 30) || patch.length > 4000 || /nosonar|eslint-disable|@ts-ignore|istanbul ignore|c8 ignore|(?:token|password|secret)\s*[:=]/i.test(patch)) throw Error('patch rejected');
  const touches = [...patch.matchAll(/^@@ -(\d+)(?:,(\d+))? /gm)].some(([, start, length]) =>
    item.line >= +start && item.line < +start + Number(length ?? 1));
  if (!touches) throw Error('issue not touched');
  diff('--check');
  return patch;
}

export async function fix(ctx, item, edit = delegate) {
  const { config, dir, decide, save } = ctx;
  const id = hash(`${item.base}:${item.key}`).slice(0, 20);
  const root = join(dir, id);
  item.branch = `night-crew/${id}`;
  if (!item.started) {
    if (git(config.target, 'rev-parse', 'refs/heads/main') !== item.base) throw Error('stale selection');
    const strategy = await decide('fixer', { rule: item.rule, file: item.file }, item.strategy ??= {});
    item.started = true;
    save('fix-intent', { key: item.key, branch: item.branch });
    git(config.target, 'worktree', 'add', '-b', item.branch, root, item.base);
    if (!lstatSync(join(root, item.file)).isFile()) throw Error('not a regular file');
    item.tirion = await edit(root, item, strategy);
    save('edited', { key: item.key });
  }
  if (!item.tirion || !existsSync(root)) throw Error('uncertain delegation');
  return root;
}

export function testPatch(root) {
  const result = run(root, process.execPath, ['--test', '--test-reporter=tap']);
  if (!/^# pass [1-9]\d*\s*$/m.test(result)) throw Error('no passing tests');
  return result.match(/^# pass (\d+)/m)[1];
}
