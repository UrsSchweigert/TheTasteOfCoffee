# The full local UI run of batch ios-bag-2: where the time goes (2026-12-08)

Written for M2-T197 (ADR 0075). Read-only analysis; nothing was stopped and the suite was not run again.

## Sources

- `$TMPDIR/full-bag2.log` and `$TMPDIR/full-design1.log`: the output of `scripts/local-check.sh --ui-full` for batch ios-bag-2 (commit 927dfeb) and for batch ios-design-1 (commit 39ecc99).
- `$TMPDIR/cupmark-local-check/ios-bag-2/27-ios.log` and `.../ios-design-1/27-ios.log`: the xcodebuild output of the two UI steps, with a time stamp on every step of every test.
- The result bundle `ios/DerivedData/Logs/Test/Test-Cupmark-2026.12.08_06-39-59-+0100.xcresult` of the ios-bag-2 worktree (405 MB, readable with `xcrun xcresulttool get test-results tests`). Its per-test durations equal the log's.
- `ps`, `uptime` and `df` on the Mac at 08:43 and 08:51, after the run. Nothing recorded the machine during the run, so the part about other processes is a snapshot after it, not a measurement of it.

Both runs: iPhone 18 Pro simulator, iOS 27.2, Xcode 27.2, an M1 Pro with 8 cores and 16 GB.

## The headline numbers

