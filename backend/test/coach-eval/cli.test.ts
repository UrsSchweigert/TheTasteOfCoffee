// The command run in process with a fake model: what it prints, what it writes and how it ends. No network.
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse } from '../../src/coach/model-client.ts';
import { runCli } from '../../scripts/coach-eval/cli.ts';
import { BREW_CASES } from '../../scripts/coach-eval/cases.ts';
import { COST_FLAG } from '../../scripts/coach-eval/options.ts';

const SECRET_WORDS = 'Your espresso tasted too sour and PLANTEDMARKER, which usually means the coffee was under-extracted. Grinding finer, using hotter water and brewing for longer all let the water pull more out of the coffee.';

function capture(makeModel?: () => Promise<CoachModelClient>): { log: string[]; err: string[]; io: Parameters<typeof runCli>[1] } {
  const log: string[] = [];
  const err: string[] = [];
  return { log, err, io: { log: (t) => { log.push(t); }, error: (t) => { err.push(t); }, ...(makeModel === undefined ? {} : { makeModel }) } };
}

const answering: CoachModelClient = {
  explain: (request: CoachModelRequest): Promise<CoachModelResponse> =>
    Promise.resolve({
      text: request.user.startsWith('BAGS') ? JSON.stringify({ topic: 'tasting', candidate_positions: [1], text: SECRET_WORDS }) : JSON.stringify({ topic: 'preparation', change_ids: ['grind_finer'], text: SECRET_WORDS }),
      stopReason: 'end_turn',
      usage: { inputTokens: 700, outputTokens: 120 },
    }),
};

describe('the command with a fake model', () => {
  it('prints no answer text, writes the report with it (mode 0600) and exits 1 when answers fail', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'coach-eval-'));
    const out = join(dir, 'sub', 'report.json');
    const { log, err, io } = capture(() => Promise.resolve(answering));
    const code = await runCli(['--stage', 'dev', COST_FLAG, '--only', 'dialin', '--out', out], io);
    expect([...log, ...err].join('\n')).not.toMatch(/PLANTEDMARKER|under-extracted/);
    expect(log.join('\n')).toMatch(/verdict FAIL/);
    expect(code).toBe(1);
    expect(readFileSync(out, 'utf8')).toContain('PLANTEDMARKER');
    expect(statSync(out).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, 'sub')).mode & 0o777).toBe(0o700);
  });

  it('runs only the brew cases with --only brew, in a dry run that builds every prompt and calls no model', async () => {
    let made = false;
    const { log, io } = capture(() => {
      made = true;
      return Promise.resolve(answering);
    });
    const code = await runCli(['--stage', 'dev', '--dry-run', '--only', 'brew'], io);
    expect(code).toBe(0);
    expect(made).toBe(false);
    const lines = log.join('\n');
    expect(lines).toContain(`${String(BREW_CASES.length)} cases x 1 = ${String(BREW_CASES.length)} calls at most`);
    expect(lines).toMatch(/worst case 0\.\d{4} USD/);
    expect(lines).toContain(`dry run: ${String(BREW_CASES.length)} prompts built`);
    expect(lines).not.toMatch(/dialin-|shop-/);
  });

  it('tightens the mode of an existing report file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'coach-eval-'));
    const out = join(dir, 'report.json');
    writeFileSync(out, '{}', { mode: 0o644 });
    await runCli(['--stage', 'dev', COST_FLAG, '--only', 'shop', '--cap-usd', '0.01', '--out', out], capture(() => Promise.resolve(answering)).io);
    expect(statSync(out).mode & 0o777).toBe(0o600);
  });

  it('keeps the results already paid for when the model crashes the run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'coach-eval-'));
    const out = join(dir, 'report.json');
    let calls = 0;
    const crashing: CoachModelClient = { explain: (r) => (++calls === 3 ? Promise.reject(new TypeError('boom')) : answering.explain(r)) };
    const { io } = capture(() => Promise.resolve(crashing));
    await runCli(['--stage', 'dev', COST_FLAG, '--only', 'dialin', '--out', out], io);
    expect((JSON.parse(readFileSync(out, 'utf8')) as { outcomes: unknown[] }).outcomes.length).toBeGreaterThanOrEqual(3);
  });

  it('refuses the cost flag on a stage other than dev, before any model is made', async () => {
    let made = false;
    const { err, io } = capture(() => {
      made = true;
      return Promise.resolve(answering);
    });
    expect(await runCli(['--stage', 'prod', COST_FLAG], io)).toBe(2);
    expect(await runCli([COST_FLAG], io)).toBe(2);
    expect(made).toBe(false);
    expect(err.join('\n')).toMatch(/stage must be dev/);
  });

  it('ends with 2 on an unexpected error, naming only the error class', async () => {
    const { err, io } = capture(() => Promise.reject(new RangeError('SECRET detail')));
    expect(await runCli(['--stage', 'dev', COST_FLAG], io)).toBe(2);
    expect(err.join('')).toContain('RangeError');
    expect(err.join('')).not.toContain('SECRET');
  });

  it('refuses a report path inside the repository that git does not ignore', async () => {
    const { err, io } = capture(() => Promise.resolve(answering));
    expect(await runCli(['--stage', 'dev', COST_FLAG, '--out', join(process.cwd(), 'not-ignored-report.json')], io)).toBe(2);
    expect(err.join('')).toMatch(/not ignored by git/);
  });
});
