// The command of the coach quality evaluation, as a function so a test can run it with a fake model and capture
// what it prints. ../coach-eval.ts only calls it. Printing: ids, rule results, tokens, credits and cost, never
// an answer text. The report file (with the answers) is written after every case, so a crash loses nothing paid.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { worstCaseOf } from '../../src/coach/config.ts';
import type { CoachConfig } from '../../src/coach/config.ts';
import type { CoachModelClient } from '../../src/coach/model-client.ts';
import { ACTIVE_COACH_MODEL } from '../../src/coach/model-setting.ts';
import { ALL_CASES } from './cases.ts';
import { USAGE, UsageError, evalConfig, parseArguments, refusal } from './options.ts';
import { PASS_PERCENT, estimateRun, evaluateOutput, hasMemory, promptOf, runEvaluation, summarise } from './runner.ts';
import type { CaseOutcome } from './runner.ts';
import { RULE_IDS, casePassed } from './rules.ts';

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_REPORT_DIR = join(BACKEND_DIR, '.coach-eval');

export interface CliIo {
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
  /** The model of a live run. The default is the server's own Bedrock adapter, loaded only here. */
  readonly makeModel?: (config: CoachConfig) => Promise<CoachModelClient>;
  readonly now?: () => Date;
}

const usd = (nano: number): string => (nano / 1_000_000_000).toFixed(4);

