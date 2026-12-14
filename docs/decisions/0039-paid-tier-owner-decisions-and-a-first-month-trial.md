# 0039 Paid tier: the owner's answers of 2026-11-29 and a first-month trial

- Status: accepted (the trial mechanism is the lead's recommendation under ADR 0014; revisit at M4 planning); superseded in part by ADR 0079 and ADR 0077 (see the dated lines below)
- Date: 2026-11-29
- Decided by: owner (price, what is paid, trial wish); lead (trial mechanism, ADR 0014); no cloud cost beyond M4's own estimate
- 2026-12-07: superseded in part by [ADR 0079](0079-minimum-of-3-distinct-raters.md): the minimum number of distinct raters is 3, not 5. The text below is unchanged.
- 2026-12-08: price superseded by [ADR 0077](0077-prices-3-99-a-month-29-99-a-year.md): 3.99 EUR a month and 29.99 EUR a year. The text below is unchanged.

## Context

Before M4 is planned the owner answered three questions (2026-11-29):

1. Who sees place averages (the cup-at-a-place idea and its artfulness score, backlog idea)? **Paid users.**
2. Are the community markers on the bag screen and the community rating on the confirm-a-bag screen (M4 owner requests of 2026-11-27) part of the paid tier? The owner answered "yes"; read as: they are paid features, shown to subscribers, and free users see the give-to-get teaser (D6) in their place. To confirm at M4 planning.
3. Price: **19.99 EUR a year, with a monthly option** (docs/03 and D4 already assume 2.99 EUR a month). Wish: every new user gets the paid tier for one month, then decides between the free tier and subscribing.

## Decision

- **Prices:** 19.99 EUR a year and 2.99 EUR a month, auto-renewing subscriptions through Apple In-App Purchase (invariant 7: StoreKit 2, no third-party subscription SDK). D4 stands.
- **Paid:** the aggregates (Explore, rankings), the community markers and averages on the bag screen and the confirm-a-bag screen, and place averages when that idea is built. Free: personal logging, the export, and the give-to-get teaser.
- **First-month trial, without a card:** every new account has the paid tier for 30 days from the day the account is created, then falls back to the free tier unless it subscribed. Recommended mechanism: the backend computes the entitlement as `subscribed OR account_age < 30 days`, from the account's creation time (server time, never a client value; the user id comes from the token, invariant 3). The app shows the days left and, near the end, a choice between staying free and subscribing. No new data about the user is needed; no cloud cost beyond a comparison on a value that exists.
- **Not chosen: an App Store introductory offer (free trial of the subscription).** It makes the user enter a payment method and converts to a paid subscription unless cancelled in time, which is not "decide between free and paid after a month". It can be added later next to the app-side trial if the owner wants it; Apple allows both.

## Alternatives

- **Trial through an App Store introductory offer only:** simplest to build, bills automatically, wrong fit for the owner's wish (see above).
- **Trial counted from the first rating or the first TestFlight install:** needs a new stored date and is easier to game; account creation is already known.
- **No trial:** rejected by the owner.

## Consequences

- M4 planning (planner) turns this into tasks: entitlement check on the server routes and on the app, the trial banner and end-of-trial choice, StoreKit 2 products, the App Store Connect products (owner action, docs/07 list), receipts and notifications verified by the backend (no third-party SDK).
- Abuse: a person can create a new account to get another trial month. Sign in with Apple, one account per Apple ID and the same data set tied to the account limit it; accepted for now, revisit with the first real numbers (the trial ends with the account's own ratings staying personal).
- The trial must be described honestly in the App Store listing, the privacy policy and the companion page (owner's offline work stream).
- Aggregate rules are unchanged: five distinct raters before anything is returned (invariant 4), also for trial users.

## Addendum (2026-12-04): where the paywall is reached from

docs/08 calls the paywall contextual. Two entries were added to the locked state by owner decisions of 2026-12-02, recorded until now only in the backlog (M4-T30, M4-T44) and `ios/README.md`: the trial banner offers "View plans" for the whole trial (not only near its end), and Settings, Subscription, has "View plans" while the user is not subscribed. Both are taps the user starts; the paywall still never appears by itself, not at onboarding and not in the logging flow. There are no other entry points. No cloud cost.


## Addendum M2-T124 (2026-12-05): the welcome screen

A welcome sheet over the title screen (owner request, 2026-12-03) says what the first month includes and the two ways to go on, in the paywall's words and without a price; "View plans" is one more place that opens the paywall, beside the trial banner and the locked states. Decided here: the first month is described but not said to run while the server's answer is not known yet (a new person before the first pull); after the first month or when subscribed it is never said to run, and a subscribed person sees no "View plans". "Do not show again" is kept per account on the device (the account id's hash, privacy manifest reason CA92.1), kept at sign-out and forgotten at account deletion. The explainer video link is hidden while its build setting is empty, which it is until the owner publishes the video. The subscription wording follows the same release gate as the paywall (M4-T24 to T26, issue #276); that gate is a release step, not a code switch.
