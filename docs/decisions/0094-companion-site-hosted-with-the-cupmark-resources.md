# 0094 The companion site is hosted with the Cupmark resources

- Status: accepted (owner, 2026-12-10): the hosting, and by the answers of the addendum of 2026-12-10 the certificate in us-east-1 (prod only, public pages only), apex and `www`, prod uploads through the GitHub `prod` job, and the DNS work by the lead (invariant 9, second exception)
- Date: 2026-12-10
- Decided by: owner (host the companion site with this repo's own AWS resources, "keep it together", not on the old DerSchweigert site; the owner registered the new domain through Route 53 in the same account). Agent (lead, under ADR 0014) for the design below.

## Context

The companion site (the static pages in `site/`: overview, tester call, privacy policy and terms, English and German; M2-T38) is published today by the owner on the DerSchweigert site at `derschweigert/cupmark` (M2-T39), outside this repo. M2-T39 said a Cupmark-owned site is a cost and DNS decision to be asked first. The owner has now decided it: the site moves to the owner's new domain (the domain named in the owner's private notes; it is not written into this repo until the name is reserved and public), served from resources this repo creates.

What constrains the design:

- Invariant 5: pay per use only. No WAF, no fixed fee, nothing provisioned.
- Invariant 6: region eu-central-1. A certificate for a CloudFront custom domain must live in ACM in us-east-1.
- Invariant 9 and the memory rule: no new Route 53 hosted zone; the repo never reads, changes or imports the owner's zone or its records. Registering the domain through Route 53 created a hosted zone for it; that zone is the owner's, not a `cupmark-` resource.
- The admin page already has a hosting pattern (ADR 0048 point 1, `infra/src/admin-site.ts`, M4-T39): a private versioned bucket, CloudFront with origin access control on the default domain, a response headers policy, no logging, no function. The guardrail `CupmarkCfnExecution` allows exactly the 20 CloudFront actions that pattern needs (ADR 0048 addendum 2026-12-09) and still denies `acm:*`, `route53:*`, `cloudfront:CreateFunction` and `cloudfront:AssociateAlias`; the policy is about 90 characters under the managed-policy size limit. `CupmarkBoundary` denies `cloudfront:*` and allows no `acm:` action. The `CupmarkOperator` user (ADR 0054 addendum) may read and write objects of `cupmark-dev-*` buckets but has no CloudFront write (no invalidation). `CupmarkGitHubDeploy` may only assume the CDK bootstrap roles.
- `site/` is a draft: its open items are marked `class="todo"` (M2-T38); the finished text the owner keeps on the DerSchweigert site lives outside this repo.

## Decision

### 1. Resources (built in `infra/`, a construct next to the admin page's hosting, in the stage's core stack)

| Resource | Name | Notes |
| --- | --- | --- |
| S3 bucket, private, block public access, SSE-S3, TLS only, versioned (the stateful guard requires it), noncurrent versions expire after 30 days, retained on stack delete | `cupmark-<stage>-site-<account>` (the existing `bucketName(stage, 'site')`) | eu-central-1. Holds only the public site files. |
| CloudFront origin access control | `cupmark-<stage>-site-oac` | The bucket policy allows `s3:GetObject` to this distribution only. |
| CloudFront response headers policy | `cupmark-<stage>-site-headers` | See point 3. |
| CloudFront distribution | comment `cupmark-<stage>-site`, tag `project=cupmark` | Price class 100, HTTP/2 and 3, redirect HTTP to HTTPS, GET and HEAD only, `defaultRootObject: index.html`, compression on, logging off, the AWS managed cache policy `CachingOptimized` (no new cache policy: `CreateCachePolicy` is not in the guardrail), origin 403 and 404 answered as 404. Dev: the default CloudFront domain only. Prod: the default domain, and the owner's apex and `www` names once the certificate is issued (point 4). |
| ACM public certificate in us-east-1, prod only | tag `Name=cupmark-prod-site`, `project=cupmark` | Requested by this repo's stack through a small custom resource (point 4). Free. |

No WAF, no Shield Advanced, no CloudFront Function or Lambda@Edge, no real-time or standard access logs, no logging bucket, no Route 53 resource of any kind, no cache policy, no flat-rate CloudFront plan or other fixed-fee bundle (the distribution stays on pay-as-you-go), no provisioned anything, no Secrets Manager, no customer-managed key.

### 2. Directory index without a function

CloudFront with an S3 REST origin serves `index.html` only at the root. Rather than a CloudFront Function (it costs per invocation, needs `cloudfront:CreateFunction`, which the guardrail denies, and a guardrail change the policy has no room for), the deploy script uploads every `<dir>/index.html` a second time under the key `<dir>/` with `Content-Type: text/html`. Today that is 13 `<dir>/` copies (every directory index except the root, whose key `index.html` is the default root object). The site's links already end in `/` (`de/`, `../`). A missing key is answered 404 with the English page as the body.

