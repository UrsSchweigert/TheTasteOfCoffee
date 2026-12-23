# Decisions

One file per decision, named `NNNN-short-title.md`. Agents add an ADR whenever they make a choice the docs did not already make. Only the owner accepts an ADR that changes an invariant in `CLAUDE.md`.

## Template

```
# NNNN Title

- Status: proposed | accepted | superseded by NNNN
- Date: YYYY-MM-DD
- Decided by: owner | agent (name)

## Context
What forced a decision.

## Decision
What was chosen.

## Alternatives
What was not chosen and why.

## Consequences
What this costs, what it rules out, when to revisit.
```

## Index

- [0001 Serverless AWS stack and iOS-only client](0001-stack.md)
- [0002 Isolate from existing AWS resources](0002-isolate-from-existing-aws-resources.md)
- [0003 Milk is a pick list of dairy, plant and nut drinks](0003-milk-as-pick-list.md)
- [0004 How the API represents vocabulary values](0004-api-representation-of-vocabulary-values.md)
- [0005 Open Food Facts text is stored and shown; the server fetches it](0005-open-food-facts-text-in-the-catalogue.md)
- [0006 Origin and variety pick lists in vocabulary v2; roaster comes from Open Food Facts](0006-origin-variety-lists-and-roaster-from-open-food-facts.md)
- [0007 The health route needs no token](0007-unauthenticated-health-route.md)
- [0008 MPL-2.0 is allowed in dev-only tooling](0008-mpl-licensed-dev-tooling.md)
- [0009 One shared AWS account for both stages; a Cupmark stack creates the GitHub deploy role](0009-shared-account-and-github-oidc-stack.md)
- [0010 Shelf, brew and recipe sort keys carry the item id](0010-sort-keys-carry-item-ids.md)
- [0011 Vocabulary v2: regions name their country, species is its own list; Open Food Facts images are copied](0011-vocabulary-v2-shape-and-open-food-facts-images.md)
- [0012 Shelf entries count the brews that reference them](0012-shelf-entries-count-their-brews.md)
- [0013 The cursor signing key is read from Parameter Store at cold start](0013-cursor-key-from-parameter-store.md)
- [0014 The lead decides open questions on its recommendation, unless cloud costs are likely](0014-lead-decides-on-its-recommendation.md)
- [0015 The Sign in with Apple provider is created by a deploy-time custom resource](0015-apple-provider-via-deploy-time-custom-resource.md)
- [0016 Label photos are uploaded with a presigned POST and stripped by the API](0016-label-photo-upload-and-stripping.md)
- [0017 Account deletion runs in the request and writes a deletion log outside the table](0017-account-deletion-and-deletion-log.md)
- [0018 The GitHub deploy role trusts only the dev and prod environments, is imported as it is, then tagged; no boundary](0018-github-deploy-role-import-tags-and-trust.md)
- [0019 Deploys run after CI through workflow_run; the operator mailbox comes from context in an explicit deploy mode](0019-deploy-pipeline-workflow-run-and-deploy-mode.md)
- [0020 No local-only mode without sign-in for now](0020-no-local-only-mode-for-now.md)
- [0021 Brew fields depend on the method, and grinders get their own scales](0021-method-dependent-brew-fields-and-grinders.md)
- [0022 Swift API types come from an in-repo generator](0022-swift-api-types-from-an-in-repo-generator.md)
- [0023 Debug builds and the M2 TestFlight builds use the dev stage](0023-debug-and-testflight-builds-use-dev.md)
- [0024 iOS sign-in: an ephemeral web flow, an Apple-style button of our own, and a local account key](0024-ios-sign-in-web-flow-and-token-store.md)
- [0025 Client sync: an ordered outbox per account, and how each answer is handled](0025-client-sync-outbox-and-conflict-rules.md)
- [0026 Rating input: no default answers, an offered last rating, and the version raised on rating](0026-rating-input-defaults.md)
- [0027 Personal statistics: the default set, computed on the device](0027-personal-statistics-set.md)
- [0028 Recipes and one-tap repeat: no name, copied into a new brew, kept from the brew form](0028-recipes-and-one-tap-repeat.md)
- [0029 Processes gain `unknown` and species gain `other` in vocabulary v3](0029-processes-gain-unknown-and-species-gain-other.md)
- [0030 Brew form v3: method rules in the draft, the grinder pick list, and local schema version 3](0030-brew-form-v3-fields-grinder-and-schema-version-3.md)
- [0031 Account deletion on the device: a Keychain record, no sign-out before the 204, and another account only after a tap](0031-account-deletion-on-the-device-and-a-new-sign-in-finishes-it.md)
- [0032 The coffee look: espresso accent, cream and dark-roast backgrounds, named colours](0032-the-coffee-look-espresso-and-cream.md)
- [0033 Brew photos stay on the device: local schema version 4, one folder per account, and their deletion](0033-brew-photos-on-the-device-schema-version-4.md)
- [0034 Reference recipes: published brew numbers, kept apart from community data](0034-reference-recipes-published-numbers-not-community-data.md)
- [0035 Community aggregates are rebuilt every night from the source of truth](0035-nightly-rebuild-of-community-aggregates.md)
- [0036 Xcode Cloud is the TestFlight route; GitHub Actions stays the CI](0036-xcode-cloud-is-the-testflight-route.md)
- [0037 Fewer and shorter macOS CI runs](0037-fewer-macos-ci-runs.md)
- [0038 A bag can be marked finished; the shelf scene shows only the current bags](0038-a-bag-can-be-finished.md)
- [0039 Paid tier: the owner's answers of 2026-11-29 and a first-month trial](0039-paid-tier-owner-decisions-and-a-first-month-trial.md)
- [0040 The app is always dark](0040-the-app-is-always-dark.md)
- [0041 The order of the bags on the shelf](0041-bag-order-on-the-shelf.md)
- [0043 Typed feedback (a narrow exception to invariant 1) and placement counters](0043-feedback-text-and-placement-counters.md)
- [0044 Private notes on recipes, brews and places (paid tier, on the device only)](0044-private-notes-paid-tier.md)
- [0045 Nearby roasters and coffee shops with MapKit, on the device](0045-nearby-places-mapkit-on-device.md)
- [0046 The paid tier: entitlement states, the free and paid matrix, give-to-get and the subscription flow](0046-paid-tier-entitlement-and-subscription-design.md)
- [0047 Top recipes from the community: the top-scoring quarter of cups per bean and method](0047-top-recipes-from-the-community.md)
- [0048 The admin page: hosting, operator login, audit records, what automation decides, and bean validation](0048-admin-page-login-hosting-audit-and-validation.md)
- [0049 Protocol lists and the notification route in the contract](0049-protocol-lists-and-the-notification-route-in-the-contract.md)
- [0050 Taste reference data for scanned bags: CQI cupping statistics and roast tendencies](0050-taste-reference-from-cupping-data-and-roast-tendencies.md)
- [0051 The admin API contract: a separate document, separate dry-run routes, audit lists outside the vocabulary](0051-admin-api-contract.md)
- [0052 Editing a bag's bean characteristics after the bean exists: a per-user override on the shelf entry](0052-editing-bean-characteristics-after-creation.md)
- [0053 CoffeeDB as a second catalogue source: scheduled import, roasters on beans, pick flow, offers, roasters near you by city](0053-coffeedb-as-a-second-catalogue-source.md)
- [0054 The lead session on the Mac may use AWS for the dev stage](0054-lead-aws-access-from-the-mac.md)
- [0055 The StoreKit simulator tests run on the Mac only](0055-storekit-tests-run-on-the-mac-only.md)
- [0056 The UI tests run on the Mac only](0056-ui-tests-run-on-the-mac-only.md)
- [0057 Ratings are given in beans, 1 to 5](0057-ratings-in-beans-1-to-5.md)
- [0058 A person can give a bag their own name and roaster, kept on the phone only](0058-own-bag-name-on-the-device.md)
- [0059 Retailers as a second revenue source: direction, opt-in ads, averages](0059-retailer-revenue-direction.md)
- [0060 Own coffee database with an admin web page and trusted contributors](0060-own-coffee-database-and-trusted-contributors.md)
- [0061 The CoffeeDB work is parked until the own database is in use](0061-park-coffeedb.md)
- [0062 The navigation bar title is outside the screen's type hierarchy](0062-bar-title-outside-type-hierarchy.md)
- [0063 Batches of up to six tasks; one full UI run per batch](0063-bigger-batches.md)
- [0064 A bag's coffee can be changed although it has brews](0064-change-a-bags-coffee-with-brews.md)
- [0065 The shelf bag looks like its package, made on the phone](0065-bag-looks-like-its-package.md)
- [0066 A bag's photo can be taken after saving, and a photo is checked for the shelf label](0066-bag-photo-after-saving.md)
- [0067 CoffeeDB by direct lookup, behind a switch; no copy of the catalogue](0067-coffeedb-direct-lookup-behind-a-switch.md)
- [0068 A stored bag saves every change at once](0068-stored-bag-saves-every-change-at-once.md)
- [0069 Curated coffee entries, trusted contributors and review: the design](0069-curated-entries-contributors-and-review.md)
- [0070 Only offered coffees in the lists, Explore on the title screen with "Browse roasters", and "Roasters near me" on the device](0070-offered-coffees-explore-on-the-title-screen-and-roasters-near-me.md)
- [0071 Brew methods in two tiers, and machine brews on strength and amount wheels](0071-method-tiers-and-machine-brews.md)
- [0072 CoffeeDB pictures loaded by the app from CoffeeDB's own address, a coffee page, and "Add to shelf" on the roaster page](0072-coffeedb-pictures-coffee-page-and-add-to-shelf.md)
- [0073 "New today": three fresh German coffees a day, as bag cards on the title screen](0073-new-today-daily-coffees.md)
- [0074 Design review quick wins: repeat on Add Brew, Brew Shot only when usable, one tap opens a bag, welcome once, location on demand, one word per action](0074-design-review-quick-wins.md)
- [0075 A smoke set of UI tests per batch; the full suite before a build and every night on the Mac](0075-ui-smoke-set-and-nightly-full-run.md)
- [0077 Prices: 3.99 EUR a month, 29.99 EUR a year](0077-prices-3-99-a-month-29-99-a-year.md)
- [0078 An AI coach that explains the dial-in advice, with Claude Haiku on Amazon Bedrock](0078-ai-coach-with-claude-haiku.md) (addendum 2026-12-08: EU inference profile; addendum 2026-12-09: coaching credits, caps, protection set, topic limit, opt-in session review; addendum 2026-12-21: the session review is scrapped, credits can be bought)
- [0079 Minimum of 3 distinct raters](0079-minimum-of-3-distinct-raters.md) (superseded in part by 0111: the number)
- [0080 The rating in two layers](0080-rating-in-two-layers.md)
- [0081 Affiliate and roaster offers](0081-affiliate-and-roaster-offers.md)
- [0082 Brew tutorials](0082-brew-tutorials.md)
- [0083 Early appeal, paid personal features and the empty state](0083-early-appeal-and-paid-personal-features.md)
- [0084 Owner answers on operator text, picture budget and the free tutorial](0084-owner-answers-offers-text-picture-cap.md)
- [0085 Made-up raters may be written into the dev stage with one tool](0085-made-up-raters-in-the-dev-stage.md)
- [0086 Operator-only shelf statistics per coffee](0086-operator-shelf-statistics.md) (addendum 2026-12-21: the shelf statistics rest on answer 2 of ADR 0112; the number is 5)
- [0087 Sharing consent on by default, switchable off by anyone (planned, pending the lawyer)](0087-sharing-consent-on-by-default-pending-lawyer.md) (superseded by 0102)
- [0088 Operator shop capture and AI proposals](0088-operator-shop-capture-and-ai-proposals.md) (addendum 2: a shop photo as the fallback picture, built dark; addendum 3: scanning a bag's barcode; addendum 5: detect the shop kind and chain from the position)
- [0089 The home screen diet and "Your week"](0089-home-screen-diet-and-your-week.md)
- [0090 sharp (libvips) in the picture function, so CoffeeDB pictures of any size get a tile](0090-sharp-in-the-picture-function.md)
- [0091 Test data in test builds is local-only](0091-test-data-is-local-only.md)
- [0092 Tutorials managed on the admin page](0092-tutorials-managed-on-the-admin-page.md) (amends ADR 0082: 13 hero pictures, texts and step photos on the server)
- [0093 CoffeeDB behind the subscription; curated deals for everyone (Awin, built dark)](0093-coffeedb-behind-the-subscription-and-curated-deals.md) (amends ADR 0046, 0053, 0067, 0070, 0072, 0073, 0076, 0081, 0083)
- [0094 The companion site is hosted with the Cupmark resources](0094-companion-site-hosted-with-the-cupmark-resources.md) (the certificate in us-east-1 is a proposed invariant 6 exception, owner to decide)
- [0096 The public name is Mokiva; the internal name stays Cupmark](0096-public-name-mokiva-internal-name-cupmark.md) (M7-T129, M14-T51: the signature for the name as a title, the status word Trial or Premium on Home; the keep-list)
- [0097 Nearby search field: a typed filter that stays on the phone](0097-nearby-filter-typed-on-the-phone.md) (M14-T72: the ninth exception to invariant 1, proposed wording in the ADR; CLAUDE.md is the lead's to edit)
- [0098 Community numbers on your own bags, and rankings that are community only](0098-community-on-your-bags-and-community-only-rankings.md) (M4-T45: a tag under each bag of the title shelf, `GET /shelf_community`, Explore rankings only; three owner preferences open)
- [0099 Bundle the AWS SDK clients into every function](0099-bundle-the-aws-sdk-clients.md) (M19-T26: production runs the pinned SDK version, not the runtime's; bundle sizes measured, cold start to be measured after the dev deploy)
- [0100 The nightly Scan runs in parallel segments now, before the trigger](0100-nightly-scan-in-parallel-segments.md) (M19-T23: amends ADR 0035; segments, one user's partition held at a time, same output)
- [0102 Sharing always on, with an opt-out for subscribers (planned, pending the lawyer)](0102-sharing-always-on-with-paid-opt-out.md) (owner 2026-12-16: supersedes 0087; changes the opt-in of 0017 D1 for the aggregates; built dark, lawyer-gated, M20)
- [0103 Brews are keyed by their id, with no pointer and no extra index](0103-brew-sort-key-by-id.md) (accepted, M19-T76: `BREW#<id>`, lists in id order, no index (owner's choice 2026-12-16), migration behind `brewKeyLayout` off by default, dev first, prod only with the owner's yes)
- [0104 Brews can be moved from one bag to another](0104-move-brews-between-bags.md) (M2-T190: one `PUT /brews/{id}` per brew with the target bag, queued offline, no new route; replaces the app part of 0064)
- [0105 The roaster's QR code, the coffee link and the share card](0105-roaster-qr-code-and-coffee-link.md) (M12-T39: `https://<site>/c/<catalogue coffee id>/` only, a universal link, a static page when the app is missing, no analytics, the share card carries no link)
- [0106 How roasters are researched for outreach](0106-roaster-outreach-research-mechanism.md) (M13-T1: a private business-data file outside the repo, read-only sources, no contact by an agent, owner points M13-T2 and M13-T7)
- [0107 Trends and charts: two charts are free, the coffee year is paid](0107-trends-and-charts-what-stays-free.md) (M14-T24: weekly brews and the per-bag chart free, method comparison inside the paid coffee year, Swift Charts, nothing free moves)
- [0108 A bottom bar with Shelf, Explore and Me](0108-bottom-bar-shelf-explore-me.md) (M14-T27: owner yes 2026-12-07; what lives in each place, Add Brew stays on the Shelf, tap counts, deep links; replaces in part 0070)
- [0109 A typed question in "Help me brew": the tenth exception to invariant 1](0109-typed-question-in-help-me-brew.md) (M15-T45: owner 2026-12-21; one question of up to 300 characters at a brew step, only in Help me brew, never kept; risks and safeguards, register text; CLAUDE.md is the lead's to edit)
- [0111 Minimum of 5 distinct raters](0111-minimum-of-5-distinct-raters.md) (owner 2026-12-21, M21-T1: the number goes from 3 to 5, supersedes 0079 in part; ADR 0086 stays the one exception; the proposed CLAUDE.md and agent-file wording is in its last section)
- [0112 Voluntary sharing: three separate answers and a local-only mode](0112-voluntary-sharing-three-answers-local-only.md) (owner 2026-12-21, M22-T1: supersedes 0102 and the shelf opt-in of 0086 in the dev preview; enforcement split; built dark, lawyer-gated)
- [0113 The offers switch, the "Werbung" label and the Deals row](0113-offers-switch-and-the-deals-row.md) (owner 2026-12-21, M22-T1: a separate offers switch, a tap on the Deals row turns offers on with no confirm sheet; touches 0081, 0093, 0110)
- [0114 AI usage terms: acknowledged before the first coach use](0114-ai-usage-terms-consent.md) (owner 2026-12-21, M22-T1: box, version and date, withdrawal in Settings, four coach features off without it; touches 0078, 0088, 0109)
- [0115 Follow-up questions at a brew step, with a sealed memory](0115-follow-up-questions-in-help-me-brew.md) (owner 2026-12-22: up to 2 follow-ups, memory sealed by the server, 12 requests per brew; extends 0109)
- [0116 One brew guide](0116-one-brew-guide.md) (owner 2026-12-22: steps and pictures for everyone, questions for paid users, no coach text per step; supersedes parts of 0078, 0083, 0084, 0109, 0114)
