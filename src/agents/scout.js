const safeRules = new Set(['javascript:S1128', 'javascript:S1481', 'javascript:S1854', 'javascript:S3358', 'javascript:S7773']);

export function rank(rows, project) {
  return rows.map(({ key, rule, component, line, type, severity, effort }) => {
    const file = component?.startsWith(`${project}:`) ? component.slice(project.length + 1) : '';
    const minutes = /^(\d+)min$/.test(effort) ? Number.parseInt(effort, 10) : 999;
    let reason;
    if (type !== 'CODE_SMELL' || !safeRules.has(rule) || !['MINOR', 'INFO', 'MAJOR'].includes(severity)) reason = 'rule or risk';
    else if (!/^src\/(?:[\w-]+\/)*[\w-]+\.m?js$/.test(file) || /auth|crypto|secret|token|permission|security|generated|vendor|payment/i.test(file)) reason = 'protected path';
    else if (!Number.isInteger(line) || line < 1 || minutes > 30) reason = 'location or effort';
    return { key, rule, file, component, line, minutes, reason };
  }).sort((a, b) => a.minutes - b.minutes || a.key.localeCompare(b.key));
}