### 3. Security headers (response headers policy)

- Content security policy: `default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` (the site has no script, form or font from anywhere; `scripts/site.test.mjs` keeps it so).
- Strict-Transport-Security two years, without `includeSubDomains` and without `preload`: the owner's other subdomains of the domain are not this repo's to bind (invariant 9).
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy` with every feature the site does not need switched off.

### 4. Certificate and custom domain (prod only)

Recommendation: CloudFront with an ACM certificate in us-east-1, requested by this repo's own stack, as a narrow exception to invariant 6 that the owner decides. Reasons: the certificate is not data (it holds the domain names and a key AWS manages; no personal data, no user data, nothing of the app); the site is public pages only; the stored files stay in eu-central-1; and CloudFront itself is already accepted for the admin page (ADR 0048, region note).

How the certificate is created without breaking invariant 9 and without a second bootstrap:

- [Superseded by addendum 2: the owner requested the certificate by hand; the stack has no custom resource.] The core stack in eu-central-1 holds a custom resource (one small Lambda, `cupmark-prod-site-certificate`, boundary-bound role) that calls ACM in us-east-1: `RequestCertificate` for the apex and `www` names with DNS validation and the tags above, then `DescribeCertificate` until the validation records exist (at most about a minute), and returns the certificate ARN and the validation record names and values as stack outputs. On delete it deletes the certificate (after the distribution no longer uses it). It does not wait for the certificate to be issued.
- [Superseded by addendum 2: one prod deploy.] Two deploys. Deploy 1 (context `cupmark:siteDomain` set, `cupmark:siteDomainAttach` not set) creates the certificate and prints the validation records; the owner adds them; ACM issues the certificate. Deploy 2 (both set) adds the two names and the certificate to the distribution (SNI only, minimum protocol TLSv1.2_2021). On deploy 2 the custom resource fails clearly, before the distribution changes, if the certificate is not `ISSUED`.
- The domain is never written into the repo: it is given at deploy time as the context `cupmark:siteDomain`, from a secret `SITE_DOMAIN` of the GitHub environment `prod` (a secret, so GitHub masks it in logs while the name is not public). Dev never gets a domain: the synth fails if `cupmark:siteDomain` is set for dev.
- [Superseded by addendum 2: `CupmarkBoundary` gets no ACM statement; only the question about `CupmarkCfnExecution` remains, in M18-T6.] Guardrail: `CupmarkBoundary` gains one statement for that function's role: `acm:RequestCertificate` and `acm:AddTagsToCertificate` with `aws:RequestedRegion` us-east-1 and request tag `project=cupmark`, and `acm:DescribeCertificate` and `acm:DeleteCertificate` on certificates in us-east-1 tagged `project=cupmark`. `CupmarkCfnExecution` is unchanged if CloudFront does not require the caller to hold an ACM permission when a distribution is given a certificate; whether it does is checked in the infra task against the AWS documentation, and if it does, the fix is a narrow us-east-1 `acm:DescribeCertificate` allow plus removing `acm:*` from that policy's deny list, which needs the split of the policy into two managed policies first (ADR 0048 addendum). A human applies either change (`scripts/aws/apply-guardrails.sh`).
- The certificate is renewed by ACM on its own as long as the validation records stay in the zone.

Alternatives for the certificate and the endpoint, compared:

| Option | Invariant 6 | Invariant 9 | Effort | Monthly cost at launch traffic |
| --- | --- | --- | --- | --- |
| A1 (recommended): CloudFront, certificate in us-east-1 requested by the stack's custom resource | exception for the certificate (owner) | kept | one construct like the admin page, one custom resource, one boundary statement, two deploys | 0 to a few cents |
| A2: CloudFront, certificate in a second stack in us-east-1 | exception for the certificate and for a CDK bootstrap (assets bucket, roles) in us-east-1 | kept | re-bootstrap the `cupmark` qualifier in us-east-1 (owner, admin identity), region exceptions in three guardrail policies, cross-region references | as A1, plus cents for a second bootstrap bucket |
| A3: CloudFront, the owner requests the certificate by hand in the console and the stack references its ARN | exception for the certificate | exception: the stack would reference a resource it did not create | smallest code; one console step for the owner | as A1 |
| B: an HTTP API `cupmark-<stage>-site-api` with a regional custom domain and a regional certificate in eu-central-1, one Lambda serving the files | kept, no exception | kept | a file-serving Lambda to own (content types, binary bodies, index files, headers), a guardrail change to allow `acm:` in eu-central-1, no edge cache | cents (per request, no permanent free allowance for the HTTP API) |
| C: S3 static website endpoint | kept | kept | small | no HTTPS on a custom domain: not acceptable |

If the owner does not accept the certificate exception, B is the fallback; this ADR is then amended and the tasks change.

### 5. DNS (the owner, by hand) [superseded by the addendum of 2026-12-10: the lead creates the records]

The repo creates no record and never touches the owner's zone (invariant 9; no `HostedZone.fromLookup`, no `ARecord`, no Route 53 permission anywhere in the guardrails). The owner adds, in the zone of the domain, after the lead names the values from the stack outputs:

1. [Superseded by addendum 2: the owner created and validated the certificate by hand.] After deploy 1: the certificate's validation CNAME records (one per name, as printed by the stack outputs), TTL 300. They stay in the zone for good (renewal).
2. After deploy 2: an alias A and an alias AAAA record for the apex, and the same two for `www`, each with the distribution as the alias target (chosen from the CloudFront list in the Route 53 console).
3. Nothing else: no record is removed or changed, no other name is touched.

No zone id, record value, account id or domain is written into the repo, an issue or a pull request; the human issue says "the values the lead sends you" and "the domain in your notes".

### 6. Getting the files onto the bucket

- `scripts/deploy/site-sync.sh dev|prod` reads the bucket name from the stack output `SiteBucketName`, uploads the contents of `site/` (no `*.md`), with content types by extension, `Cache-Control: public, max-age=300` for HTML and CSS (an old stylesheet must not outlive its pages at the edge) and `public, max-age=86400` for other files, writes the `<dir>/` copies of point 2, and removes objects no longer in `site/` (the bucket keeps their old versions 30 days). With `CachingOptimized` honouring the origin's `Cache-Control`, a change is live within 5 minutes for pages and the stylesheet and within a day for other files (a changed picture gets a new file name). So no invalidation is needed, and no identity needs `cloudfront:CreateInvalidation`.
- For prod the script refuses to run while any page in `site/` still has an open item (`class="todo"`) or a draft marker (`class="draft"`), so a draft never goes to the owner's domain.
- Dev: the lead runs it under ADR 0054 with the `cupmark-operator` profile, which already may write `cupmark-dev-*` objects.
- Prod: a `workflow_dispatch` job in the GitHub environment `prod` (which needs the owner's approval for each run) runs the same script with `CupmarkGitHubDeploy`. That role gains one inline statement: `s3:ListBucket` on `cupmark-*-site-*` and `s3:PutObject`, `s3:DeleteObject` on `cupmark-*-site-*/*`, nothing else. Changing that role is an owner deploy (ADR 0018).
- After every sync `scripts/smoke/site.sh <url>` checks the result (the tasks list what).

### 7. Privacy

- CloudFront writes no access log: standard logging is off (the default, and pinned by a template test), real-time logs are denied by the guardrail. No cookies, no script, no analytics, no third-party host (invariant 7). CloudFront still sees each visitor's IP address and request in passing to answer it, as any web host does, and CloudWatch keeps per-distribution request counts and error rates (aggregated statistics only: request counts, error rates, most requested pages, referring sites, and visitors' countries, browsers and devices; never single addresses). With price class 100, a visitor in Europe is served from European edge locations; a visitor elsewhere from the nearest included one.
- The site's privacy text gains the answer to its open item "what the host of the page logs" (M2-T39): no access logs.
- Issuing a public certificate puts the domain names into the public Certificate Transparency logs. The domain is registered and so already public in the registry; the owner should still know the name becomes visible there at deploy 1.

### 8. Cost (ESTIMATE, not measured; unit prices and allowances not verified while writing, as in ADR 0048)

- S3: a few MB of files and their old versions; requests only on cache misses: under 1 cent a month.
- CloudFront: per request and per GB; at launch traffic (a few thousand visits a month, pages of about 100 KB to 2 MB) inside the monthly always-free allowance, so 0, and a few cents at most beyond it.
- ACM public certificate: free. The certificate custom resource runs only at deploy: 0.
- Route 53: the owner's existing zone and the domain registration are the owner's costs, not new ones; alias queries to CloudFront are not charged.
- Total: 0 to 5 cents a month per stage; dev about 0. No fixed monthly fee (invariant 5).

### 9. The old page at derschweigert/cupmark

The repo never touches it (invariant 9). After the site is live on the owner's domain, the owner, as a later human step: points the privacy policy, support and marketing URLs in App Store Connect and the TestFlight test information to the new address; replaces the old page on the DerSchweigert site with a short note or redirect to the new address, from the owner's own checkout of that site; and removes the old page after a few months, when links in old builds and mails no longer matter.

### 10. Invariants, checked

1. **No free text.** The site has no form, input or script (pinned by `scripts/site.test.mjs`); nothing is accepted from a visitor; no API or contract change.
2. **Vocabulary in one place.** Not touched; the site holds no list of methods, criteria, notes or ranges as data.
3. **User id from the token.** No user, no token, no request to the API.
4. **3 distinct raters.** No aggregate is shown on the site.
5. **Pay per use.** Bucket, distribution, OAC, headers policy, a deploy-time Lambda and a free certificate; no WAF, function, logging bucket, cache policy, flat-rate plan, provisioned concurrency, customer key or Secrets Manager. Template tests pin it.
6. **eu-central-1.** The bucket, the stack, the custom resource's Lambda and every stored file are in eu-central-1. CloudFront is global by nature, as already accepted for the admin page (ADR 0048). The one new item outside the region is the ACM certificate in us-east-1, prod only: proposed exception, owner to decide.
7. **No third-party SDKs.** None; plain HTML and CSS, the AWS CLI in the sync script, the AWS SDK in the custom resource.
8. **No secrets in the repo.** No secret exists; the domain comes from a GitHub environment secret, the account id from the caller identity, as `deploy-stage.sh` does.
9. **Existing infrastructure untouched.** Every resource is named `cupmark-` and tagged `project=cupmark` where the service allows tags (the OAC and the headers policy cannot be tagged, as for the admin page). No Route 53 resource, no lookup or import of the owner's zone, records or certificate; the owner adds DNS records by hand. The DerSchweigert site is not touched; its retirement is the owner's.

## Owner questions

1. Is a CloudFront certificate in ACM us-east-1 acceptable as a narrow exception to invariant 6 (public pages only, no personal or user data, the certificate is not data; prod only)? If yes, the lead adds it to invariant 6 in `CLAUDE.md`. If no, option B (API Gateway in eu-central-1) replaces point 4.
2. Apex and `www` both serving the site (recommended; no redirect, because a redirect needs a function), or the apex only?
3. Prod file uploads: through the GitHub job in the `prod` environment with the narrow S3 statement on `CupmarkGitHubDeploy` (recommended), or by the owner with an admin identity from the Mac?
4. Which text is published: the owner brings the finished pages (operator name and address, contact, Impressum, the lawyer-checked privacy text and terms) from the DerSchweigert site into `site/` first, since the prod sync refuses a draft. Does any of that text need to stay out of the public repo?
5. Does the domain point anywhere today (for example mail records)? The steps above add records only and change nothing; the owner checks there is no conflicting apex or `www` record.
6. The domain becomes visible in Certificate Transparency logs at deploy 1: is that fine now, or wait until the name is reserved?

## Alternatives

- Keep the page on the DerSchweigert site (M2-T39 as it is): rejected by the owner ("keep it together").
- A CloudFront Function for index files: costs per request and needs a guardrail change the policy has no room for; the duplicate `<dir>/` key does the same at no cost.
- Caching off as on the admin page: works, but every visit reaches S3; with `Cache-Control` from the sync script and the managed `CachingOptimized` policy the site is cached without an invalidation permission.
- Invalidating after each sync: needs `cloudfront:CreateInvalidation` for the operator user and the deploy role; not needed with short HTML lifetimes.
- CDK `BucketDeployment`: adds a Lambda with an AWS CLI layer to the stack and couples every text change to a stack deploy; the boundary would need delete rights on the bucket. Not chosen.
- A new hosted zone for the domain, or CDK records in the owner's zone: forbidden (invariant 9, memory rule).
- The certificate options A2, A3, B and C: see point 4.

## Consequences

- Tasks M18-T1 to M18-T12 in the backlog.
- The site's privacy text names the new host's logging. `docs/05` lists the site hosting and `docs/06` its cost line, in the infra task's pull request.
- The prod deploy of the core stack gains the site construct; every prod deploy stays owner-approved, and deploys 1 and 2 of point 4 are owner steps with DNS work between them.
- [Addendum 2: no `CupmarkBoundary` change.] `CupmarkGitHubDeploy` gains one S3 statement (site buckets only). Both are human-applied.
- Revisit: invalidation if a page must change faster than 5 minutes; a function if the site grows many directories; option B if the owner refuses the certificate exception.

## Addendum 2026-12-10: the owner's answers

Recorded from the owner's answers of 2026-12-10 to the six questions above, and one new rule of the same day.

1. **Certificate in us-east-1: accepted** as a narrow exception to invariant 6. Prod only, public pages only, no personal or user data, the certificate is not data; the stored files and every other resource stay in eu-central-1. It is recorded here only. `CLAUDE.md` is not edited for it (the lead's decision of the same day; invariant 6 keeps its text). Option B is dropped.
2. **Apex and `www` both serve the site**, with no redirect (a redirect needs a function).
3. **Prod uploads go through the GitHub `prod` job**, the owner approving each run, with the narrow S3 statement on `CupmarkGitHubDeploy` of point 6 (M18-T8). Not from the Mac.
4. **Texts.** The owner brings the finished pages into `site/` (M18-T10); the prod sync refuses a draft until then. (The owner's answer did not name a text that must stay out of the public repo.)
5. **The domain has no existing DNS records**, so the new records cannot collide with mail or other records.
6. **The domain in public Certificate Transparency logs from the first prod deploy is fine.**
7. **New owner rule (invariant 9, second exception; merged into `CLAUDE.md` as #533).** The project domain's Route 53 hosted zone and records, its certificates and all site resources are part of this project. The lead may manage them in dev and prod with the `cupmark-operator` profile, inside its guardrails; the owner applies guardrail policy changes.

### What this changes in the DNS design (point 5)

- The owner no longer adds records by hand. After deploy 1 the **lead** creates the certificate's validation CNAME records in the existing hosted zone, and after deploy 2 the alias A and AAAA records for the apex and `www` pointing at the distribution (CloudFront alias target; no `AssociateAlias`).
- Unchanged: the lead **never creates a hosted zone** (no new zone, ever), **never changes or deletes any other record**, adds records only for the validation names and the two alias names, and the stack still creates no Route 53 resource (no `HostedZone.fromLookup`, no `ARecord`, no Route 53 permission in `CupmarkCfnExecution` or `CupmarkBoundary`).
- The lead works with the `cupmark-operator` profile inside its guardrails. `CupmarkOperator` has no Route 53 or ACM permission today. If the lead is to create records with that profile, the **owner must add** a narrow Route 53 statement to the operator's policy (`scripts/aws/cupmark-operator-*-policy.json`; `route53:ChangeResourceRecordSets`, `ListResourceRecordSets`, `GetChange`, `ListHostedZones` and `GetHostedZone` limited to that one zone's ARN, and `acm:DescribeCertificate` in us-east-1 for the tagged certificate) and apply it with `scripts/aws/create-operator-user.sh`. This is a guardrail policy change, which the owner applies; the follow-up task is M18-T11 (the lead's step) and the policy change is listed in the pull request that adds it. Until then the owner creates the records by hand, as in the original design.
- The zone id and the domain stay out of the repo, an issue and a pull request: they come from a `prod` environment secret or the lead's chat.
- The hosted zone's existing registration records (NS and SOA) are not touched.

## Addendum 2 2026-12-10: the owner created the certificate by hand (option A3 replaces A1)

The owner created the ACM certificate in us-east-1 for the apex and `www` names by hand and DNS-validated it; it is issued (to be confirmed and checked for the tag `project=cupmark` before the prod deploy). Invariant 9's second exception (#533) allows this project to use its own domain's certificate, so referencing it is no longer a foreign resource.

- **Option A3 replaces A1.** The stack requests no certificate and has no custom resource and no certificate Lambda. It attaches the existing certificate to the prod distribution by ARN, from the context `cupmark:siteCertificateArn`, which the deploy script fills from the `prod` environment secret `SITE_CERTIFICATE_ARN` (masked), next to `cupmark:siteDomain` from `SITE_DOMAIN`. The invariant 6 exception of addendum item 1 stands (certificate in us-east-1, prod only, public pages only).
- **One prod deploy instead of two.** The validation CNAME records already exist and stay in the zone for good (ACM renewal). After the deploy the lead creates the alias A and AAAA records for the apex and `www` (addendum above).
- **Superseded in the text above:** the custom-resource bullets of point 4, its two-deploys bullet, its `CupmarkBoundary` ACM statement bullet, point 5 item 1, and the `CupmarkBoundary` item of Consequences. `CupmarkBoundary` is unchanged.
- **Open and kept (M18-T6):** whether CloudFront requires the caller of `CreateDistribution` and `UpdateDistribution` with a certificate to hold an ACM permission is found out from the AWS documentation and recorded here; if yes, `CupmarkCfnExecution` is split and gains a narrow us-east-1 `acm:DescribeCertificate` allow.
- **Operator:** `acm:DescribeCertificate` in us-east-1 for the lead's check that the certificate is `ISSUED` and tagged is optional, read-only, and a policy change the owner applies.
- **Guard:** the stack guards deny a custom certificate on a distribution today; M18-T7 adds one narrow, tested exception for exactly the prod site distribution and exactly the ARN shape `arn:aws:acm:us-east-1:<this account>:certificate/<uuid>`.

## Addendum 3 2026-12-10: the ACM question answered, the prod names, prod uploads and the drafts override

Recorded by the infra engineer for M18-T6, M18-T7 and M18-T8, and one owner decision of the same day.

### M18-T6: CloudFront checks no ACM permission of the caller

The question of addendum 2 was whether the caller of `CreateDistribution` or `UpdateDistribution` with an ACM viewer certificate (here CloudFormation acting as `CupmarkCfnExecution`) must hold an ACM permission. **It does not.** Sources, read on 2026-12-10:

- The CloudFormation resource schema of `AWS::CloudFront::Distribution` (the public schema file of eu-central-1, `aws-cloudfront-distribution.json`, `handlers`) lists the permissions CloudFormation needs from the caller. Create: `cloudfront:CreateConnectionGroup`, `CreateDistribution`, `CreateDistributionWithTags`, `GetConnectionGroup`, `GetDistribution`, `GetDistributionConfig`, `GetVpcOrigin`, `TagResource`. Update: the same family with `UpdateDistribution`, `UpdateDistributionWithStagingConfig`, `ListTagsForResource`, `TagResource`, `UntagResource`. No `acm:` action in any handler.
- The Service Authorization Reference for Amazon CloudFront lists no `acm:` action among the dependent actions of `CreateDistribution`, `CreateDistributionWithTags` or `UpdateDistribution`; the page names no `acm:` action at all.
- The CloudFront Developer Guide, "Identity-based policy examples for CloudFront", names `acm:ListCertificates` only for the console: "When you're creating and updating distributions by using the CloudFront console ... you can view a list of ACM certificates. This permission isn't required if you aren't using the CloudFront console."
- The Developer Guide's "Requirements for using SSL/TLS certificates with CloudFront" says only that one should restrict access to certificates with IAM; it names no action CloudFront checks.

[Superseded by addendum 4: the first prod deploy showed that the execution role does need ACM read access, and the policy was split.] So `CupmarkCfnExecution` is **not changed**: it is not split, `acm:*` stays on its deny list (it denies nothing this deploy needs), and `CupmarkBoundary` and the operator policies are unchanged. No `apply-guardrails.sh` run is needed for the site. The `UpdateDistribution` that adds the names is already among the 20 allowed CloudFront actions; `cloudfront:AssociateAlias` (moving a name from another distribution) stays denied and is not needed, because no other distribution has these names. If the first prod deploy fails with an ACM `AccessDenied` against this reading, the fallback is the one of addendum 2 (split the policy, then a narrow us-east-1 `acm:DescribeCertificate` allow), as a new task.

### M18-T7: the prod names and certificate

- The contexts `cupmark:siteDomain` (the apex) and `cupmark:siteCertificateArn` give the prod site distribution the aliases apex and `www.` apex and the viewer certificate by ARN, SNI only, minimum `TLSv1.2_2021`. They are written as L1 property overrides, so there is no `AWS::CertificateManager` resource, no `Certificate.fromCertificateArn` (an imported resource the import guard forbids) and no lookup.
- The synth fails when either context is set for dev or for a synth of both stages, when only one is set, when the domain is not a lower-case apex (no scheme, no `www.`, no trailing dot), when the prod account is unknown, or when the ARN is not `arn:aws:acm:us-east-1:<prod account>:certificate/<uuid>`. The errors never echo the values.
- `infra/src/guards.ts` keeps the `Aliases` and `ViewerCertificate` guards for every distribution and makes one exception (`siteCustomDomainException`): the prod stack's only distribution with the comment `cupmark-prod-site`, with exactly the two aliases and exactly that viewer certificate shape. The region guard then ignores that one ARN string; any other mention of us-east-1 in the template still fails.
- `scripts/deploy/deploy-stage.sh` passes the `prod` environment secrets `SITE_DOMAIN` and `SITE_CERTIFICATE_ARN` as the two contexts when they are set (masked in Actions, never echoed); dev with either, or prod with only one, exits 2. `.github/workflows/deploy.yml` gives the two secrets to the prod deploy step only. Without them the prod synth is the one of M18-T2.
- Tests use the placeholder `cupmark-site.example.org` and a made-up ARN in the fake account. `scripts/repo-domains.test.mjs` (run in CI) fails if a file outside `docs/` and `backlog/` names a domain that is not a placeholder or one of the hosts the repository already names.

### M18-T8: prod uploads

- `CupmarkGitHubDeploy` gains a second inline policy, `UploadCupmarkSiteFiles`, in `infra/src/github-oidc.ts` (in import mode too, because the role was imported on 2026-11-26 and the import template now only feeds the role check): `s3:ListBucket` on `arn:aws:s3:::cupmark-*-site-*`, `s3:PutObject` and `s3:DeleteObject` on `arn:aws:s3:::cupmark-*-site-*/*`. The pattern matches `cupmark-<stage>-site-<account>` and no other bucket of this repo. The guards allow exactly these two wildcard resources in the GitHub OIDC stack and nowhere else. `scripts/aws/check-github-deploy-role.sh` now compares every inline policy of the role by name.
- The workflow `.github/workflows/site-prod.yml` (by hand, from `main`, one job in the environment `prod`, the owner approves each run) checks that `SITE_DOMAIN` is an apex, assumes the deploy role in eu-central-1, runs `scripts/deploy/site-sync.sh prod`, then `scripts/smoke/site.sh` against `https://` the apex and the `www` name. `scripts/check-workflows.mjs` treats it as a strict file and knows that `site.sh` takes a quoted https address instead of a stage.
- The policy reaches the live role by the owner's deploy of `cupmark-github-oidc` (ADR 0018) or by the same document put on the role by hand (`aws iam put-role-policy`); a later deploy of the stack then changes nothing.

