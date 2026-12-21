import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

// Pin the ChatGPT account endpoint, not the metered OpenAI API endpoint.
export const modelRoute = 'openai/codex/gpt-5.6-terra';
const execute = promisify(execFile);

export function oauthProvider(run = execute, source = process.env, { retainIn, timeoutMs = 90000 } = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 90000) {
    throw RangeError('Invalid Omega CLI timeout');
  }
  const env = { OMEGA_NO_UPDATE_CHECK: '1' };
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'PATH', 'SystemRoot',
    'TEMP', 'TMP', 'OMEGA_HOME', 'OMEGA_PROFILE']) {
    if (source[key]) env[key] = source[key];
  }
  // Invoke npm's installed bin directly: no shell, .cmd quoting, or inherited API keys.
  const cli = join(env.APPDATA, 'npm', 'node_modules', '@future-agi', 'omega', 'omega-launch.cjs');
  return {
    id: 'crew', supports: ['text'],
    async generate({ messages, signal }) {
      // Keep project .env files, MCP config and learned skills out of the CLI invocation.
      const cwd = await mkdtemp(join(retainIn ?? tmpdir(), 'night-omega-'));
      // One deadline for status and inference. Kill even a child that ignores SIGTERM.
      const deadline = AbortSignal.timeout(timeoutMs);
      const options = { cwd, env, windowsHide: true, maxBuffer: 256 * 1024, killSignal: 'SIGKILL',
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline };
      try {
        options.signal.throwIfAborted();
        const status = await run(process.execPath, [cli, 'auth', 'status', '--json'], options);
        const openai = JSON.parse(status.stdout).vendors.filter(entry => entry.vendor === 'openai');
        if (openai.length !== 1 || openai[0].configured !== true || openai[0].authMode !== 'oauth') {
          throw Error('OAuth unavailable');
        }
        const instructions = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
        const input = messages.filter(m => m.role !== 'system').map(({ role, content }) => ({ role, content }));
        const spec = { id: 'decision', name: 'decision', model: modelRoute, instructions,
          memory: { enabled: false, scopes: [] }, sandbox: { mode: 'none' } };
        await writeFile(join(cwd, 'omega.agent.json'), JSON.stringify(spec), { mode: 0o600 });
        options.signal.throwIfAborted();
        const { stdout } = await run(process.execPath, [cli, 'run', '--spec', 'omega.agent.json',
          '--backend', 'openai', '--model', modelRoute, '--no-mcp', '--no-learned-skills',
          '--input', JSON.stringify(input)], options);
        const content = stdout.trim();
        if (!content) throw Error('Empty model response');
        return { content };
      } catch {
        // Child errors can include argv, stdout and stderr. Never persist those in checkpoints.
        if (deadline.aborted) throw Error('Omega CLI timed out');
        throw Error('Omega CLI OAuth check or model request failed');
      } finally {
        // Retain only our own CLI artifacts for diagnostics. Omega must still release its locks.
        if (retainIn === undefined) {
          await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        }
      }
    },
  };
}
