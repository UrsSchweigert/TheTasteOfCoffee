#!/usr/bin/env node
// Waits for the CI run of one commit and says how it ended (next-task skill, "Waiting").
//
// The Mac session has no pull request subscriptions, so the lead starts this as a background
// command right after a push, or after a merge with the merge commit's sha, and is woken when it
// exits. It polls the commit's check runs through `gh api` (read only) until `ci-ok` and
// every other job of ci.yml has completed, then prints one line per job and, for a job that did
// not succeed, its failed steps and its link.
//
// Usage: node scripts/wait-checks.mjs <40-hex commit sha> [--timeout-min <n>] [--poll-s <n>]
//   --timeout-min  give up after this many minutes (default 120: the ios job's own limit plus
//                  queueing)
//   --poll-s       seconds between two reads (default 30)
//
// Exit codes:
//   0  ci-ok concluded `success` on this commit: the CI condition for a merge holds
//   1  ci-ok concluded anything else but skipped or cancelled (a job failed or timed out)
//   2  usage, or gh failed five times in a row
//   3  ci-ok was skipped or cancelled: the run was cancelled or a newer push superseded it.
//      This is NOT a pass (GitHub counts a skipped required check as passing): wait for a
//      full run on the current head commit
//   4  timeout: checks are still missing or running
//
// Only the jobs of ci.yml count (CI_JOBS; a test keeps the list equal to the workflow). Check
// runs of other workflows on the same commit are ignored: the deploy run of a merge waits for
// the owner's approval and would never complete. `ios-newest` is waited for and printed, but
// it is not part of ci-ok and never changes the exit code.
//
// WAIT_CHECKS_GH names another gh binary (the tests use a stub).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const CI_JOBS = ['changes', 'workflow-lint', 'contracts', 'ios', 'ios-newest', 'backend', 'infra', 'admin', 'whats-new', 'ci-ok'];

/**
 * @param {{name: string, status: string, conclusion: string | null, html_url?: string, id?: number}[]} checkRuns
 * @returns {{state: 'pending' | 'success' | 'failure' | 'cancelled', waitingFor: string[], jobs: {name: string, status: string, conclusion: string | null, html_url?: string, id?: number}[]}}
 */
export function summarise(checkRuns) {
  const jobs = [];
  for (const name of CI_JOBS) {
    // The API returns the latest attempt per name (filter=latest); if two remain, the newest id wins.
    const runs = checkRuns.filter((r) => r.name === name).sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
    if (runs.length > 0) jobs.push(runs[0]);
  }
  const ciOk = jobs.find((j) => j.name === 'ci-ok');
  const waitingFor = jobs.filter((j) => j.status !== 'completed').map((j) => j.name);
  if (!ciOk) waitingFor.push('ci-ok');
  if (waitingFor.length > 0) return { state: 'pending', waitingFor, jobs };
  if (ciOk.conclusion === 'success') return { state: 'success', waitingFor, jobs };
  if (ciOk.conclusion === 'skipped' || ciOk.conclusion === 'cancelled') return { state: 'cancelled', waitingFor, jobs };
  return { state: 'failure', waitingFor, jobs };
}

export const EXIT = { success: 0, failure: 1, usage: 2, cancelled: 3, timeout: 4 };

function gh(args) {
  return execFileSync(process.env.WAIT_CHECKS_GH ?? 'gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function failedSteps(jobId) {
  try {
    const job = JSON.parse(gh(['api', `repos/{owner}/{repo}/actions/jobs/${jobId}`]));
    return (job.steps ?? []).filter((s) => s.conclusion && !['success', 'skipped'].includes(s.conclusion)).map((s) => `${s.name} (${s.conclusion})`);
  } catch {
    return [];
  }
}

function report(sha, summary) {
  for (const job of summary.jobs) {
    const ok = job.conclusion === 'success' || job.conclusion === 'skipped';
    console.log(`wait-checks: ${job.name}: ${job.conclusion ?? job.status}${ok ? '' : ` ${job.html_url ?? ''}`}`);
    if (!ok && job.status === 'completed' && job.id !== undefined) {
      for (const step of failedSteps(job.id)) console.log(`wait-checks:   failed step: ${step}`);
    }
  }
  const text = {
    success: `ci-ok concluded success on ${sha}.`,
    failure: `ci-ok did not succeed on ${sha}. Read the failed job's log: gh run view --job <job id> --log-failed`,
    cancelled: `ci-ok was skipped or cancelled on ${sha}: not a pass. Wait for a full run on the current head commit.`,
    pending: `still waiting for ${summary.waitingFor.join(', ')} on ${sha}.`,
  }[summary.state];
  console.log(`wait-checks: ${text}`);
}

async function main(argv) {
  const usage = () => {
    console.error('usage: node scripts/wait-checks.mjs <40-hex commit sha> [--timeout-min <n>] [--poll-s <n>]');
    return EXIT.usage;
  };
  let sha;
  let timeoutMin = 120;
  let pollS = 30;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--timeout-min' || argv[i] === '--poll-s') {
      const n = Number(argv[i + 1]);
      if (!Number.isFinite(n) || n < 0) return usage();
      if (argv[i] === '--timeout-min') timeoutMin = n;
      else pollS = n;
      i += 1;
    } else if (sha === undefined && /^[0-9a-f]{40}$/.test(argv[i])) {
      sha = argv[i];
    } else {
      return usage();
    }
  }
  if (sha === undefined) return usage();

  const deadline = Date.now() + timeoutMin * 60_000;
  let ghFailures = 0;
  let lastWaiting = '';
  let summary = summarise([]);
  for (;;) {
    try {
      const body = JSON.parse(gh(['api', `repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100`]));
      ghFailures = 0;
      summary = summarise(body.check_runs ?? []);
    } catch (error) {
      ghFailures += 1;
      console.error(`wait-checks: gh failed (${ghFailures} of 5): ${String(error.stderr ?? error.message).trim().split('\n')[0]}`);
      if (ghFailures >= 5) return EXIT.usage;
    }
    if (summary.state !== 'pending') {
      report(sha, summary);
      return EXIT[summary.state];
    }
    // One line when what is waited for changes, not one per poll.
    const waiting = summary.waitingFor.join(', ');
    if (waiting !== lastWaiting) {
      console.log(`wait-checks: waiting for ${waiting}`);
      lastWaiting = waiting;
    }
    if (Date.now() >= deadline) {
      report(sha, summary);
      console.log(`wait-checks: gave up after ${timeoutMin} minutes.`);
      return EXIT.timeout;
    }
    await new Promise((resolve) => setTimeout(resolve, pollS * 1000));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
