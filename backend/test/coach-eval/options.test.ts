// The command line refuses to start a paid run without its explicit flag and the dev stage; and the run's
// configuration, files and reach are what the ADR says. The script is never part of CI or of `npm test`.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACTIVE_COACH_MODEL } from '../../src/coach/model-setting.ts';
import { COST_FLAG, EVAL_CONFIG_JSON, UsageError, evalConfig, parseArguments, refusal } from '../../scripts/coach-eval/options.ts';

const BACKEND = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROOT = join(BACKEND, '..');
const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), 'utf8');

describe('the arguments', () => {
  it('refuse a live run without the cost flag and any run without the dev stage', () => {
    expect(refusal(parseArguments([]))).toMatch(/stage must be dev/);
    expect(refusal(parseArguments(['--stage', 'prod', COST_FLAG]))).toMatch(/stage must be dev/);
    expect(refusal(parseArguments(['--stage', 'dev']))).toMatch(/costs money/);
    expect(refusal(parseArguments(['--stage', 'dev', '--cap-usd', '2']))).toMatch(/costs money/);
    expect(refusal(parseArguments(['--stage', 'dev', COST_FLAG]))).toBeUndefined();
  });

  it('let a dry run start with the dev stage alone', () => {
    expect(refusal(parseArguments(['--stage', 'dev', '--dry-run']))).toBeUndefined();
    expect(refusal(parseArguments(['--dry-run']))).toMatch(/stage must be dev/);
  });

  it('default to a cap of 1 USD, one pass and no other filter', () => {
    expect(parseArguments(['--stage', 'dev'])).toMatchObject({ capNano: 1_000_000_000, repeat: 1, only: undefined, out: undefined });
    expect(parseArguments(['--only', 'brew'])).toMatchObject({ only: 'brew' });
    expect(parseArguments(['--cap-usd', '0.25', '--repeat', '2', '--only', 'shop', '--out', 'x.json'])).toMatchObject({ capNano: 250_000_000, repeat: 2, only: 'shop', out: 'x.json' });
  });

  it('--rescore needs no stage and no cost flag, and refuses to be mixed with a live or dry run', () => {
    expect(refusal(parseArguments(['--rescore', 'report.json']))).toBeUndefined();
    expect(refusal(parseArguments(['--rescore', 'report.json', COST_FLAG]))).toMatch(/saved report only/);
    expect(refusal(parseArguments(['--rescore', 'report.json', '--dry-run']))).toMatch(/saved report only/);
    expect(() => parseArguments(['--rescore'])).toThrow(UsageError);
  });

  it('--retry is off by default and on with the flag', () => {
    expect(parseArguments(['--stage', 'dev']).retry).toBe(false);
    expect(parseArguments(['--stage', 'dev', '--retry']).retry).toBe(true);
  });

  it('refuse unknown arguments and bad values', () => {
    for (const args of [['--yes'], ['--cap-usd'], ['--cap-usd', '0'], ['--cap-usd', 'abc'], ['--cap-usd', '1000'], ['--repeat', '0'], ['--repeat', '9'], ['--only', 'other'], ['--stage', '--dry-run']]) {
      expect(() => parseArguments(args), args.join(' ')).toThrow(UsageError);
    }
  });
});

describe('the configuration', () => {
  it('is the server model setting in the approved region, with the prices of the active model', () => {
    const config = evalConfig();
    expect(config.region).toBe('eu-central-1');
    expect(config.modelId).toMatch(/^eu\./);
    expect(config.inputNanoPerToken).toBe(1100);
    expect(config.outputNanoPerToken).toBe(5500);
  });

  it('keeps the numbers of the dev stage in infra: the output cap, the input bound and the active model prices', () => {
    const coach = read('infra', 'src', 'coach.ts');
    expect(coach).toContain(`max_output_tokens: ${String(EVAL_CONFIG_JSON.max_output_tokens)},`);
    expect(coach).toContain(`input_token_bound: ${String(EVAL_CONFIG_JSON.input_token_bound)},`);
    expect(coach).toContain(`output_weight: ${String(EVAL_CONFIG_JSON.output_weight)},`);
    const models = read('infra', 'src', 'coach-model.ts');
    expect(models).toContain(`ACTIVE_COACH_MODEL: CoachModelName = '${ACTIVE_COACH_MODEL}'`);
    const block = new RegExp(`'${ACTIVE_COACH_MODEL}': \\{[^}]*inputNanoUsdPerToken: (\\d+),[^}]*outputNanoUsdPerToken: (\\d+),`).exec(models);
    expect(block?.slice(1).map(Number)).toEqual([EVAL_CONFIG_JSON.input_nano_usd_per_token, EVAL_CONFIG_JSON.output_nano_usd_per_token]);
  });
});

