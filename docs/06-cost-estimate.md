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

The brew key by id (ADR 0103, M19-T76; the code is built behind the switch `brewKeyLayout`, off in both stages, M19-T77): a brew becomes one item keyed by its id, the pointer item goes, and no index is added. ESTIMATE, Frankfurt list prices from memory, not re-checked: each brew write costs 2 to 4 write units less than today (the pointer's transactional units go; a change of `brewed_at` is one update instead of a move), a read by id is 1 read instead of 2, and storage shrinks by about 0.25 KB per brew (the pointer): nothing measurable at today's dev data or at 100 times it, and at 50,000 users after a year about 0.6 USD a month less in writes and about 0.35 USD less in storage. The one-time migration is about 0.01 USD on dev and about 0.9 USD at 100 times dev. No new resource, no new per-write cost and no fixed fee (invariant 5); the table and the total are unchanged until the switch is turned on.

Assumptions: each active user makes 60 API calls and logs 8 brews a month; a brew causes about 8 write units in one transaction today (a transactional write costs 2 units per KB per item: the brew, its pointer, the shelf entry count and the change marker `SYNC#brews`, 4 items x 2; ADR 0010, ADR 0012, ADR 0101) and 6 in layout v2 (no pointer; ADR 0103), the earlier "about four" having left out the transaction's double charge and the marker, and no aggregate writes, because community aggregates are rebuilt by the nightly job (ADR 0035); label photos average 300 KB.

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

The AI coach is not in this table; it has its own estimate below, because its cost depends on how much people use it.

## AI coach (ESTIMATE)

Everything in this section is an ESTIMATE, not measured. The inputs come from ADR 0078 (its cost section, the addendum of 2026-12-09 and the implementation decisions of M15-T5 to T7) and from the code (`backend/src/coach/config.ts`). The Bedrock price is checked again at the dev deploy (M15-T9). The owner accepted the added cost when deciding on the coach (ADR 0078).

**Price.** Claude Haiku 5.5 through Bedrock's EU inference profile, about 0.11 USD per million input tokens and 0.55 USD per million output tokens (read by M15-T1). The list price the planning started from was 0.10 and 0.50 USD. The code counts money in whole nano-USD per token: 110 for input and 550 for output, the same in dev and prod. At both prices output costs 5 times input, which is why a token unit is input + 5 x output. The 1,500 input tokens of a typical answer are on the safe side: the largest prompt the code can build is about 860 tokens (implementation decision 6).

**Per credit and per answer.**

| | At the M15-T1 price (0.11 / 0.55) | At the list price (0.10 / 0.50) |
| --- | --- | --- |
| 1 credit (1,000 token units) | 0.00011 USD | 0.00010 USD |
| Typical answer: 1,500 input + 300 output tokens = 3,000 units, about 3 credits | 0.00033 USD | 0.00030 USD |
| Worst case reserved per answer: 1,500 + 5 x 400 = 3,500 units = 3.5 credits | 0.000385 USD | 0.00035 USD |
| Most one paying person can use: 500 credits a month | 0.055 USD | 0.050 USD |
| Most one trial person can use: 150 credits a month | 0.0165 USD | 0.015 USD |
| Typical paying person: 10 answers, 30 credits a month | 0.0033 USD | 0.0030 USD |

A failed, timed-out or dropped call is not charged to the person, but Bedrock may still bill it. Such calls are bounded by the day limit of 60 credits. Only if every call of an account failed or was dropped for a whole month would that account cause up to about 31 x 60 = 1,860 credits, about 0.20 USD. The global cap bounds that too.

**Monthly model cost by number of users.** Subscribers are 3 percent of monthly active users (the conversion goal of docs/03). Prices at the M15-T1 price. People in their trial month come on top (at most 0.0165 USD each); their number is not estimated here, and the global cap bounds them.

| | 1,000 users (30 subscribers) | 10,000 users (300) | 50,000 users (1,500) |
| --- | --- | --- | --- |
| Typical use, 30 credits per subscriber | about 0.10 | about 1 | about 5 |
| Full allowance, 500 credits per subscriber | about 1.65 | about 16.50 | 20 (the cap; full use would be 82.50, so the coach stops for everyone until the next month) |

**The global cap.** 20 USD a month in prod and 2 USD in dev, per UTC month. The counter is never below what was really spent (docs/05, "The coach function"), so the most the coach's model calls can cost in a month is 22 USD for both stages together, as long as the configured price matches Bedrock's. In prod, 20 USD cover about 360 people who use all 500 credits (20 / 0.055), or about 6,000 people at the typical 30 credits (20 / 0.0033). In dev, 2 USD cover about 36 and about 600. A warning comes at 80 percent of the cap (16 USD in prod, 1.60 USD in dev).

**Around the model.** The function is billed per request and per GB-second; a call waits seconds for the model. At the most answers the prod cap allows (about 60,000 typical answers, 20 / 0.00033) the requests, the function time and the table writes (a reservation transaction, a settlement and a spend change, roughly ten write units an answer) stay under about 1 USD; at typical use at 10,000 users, cents. The function is set to 256 MB (M15-T8), which the figure above assumes. The three coach items in the table are a few hundred bytes per person and per month.

**The alarm.** One alarm per stage at 80 percent of the cap (M15-T8), built from a metric filter on the coach's log lines with `spend_warning: true`. A standard CloudWatch alarm is about 0.10 USD a month (as for the capture analysis above; the first 10 alarms of the account are free). The filter's custom metric is billed at about 0.30 USD a month, but only in a month in which it receives a data point, which happens only once a stage's spend reaches 80 percent of its cap (ESTIMATE, CloudWatch list prices from memory). Both exist only while the stage flag `failureAlarms.enabled` is on. The function is 256 MB with a reserved concurrency cap (2 in dev, 5 in prod, free); the two switches are standard parameters (free).

**The session review records (M15-T19, built dark).** Only for people who switched the review on. One record per answer, under about 2 KB (ids, numbers and at most 600 characters of text), kept at most 30 days. Even if every answer the prod cap allows were recorded (about 60,000 a month), that is about 120 MB kept at a time and about 120,000 write units a month: a few cents of storage and well under 0.50 USD of writes (DynamoDB list prices from memory, not re-checked). No new table.

**Effect on the 5 USD goal (docs/03).** At 10,000 users and typical use the coach adds about 1 USD, so the total of about 3 to 6 USD becomes about 4 to 7 USD; the goal of under 5 USD is then met only at the low end. At full use the coach alone adds up to about 16.50 USD at 10,000 users, so the goal is not met. The hard ceiling is the global cap: at most 20 USD a month in prod plus about 2 USD in dev and the alarm. Revisit the caps after the first real bills (ADR 0078, Consequences).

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

The 15% commission below assumes enrolment in Apple's Small Business Program, which is still an open human task in docs/07. Without it, the EU terms of October 2026 take 26% (docs/08, commission section): net per yearly subscriber 29.99 / 1.19 x 0.74 = 18.65 EUR a year (1.55 EUR a month) and per monthly subscriber 3.99 / 1.19 x 0.74 = 2.48 EUR, so about 15% more subscribers are needed in the first year for each break-even figure here (15% applies again after year one, docs/08). At 29.99 EUR a year (ADR 0077) and 15% commission, one yearly subscriber nets about 1.79 EUR a month after 19% German VAT; at 3.99 EUR a month a monthly subscriber nets about 2.85 EUR. Four yearly subscribers cover AWS at 10,000 users. At 50,000 users and 3% conversion, 1,500 subscribers bring in roughly 2,700 EUR a month (all yearly) to 4,300 EUR (all monthly) against about 240 USD of AWS cost. All figures are estimates; dollars are counted as euros one to one for this rough check.

- Net per yearly subscriber: 29.99 / 1.19 (VAT) = 25.20 EUR; x 0.85 (Apple keeps 15%) = 21.42 EUR a year; / 12 = 1.79 EUR a month.
- Net per monthly subscriber: 3.99 / 1.19 = 3.35 EUR; x 0.85 = 2.85 EUR a month.
- 10,000 users: the table's upper figure of about 6 USD / 1.79 = 3.4, rounded up to four yearly subscribers (three monthly: 6 / 2.85 = 2.1). With the coach at typical use (about 7 USD, see "Effect on the 5 USD goal") it is still four (7 / 1.79 = 3.9); with the coach at full allowance (about 22.5 USD) it is about 13 (22.5 / 1.79 = 12.6, rounded up).
- 50,000 users: 1,500 x 1.79 = about 2,700 EUR; 1,500 x 2.85 = about 4,300 EUR. AWS of about 240 USD is covered by about 135 yearly subscribers (240 / 1.79 = 134.1, rounded up); with the coach at typical use (about 5 USD more, about 245 USD) about 137 (245 / 1.79 = 136.9, rounded up); with the coach at its prod cap of 20 USD, about 146 (260 / 1.79 = 145.3, rounded up), which is a ceiling because the cap is the most it can cost.
- Not counted here: the Apple Developer Program fee and the other costs outside AWS above, and people in their 30-day trial, who pay nothing.

## Cost guardrails

- AWS Budgets alerts at 10, 25 and 50 USD (M19-T11): one budget `cupmark-<stage>-monthly` per stage, notifying the stage's SNS topic. The first two budgets of an account are free (per account, so shared with other projects in it: if they already use them, each extra budget costs a few cents a month, ESTIMATE; with dev off only the prod budget exists); this adds no fixed monthly fee (invariant 5), no budget action and no resource with a standing price.
- Operational alarms (M19-T10): with `failureAlarms.enabled` on, a stage has 32 standard CloudWatch alarms (12 Lambda functions x Errors and Throttles = 24, 4 API Gateway alarms for the two APIs, 1 dead-letter queue alarm, and the 3 job alarms of ADR 0035 and ADR 0095). A standard alarm is about 0.10 USD a month beyond the 10 the account gets free (ESTIMATE; the free 10 are shared with every other project in the account and are used once). Prod alone: 32 alarms, about 2.20 USD a month with the free 10 still available, about 3.20 USD if none is left. Prod and dev both on: 64 alarms, about 5.40 USD. The owner approved alarms in prod on 2026-12-14 (about 2 to 4 USD); they stay off in dev and off in prod until M19-T12 turns the flag on. SNS publishing to a topic with no email subscriber, and the alarm state changes, cost nothing worth counting. The line "CloudWatch logs and alarms" in the table below already carries about 1 USD at 10,000 users; the alarms raise the prod figure by about 2 to 3 USD at any user count, which is the one change to that row once M19-T12 is deployed.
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