### Owner decision 2026-12-10: an explicit override for drafts

The prod sync keeps refusing pages with `class="todo"` or `class="draft"` by default (point 6). The owner asked for an explicit override: `scripts/deploy/site-sync.sh prod --allow-drafts`, from the workflow input `allow_drafts` (boolean, default false). With it the script prints each such page with its number of markers as a warning (and a `::warning::` in the run) and publishes. The flag is refused for dev. The legal pages' lawyer gate (memory "one lawyer letter": prod stays gated) is the owner's to keep when choosing the override.

Note (review, 2026-12-10): the deploy role trusts both the `dev` and the `prod` GitHub environment and IAM does not separate them (ADR 0018), so a job in the `dev` environment could also write to the prod site bucket. The owner's approval of each `prod` run is therefore the gate for the workflow, not for the role. Accepted as before; a `s3:ResourceAccount` condition on the upload statement is a later hardening.

## Addendum 4 2026-12-10: the first prod deploy showed that the execution role needs ACM reads

Recorded by the infra engineer for M18-T6 (reopened).

[Incomplete, see addendum 5: the second prod deploy failed the same way; the block was the KMS calls ACM makes under the caller's identity.]

### What happened

The first prod deploy of `cupmark-prod-core` failed on the site distribution with "The specified SSL certificate doesn't exist, isn't in us-east-1 region, isn't valid, or doesn't include a valid certificate chain." CloudFormation rolled the stack back cleanly (the stack is gone; nothing else was changed). The certificate exists, is issued and is in us-east-1. So addendum 3's finding was **wrong in practice**: the documentation names no ACM action for the caller, but CloudFront checks the certificate with the caller's permissions, here the CloudFormation execution role of the `cupmark` bootstrap. That role was blocked twice:

- `DenyFixedFeeAndForeignServices` denied `acm:*`;
- `DenyEverythingOutsideEuCentral1` (a `NotAction` list) denied every call whose requested region is not eu-central-1, and the certificate read is a us-east-1 call.

### The fix (the fallback of addendum 2)

1. **Split.** `CupmarkCfnExecution` was 5996 of 6144 characters (minified). It is now two managed policies on the same role, both passed to the bootstrap's `--cloudformation-execution-policies`:
   - `CupmarkCfnExecution` (`scripts/aws/cupmark-cfn-execution-policy.json`): the named-resource allows, the bootstrap asset and version-parameter reads, the region-scoped services, and **every Deny**. A missing second policy can therefore only take permissions away, never lift a guard.
   - `CupmarkCfnExecutionExtra` (`scripts/aws/cupmark-cfn-execution-extra-policy.json`): the IAM role and policy allows (unchanged), the 20 CloudFront allows (unchanged) and the two ACM read statements below. It holds no Deny.
2. **ACM writes stay denied.** `acm:*` leaves the deny list; in its place the deny names the write and management actions: `acm:Request*`, `Import*`, `Delete*`, `AddTags*`, `RemoveTags*`, `Update*`, `Renew*`, `Export*`, `Put*`, `Resend*`, `Revoke*`. The stack still requests, imports and deletes no certificate.
3. **Exactly three ACM reads are allowed:** `acm:DescribeCertificate` and `acm:GetCertificate` on `arn:aws:acm:us-east-1:<this account>:certificate/*`, and `acm:ListCertificates` (which takes no resource) on `*` only when `aws:RequestedRegion` is us-east-1. The scope is the account's us-east-1 certificates by ARN, not the tag `project=cupmark` that M18-T6 first named, because CloudFront's check must not depend on a condition key the forwarded call may not carry; these are reads of public certificate metadata.
4. **Region deny.** The three read actions join the `NotAction` list of `DenyEverythingOutsideEuCentral1`. Nothing else outside eu-central-1 becomes allowed: the only Allows that reach them are the two statements above, both limited to us-east-1. Route 53 stays denied (`route53:*`, `route53domains:*`, `route53resolver:*`) and is allowed nowhere.
5. **`CupmarkBoundary` is unchanged.** It caps the roles the stacks create, not the bootstrap's execution role (the bootstrap is run without `--custom-permissions-boundary`), and it neither allows nor needs any `acm:` action; its explicit deny list (`iam:*`, `route53:*`, `cloudfront:*`, ...) does not touch the execution role.
6. **Applying.** `scripts/aws/apply-guardrails.sh` creates or updates both policies, attaches `CupmarkCfnExecutionExtra` to the existing execution role `cdk-cupmark-cfn-exec-role-<account>-eu-central-1` if it is not attached yet (idempotent; skipped on a fresh account, where the bootstrap creates the role with both), and re-runs the `cupmark` bootstrap with both ARNs, so the bootstrap stack's template matches the role. It stays a dry run without `--apply`, and the role it attaches to is the only role it names. An admin identity (not `CupmarkOperator`, which cannot change IAM) applies it before the prod deploy is retried.

`infra/test/policies.test.ts` pins the split (every Deny in the first policy, each under 5144 characters minified for room), the three ACM reads and their scope, the ACM write denies, the region exemptions and that no Route 53 action is allowed; `infra/test/guardrails-script.test.ts` pins the attach, its idempotence and the bootstrap with both ARNs.

Cost: none (IAM managed policies are free).

## Addendum 5 2026-12-10: the execution role was blocked on the certificate's KMS key, not on ACM

Recorded by the infra engineer for M18-T6 (reopened a second time).

### What happened

- **Two prod deploy failures.** The first prod deploy failed as described in addendum 4. After the guardrails of addendum 4 were applied, the second prod deploy failed at the same place, the site distribution's `CreateDistribution`, with the same `InvalidViewerCertificate` error, and CloudFormation rolled the stack back cleanly again.
- **An isolated test reproduced it.** A small throwaway test stack with only a distribution that uses the certificate failed with the same `InvalidViewerCertificate` when CloudFormation ran it as the execution role (`cdk-cupmark-cfn-exec-role-...`), and succeeded when the account root created the same distribution. So the certificate, its region and its chain were fine; the difference was the caller's permissions.
- **CloudTrail evidence.** In the failing run, the execution role was denied `kms:DescribeKey` on the AWS-managed key of ACM (`aws/acm`) in us-east-1, by the region deny `DenyEverythingOutsideEuCentral1`. The role made **no ACM call** at all in that run, so the ACM reads of addendum 4 were not what was missing. In the successful run as root, ACM called `kms:DescribeKey` and `kms:CreateGrant` on that key **under the caller's identity**, and CloudFront then called `kms:Decrypt` through the grant. The key policy of `aws/acm` allows both calls to principals of this account (`CreateGrant` only through ACM in us-east-1, `kms:ViaService`), so the role needs no Allow for them, only no Deny.

### The fix

1. `kms:DescribeKey` and `kms:CreateGrant` join the end of the `NotAction` list of `DenyEverythingOutsideEuCentral1`.
2. A new Deny `DenyKmsOutsideTheCertificateKeys` in `CupmarkCfnExecution` keeps that exemption narrow: it denies both actions on every resource that is **not** a key of this account in us-east-1 (`NotResource` `arn:aws:kms:us-east-1:<this account>:key/*`) whenever the requested region is not eu-central-1. Keys in other regions, keys of other accounts, aliases and wildcard resources stay denied. Every other KMS action (`Decrypt`, `Encrypt`, `ReEncrypt*`, `GenerateDataKey`, grant and key-policy management, ...) stays denied outside eu-central-1, and `kms:CreateKey` stays denied everywhere (`DenyFixedFeeAndForeignServices`).
3. Neither policy gains a KMS Allow. A first draft added an Allow `CupmarkSiteCertificateKeyRead`; it was dropped, because the key policy already grants these calls to the account's principals.
4. Like every Deny, the new one lives in `CupmarkCfnExecution`, so a missing second policy can only take permissions away. Both policies stay more than 1000 characters under the managed-policy size limit. `CupmarkBoundary` and the operator policies are unchanged. An admin identity applies the change with `scripts/aws/apply-guardrails.sh --apply` before the prod deploy is retried.

### What this corrects

- Addenda 3 and 4 were **incomplete**. Addendum 3 found that the caller needs no ACM permission; addendum 4 found that it does need ACM reads. Neither looked at the KMS calls ACM makes under the caller's identity, and those were what blocked the deploy.
- The three ACM read allows of addendum 4 (`CupmarkSiteCertificateRead`, `CupmarkSiteCertificateList`, and their region exemption) **may be unnecessary**, because the role made no ACM call in the failing run. They are kept until a prod deploy succeeds; removing them is a later, separate change, made only with evidence that the deploy works without them.

`infra/test/policies.test.ts` pins the new Deny exactly, that neither KMS call is denied on a us-east-1 key of this account and that both are denied in eu-west-1, in us-west-2 and on another account's key, that the other KMS calls stay denied outside eu-central-1, and that neither policy allows a KMS action. Its policy evaluator now supports `NotResource` and refuses (throws) on a condition key the test does not supply, so a conditioned Deny can no longer be skipped silently.

Cost: none (IAM managed policies are free; the AWS-managed key `aws/acm` has no monthly fee).

## Addendum (2026-12-21): ADR 0111
The number is 5 since ADR 0111 (owner, 2026-12-21).

## Addendum (2026-12-24): the app's legal links

Owner decision (2026-12-24): the app's Privacy and Terms links are written in `ios/Config/*.xcconfig`, so the public repository names the site there. Nowhere else changes: the domain checks skip only those two lines, and backlog, issue and pull request texts still do not name it.
