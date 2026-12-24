// Structural tests of the coach code (M15-T5 to T7; ADR 0078 points 7 and 9): what it may touch
// and what nothing else may touch. They read the sources, like the capture analysis tests.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts') && !name.startsWith('generated'))
  .map((name) => join(SRC, name));
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const matching = (pattern: RegExp): string[] => files.filter((f) => pattern.test(code(f))).map(rel).sort();
const coachFiles = files.filter((f) => rel(f).startsWith('coach/')).map(rel);

describe('the coach code', () => {
  it('has the files this test is about', () => {
    expect([...coachFiles].sort()).toEqual(
      ['coach/answer.ts', 'coach/api.ts', 'coach/bedrock-client.ts', 'coach/brew.ts', 'coach/config.ts', 'coach/content-checks.ts', 'coach/dialin.ts', 'coach/limits.ts', 'coach/memory.ts', 'coach/model-client.ts', 'coach/model-setting.ts', 'coach/numbers.ts', 'coach/patterns.ts', 'coach/prompt.ts', 'coach/question.ts', 'coach/review.ts', 'coach/shop-order.ts', 'coach/shop.ts', 'coach/store.ts'].sort(),
    );
  });

  it('reaches the model through the AWS SDK in its adapter only, and makes the adapter in the coach function only', () => {
    expect(matching(/@aws-sdk\/client-bedrock-runtime/)).toEqual(['admin/analysis/bedrock-client.ts', 'coach/bedrock-client.ts']);
    expect(matching(/\bnewCoachBedrockClient\(|\bcreateCoachBedrockModelClient\(/)).toEqual(['coach/bedrock-client.ts', 'handlers/coach.ts']);
    for (const name of coachFiles) expect(code(join(SRC, name)), name).not.toMatch(/\bfetch\(|https?:\/\/|openai|api[_-]?key|secretsmanager|client-sqs|client-s3/i);
  });

  it('logs nothing but the one log line of the coach function (ids, codes and numbers)', () => {
    for (const name of coachFiles) {
      const consoleCalls = code(join(SRC, name)).match(/console\.\w+\(/g) ?? [];
      expect(consoleCalls, name).toEqual(name === 'coach/api.ts' ? ['console.log('] : []);
    }
    expect(code(join(SRC, 'coach', 'api.ts'))).toContain('console.log(JSON.stringify(entry))');
  });

  it('builds and writes the coach keys in the coach repository alone', () => {
    expect(matching(/\bcoachStateKey\b|\bcoachSpendKey\b|\bcoachBrakeKey\b/)).toEqual(['repository/coach-repository.ts', 'repository/keys.ts']);
    expect(matching(/new CoachRepository\b/)).toEqual(['handlers/coach.ts']);
  });

  it('the API function has no model client and no coach store (the coach function serves the routes): only the review store for deletions and the coach rating, with the switch and the model id', () => {
    const api = code(join(SRC, 'handlers', 'api.ts'));
    // The old session records are deleted by the API function (PUT /profile, DELETE /account). The rating (ADR 0117) calls no model.
    const allowed = /\bCoachReviewRepository\b|coach-review-repository\.ts|\bcoachReview\b|coachRating: \{.*\},|COACH_SWITCH_PARAMETER_ENV|\bcoachSwitch\b|\bACTIVE_COACH_PROFILE_ID\b|coach\/model-setting\.ts/g;
    expect(api.replace(allowed, '')).not.toMatch(/coach|bedrock/i);
    expect(api).toContain('coachReview: new CoachReviewRepository({ client, tableName })');
  });

  it('reads the user only from the token', () => {
    const api = code(join(SRC, 'coach', 'api.ts'));
    expect(api).toMatch(/userIdFromEvent\(event\)/);
    for (const name of coachFiles) expect(code(join(SRC, name)), name).not.toMatch(/pathParameters|queryStringParameters|\.sub\b|user_id/);
  });

  it('names no global or non-EU inference profile', () => {
    for (const name of coachFiles) expect(code(join(SRC, name)), name).not.toMatch(/['"`](global|us|apac|us-gov)\.anthropic/);
  });
});