| | ios-design-1 | ios-bag-2 |
| --- | --- | --- |
| Whole `local-check.sh --ui-full` | 101 min | 111 min (06:27 to 08:18) |
| The UI step | 5,333 s (89 min) | 5,936 s (99 min) |
| UI tests | 207 | 215 |
| Test time (xcodebuild's own total) | 5,218 s | 5,825 s |
| Failures, retries, tests stopped by the time limit | 0 | 0 |

**The logs do not show a run of 2.5 hours.** The full check of ios-bag-2 took 1 hour 51 minutes, of which the UI step took 99 minutes: 10 minutes more than the run before, not an hour more. If 2.5 hours passed for the batch, the rest is outside these two logs (the lead's scratch folder holds the builders' own xcodebuild logs from about 03:55 to 06:20 that night, which is the likely place, but this analysis did not measure them).

**Why 10 minutes more:** of the 607 s, 478 s are the eight new tests of the batch, and 129 s (2.5%) is the same 207 tests running a little slower. The eight new tests average 60 s each, more than twice the suite's average of 27 s:

| New test | Seconds |
| --- | --- |
| BrewShotUITests/testWithThreeRecentBrewsTheChecklistDecidesWhichBrewsGetThePhoto | 115 |
| BagLessTextUITests/testTheMovedSentencesAreBehindTheInfoIconsAndNotOnTheScreen | 74 |
| SmallPhoneLayoutUITests/testTheBrewShotAndAddBrewPillsAreEquallyHigh (6 launches) | 69 |
| RatingStableLayoutUITests/testTheFirstBeanTapMovesNothingAtALargeTextSize | 66 |
| RatingStableLayoutUITests/testTheFirstBeanTapMovesNothingAtTheDefaultTextSize | 60 |
| CommunityNumbersUITests/testTheDiagramNamesTheCommunityNumbersOnlyAboveTheThreshold | 46 |
| RatingStableLayoutUITests/testTheSavePillKeepsItsHeightWhenTheCountGoes | 27 |
| BrewShotUITests/testWithOneRecentBrewTheCameraOpensWithoutAChecklist | 21 |

The slowdown of the old tests is spread thin (the median test is 1.7% slower); the run did not get slower towards its end, and the launch time per test went down over the run (9.2 s in the first fifth, 7.6 s in the last).

## Where the 97 minutes of test time go

Measured from the step time stamps of the ios-bag-2 log. The rows overlap in part (an explicit wait contains idle waits), so they do not add up to 100%.

| What | Seconds | Share |
| --- | --- | --- |
| Launching the app: 254 launches for 215 tests, 8.3 s each (median 8.45 s, the same in both runs) | 2,082 | 36% |
| of which "Setting up automation session" (3.8 s a launch) | 976 | 17% |
| of which the wait for the app to idle after the launch (3.5 s a launch) | 880 | 15% |
| Terminating the app between launches | 337 | 6% |
| All waits for the app to idle (2,496 of them, launches included) | 1,437 | 25% |
| Explicit waits for an element (`waitForExistence`) | 1,226 | 21% |
| of which 49 waits that ran to their time limit (the element was meant to be absent) | 147 | 2.5% |
| Scroll and swipe gestures (387) | 870 | 15% |

So launching and terminating the app is 42% of the run. 25 tests launch the app more than once (39 extra launches); two tests launch it six times (PaywallUITests/testThePaywallIsNotShownAtLaunchOrAtOnboarding: 44 of its 81 s are launches).

## Do a few tests dominate?

Partly. The time is spread over many tests, with a heavy tail:

- Median test 20 s, mean 27 s. 62 tests are under 15 s.
- The slowest 10 tests are 17% of the time, the slowest 20 are 27%. The 15 tests over 60 s are 22% (1,307 s).
- Two classes are a quarter of the run: SmallPhoneLayoutUITests (22 tests, 38 launches, 820 s, 14%) and BagScreenUITests (16 tests, 574 s, 10%). Twelve classes of 49 are 57%.

| Class | Tests | Launches | Seconds | Share |
| --- | --- | --- | --- | --- |
| SmallPhoneLayoutUITests | 22 | 38 | 820 | 14% |
| BagScreenUITests | 16 | 16 | 574 | 10% |
| HomeScreenUITests | 14 | 14 | 272 | 5% |
| AccessibilityVoiceOverTests | 14 | 14 | 265 | 5% |
| CommunityNumbersUITests | 9 | 10 | 211 | 4% |
| NearbyUITests | 13 | 13 | 191 | 3% |
| NoteEditorUITests | 5 | 9 | 191 | 3% |
| CommunityBeforeRatingUITests | 8 | 8 | 172 | 3% |
| WelcomeUITests | 6 | 11 | 165 | 3% |
| PaywallUITests | 6 | 12 | 165 | 3% |
| BrewPathUITests | 9 | 10 | 158 | 3% |
| CoffeeAveragesUITests | 1 | 1 | 157 | 3% |

### The slowest 20 tests

| Seconds | Test | Launches | Launch s | Idle s | Gestures |
| --- | --- | --- | --- | --- | --- |
| 157 | CoffeeAveragesUITests/testTheRatedBagShowsTheDimensionRowsAndTheCountAndTheEmptyBagShowsTheEmptyState | 1 | 9 | 56 | 90 |
| 115 | BrewShotUITests/testWithThreeRecentBrewsTheChecklistDecidesWhichBrewsGetThePhoto | 1 | 8 | 29 | 48 |
| 112 | BrewPhotoViewerUITests/testTheViewerShowsTheBrewsDetailsItsLinksWorkAndDeletingAsksFirst | 1 | 8 | 20 | 39 |
| 110 | SmallPhoneLayoutUITests/testTheBrewFormHasNoHeadersAndFollowsTheBrew | 2 | 13 | 11 | 30 |
| 98 | BagScreenUITests/testTheSizeAndThePriceBandAreKeptAfterReopening | 1 | 9 | 23 | 54 |
| 81 | PaywallUITests/testThePaywallIsNotShownAtLaunchOrAtOnboarding | 6 | 44 | 19 | 0 |
| 78 | StatisticsMethodPickerUITests/testPickingAMethodChangesTheSectionsAndAllMethodsBringsThemBack | 1 | 7 | 25 | 36 |
| 78 | BrewPhotoUITests/testAFixturePhotoIsAddedShownAndDeletedAndTheAddControlIsDisabledAtSixPhotosAndSaysWhy | 1 | 8 | 20 | 35 |
| 76 | AccessibilityVoiceOverTests/testBackFromARatingShowsTheBrewList | 1 | 11 | 16 | 22 |
| 74 | BagLessTextUITests/testTheMovedSentencesAreBehindTheInfoIconsAndNotOnTheScreen | 1 | 9 | 25 | 37 |
| 69 | SmallPhoneLayoutUITests/testTheBrewShotAndAddBrewPillsAreEquallyHigh | 6 | 46 | 22 | 0 |
| 66 | RatingStableLayoutUITests/testTheFirstBeanTapMovesNothingAtALargeTextSize | 1 | 8 | 7 | 35 |
| 65 | BagScreenUITests/testThePhotosOfTheBagOpenInTheViewer | 1 | 10 | 18 | 30 |
| 65 | ShelfSwipeUITests/testASwipeTurnsOnePageAndNeverOpensABagItsMenuOrTheScanner | 1 | 8 | 13 | 18 |
| 62 | SmallPhoneLayoutUITests/testTheInfoPopoversShowTheirWholeTextInGermanAtALargeTextSize | 1 | 8 | 5 | 21 |
| 60 | RatingStableLayoutUITests/testTheFirstBeanTapMovesNothingAtTheDefaultTextSize | 1 | 8 | 9 | 11 |
| 57 | BagCharacteristicsUITests/testTheRoastLevelOfABagWithBrewsChangesAndTheReferenceCardFollows | 1 | 9 | 21 | 27 |
| 54 | SmallPhoneLayoutUITests/testTheSmallerSectionTitlesFitTheSmallPhoneInEnglish | 3 | 20 | 17 | 20 |
| 53 | SmallPhoneLayoutUITests/testTheSmallerSectionTitlesFitTheSmallPhoneInGerman | 3 | 20 | 18 | 20 |
| 53 | NoteEditorUITests/testANoteIsAddedEditedAndDeletedWithATrialEntitlement | 1 | 8 | 13 | 23 |

"Gestures" counts the synthesized touches (taps, scrolls, swipes). The long single-launch tests are long because they scroll a lot: the slowest one makes 90 touches and waits 56 s for the app to idle after them.

Tests that got slower between the two runs, the largest: AccessibilityVoiceOverTests/testBackFromARatingShowsTheBrewList (51 to 76 s) and CoffeeAveragesUITests (133 to 157 s). Five tests got 4 to 19 s faster. No pattern beyond the changed screens.

## Retries and timeouts

None. No test failed, none was repeated, none was stopped by the time allowance (180 s default, 300 s at most), and the log has no crash, lost connection or simulator restart. The 49 waits that ran to their limit are waits for something that must not appear; they cost 147 s together (the largest: 27 s in ShelfSwipeUITests for `home-bag-menu-more`, 15 s in ExploreSectionUITests, 13 s each in PaywallUITests and RatingStableLayoutUITests).

## What the Mac was doing

Measured after the run (08:43 and 08:51, with no UI run active at 08:43), not during it:

- **`fseventsd` uses a whole core, all the time**: 92% to 98% of one CPU in three samples, 6 minutes of CPU time in the 7.5 minutes between two of them, and 4.1 to 4.5 GB of memory (a quarter of the Mac's 16 GB). Its normal state is near zero. The Mac has been up for 50 days.
- Visual Studio Code: 40 processes, about 34% of a core and 1 GB together while idle.
- `claude` (the VS Code extension's sessions): 9 processes, about 32% of a core and 0.9 GB; the Claude desktop app another 4%.
- Xcode itself has been open for 11 days (1%); Messages and Activity Monitor are open.
- Load average 4.4 to 7.2 on 8 cores with no test running; 156 GB of disk free; 47% of memory free.

So before a UI run starts, about 1.7 of the 8 cores and about 6 GB are taken by things that are not the run. This did not make ios-bag-2 slower than ios-design-1 (the same tests were 2.5% slower, and the launch time was the same in both), so it is a constant tax on every run, not the cause of the difference. How large the tax is cannot be read from these logs: it needs one run on a freshly restarted Mac to compare.

## Five speed-ups, ranked by the time they save

The savings are estimates from the numbers above, except where they say measured.

1. **Run the smoke set per batch and the full suite only before a build and at night (ADR 0075, this task).** The 24 smoke tests are 492 s in this run's timings against 5,825 s for the full suite; measured on a new simulator the smoke step takes 10 to 15 minutes (M2-T197 in the backlog), so about 85 minutes less per batch. This is the largest saving and costs no test.
2. **Run the full suite on two simulators at once** (already a task: M2-T188, by two fixed groups of classes; xcodebuild's own `-parallel-testing-enabled YES -parallel-testing-worker-count 2` is the other way). 42% of the run is launching and terminating, which is waiting, not computing, so two workers on 8 cores should come close to halving the wall time: about 40 minutes of the 97. It was tried once on the CI runner (M2-T62: 3 cores, 7 GiB, no test ran) and reverted, and never on the Mac. To try at night first: tests that depend on timing (the swipe and stable-layout tests) may need longer waits, and 16 GB holds two simulators but not three with VS Code open.
3. **Fewer launches: one launch per group of read-only checks.** 254 launches cost 2,082 s, and terminating costs 337 s more. HomeScreenUITests already merged five tests into one launch (M2-T107). Doing the same for the "appears" tests of AccessibilityVoiceOverTests, the layout checks of SmallPhoneLayoutUITests (38 launches) and the read-only tests of BagScreenUITests and NearbyUITests would remove about 80 to 100 launches: 13 to 17 minutes. The two tests with six launches each are 90 s of launching alone.
4. **Shorten the 15 tests over 60 s** (1,307 s, 22%). They scroll through long screens one gesture at a time and wait for idle after each. Opening the screen at the group under test (a launch argument, as the `screen` argument does), or splitting the walk-through into what is asserted, could bring them to about 40 s each: about 10 minutes. A rule for new tests would hold it: a new UI test over 45 s needs a reason in the pull request (the eight new tests of this batch averaged 60 s).
5. **A quiet Mac for the full run.** Restart the Mac (which resets `fseventsd`) and run the nightly job with VS Code closed or idle; replace the 49 waits that run to their limit by short ones (147 s). Expected: 2.5 minutes for the waits; for the machine load an unknown share, likely a few percent of the run, larger if the suite runs in parallel (speed-up 2), where free cores matter.