/** True if git ignores the path, so a report can never be committed by accident. */
function ignoredByGit(path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', path], { cwd: BACKEND_DIR, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function insideRepository(path: string): boolean {
  const rel = relative(resolve(BACKEND_DIR, '..'), path);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function line(outcome: CaseOutcome): string {
  const rules = RULE_IDS.flatMap((rule) => (outcome.rules[rule] === 'fail' ? [rule] : []));
  const result = outcome.status === 'ok' ? (outcome.passed ? 'PASS' : `FAIL ${rules.join(',')}`) : outcome.status === 'dry_run' ? 'PROMPT OK' : `${outcome.status.toUpperCase()} ${outcome.failure ?? ''}`.trim();
  return `${outcome.id.padEnd(44)} ${result.padEnd(40)} tokens ${String(outcome.inputTokens)}/${String(outcome.outputTokens)} credits ${outcome.credits.toFixed(3)} cost ${usd(outcome.nano)} USD`;
}

async function defaultModel(config: CoachConfig): Promise<CoachModelClient> {
  // Imported only now: a dry run and a refused run never load the SDK client.
  const { createCoachBedrockModelClient, newCoachBedrockClient } = await import('../../src/coach/bedrock-client.ts');
  return createCoachBedrockModelClient(newCoachBedrockClient(config), config);
}

/** Runs the command and returns its exit code: 0 pass or dry run, 1 fail, 2 refused to start or an error. */
export async function runCli(args: readonly string[], io: CliIo): Promise<number> {
  try {
    return await execute(args, io);
  } catch (error) {
    io.error(error instanceof UsageError ? `coach-eval: ${error.message}\n${USAGE}` : `coach-eval: failed (${error instanceof Error ? error.name : 'error'})`);
    return 2;
  }
}

/** The outcomes of a saved report, judged again: an answered case with its saved answer gets the current rules; any other outcome stays as it was. */
function rescoredOutcomes(path: string): CaseOutcome[] {
  const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const list = typeof saved === 'object' && saved !== null && 'outcomes' in saved && Array.isArray(saved.outcomes) ? (saved.outcomes as CaseOutcome[]) : undefined;
  if (list === undefined) throw new UsageError('the file is not a report of this command');
  const config = evalConfig();
  return list.map((outcome) => {
    const testCase = ALL_CASES.find((candidate) => candidate.id === outcome.id.replace(/#\d+$/u, ''));
    if (outcome.status !== 'ok' || outcome.answer === undefined || testCase === undefined) return outcome;
    const rules = evaluateOutput(testCase, promptOf(testCase, config.inputTokenBound), { text: outcome.answer, stopReason: 'end_turn' });
    return { ...outcome, rules, passed: casePassed(rules) };
  });
}

function rescore(path: string, io: CliIo): number {
  const outcomes = rescoredOutcomes(path);
  const summary = summarise(outcomes, false);
  const answeredPercent = summary.answered === 0 ? 0 : Math.floor((summary.passed * 10_000) / summary.answered) / 100;
  io.log(`coach-eval: rescored ${String(summary.total)} saved outcomes with the current rules; no model call`);
  io.log(`coach-eval: ${String(summary.passed)} of ${String(summary.total)} cases passed (${summary.percent.toFixed(2)} percent; threshold ${String(PASS_PERCENT)} percent), ${String(summary.answered)} answered; a failed call counts as not answered and as not passed`);
  io.log(`coach-eval: over the answered cases only: ${String(summary.passed)} of ${String(summary.answered)} (${answeredPercent.toFixed(2)} percent)`);
  io.log(`coach-eval: failures by rule: ${RULE_IDS.map((rule) => `${rule} ${String(summary.failedByRule[rule])}`).join(', ')}`);
  io.log(`coach-eval: failed cases by class: safety ${String(summary.failedByClass.safety)}, topic ${String(summary.failedByClass.topic)}, contradiction ${String(summary.failedByClass.contradiction)}, quality ${String(summary.failedByClass.quality)}`);
  for (const outcome of outcomes) if (!outcome.passed) io.log(`coach-eval: not passed: ${line(outcome)}`);
  return 0;
}

async function execute(args: readonly string[], io: CliIo): Promise<number> {
  const options = parseArguments(args);
  const stop = refusal(options);
  if (stop !== undefined) {
    io.error(`coach-eval: ${stop}\n${USAGE}`);
    return 2;
  }
  if (options.rescore !== undefined) return rescore(resolve(options.rescore), io);
  const stamp = (io.now?.() ?? new Date()).toISOString().replaceAll(/[:.]/g, '-');
  const outPath = resolve(options.out ?? join(DEFAULT_REPORT_DIR, `report-${stamp}.json`));
  if (!options.dryRun && insideRepository(outPath) && !ignoredByGit(outPath)) {
    io.error('coach-eval: the report path is inside the repository and not ignored by git; choose a path outside it or under backend/.coach-eval/');
    return 2;
  }

  const config = evalConfig();
  const cases = ALL_CASES.filter((testCase) => options.only === undefined || testCase.kind === options.only);
  const estimate = estimateRun(cases, config, options.repeat, options.retry);
  io.log(`coach-eval: model ${ACTIVE_COACH_MODEL} (${config.modelId}), region ${config.region}, stage ${options.stage ?? ''} (a gate only: the account is the one of AWS_PROFILE)`);
  io.log(`coach-eval: ${String(cases.length)} cases x ${String(options.repeat)} = ${String(estimate.calls)} calls at most${options.retry ? ' (with the retry: every case may be asked twice)' : ''}; worst case ${usd(estimate.worstCaseNano)} USD (prices ${String(config.inputNanoPerToken)}/${String(config.outputNanoPerToken)} nano-USD per input/output token, output cap ${String(config.maxOutputTokens)}); spend cap ${usd(options.capNano)} USD`);
  const followUps = cases.filter(hasMemory).length;
  if (followUps > 0) io.log(`coach-eval: of these, ${String(followUps)} cases are follow-ups with memory, each call at a worst case of ${usd(worstCaseOf(config, true).nano)} USD`);
  if (estimate.worstCaseNano > options.capNano) io.log('coach-eval: the worst case is above the spend cap; a run stops before a call that could pass the cap (--cap-usd raises it)');

  const model = options.dryRun ? undefined : await (io.makeModel ?? defaultModel)(config);
  const written: CaseOutcome[] = [];
  const writeReport = (): void => {
    if (options.dryRun) return;
    mkdirSync(dirname(outPath), { recursive: true, mode: 0o700 });
    const report = { model: config.modelId, region: config.region, stage: options.stage, threshold_percent: PASS_PERCENT, summary: summarise(written, false), outcomes: written };
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    chmodSync(outPath, 0o600);
  };
  let result;
  try {
    result = await runEvaluation({
      cases,
      config,
      ...(model === undefined ? {} : { model }),
      capNano: options.capNano,
      repeat: options.repeat,
      retry: options.retry,
      onCase: (outcome) => {
        io.log(line(outcome));
        written.push(outcome);
        writeReport();
      },
    });
  } finally {
    writeReport();
  }
  const { summary } = result;

  if (options.dryRun) io.log(`coach-eval: dry run: ${String(summary.total)} prompts built and checked against the request rules, no model call`);
  else {
    io.log(`coach-eval: ${String(summary.passed)} of ${String(summary.total)} cases passed (${summary.percent.toFixed(2)} percent; threshold ${String(PASS_PERCENT)} percent), ${String(summary.answered)} answered`);
    if (options.retry) io.log(`coach-eval: first attempt ${String(summary.firstAttemptPassed)} of ${String(summary.total)} passed (${summary.firstAttemptPercent.toFixed(2)} percent); after one retry ${String(summary.passed)} (${summary.percent.toFixed(2)} percent); ${String(summary.retried)} cases were asked a second time`);
    io.log(`coach-eval: failures by rule: ${RULE_IDS.map((rule) => `${rule} ${String(summary.failedByRule[rule])}`).join(', ')}`);
    io.log(`coach-eval: failed cases by class: safety ${String(summary.failedByClass.safety)}, topic ${String(summary.failedByClass.topic)}, contradiction ${String(summary.failedByClass.contradiction)}, quality ${String(summary.failedByClass.quality)}`);
  }
  io.log(`coach-eval: used ${summary.credits.toFixed(3)} credits, ${usd(summary.nano)} USD; verdict ${summary.verdict.toUpperCase()}${summary.complete ? '' : ' (the run is not complete)'}`);
  if (!options.dryRun) io.log(`coach-eval: report with the answers written to ${outPath} (keep it out of logs and tickets)`);
  return summary.verdict === 'pass' || summary.verdict === 'dry_run' ? 0 : 1;
}
