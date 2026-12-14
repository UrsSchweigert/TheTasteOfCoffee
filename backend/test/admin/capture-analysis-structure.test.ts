// Structural tests of the capture analysis code (M11-T6, M11-T8): what it may touch and what
// nothing else may touch. They read the sources, like capture-structure.test.ts.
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
const only = (pattern: RegExp, allowed: readonly string[]): void => {
  expect(files.filter((f) => pattern.test(code(f))).map(rel).sort()).toEqual([...allowed].sort());
};
const analysisFiles = files.filter((f) => rel(f).startsWith('admin/analysis/')).map(rel);

describe('the capture analysis code', () => {
  it('has the files this test is about', () => {
    expect([...analysisFiles].sort()).toEqual(
      ['admin/analysis/bedrock-client.ts', 'admin/analysis/config.ts', 'admin/analysis/instruction.ts', 'admin/analysis/mapping.ts', 'admin/analysis/model-client.ts', 'admin/analysis/runner.ts'].sort(),
    );
  });

  it('reaches the model through the AWS SDK in one file only, and no other service or third party', () => {
    // The AI coach (M15-T5, ADR 0078) has its own adapter; test/coach/structure.test.ts holds its rules.
    only(/@aws-sdk\/client-bedrock-runtime/, ['admin/analysis/bedrock-client.ts', 'coach/bedrock-client.ts']);
    for (const name of analysisFiles) {
      // No network call of its own, no other vendor, no search service (ADR 0088 answer 3), no key.
      expect(code(join(SRC, name)), name).not.toMatch(/\bfetch\(|https?:\/\/|openai|deepseek|api[_-]?key|secretsmanager|client-ssm|client-sqs|process\.env/i);
    }
  });

  it('writes no vocabulary and no catalogue: it takes no repository that could (only a bean lookup by barcode)', () => {
    const runner = code(join(SRC, 'admin', 'analysis', 'runner.ts'));
    expect(runner).toMatch(/Pick<Repository, 'getBeanByBarcode'>/);
    for (const name of analysisFiles) expect(code(join(SRC, name)), name).not.toMatch(/createBean|CuratedStore|AdminWriteRepository|writeFile|PutCommand|TransactWriteCommand/);
  });

  it('builds the analysis keys in the analysis repository alone, and the model text in nothing else', () => {
    only(/\banalysisRunKey\b|\banalysisRunBagKey\b|\banalysisSpendKey\b|\banalysisConfirmationKey\b|\bcaptureProposalKey\b|\bcaptureProposalTextKey\b|\banalysisRunPartition\b/, ['repository/analysis-repository.ts', 'repository/keys.ts']);
    only(/PREFIX\.captureProposalText|CAPTURE_PROPOSAL_TEXT/, ['repository/analysis-repository.ts', 'repository/keys.ts']);
  });

  it('never logs a body, a token, a photo or a model answer: no console call and no logged response', () => {
    for (const name of analysisFiles) {
      const text = code(join(SRC, name));
      expect(text, name).not.toMatch(/console\./);
      expect(text, name).not.toMatch(/log\([^)]*\b(response|output|reading|mapped|maker|bytes|images)\b/);
    }
  });

  it('names no global or non-EU inference profile outside the check that refuses it', () => {
    for (const file of files) {
      if (rel(file) === 'admin/analysis/config.ts') continue;
      expect(code(file), rel(file)).not.toMatch(/['"`](global|us|apac|us-gov)\.anthropic/);
    }
    expect(code(join(SRC, 'admin', 'analysis', 'config.ts'))).toMatch(/NON_EU_PROFILE/);
  });

  it("the app's routes and handlers know nothing of the analysis or the model", () => {
    for (const file of files.filter((f) => rel(f).startsWith('api/') || rel(f) === 'handlers/api.ts')) {
      expect(code(file), rel(file)).not.toMatch(/admin\/analysis|analysis-repository|bedrock|CAPTURE_PROPOSAL|ModelClient/i);
    }
  });

  it("serves the analysis routes in the capture routes module only, with the contract's operation ids and methods", () => {
    const contract = readFileSync(join(SRC, '..', '..', 'contracts', 'admin.openapi.yaml'), 'utf8');
    const text = code(join(SRC, 'admin', 'capture-api.ts'));
    for (const [id, method] of [
      ['adminStartAnalysisDryRun', 'post'],
      ['adminStartAnalysis', 'post'],
      ['adminGetRun', 'get'],
      ['adminListCaptureProposals', 'get'],
    ] as const) {
      expect(text).toContain(`operation: '${id}', method: '${method.toUpperCase()}'`);
      const at = contract.indexOf(`operationId: ${id}`);
      expect(at, id).toBeGreaterThan(0);
      expect(contract.slice(contract.lastIndexOf('\n    ', at - 1) - 10, at), id).toMatch(new RegExp(`${method}:`));
    }
  });
});
