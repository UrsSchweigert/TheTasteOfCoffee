# Cost estimate

AWS costs stay in single-digit USD a month up to 10,000 monthly active users, then sign-in dominates. All figures are approximate, in USD per month, and should be re-run in the AWS Pricing Calculator for Frankfurt.

The nightly job adds a table Scan (about 3 USD a month at 50,000 users, an order-of-magnitude figure accepted by the owner; re-run it in the Pricing Calculator) and one write per changed aggregate item plus one write and one delete per ranking item each night. That rewrite is bounded by the number of aggregate items (beans and methods) and rankings, not by the number of brews; the `AGG#` items are written only when changed (or to refresh their stamp), the ranking items are new every night. The Scan is included in the DynamoDB line below: the earlier figure of about 3 USD for requests and storage at 50,000 users did not contain it, so the line is raised by the Scan to about 6 USD (3 + 3), and the total from about 235 to about 238 (about 235 + 3). Both are estimates. The two failure alarms and their topic cost 0 USD while the flag `failureAlarms.enabled` is false (the default) and about 0.20 USD per stage per month as an estimate once it is on (ADR 0035, Addendum 2); they are not in the table.

The paid reads of M4 (community, rankings, top recipes; ADR 0046 point 7) are pay per request and add about 2 USD a month at 50,000 users (re-run in M4-T17; the DynamoDB line above and the total are raised by it, from about 238 to about 240). Basis: 10 to 20 percent of users paid (5,000 to 10,000), each reading 30 bean pages a month (up to 13 aggregate reads, eventually consistent at 0.5 read unit, plus the bean and the profile strongly consistent at 1 unit each: up to 8.5 units a page) and 10 ranking pages (the profile, one Query and up to 100 aggregates: about 51 units), so about 765 read units per paid user, 3.8 to 7.7 million units a month at about 0.16 USD per million (Frankfurt list price from memory, not re-checked, items assumed under 4 KB) is 0.6 to 1.2 USD, doubled for items above 4 KB. The 40 extra API requests per paid user add 0.2 to 0.4 million requests: under 0.5 USD in API Gateway and Lambda (inside the "about 4" and "about 1" lines). At 10,000 users (1,000 to 2,000 paid) the same arithmetic is under 0.5 USD. The TTL attribute and the new routes have no fixed fee.

