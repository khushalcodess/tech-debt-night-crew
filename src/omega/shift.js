import { rank } from '../agents/scout.js';
import { fix, git } from '../agents/fixer.js';
import { gatekeeper } from '../agents/gatekeeper.js';
import { report } from '../agents/reporter.js';

function failure(error) {
  if (/^HTTP \d{3}$/.test(error.message)) return error.message;
  if (error.stack?.includes('checkPatch (')) return 'patch policy';
  if (error.stack?.includes('testPatch (')) return 'tests failed or missing';
  if (error.stack?.includes('delegate (')) return 'Tirion denied or failed';
  return 'operation failed or outcome uncertain; inspect private worktree';
}

export async function cycle(ctx) {
  const { state, api, config, decide, save } = ctx;
  for (const item of state.items.filter(i => i.status === 'pending')) {
    try {
      item.status = await api.gate(item);
      delete item.reason;
    } catch (error) {
      item.reason = failure(error);
      state.errors++;
    }
    save('analysis', { key: item.key, status: item.status, gate: item.gate, reason: item.reason });
  }
  let item = state.items.find(i => i.status === 'working');
  if (!item) {
    if (!state.selection) {
      const base = git(config.target, 'rev-parse', 'refs/heads/main');
      const scan = await api.analysis('main');
      if (!scan?.key || scan.revision !== base) throw Error('main analysis mismatch');
      const rows = rank(await api.issues('main'), config.project);
      if ((await api.analysis('main'))?.key !== scan.key) throw Error('analysis changed');
      state.scans++;
      const seen = new Set(state.items.map(i => i.key));
      const candidates = [];
      for (const row of rows) {
        if (seen.has(row.key)) continue;
        if (row.reason) state.items.push({ ...row, status: 'skipped' });
        else candidates.push({ ...row, base });
      }
      state.selection = { candidates: candidates.slice(0, 10), decision: {} };
      save('scan', { issues: rows.length, eligible: candidates.length, base });
    }
    const { candidates, decision } = state.selection;
    const key = await decide('scout', { candidates, pending: state.items.filter(i => i.status === 'pending').length }, decision);
    item = candidates.find(i => i.key === key);
    if (item) state.items.push({ ...item, status: 'working' });
    else for (const row of candidates) state.items.push({ ...row, status: 'skipped', reason: 'no safe selection' });
    delete state.selection;
    save('selection', { key: item?.key ?? null });
    item = state.items.find(i => i.status === 'working');
  }
  if (!item) return;
  try {
    const root = await fix(ctx, item);
    item.status = await gatekeeper(ctx, item, root);
  } catch (error) {
    item.status = 'failed';
    item.reason = failure(error);
    state.errors++;
  }
  save('outcome', { key: item.key, status: item.status, reason: item.reason });
}

export async function shift(ctx, sleep) {
  const { state, config, save, decide } = ctx;
  let last = performance.now();
  while (!state.done && (config.once ? !state.ran : state.activeMs < 7 * 3600000)) {
    if (Date.now() >= state.next || config.once) {
      try {
        await cycle(ctx);
        state.ran = true;
        state.next = Date.now() + 300000;
        state.failures = 0;
      } catch (error) {
        state.errors++;
        state.failures++;
        delete state.selection;
        state.next = Date.now() + Math.min(900000, 30000 * 2 ** state.failures);
        save('cycle-error', { reason: failure(error) });
        if (config.once || state.failures >= 5) {
          report(ctx);
          return false;
        }
      }
      save('scheduled', { next: new Date(state.next).toISOString() });
      report(ctx);
    }
    if (!config.once) await sleep(Math.min(30000, Math.max(0, state.next - Date.now())));
    const now = performance.now();
    state.activeMs += Math.min(now - last, 60000);
    last = now;
    save('runtime', { activeMs: state.activeMs });
  }
  if (!state.done) {
    const counts = report(ctx);
    try { await decide('reporter', { counts, errors: state.errors }, state.advice ??= {}); }
    catch { state.errors++; save('reporter-unavailable'); }
    state.done = true;
    save('finished', { counts });
  }
  report(ctx);
  return true;
}
