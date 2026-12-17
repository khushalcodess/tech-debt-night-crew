import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

export function report({ state, output, config }) {
  const rows = state.items.map(({ key, rule, file, status, reason, branch, sha, tests, analysis, gate, url }) =>
    ({ key, rule, file, status, reason, branch, sha, tests, analysis, gate, url }));
  const counts = Object.create(null);
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  const summary = { target: config.repo, start: state.start, updated: new Date().toISOString(),
    scans: state.scans, errors: state.errors, restarts: state.restarts, activeMs: state.activeMs,
    counts, rows, complete: !!state.done };
  writeFileSync(join(output, 'report.json'), JSON.stringify(summary, null, 2));
  const lines = [`# Night Crew: ${config.repo}`, `${summary.start} to ${summary.updated}`,
    `Scans: ${state.scans}; errors: ${state.errors}; restarts: ${state.restarts}; observed runtime: ${Math.floor(state.activeMs / 60000)} min.`,
    'Verified means ready for human review, not merged.', JSON.stringify(counts)];
  for (const row of rows) lines.push(`- ${Object.values(row).filter(Boolean).join(' | ').replace(/[<>\r\n]/g, ' ')}`);
  if (state.advice?.answer) lines.push(`Model suggestion (not evidence): ${state.advice.answer.replace(/[^a-z0-9 .,;:-]/gi, '').slice(0, 250)}`);
  writeFileSync(join(output, 'report.md'), lines.join('\n\n') + '\n');
  return counts;
}