describe('the script stays out of CI and off the network in tests', () => {
  it('is named in no workflow, no package script and no other source file', () => {
    for (const name of readdirSync(join(ROOT, '.github', 'workflows'))) expect(read('.github', 'workflows', name), name).not.toMatch(/coach-eval/);
    const scripts = (JSON.parse(readFileSync(join(BACKEND, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(JSON.stringify(scripts)).not.toMatch(/coach-eval/);
    expect(readFileSync(join(ROOT, 'scripts', 'local-check.sh'), 'utf8')).not.toMatch(/coach-eval/);
    const sources = readdirSync(join(BACKEND, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    for (const file of sources) expect(readFileSync(join(BACKEND, 'src', file), 'utf8'), file).not.toMatch(/coach-eval/);
  });

  it('loads the Bedrock adapter only inside the command line, after the flag check', () => {
    for (const file of ['cases.ts', 'options.ts', 'rules.ts', 'runner.ts']) {
      expect(readFileSync(join(BACKEND, 'scripts', 'coach-eval', file), 'utf8'), file).not.toMatch(/bedrock|@aws-sdk|\bfetch\(|https?:\/\//i);
    }
    const cli = readFileSync(join(BACKEND, 'scripts', 'coach-eval', 'cli.ts'), 'utf8');
    expect(readFileSync(join(BACKEND, 'scripts', 'coach-eval.ts'), 'utf8')).not.toMatch(/bedrock/i);
    expect(cli).not.toMatch(/^import .*bedrock/m);
    expect(cli.indexOf("await import('../../src/coach/bedrock-client.ts')")).toBeGreaterThan(-1);
    expect(cli.indexOf('await (io.makeModel ?? defaultModel)(config)')).toBeGreaterThan(cli.indexOf('refusal(options)'));
  });

  it('prints no answer text: the console lines hold ids, rules, tokens, credits and cost', () => {
    const cli = readFileSync(join(BACKEND, 'scripts', 'coach-eval', 'cli.ts'), 'utf8');
    expect(cli).not.toMatch(/io\.\w+\([^)]*\b(?:answer|text|response)\b/);
    expect(cli).not.toMatch(/console\.\w+\([^)]*\b(?:answer|text|response)\b/);
  });

  it('keeps the default report folder out of git', () => {
    expect(() => execFileSync('git', ['check-ignore', '-q', join(BACKEND, '.coach-eval', 'report-x.json')], { cwd: BACKEND, stdio: 'ignore' })).not.toThrow();
  });
});

describe('the command', () => {
  const run = (...args: string[]): { status: number | null; out: string } => {
    const done = spawnSync(process.execPath, [join(BACKEND, 'scripts', 'coach-eval.ts'), ...args], { cwd: BACKEND, encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } });
    return { status: done.status, out: `${done.stdout}${done.stderr}` };
  };

  it('refuses to start without its flags, before any model call', () => {
    expect(run('--stage', 'dev').status).toBe(2);
    expect(run(COST_FLAG).status).toBe(2);
    expect(run('--stage', 'prod', COST_FLAG).status).toBe(2);
    expect(run('--stage', 'staging', COST_FLAG, '--dry-run').status).toBe(2);
    expect(run('--stage', 'dev', '--unknown').status).toBe(2);
  });

  it('prints the worst-case cost up front and checks every prompt in a dry run, with no AWS profile', () => {
    const done = run('--stage', 'dev', '--dry-run');
    expect(done.status).toBe(0);
    expect(done.out).toMatch(/worst case \d\.\d{4} USD/);
    expect(done.out).toMatch(/dry run: \d+ prompts built/);
  });
});
