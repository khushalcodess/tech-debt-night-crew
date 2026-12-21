# Tech Debt Night Crew

Four cooperating Omega agents for the Night Shift hackathon. They turn SonarQube Cloud findings into small, testable JavaScript changes for **human review**. There is no merge or PR approval action. The default command only reads issues. This repo is MIT licensed.

## Before you run

Use Node.js 24.14.0, Git, Windows PowerShell 5.1 and a trusted machine. Run from the project root. The lockfile pins `@future-agi/omega-core`, `@future-agi/omega-sdk` and `@future-agi/omega-memory` at 1.5.0. Do not install the cookbook's internal workspace aliases. Only `once` and `night` need the global Omega CLI. Read-only `scout` and the offline tests do not.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
# Only if .env does not already exist:
Copy-Item .env.example .env
```

Supply secrets through the environment or the ignored `.env` file. Never paste them into prompts, commit them, or publish raw checkpoints. Use a least-privilege Sonar token with Browse access. Check that the configured Sonar region, organization, project and Git remote describe the same repository. The defaults are `khushalcodess`, `khushalcodess_tech-debt-night-crew` and `khushalcodess/tech-debt-night-crew` on EU Cloud. Set `SONAR_HOST_URL` for US Cloud if appropriate.

```powershell
# Read-only, no model, Tirion, Git writes or GitHub token needed
npm.cmd start -- scout
```

A successful empty result is not proof of a fix. Check the project has a recent analysis. API errors are not converted into empty backlogs. Vortex activation is unavailable; this project does not activate or simulate Vortex. Use only independently permitted API access. If your organization requires Vortex or other unavailable controls, stop here.

## Local rehearsal and overnight operation

1. Review the target and its tests. Set `TARGET_PATH` to a clean checkout with a local `main` matching the latest Sonar analysis revision. The project must already be committed and analyzed. The worker never fetches or updates `main`. For another repository set `TARGET_REPO`, `TARGET_PATH`, `SONAR_PROJECT`, `SONAR_ORGANIZATION`, and `AUTHORIZED_TARGET` (exact owner/repo). Confirm ownership, permission and hackathon eligibility first. Use only a trusted repo with no employer code or data.
2. Inspect the machine's Git hooks, credential helpers and Tirion permissions. Check `tirion --help` on PATH. Tirion must have a working, already authorized noninteractive provider. Its restricted child environment does not inherit this application's tokens. No tooling should have permission to bypass branch protection or required checks. Run in a dedicated low-privilege environment: a Git worktree and Omega LocalSandbox are **not an OS security boundary**. Target tests execute code as the worker's OS user. Don't run untrusted code or put secrets in the target.
3. Use the Windows npm installation of `@future-agi/omega` (tested CLI version 1.4.1, launcher `%APPDATA%\npm\node_modules\@future-agi\omega\omega-launch.cjs`). Check `omega auth status` under the account running the worker. If needed, use `omega login openai --oauth` and complete the CLI's consent flow. Never copy OAuth tokens into `.env`. Remove old `OMEGA_MODEL`, `OMEGA_MODEL_BASE_URL` and `OMEGA_MODEL_API_KEY` settings; they are not used. Issue metadata and candidate diffs are sent to the model and can appear in local process arguments; Tirion can read target code. Confirm data handling, subscription terms and rate limits. Set `TRUSTED_TARGET` to the exact owner/repo only after review. Leave `PUBLISH_DRAFTS` blank.
4. Rehearse with a unique ID. Unlike `scout`, **both commands below use live, potentially billable agents and can create local branches and commits**. Use different IDs for separate runs. Keep the machine awake, plugged in and online.

```powershell
npm.cmd start -- once rehearsal-01
# Only after reviewing the rehearsal and authorizing the overnight cost:
npm.cmd start -- night shift-01
```

`once` makes one selection at most. `night` schedules a scan five minutes after each cycle, for seven hours of observed worker runtime (about 84 cycles if work is short). Even empty scans call Scout; do not treat idle time or an empty backlog as proof of productive work. Check the backlog before spending money. Interrupt with Ctrl+C. Repeat the same command with the same ID and settings to resume. A completed ID only regenerates the report. Use `runs/<id>/events.jsonl`, `report.md` and `report.json` to check actual work, waits, restarts and outcomes. Review failed items even when the schedule completes successfully.

### Optional draft publishing

Only with separate permission, set `PUBLISH_DRAFTS` to the exact owner/repo, `GITHUB_TOKEN` with pull request read/write access, and configure noninteractive Git HTTPS credentials for that repo separately. Use a new run ID. Git pushes only the candidate SHA to `refs/heads/night-crew/...` without force. GitHub draft creation follows passing tests and review; it can trigger CI and does **not** imply approval. No PR is merged. Keep publication disabled unless branch protections, tests and the analysis workflow are trusted.

The target must provide **full branch analysis** for `night-crew/*` with the Git SHA exposed as `revision` in Sonar's analysis history, plus gate lookup by analysis ID. PR-only new-code analysis cannot prove an old issue disappeared. Configure these through the authorized target administrator; this project does not install CI or modify gates. Check availability in your plan and region. A missing or unsupported branch analysis stays pending/unverified. `once` does not poll after draft creation; use `night` for subsequent checks. Gatekeeper requires a matching SHA, `OK` gate, no remaining open finding under the same rule on the file, stable analysis ID, and matching open PR head. This is a conservative proxy, not proof of semantic correctness or resolution on `main`.

## Execution and recovery

- **Scout** paginates open issues, restricts work to a small JavaScript maintainability rule allowlist in `src/`, ranks by effort and asks Omega to select one of up to ten candidates. Risky paths, high severity and estimates over 30 minutes are skipped. No safe selection means that batch is skipped. Each issue is considered once per run.
- **Fixer** asks Omega for a strategy, creates an isolated branch/worktree and sends one task on stdin via `CommandSubagentRunner` to `tirion --prompt - --format jsonl --prompt-permission-mode fail-on-ask`. A permission request is not automatically granted. The ten-minute timeout or an ambiguous delegation blocks the item.
- **Gatekeeper** rejects unrelated files, large changes, missed issue lines and common suppressions. Omega reviews the patch. The target must support `node --test --test-reporter=tap` in a fresh worktree with dependencies already resolvable; zero passes or a failing exit blocks the change. No dependency scripts are installed in a target. A tested local commit is still `local-unverified`.
- **Reporter** renders deterministic evidence even when the optional model suggestion fails. Counts describe recorded issues, not merged fixes. Pending items are revisited each cycle. The `scout` command only prints a table and logs counts.

The SDK defines the four agents. Core runs checkpointed workflows and owns Scout's run-local file memory. Before each model call the provider checks `omega auth status --json` for a configured OpenAI OAuth login. It uses `omega run --backend openai --model openai/codex/gpt-5.6-terra` with a temporary, tool-free spec, no CLI memory, MCP or learned skills, and an environment that excludes API keys. There is no paid API fallback. Missing OAuth, timeouts or CLI failures fail the decision; check the CLI login and plan limits before retrying. Tirion's separate authorization and costs are unchanged. Use a new run ID when migrating from API-key runs; their saved settings are incompatible and their checkpoints are not rewritten. JavaScript enforces transitions and permissions. The design adapts [Omega 39](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs) for checkpoint events and resume, [41](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs) for persisted due times (Node scheduler instead of cron/CLI), and [52](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/52-supervise-cli-subagents/index.mjs) for command delegation.

`.state/<id>/state.json` is replaced atomically after workflow checkpoints and side-effect receipts. A local SQLite exclusive lock prevents concurrent workers from this checkout. The night supervisor retries a crashed worker up to three times; five consecutive cycle errors suspend the run. A machine or supervisor restart needs the same command again. Runtime accounting excludes process downtime and caps long sampling gaps. Never edit state to claim time. Local state and logs are ignored, not encrypted. Keep them private and review any evidence before sharing.

Completed decisions, tests and commits are reused. Recovery checks the worktree, commit digest, remote ref and existing PR before retrying. An uncertain edit or missing PR after a recorded creation intent is held for manual inspection, not blindly retried. An interrupted read or unacknowledged model call can repeat. Do not delete `.state` while worktrees exist. Inspect `git worktree list` and preserve unfinished changes before removing reviewed worktrees. A new run does not overwrite an existing candidate branch.

## Evidence and limits

`npm.cmd test` runs offline tests using temporary Git repositories, real Omega with a stubbed model transport, a killed child and saved checkpoint, and simulated service responses. They do not certify live connectivity or six hours of autonomy. No submission evidence is bundled. Before submission verify the [event rules](https://www.wemakedevs.org/hackathons/nightshift/rules), public repository, event-created project, unchanged passing event gate on `main`, at least six unattended hours of authentic logs and a demo of at most three minutes including Tirion and real crash recovery. Never use test fixtures as live evidence.
