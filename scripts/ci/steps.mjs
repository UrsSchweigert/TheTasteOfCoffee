#!/usr/bin/env node
// The one list of checks that ci.yml and scripts/local-check.sh both run (M19-T43).
//
//   node scripts/ci/steps.mjs run <id>      run one step of scripts/ci/steps.json (ci.yml does this)
//   node scripts/ci/steps.mjs list <group>  print `dir|localIf|cmd` per step of a local-check group
//
// `run` executes the command in the step's directory with `bash -eo pipefail`, as GitHub does,
// and exits with its status. No dependencies. scripts/ci/steps.test.mjs fails on drift.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadSteps(repoRoot = root) {
  return JSON.parse(readFileSync(join(repoRoot, 'scripts', 'ci', 'steps.json'), 'utf8'));
}

const RUN_LINE = /^\s*node scripts\/ci\/steps\.mjs run ([a-z0-9-]+)\s*$/;

/** The ids a `run` script of ci.yml asks for, in order. */
export function referencedIds(run) {
  return run.split('\n').map((l) => RUN_LINE.exec(l)?.[1]).filter(Boolean);
}

/** A `run` script with each `node scripts/ci/steps.mjs run <id>` line replaced by that step's command. */
export function expandStepRuns(run, steps = loadSteps().steps) {
  return run
    .split('\n')
    .map((line) => {
      const id = RUN_LINE.exec(line)?.[1];
      return id === undefined ? line : (steps.find((s) => s.id === id)?.cmd ?? line);
    })
    .join('\n');
}

/**
 * Differences between the list, the parsed ci.yml (`ci`), and the local plan (`plan`: [{dir, cmd}]).
 * Jobs in `macOnlyJobs` are not compared (their steps need Xcode and are local-only by design).
 * @returns {string[]} one sentence per difference; empty when there is none
 */
export function findDrift({ list, ci, plan, macOnlyJobs = ['ios', 'ios-newest'] }) {
  const out = [];
  const byId = new Map(list.steps.map((s) => [s.id, s]));
  for (const s of list.steps) {
    if (!Array.isArray(s.ciJobs) || s.ciJobs.length === 0) out.push(`${s.id}: ciJobs is empty (a local-only command belongs in localOnly, with a reason)`);
  }
  for (const a of [...list.ciOnly, ...list.localOnly]) {
    if (typeof a.reason !== 'string' || a.reason.trim().length < 10) out.push(`allowlist entry without a reason: ${a.name ?? a.cmd}`);
  }
  const seenRefs = new Set();
  const ciOnlyUsed = new Set();
  for (const [jobId, job] of Object.entries(ci.jobs)) {
    if (macOnlyJobs.includes(jobId)) continue;
    for (const step of job.steps ?? []) {
      if (typeof step.run !== 'string') continue;
      const ids = referencedIds(step.run);
      for (const id of ids) {
        const entry = byId.get(id);
        if (!entry) out.push(`${jobId}: step "${step.name}" runs unknown id ${id}`);
        else if (!entry.ciJobs.includes(jobId)) out.push(`${jobId}: step "${step.name}" runs ${id}, which lists ciJobs ${entry.ciJobs.join(',')}`);
        else seenRefs.add(`${jobId}/${id}`);
      }
      if (ids.length > 0) continue;
      const allowed = list.ciOnly.findIndex((a) => a.job === jobId && a.name === step.name);
      if (allowed < 0) out.push(`${jobId}: step "${step.name}" is in ci.yml but neither in steps.json nor in its ciOnly allowlist`);
      else ciOnlyUsed.add(allowed);
    }
  }
  for (const s of list.steps) {
    for (const jobId of s.ciJobs ?? []) if (!seenRefs.has(`${jobId}/${s.id}`)) out.push(`${s.id}: ci.yml job ${jobId} does not run it`);
  }
  list.ciOnly.forEach((a, i) => {
    if (!ciOnlyUsed.has(i)) out.push(`stale ciOnly entry: ${a.job} / ${a.name}`);
  });
  const key = (dir, cmd) => `${dir}\u0000${cmd}`;
  const planKeys = new Set(plan.map((p) => key(p.dir, p.cmd)));
  for (const s of list.steps) if (!planKeys.has(key(s.dir, s.cmd))) out.push(`${s.id}: local-check.sh does not run (${s.dir}) ${s.cmd}`);
  const known = new Set([...list.steps.map((s) => key(s.dir, s.cmd)), ...list.localOnly.map((a) => key(a.dir, a.cmd))]);
  for (const p of plan) if (!known.has(key(p.dir, p.cmd))) out.push(`local-check.sh runs (${p.dir}) ${p.cmd}, which is neither in steps.json nor in its localOnly allowlist`);
  for (const a of list.localOnly) if (!planKeys.has(key(a.dir, a.cmd))) out.push(`stale localOnly entry: ${a.cmd}`);
  return out;
}

function main(argv) {
  const [verb, arg] = argv;
  const list = loadSteps();
  if (verb === 'run' && arg) {
    const step = list.steps.find((s) => s.id === arg);
    if (!step) {
      console.error(`steps: unknown step id ${arg}`);
      return 2;
    }
    const r = spawnSync('bash', ['-eo', 'pipefail', '-c', step.cmd], { cwd: join(root, step.dir), stdio: 'inherit' });
    return r.status ?? 1;
  }
  if (verb === 'list' && arg) {
    for (const s of list.steps.filter((x) => x.group === arg)) console.log(`${s.dir}|${s.localIf ?? '-'}|${s.cmd}`);
    return 0;
  }
  console.error('usage: steps.mjs run <id> | list <group>');
  return 2;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
