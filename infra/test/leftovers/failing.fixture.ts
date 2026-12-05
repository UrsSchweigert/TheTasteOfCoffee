// Not part of `npm test` (no .test.ts name): test/leftovers.test.ts runs it. It synthesises
// both kinds of test app and then fails, naming the folders CDK wrote to.
import { it } from 'vitest';
import { githubOidcApp, testApp } from '../helpers.ts';

it('synthesises and then fails on purpose', () => {
  const outdirs = [testApp().app, githubOidcApp().app].map((app) => app.synth().directory);
  throw new Error(`deliberate failure; synthesised into ${JSON.stringify(outdirs)}`);
});