The CoffeeDB pick flow (ADR 0067, M7-T25) adds no resource and no fixed fee: four routes on the existing API and API function, the existing table, and two standard Parameter Store parameters that the owner creates (no charge for standard parameters or their standard-throughput reads). ESTIMATE, not re-checked in the Pricing Calculator, at 50,000 users: if a fifth of the roughly 2 new bags per user a month are picked from CoffeeDB, that is 20,000 pick flows of about 5 requests each (countries, roasters, coffees, the coffee, `POST /beans`), plus the bean reads of those beans, so about 0.2 million extra API requests (about 0.20 USD in API Gateway). Lambda: up to 0.5 s on average at 256 MB (a cache miss waits for CoffeeDB, at most 3 s per call), about 25,000 GB-seconds, inside the free allowance or about 0.35 USD without it. DynamoDB: per request one or two cache reads, and on a miss one budget transaction (the hour budget, the pause and the caller's day counter) and the cache writes of one page with its way-back items; at most 800 misses an hour per stage by design, so at most about 0.6 million misses a month, about 10 write units each, about 6 million write units (a few USD at the very most; with the cache hit rate expected for a few hundred roasters, well under 1 USD), and the 24-hour cache items add almost no storage. Parameter reads: the switch is read at most once a minute per warm API instance (at most 10 in prod), about 0.4 million reads a month at most, free; the key is read with decryption once per cold start while the switch is on, a few thousand `aws/ssm` decrypts a month, inside the KMS free requests. Together under 1 USD a month at 50,000 users and under 0.10 USD at 10,000, inside the rounding of the lines below, so the table and the total are unchanged. CoffeeDB's own price is whatever the written agreement says (#242); while the switch is off nothing of this is spent beyond the route answering `not_available`.

The "New today" daily coffees (ADR 0073, M7-T101) add one route on the existing API function and one more standard Parameter Store switch that the lead sets by hand (`/cupmark/<stage>/coffeedb-daily-enabled`, read at most once a minute per warm instance, free): no new resource, no fixed fee, and the pick is one item per day in the existing table, so the table and the total are unchanged. ESTIMATE, not re-checked in the Pricing Calculator.

The roaster's description (ADR 0076, M7-T117) adds one standard Parameter Store switch set by hand (`/cupmark/<stage>/descriptions-enabled`, read at most once a minute per warm instance, free) and an `ssm:GetParameter` grant: no new resource, no fixed fee, so the table and the total are unchanged. To switch it off (the take-down path, also for cached answers, in effect within 60 seconds, no deploy), set the value to anything but `on`: `aws ssm put-parameter --region eu-central-1 --name /cupmark/<stage>/descriptions-enabled --type String --value off --overwrite`. Deleting the parameter also means off.

The picture function (ADR 0090, M7-T109) adds one Lambda for the tiles of CoffeeDB pictures of any size (1024 MB, arm64, 20 s, reserved concurrency; its 14-day log group), billed per use and only on a cache miss, as a copy is kept a day: a miss of a typical 8-megapixel picture is about 2 GB-seconds (about 0.00003 USD, mostly the wait for the shop), the worst one (a 50 MiB file that takes the whole 8 s fetch) about 9 GB-seconds (about 0.00012 USD); at a few hundred misses a day that is cents a month (ESTIMATE, the list price of about 0.0000133 USD a GB-second was not re-checked). No fixed fee, no provisioned concurrency; the API function stays at 256 MB, so the Lambda line above does not change.

The companion site hosting (ADR 0094, M18-T2) adds one private bucket (a few MB of files), one CloudFront distribution on the default domain (pay as you go, price class 100, no WAF, function, log or flat-rate plan) and the free managed headers and cache policies. ESTIMATE, not measured: 0 to 5 cents a month per stage at launch traffic (inside the always-free CloudFront allowance, to be checked against the first dev bill); no fixed fee. The prod certificate (M18-T7) is free.

The admin infrastructure (ADR 0048, M4-T38) adds no fixed fee: a second Cognito pool on the Lite plan with a handful of monthly active users (inside the free allowance; ESTIMATE, the allowance was not re-checked), a separate HTTP API and one Lambda billed per request at a few hundred requests a month, and the Lambda's 14-day log group (cents). No WAF, CloudFront, KMS key, Secrets Manager secret, provisioned concurrency or advanced security feature. At most a few cents a month; the cost to check against the first dev bill is the pool's price on the Lite plan for the first user.

The operator shop capture infrastructure (ADR 0088, M11-T10 and M11-T29) adds no fixed fee: one more Lambda billed per request (a few hundred requests a visit; ESTIMATE, cents a month), its 14-day log group, S3 storage for the stripped photos under `operator-captures/` (a visit of about 180 photos at 0.2 to 0.5 MB is 36 to 90 MB, kept at most 90 days: a fraction of a cent) and S3 requests (a few cents at most per visit), and one CORS rule and one lifecycle rule (free). The raw uploads live about 2 days. No model, no new table, no new bucket.

The capture analysis infrastructure (ADR 0088 points 9 to 13, M11-T19; built dark, not deployed) adds two standard SQS queues (`cupmark-<stage>-capture-analysis` and its dead-letter queue), one more Lambda (`cupmark-<stage>-admin-capture-worker`) and its 14-day log group, and one event source mapping. All of it is billed per request: SQS is about 0.40 USD per million requests after a free million a month (ESTIMATE; a bag is a send, a few receives and a delete, so a 50-bag run is a few hundred requests, far below the free tier); the worker is billed per invocation and per GB-second (a bag takes seconds to a minute; cents at most per run, the model call itself is the cost of ADR 0088's estimate and is not part of this task). No fixed fee, no provisioned concurrency, no customer-managed key (the queues use the SQS-managed key, free), no new alarm (the spend alarm and the dead-letter queue alarm are M11-T11 and add about 0.10 USD each a month as a standard CloudWatch alarm, to be stated there). The model permission is not part of this change.

The tutorials infrastructure (ADR 0092, M10-T18; built dark, not deployed) adds two Lambdas (`admin-tutorials`, `tutorials-read`) with 14-day log groups, twelve routes and one standard SSM parameter. All of it is billed per request or free: the app reads `GET /tutorials` once per day per phone at most (ETag, 304 when unchanged; ESTIMATE, a few thousand requests a month at 10,000 users, cents at most), the operator's edits are a handful of requests a week, the photos are about 13 hero and up to 97 step pictures at 0.1 to 0.3 MB (a few tens of MB; a fraction of a cent a month). A standard parameter has no fee. No fixed fee, no provisioned concurrency, no new bucket, no CloudFront distribution. Dark, the cost is zero beyond the log groups.

Assumptions: each active user makes 60 API calls and logs 8 brews a month; a brew causes about four write units in one transaction (the brew, its pointer and the shelf entry count; ADR 0010, ADR 0012) and no aggregate writes, because community aggregates are rebuilt by the nightly job (ADR 0035); label photos average 300 KB.

| Line item | 1,000 users | 10,000 users | 50,000 users |
| --- | --- | --- | --- |
| Cognito, Lite tier | 0 | 0 | about 220 |
| API Gateway HTTP API | under 0.10 | under 1 | about 4 |
| Lambda | 0 | 0 | about 1 |
| DynamoDB requests and storage, including the nightly Scan | under 0.10 | under 1 to about 2 | about 8 |
| Point-in-time recovery and exports | under 0.10 | under 0.50 | about 2 |
| S3 photos, backups and picture copies | under 0.10 | under 0.50 | about 2 |
| CloudWatch logs and alarms | under 0.50 | about 1 | about 4 |
| **Total** | **about 1** | **about 3 to 6** | **about 240** |

## How the figures were derived

- **Cognito:** [AWS lists](https://aws.amazon.com/cognito/pricing) a free tier of 10,000 monthly active users for direct and social sign-in on the Lite and Essentials tiers. Above that, a [published breakdown](https://builder.aws.com/content/3KlTXfJhkIuYFkyPkM2P16amtXC/sign-in-for-10000-users-at-dollar0-with-amazon-cognito) gives 0.0055 USD per user on Lite and 0.015 on Essentials. 40,000 billable users on Lite is 220 USD.
- **DynamoDB:** on-demand requests have no free allowance, but volumes are small. Point-in-time recovery is quoted at about [0.20 USD per GB-month](https://www.bytebase.com/blog/understanding-dynamodb-pricing/), and the table stays under a few GB.
- **Lambda, API Gateway, S3, CloudWatch:** estimated from memory of list prices, not re-checked.

## Costs outside AWS

- Apple Developer Program membership (yearly fee).
- App Store commission. Apple's [Small Business Program](https://developer.apple.com/app-store/small-business-program/) reduces it to 15%. Apple's [August 2026 EU terms](https://www.apple.com/newsroom/2026/08/apple-announces-changes-for-apps-in-the-european-union/) set 26% for In-App Purchase in the EU outside such programmes.
- A domain for the privacy policy and support address.
- Claude usage for the agent team that builds the app (subscription or API tokens).

## Break-even

At 19.99 EUR a year and 15% commission, one subscriber nets about 1.20 EUR a month after 19% German VAT. Four subscribers cover AWS at 10,000 users. At 50,000 users and 3% conversion, 1,500 subscribers bring in roughly 1,800 EUR a month against 235 USD of AWS cost.

## Cost guardrails

- AWS Budgets alerts at 10, 25 and 50 USD.
- Log retention set to 14 days; logs contain no payloads.
- Lambda reserved concurrency capped; API throttled per stage and per user.
- Photo bucket lifecycle: delete label photos 90 days after the bean is verified.
- Picture copy bucket (M7-T104): objects expire after 1 day, so it holds at most a day of small tiles (about 30 KB each); S3 requests and storage only, no fixed fee, no new line item above the S3 row.

## Sources

- [Amazon Cognito pricing](https://aws.amazon.com/cognito/pricing)
- [Amazon DynamoDB pricing](https://aws.amazon.com/dynamodb/pricing)
- [Open Food Facts API documentation](https://openfoodfacts.github.io/openfoodfacts-server/api)
- [Open Food Facts conditions of use](https://forum.openfoodfacts.org/t/conditions-to-use-the-open-food-facts-api/443)

These were read as search summaries on 24 November 2026, not opened in full.
