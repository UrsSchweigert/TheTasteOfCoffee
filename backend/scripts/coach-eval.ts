// Operator script: the coach quality evaluation (ADR 0078, addendum on the evaluation set). It costs money, is never
// run by CI or by `npm test`, and needs the operator's AWS profile in the environment (AWS_PROFILE). See cli.ts.
//
//   node backend/scripts/coach-eval.ts --stage dev --dry-run
//   node backend/scripts/coach-eval.ts --stage dev --yes-this-costs-money [--cap-usd 1] [--repeat 1] [--only dialin|shop] [--out <file>]
import { runCli } from './coach-eval/cli.ts';

process.exitCode = await runCli(process.argv.slice(2), {
  log: (text) => {
    console.log(text);
  },
  error: (text) => {
    console.error(text);
  },
});
