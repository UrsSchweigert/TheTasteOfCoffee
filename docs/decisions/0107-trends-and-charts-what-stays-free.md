# 0107 Trends and charts: two charts are free, the coffee year is paid

- Status: accepted (lead, ADR 0014, on the owner's decision of 2026-12-07); no cost, no invariant changed
- Date: 2026-12-19
- Decided by: owner (2026-12-07: the weekly brews chart and the per-bag chart, days since roast against overall, are free; the full coffee-year overview is paid); lead (ADR 0014) for the rest, task M14-T24, design review B6
- Builds on: [ADR 0027](0027-personal-statistics-set.md) (the statistics set), [ADR 0083](0083-early-appeal-and-paid-personal-features.md) points (c) and (g) (the coffee year is paid), [ADR 0057](0057-ratings-in-beans-1-to-5.md) (the rating scale)
- Note: the backlog says the ADR follows M12-T17, which is ADR 0083; this is 0107.

## Context

The Statistics screen shows numbers: brews per ISO week for the last 8 weeks, the taste profile, the best method and bean, the buy-again share (ADR 0027). The design review (B6) found that a person cannot see a trend in numbers alone. The paid coffee year ("My coffee year", ADR 0083 point g, built in M12-T24) already holds charts of taste per month, cups per month and the best bag per method. The owner decided which new charts are free and which stay with the paid coffee year.

## Decision

1. **Two charts are free**, for everyone, in the trial, subscribed and expired states alike:
   - **Weekly brews.** A bar chart on the Statistics screen of the person's brews per week. It draws the numbers the screen already shows (ADR 0027 point 1: ISO weeks, last 8 weeks), so it adds no new number and nothing free is added behind a wall.
   - **One bag, days since roast against overall.** A chart in the bag screen's "My brews of this coffee" section (ADR 0027, M2-T44): one point per rated, not removed brew of this bag that has a roast date, the days between the roast date and the brew on one axis and the overall score on the other, in the rating scale of the app (ADR 0057). At least 2 points are needed to draw it. With fewer, the section says "Rate a brew with a roast date to see the curve" and draws nothing. A bag with no roast date shows no chart and no hint of a paywall.
2. **The coffee year stays paid** (ADR 0083 points c and g, unchanged): the screen "My coffee year" with taste per month, cups per month, cost per cup where a price was entered, the best bag per method and the yearly review image. A free person sees its title and one locked line that opens the paywall, as built. The paywall is never shown in the logging flow.
3. **Method comparison sits inside the paid coffee year.** A chart of the average overall per method is part of "My coffee year", as the lead proposed. No reason was found to move it. The per-method numbers that are free today (the taste profile per method, the method switcher of the Statistics screen and the method picker of a bag, ADR 0027 addenda M2-T50 and M2-T52) stay exactly where they are and stay free: this ADR adds a paid chart, it takes no number away.
4. **Nothing free today moves behind the paywall.** A free person keeps every screen, number and control they have. The two free charts are new and free; the paid chart is new and paid.
5. **"Statistics, export and sync stay free"** as ADR 0083 point (c) states it. Charts built on the person's own log follow that line; the paid line is the coffee year as a whole, not a single chart type.
6. **Swift Charts.** The charts use Apple's Swift Charts, a system framework and not a third-party SDK (invariant 7). No chart library is added.
7. **Where the numbers come from.** Only the local store, through pure series models (weekly brews; overall against days since roast for one bag; per-method averages; the paid year's series) that tests can feed with fixed brews. No chart reads a community number, calls the server or sends anything. The 3-rater rule (ADR 0079) is not touched, because nothing here is an aggregate of people. A chart shows nothing about community data, so no "not enough raters" state is needed.
8. **No own name on a chart.** A chart title uses the coffee's catalogue name or the generic title; the person's own bag name and maker (ADR 0058) stay on the screen's own heading as today and never reach an image. No chart has a share button. The only image that leaves the phone is the yearly review (M12-T25, ADR 0105 point 7), which carries no link and no own name.
9. **Accessibility.** Every chart has an accessibility chart description and a data table as a fallback, respects Reduce Motion (no animated draw), reads at the larger text sizes (axis labels may drop to fewer ticks, the data table remains complete) and does not rely on colour alone (marks differ in shape or position).
10. **Taps.** Statistics stays one tap from the home screen (M14-T20, ADR 0089). The weekly chart is on that screen with no extra tap. The bag chart is where the bag's averages already are. The coffee year keeps its entry at the foot of Statistics.

## Invariant checks

1. No free text: charts and tables only; labels come from the vocabulary and the catalogue.
2. Vocabulary: criterion and method labels from the bundled vocabulary; no list in Swift source.
3. User id: nothing is sent.
4. Aggregates: untouched; the charts are the person's own numbers.
5. Pay per use: no resource.
6. Region: nothing leaves the phone.
7. No third-party SDK: Swift Charts is Apple's.
8. No secrets.
9. No existing infrastructure touched.

## Alternatives not taken

- All charts paid, to raise conversion: moves a feature the owner wants free, and the weekly numbers are already free.
- All charts free, coffee year included: the coffee year is the personal feature of the trial (ADR 0083 point b).
- Method comparison as a third free chart: the owner's split does not name it, and the free per-method numbers already answer "which method do I like".
- A chart library: not needed for these shapes.

## Consequences

M14-T25 builds the two free charts and the paid method comparison with the tests of its acceptance; M12-T24 (done) stays as built and gains the method chart there. docs/04 and ios/README.md get the chart lines when the task is built. Revisit after the first trial cohorts: which chart is opened most.
