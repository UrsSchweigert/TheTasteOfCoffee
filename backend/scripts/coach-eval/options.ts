// The command line and the configuration of the coach quality evaluation. Pure, so a test can check that the
// run refuses without its explicit flags. Nothing here reads the environment except through the arguments.
import { coachConfigOf } from '../../src/coach/config.ts';
import type { CoachConfig, CoachConfigJson } from '../../src/coach/config.ts';
import { ACTIVE_COACH_PROFILE_ID } from '../../src/coach/model-setting.ts';

/** The flag a live run needs: the run costs money. */
export const COST_FLAG = '--yes-this-costs-money';
export const DEFAULT_CAP_USD = 1;
export const MAX_REPEAT = 3;

/**
 * The dev stage's COACH_CONFIG (infra/src/coach.ts and infra/src/coach-model.ts): the output cap, the input bound
 * and the active model's prices. A test compares these numbers with the infra files, so a change there shows here.
 */
export const EVAL_CONFIG_JSON: CoachConfigJson = {
  region: 'eu-central-1',
  model_id: ACTIVE_COACH_PROFILE_ID,
  max_output_tokens: 500,
  input_token_bound: 1500,
  output_weight: 5,
  allowance_paid_credits: 500,
  allowance_trial_credits: 150,
  window_credits: 6,
  window_seconds: 180,
  day_credits: 60,
  spacing_seconds: 10,
  global_cap_usd_cents: 200,
  warn_percent: 80,
  input_nano_usd_per_token: 1100,
  output_nano_usd_per_token: 5500,
  api_timeout_ms: 29_000,
  model_timeout_ms: 20_000,
  brake_failures: 5,
  brake_window_seconds: 60,
  brake_seconds: 300,
  brew_window_credits: 12,
  brew_window_seconds: 180,
  brew_day_credits: 100,
  brew_step_cap: 12,
  brew_session_seconds: 10_800,
};

export function evalConfig(): CoachConfig {
  return coachConfigOf(EVAL_CONFIG_JSON);
}

export interface Options {
  readonly dryRun: boolean;
  readonly confirmed: boolean;
  readonly stage: string | undefined;
  readonly capNano: number;
  readonly repeat: number;
  readonly out: string | undefined;
  readonly only: 'dialin' | 'shop' | 'brew' | undefined;
  /** Ask a case whose answer the server's form check drops once more, as the server does (default off). */
  readonly retry: boolean;
  /** A saved report to judge again with the current rules: no model call, no AWS, no cost. */
  readonly rescore: string | undefined;
}

export class UsageError extends Error {
  public override readonly name = 'UsageError';
}

const NANO_PER_USD = 1_000_000_000;

/** The options of the command line, or a UsageError. Unknown arguments are refused. */
export function parseArguments(args: readonly string[]): Options {
  let dryRun = false;
  let confirmed = false;
  let stage: string | undefined;
  let capNano = DEFAULT_CAP_USD * NANO_PER_USD;
  let repeat = 1;
  let out: string | undefined;
  let only: Options['only'];
  let retry = false;
  let rescore: string | undefined;
  const value = (index: number, name: string): string => {
    const next = args[index + 1];
    if (next === undefined || next.startsWith('--')) throw new UsageError(`${name} needs a value`);
    return next;
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === COST_FLAG) confirmed = true;
    else if (arg === '--stage') stage = value(index++, arg);
    else if (arg === '--cap-usd') {
      const usd = Number(value(index++, arg));
      if (!Number.isFinite(usd) || usd <= 0 || usd > 100) throw new UsageError('--cap-usd must be a number above 0 and at most 100');
      capNano = Math.round(usd * NANO_PER_USD);
    } else if (arg === '--repeat') {
      repeat = Number(value(index++, arg));
      if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_REPEAT) throw new UsageError(`--repeat must be a whole number from 1 to ${String(MAX_REPEAT)}`);
    } else if (arg === '--retry') retry = true;
    else if (arg === '--rescore') rescore = value(index++, arg);
    else if (arg === '--out') out = value(index++, arg);
    else if (arg === '--only') {
      const kind = value(index++, arg);
      if (kind !== 'dialin' && kind !== 'shop' && kind !== 'brew') throw new UsageError('--only is dialin, shop or brew');
      only = kind;
    } else throw new UsageError('unknown argument');
  }
  return { dryRun, confirmed, stage, capNano, repeat, out, only, retry, rescore };
}

/** Why the run must not start, or undefined. A dry run costs nothing and needs only the stage. */
export function refusal(options: Options): string | undefined {
  if (options.rescore !== undefined) return options.dryRun || options.confirmed ? 'a rescore reads a saved report only: do not pass --dry-run or the cost flag with it' : undefined;
  if (options.stage !== 'dev') return 'the stage must be dev: pass --stage dev';
  if (!options.dryRun && !options.confirmed) return `this run calls the model and costs money: pass ${COST_FLAG} to start it, or --dry-run to only check the prompts`;
  return undefined;
}

export const USAGE = `usage: node backend/scripts/coach-eval.ts --stage dev (--dry-run | ${COST_FLAG}) [--cap-usd 1] [--repeat 1] [--only dialin|shop|brew] [--retry] [--out <file>]
       node backend/scripts/coach-eval.ts --rescore <report.json>
  --stage dev is a gate only; the AWS account is the one of AWS_PROFILE (the script does not check it).
  --retry asks a case once more when the server's form check would drop its answer for a reason it retries (the server's one retry); the report then gives the first-attempt pass rate and the rate after the retry, and the worst case is doubled.
  --only brew runs the brew step cases alone (every method with a tutorial, safety steps, edge numbers, abuse probes); a full brew pass has a worst case below the default cap.
  --rescore reads a saved report and judges its saved answers again with the current rules; it makes no model call, needs no AWS and no stage, costs nothing, and counts a failed call as not answered.
  --repeat N asks every case N times; each repeat counts as a case. Exit codes: 0 pass or dry run, 1 fail, 2 refused or error.`;
