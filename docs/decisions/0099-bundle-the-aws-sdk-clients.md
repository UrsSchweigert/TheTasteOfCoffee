# 0099 Bundle the AWS SDK clients into every function

- Status: accepted (lead, ADR 0014; recommended by the assessment, item C9)
- Date: 2026-12-14
- Decided by: lead, task M19-T26 (batch `q-backend-1`)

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

## Cold start: measured on dev (2026-12-15)

`Init Duration` from the REPORT lines of `cupmark-dev-api` and `cupmark-dev-nightly-aggregates` (CloudWatch Logs, `filter-log-events`).
- **api, before the bundle** (1 to 14 December, one value per cold start, daily medians): 635 to 721 ms; for 14 December before the deploy, median 721 ms (30 cold starts).
- **api, after the bundle** (five parallel cold starts of the deployed version on 15 December): 495 to 504 ms. About 200 ms better, not worse.
- **nightly-aggregates**: before (10 to 14 December, one run a night) 400 to 552 ms, median about 415 ms; after (the run of 15 December, 03:04): 500 ms. One sample, about 85 ms above the median and inside the daily spread (400 to 552), below the 100 ms limit; the next nightly runs add samples.
- Memory of the api function: 144 to 152 MB before, 148 to 151 MB after (same).
- Not measured: the pictures function's heap before a picture is decoded (needs a picture upload on dev; left to the owner's next device check). The constant in `src/pictures/image.ts` stays as it is.

The limit "more than 100 ms worse for the api" is not reached, so this ADR is not reopened.

## Alternatives

- **Keep the runtime's SDK and pin its version range in a test.** Rejected: the runtime's SDK version is not readable from the repository or from CI, so such a test could only pin what it cannot see; it would turn into a check that fails after an AWS runtime update with nothing in our code to change. Bundling makes the shipped code equal to the tested code.
- **A Lambda layer with the SDK.** Rejected: one more artefact to version and deploy for no gain over bundling.

## Risks

- A bundled SDK is not patched by AWS runtime updates; Dependabot updates of the pinned versions (M0-T8) are now how a SDK fix reaches production.
- ESM bundling of the SDK relies on `mainFields: ['module', 'main']` and the Node `require` banner already in the build; both stay.
- The api cold start is about 200 ms shorter; the pictures function's memory budget is still unmeasured.
