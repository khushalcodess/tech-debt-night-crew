import { git, checkPatch, testPatch, hash } from './fixer.js';

export async function gatekeeper(ctx, item, root) {
  const { decide, config, api, save } = ctx;
  if (!item.sha) {
    const head = git(root, 'rev-parse', 'HEAD');
    if (head === item.base) {
      const patch = checkPatch(root, item);
      if (item.digest && hash(patch) !== item.digest) throw Error('patch changed');
      item.digest = hash(patch);
      const review = await decide('gatekeeper', { patch, rule: item.rule }, item.review ??= {});
      if (review !== 'SAFE') return 'review-rejected';
      if (!item.tests) {
        item.tests = testPatch(root);
        save('tests-passed', { key: item.key, passed: item.tests });
      }
      if (checkPatch(root, item) !== patch) throw Error('changed during tests');
      git(root, 'commit', '-m', `Address ${item.rule} (${item.key})`, '--', item.file);
    }
    const sha = git(root, 'rev-parse', 'HEAD');
    if (!item.tests || git(root, 'rev-parse', 'HEAD^') !== item.base ||
        git(root, 'branch', '--show-current') !== item.branch || git(root, 'status', '--porcelain') ||
        hash(git(root, 'diff', '-U0', item.base, sha, '--')) !== item.digest) throw Error('commit mismatch');
    item.sha = sha;
    save('committed', { key: item.key, sha });
  }
  if (!config.publish) return 'local-unverified';
  const remote = `https://github.com/${config.repo}.git`;
  const ref = `refs/heads/${item.branch}`;
  if (!item.pushed) {
    const existing = git(root, 'ls-remote', remote, ref).split(/\s/)[0];
    if (existing && existing !== item.sha) throw Error('branch conflict');
    if (!existing) git(root, 'push', remote, `${item.sha}:${ref}`);
    item.pushed = true;
    save('pushed', { sha: item.sha });
  }
  if (!item.pr) await api.draft(item, save);
  return 'pending';
}
