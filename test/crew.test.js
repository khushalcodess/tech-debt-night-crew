import test from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCrew } from '../src/omega/crew.js';
import { rank } from '../src/agents/scout.js';
import { fix, git, checkPatch } from '../src/agents/fixer.js';
import { gatekeeper } from '../src/agents/gatekeeper.js';
import { services } from '../src/integrations/services.js';
import { shift } from '../src/omega/shift.js';

const row = { key: 'A', project: 'p', component: 'p:src/demo.js', type: 'CODE_SMELL',
  severity: 'MINOR', line: 1, rule: 'javascript:S1481', effort: '5min' };
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'night-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('rank short fixes first and reject unsafe scope', () => {
  const rows = rank([row, { ...row, key: 'B', effort: '2min' }, { ...row, component: 'p:src/auth.js' },
    { ...row, component: 'p:src/../x.js' }, { ...row, type: 'VULNERABILITY' }], 'p');
  assert.deepEqual(rows.filter(i => !i.reason).map(i => i.key), ['B', 'A']);
});

function provider(reply) {
  return { model: 'test', baseUrl: 'https://example.invalid', fetch: async () => {
    const chunk = { choices: [{ index: 0, delta: { content: reply() }, finish_reason: 'stop' }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  } };
}

test('actual Omega resumes a persisted checkpoint without repeating the completed model step', async t => {
  const dir = temp(t);
  let calls = 0;
  const model = provider(() => { calls++; return 'A'; });
  const record = {};
  const snapshots = [];
  const decide = createCrew(dir, model, () => snapshots.push(JSON.parse(JSON.stringify(record))));
  assert.equal(await decide('scout', { candidates: [row] }, record), 'A');
  const resume = createCrew(dir, model, () => {});
  for (const snapshot of snapshots.slice(1)) assert.equal(await resume('scout', {}, snapshot), 'A');
  assert.equal(calls, 1);
});

test('kill a worker after its decision, restore from disk in another process', { timeout: 90000 }, async t => {
  const dir = temp(t);
  const file = join(dir, 'checkpoint.json');
  const child = fork(new URL('../fixtures/interrupt.js', import.meta.url), [dir, file]);
  t.after(() => { if (child.exitCode === null && !child.killed) child.kill(); });
  const exit = once(child, 'exit');
  const [ready] = await Promise.race([once(child, 'message'), exit]);
  assert.equal(ready, 'ready');
  child.kill('SIGKILL');
  await exit;
  const decide = createCrew(dir, provider(() => assert.fail('duplicate model request')), () => {});
  assert.equal(await decide('scout', {}, JSON.parse(readFileSync(file))), 'A');
});

const config = { project: 'p', organization: 'org', repo: 'owner/repo', sonar: 'https://example.invalid' };
test('paginate and fail closed on stale analysis, failed gate and remaining issue', async () => {
  let revision = 'old', status = 'ERROR', open = true;
  const api = services(config, async url => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/search') && pathname.includes('issues')) {
      const pageIndex = Number(searchParams.get('p'));
      return Response.json({ paging: { pageIndex, total: open ? 2 : 0 }, issues: open ? [{ ...row, key: String(pageIndex) }] : [] });
    }
    if (pathname.includes('analyses')) return Response.json({ analyses: [{ revision, key: 'analysis' }] });
    if (pathname.includes('qualitygates')) {
      assert.equal(searchParams.get('analysisId'), 'analysis');
      return Response.json({ projectStatus: { status } });
    }
    return Response.json({ state: 'open', head: { sha: revision }, base: { ref: 'main' } });
  });
  assert.equal((await api.issues('main')).length, 2);
  const item = { ...row, sha: 'new', branch: 'feature', pr: 1 };
  assert.equal(await api.gate(item), 'pending');
  revision = 'new';
  assert.equal(await api.gate(item), 'gate-failed');
  status = 'OK';
  assert.equal(await api.gate(item), 'issue-remains');
  open = false;
  assert.equal(await api.gate(item), 'verified-for-review');
});

test('lost draft response reconciles instead of posting twice', async () => {
  let posts = 0;
  const api = services(config, async (_, init) => {
    if (init.method === 'POST') { posts++; throw Error('connection lost'); }
    return Response.json(posts ? [{ number: 3, head: { sha: 'abc' }, state: 'open' }] : []);
  });
  const item = { sha: 'abc', branch: 'night-crew/test' };
  await assert.rejects(api.draft(item, () => {}));
  await api.draft(item, () => {});
  assert.equal(item.pr, 3);
  assert.equal(posts, 1);
});

test('real worktree, tests, commit and recovery leave main alone', async t => {
  const ctx = fixture(t);
  const base = git(ctx.config.target, 'rev-parse', 'main');
  const item = { ...rank([row], 'p')[0], base };
  let calls = 0;
  const root = await fix(ctx, item, async cwd => {
    calls++;
    writeFileSync(join(cwd, item.file), '// NOSONAR\nexport const value = 2;\n');
    assert.throws(() => checkPatch(cwd, item));
    writeFileSync(join(cwd, item.file), 'export const value = 2;\n');
    return 'succeeded';
  });
  assert.equal(await gatekeeper(ctx, item, root), 'local-unverified');
  delete item.sha;
  await fix(ctx, item, () => { calls++; });
  assert.equal(await gatekeeper(ctx, item, root), 'local-unverified');
  assert.equal(calls, 1);
  assert.equal(git(ctx.config.target, 'rev-parse', 'main'), base);
  assert.notEqual(item.sha, base);
});

test('empty real Omega cycle reports zero, not a made-up fix', async t => {
  const ctx = fixture(t);
  ctx.state = { items: [], next: 0, errors: 0, scans: 0, activeMs: 0 };
  ctx.api = { issues: async () => [], analysis: async () => ({ key: 'k', revision: git(ctx.config.target, 'rev-parse', 'main') }) };
  ctx.decide = createCrew(ctx.dir, provider(() => 'SKIP'), ctx.save);
  assert.equal(await shift(ctx), true);
  const out = JSON.parse(readFileSync(join(ctx.dir, 'report.json')));
  assert.deepEqual(out.rows, []);
  assert.equal(out.scans, 1);
  assert.equal(out.errors, 0);
});

function fixture(t) {
  const dir = temp(t);
  const target = join(dir, 'repo');
  mkdirSync(join(target, 'src'), { recursive: true });
  git(target, 'init', '-b', 'main');
  git(target, 'config', 'user.name', 'Test');
  git(target, 'config', 'user.email', 'test@example.invalid');
  writeFileSync(join(target, 'src/demo.js'), 'const unused = 1;\nexport const value = 2;\n');
  writeFileSync(join(target, 'demo.test.js'), "import test from 'node:test';\nimport { value } from './src/demo.js';\ntest('value', () => { if(value !== 2) throw Error(); });\n");
  git(target, 'add', '.');
  git(target, 'commit', '-m', 'fixture');
  return { dir, output: dir, config: { ...config, target, once: true }, save() {}, decide: async () => 'SAFE' };
}
