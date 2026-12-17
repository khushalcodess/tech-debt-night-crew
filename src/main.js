import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { git, hash } from './agents/fixer.js';
import { rank } from './agents/scout.js';
import { services } from './integrations/services.js';
import { createCrew } from './omega/crew.js';
import { shift } from './omega/shift.js';

const env = process.env;
const defaultRepo = 'khushalcodess/tech-debt-night-crew';
const mode = process.argv[2] ?? 'scout';
const id = process.argv[3] ?? new Date().toISOString().replace(/[:.]/g, '-');
function requireThat(ok, message) { if (!ok) throw Error(message); }

function settings() {
  const repo = env.TARGET_REPO || defaultRepo;
  const config = { repo, target: resolve(env.TARGET_PATH || '.'),
    project: env.SONAR_PROJECT || 'khushalcodess_tech-debt-night-crew',
    organization: env.SONAR_ORGANIZATION || 'khushalcodess',
    sonar: env.SONAR_HOST_URL || 'https://sonarcloud.io',
    publish: env.PUBLISH_DRAFTS === repo, once: mode === 'once' };
  requireThat(['scout', 'once', 'night'].includes(mode) && /^[a-z0-9][a-z0-9_-]{0,60}$/i.test(id), 'Invalid mode or run ID');
  requireThat(/^[\w-]+\/[\w.-]+$/.test(repo) && !repo.endsWith('.') &&
    ['https://sonarcloud.io', 'https://sonarqube.us'].includes(config.sonar), 'Unsupported target or Sonar host');
  requireThat(env.SONAR_TOKEN, 'Set SONAR_TOKEN');
  if (repo !== defaultRepo) requireThat(env.AUTHORIZED_TARGET === repo && env.TARGET_PATH && env.SONAR_PROJECT && env.SONAR_ORGANIZATION, 'Confirm eligible target and mapping');
  if (mode !== 'scout') {
    requireThat(env.TRUSTED_TARGET === repo && env.OMEGA_MODEL && env.OMEGA_MODEL_API_KEY &&
      /^https:\/\//.test(env.OMEGA_MODEL_BASE_URL), 'Check trusted target and Omega credentials');
    requireThat(!config.publish || env.GITHUB_TOKEN, 'Drafts need GITHUB_TOKEN');
    const remote = git(config.target, 'remote', 'get-url', 'origin').replace(/\.git$/, '');
    requireThat([`https://github.com/${repo}`, `git@github.com:${repo}`].includes(remote), 'Target remote mismatch');
    requireThat(!git(config.target, 'status', '--porcelain'), 'Target must be clean');
  }
  return config;
}

async function worker(config) {
  const output = resolve('runs', id);
  const dir = resolve('.state', id);
  mkdirSync(output, { recursive: true });
  mkdirSync(dir, { recursive: true });
  const lock = new DatabaseSync(resolve('.state', 'lock.db'));
  lock.exec('BEGIN EXCLUSIVE');
  try {
    const api = services({ ...config, sonarToken: env.SONAR_TOKEN, githubToken: env.GITHUB_TOKEN });
    const log = (event, data) => appendFileSync(join(output, 'events.jsonl'),
      JSON.stringify({ at: new Date().toISOString(), event, ...data }) + '\n', { flush: true });
    if (mode === 'scout') {
      const rows = rank(await api.issues('main'), config.project);
      log('read-only', { total: rows.length, eligible: rows.filter(i => !i.reason).length });
      console.table(rows.map(({ key, rule, file, minutes, reason }) => ({ key, rule, file, minutes, reason })));
      return true;
    }
    const file = join(dir, 'state.json');
    const identity = hash(JSON.stringify([config, env.OMEGA_MODEL, env.OMEGA_MODEL_BASE_URL]));
    const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {
      identity, start: new Date().toISOString(), restarts: -1, items: [], errors: 0,
      activeMs: 0, scans: 0, failures: 0, next: 0,
    };
    requireThat(identity === state.identity, 'Run settings changed');
    state.restarts++;
    function save(event, data) {
      writeFileSync(file + '.tmp', JSON.stringify(state), { flush: true });
      renameSync(file + '.tmp', file);
      log(event, data);
    }
    save('worker', { id, mode, target: config.repo, restarts: state.restarts });
    const decide = createCrew(dir, { model: env.OMEGA_MODEL, baseUrl: env.OMEGA_MODEL_BASE_URL,
      apiKey: env.OMEGA_MODEL_API_KEY }, save);
    return await shift({ state, config, api, save, decide, output, dir }, sleep);
  } finally { lock.close(); }
}

async function main() {
  const config = settings();
  if (mode !== 'night' || process.send) return worker(config);
  console.log(`Run ID: ${id}`);
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = await new Promise((resolveExit, reject) => {
      const child = fork(new URL(import.meta.url), [mode, id]);
      child.once('error', reject);
      child.once('exit', resolveExit);
    });
    if (code === 0 || code === 2) return code === 0;
    await sleep(5000);
  }
  return false;
}
try {
  if (!await main()) process.exitCode = 2;
} catch (error) {
  console.error(error.stack?.includes('requireThat (') ? error.message : 'Worker stopped: check permissions, connection, lock and run state.');
  process.exitCode = 1;
}
