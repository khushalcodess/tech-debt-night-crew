export function services(config, request = fetch) {
  const { project, organization, repo, sonarToken, githubToken } = config;
  async function json(url, token, body) {
    const response = await request(url, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return response.json();
  }
  const sonar = (path, params) => json(`${config.sonar}/api/${path}?${new URLSearchParams(params)}`, sonarToken);
  const github = (path, body) => json(`https://api.github.com/repos/${repo}/${path}`, githubToken, body);

  async function issues(branch) {
    const rows = [];
    for (let p = 1; ; p++) {
      const page = await sonar('issues/search', { componentKeys: project, organization,
        branch, resolved: false, ps: 100, p });
      const total = page.paging?.total ?? page.total;
      if (!Number.isInteger(total) || !Array.isArray(page.issues) || page.paging?.pageIndex !== p ||
          page.issues.some(i => i.project !== project || !i.key)) throw Error('invalid issue page');
      rows.push(...page.issues);
      if (rows.length === total && new Set(rows.map(i => i.key)).size === total) return rows;
      if (!page.issues.length || rows.length >= total || p >= 100) throw Error('incomplete issue scan');
    }
  }
  async function analysis(branch) {
    const { analyses } = await sonar('project_analyses/search', { project, branch, ps: 1 });
    return analyses?.[0];
  }
  async function gate(item) {
    const current = await analysis(item.branch);
    if (!item.sha || current?.revision !== item.sha || !current.key) return 'pending';
    const { projectStatus } = await sonar('qualitygates/project_status', { analysisId: current.key });
    item.analysis = current.key;
    item.gate = projectStatus?.status;
    if (item.gate === 'ERROR') return 'gate-failed';
    if (item.gate !== 'OK') return 'pending';
    const open = await issues(item.branch);
    if ((await analysis(item.branch))?.key !== current.key) return 'pending';
    if (open.some(i => i.key === item.key || (i.rule === item.rule && i.component === item.component))) {
      return 'issue-remains';
    }
    const pr = await github(`pulls/${item.pr}`);
    return pr.state === 'open' && pr.head.sha === item.sha && pr.base.ref === 'main'
      ? 'verified-for-review' : 'unverified';
  }
  async function draft(item, save) {
    const query = new URLSearchParams({ head: `${repo.split('/')[0]}:${item.branch}`, base: 'main', state: 'all' });
    const matches = await github(`pulls?${query}`);
    let pr = matches[0];
    if (!pr) {
      if (item.creating) throw Error('ambiguous PR creation');
      item.creating = true;
      save('draft-intent');
      pr = await github('pulls', { head: item.branch, base: 'main', draft: true,
        title: `Night Crew: ${item.rule} (${item.key})`, body: 'Tests passed locally. Awaiting independent SonarQube verification and human review.' });
    }
    if (pr.head.sha !== item.sha || pr.state !== 'open' || !Number.isInteger(pr.number)) throw Error('PR mismatch');
    item.pr = pr.number;
    item.url = `https://github.com/${repo}/pull/${pr.number}`;
    save('draft-found', { pr: item.pr });
  }
  return { issues, analysis, gate, draft };
}
