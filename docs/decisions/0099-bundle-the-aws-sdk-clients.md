# 0099 Bundle the AWS SDK clients into every function

- Status: accepted (lead, ADR 0014; recommended by the assessment, item C9)
- Date: 2026-12-14
- Decided by: lead, task M19-T26 (batch `q-backend-1b`)

## Context

`backend/scripts/build.ts` kept every `@aws-sdk/*` import external except `@aws-sdk/s3-presigned-post` and `@aws-sdk/core`, on the reasoning that the `nodejs22.x` runtime ships the SDK v3 clients. So production ran whatever SDK version the runtime had that month, while the tests ran the version pinned in `package.json` (3.1185.0). A runtime update could change behaviour between a green test run and a deploy, and nothing in the repo pinned or checked it. `@aws-sdk/s3-presigned-post` signed with the runtime's `S3Client` while its helpers came from the bundle.

## Decision

1. **Bundle the clients that are used**, tree-shaken by esbuild, at the exact versions in `package.json` (`client-bedrock-runtime`, `client-cognito-identity-provider`, `client-dynamodb`, `client-s3`, `client-sqs`, `client-ssm`, `lib-dynamodb`, `s3-presigned-post`). `build.ts` no longer lists any external SDK package. The only external package left is `sharp` (native; carried as `node_modules` next to the pictures bundle, ADR 0090).
2. The esbuild settings live in `backend/scripts/bundle-options.ts`, used by `build.ts` and by `backend/test/scripts/bundle.test.ts`, so the test checks what ships. The test fails when an SDK package in `package.json` is in no bundle, when one is not pinned to an exact version or the SDK packages differ in version, when any bundle still imports an SDK or Smithy package at run time, when anything but `sharp` is external, and when a bundle grows past a size limit (2.5 MB for any, 1.2 MB for the nightly job).
3. No change to IAM, the functions' memory or timeouts, or any resource: no new cost (invariant 5).

## Measured: bundle size (bytes, minified `index.mjs`, 2026-12-14, before is `main`)

| Function | Before | After |
|---|---|---|
| api | 1,180,709 | 1,797,117 |
| pictures | 1,182,157 | 1,798,696 |
| admin-capture | 690,907 | 1,280,432 |
| admin-capture-worker | 653,582 | 1,267,166 |
| admin-tutorials | 630,012 | 1,109,082 |
| coach | 624,066 | 1,105,915 |
| admin-read | 610,412 | 1,103,592 |
| admin-write | 604,497 | 1,099,601 |
| tutorials-read | 599,964 | 1,173,951 |
| nightly-aggregates | 592,661 | 942,551 |
| admin-highlight | 563,324 | 913,589 |
| highlight-daily | 540,822 | 889,948 |
| apple-idp | 458,257 | 864,439 |
| health | 353 | 353 |

Every bundle grows by 0.35 to 0.62 MB. All fourteen load in Node 22 (`import()` of each file) without a missing module. The largest, api and pictures, stay under 1.8 MB, far below Lambda's 50 MB zipped limit.

## Cold start: not measured here

The author has no AWS access, so cold start is **not measured**. To be measured by the lead after the dev deploy (ADR 0054): `Init Duration` in the REPORT line of a cold `cupmark-dev-api` and `cupmark-dev-nightly-aggregates` invocation, before (main) and after, and the pictures function's heap before a picture is decoded (the constant in `src/pictures/image.ts` says about 85 to 100 MB). Expectation, not a result: a larger file to parse (about 0.5 MB) against no module resolution into the runtime's SDK directory; the net effect is usually small either way. If the measured init time of the api function is worse by more than 100 ms, reopen this ADR (options: lazy `import()` of the rarely used clients such as Bedrock and Cognito, or the alternative below).

## Alternatives

- **Keep the runtime's SDK and pin its version range in a test.** Rejected: the runtime's SDK version is not readable from the repository or from CI, so such a test could only pin what it cannot see; it would turn into a check that fails after an AWS runtime update with nothing in our code to change. Bundling makes the shipped code equal to the tested code.
- **A Lambda layer with the SDK.** Rejected: one more artefact to version and deploy for no gain over bundling.

## Risks

- A bundled SDK is not patched by AWS runtime updates; Dependabot updates of the pinned versions (M0-T8) are now how a SDK fix reaches production.
- ESM bundling of the SDK relies on `mainFields: ['module', 'main']` and the Node `require` banner already in the build; both stay.
- Cold start and the pictures function's memory budget are unmeasured until the dev deploy.
