import XCTest

/// Helpers the UI tests share (M2-T54). They exist because the slow tests spent their time in
/// scroll loops that could not succeed: a list that has reached its end still got 12 to 25 more
/// swipes (about 3 to 4 seconds each) while the test waited for an element to reach the middle
/// of the window, which an element at the end of the list never does. The helpers stop as soon
/// as a swipe moves nothing. They keep what the tests prove: an element is only believed
/// absent after the list was scrolled to its end, and a tap only happens on a hittable element.
///
/// Nothing is typed (invariant 1): launching, swiping and tapping only.
enum UITestKit {
    /// The UI-test launch argument of the app (`UITestLaunch.argument`) and its animation switch
    /// (`UITestLaunch.disableAnimationsArgument`). The UI-test bundle cannot import the app.
    static let screenArgument = "-CupmarkUITestScreen"
    static let noAnimationsArgument = "-CupmarkUITestDisableAnimations"
    /// Opens all eight rows of a rating screen (`RatingScreen`, DEBUG only). A rating of a bag that has an earlier
    /// rating folds seven of them (M14-T18, ADR 0080); the UI tests of the rows themselves launch with this argument,
    /// which `launch(screen:)` adds to every "rating" screen unless the test passes `ratingFoldedArgument`.
    static let ratingRowsOpenArgument = "-CupmarkUITestRatingRowsOpen"
    static let ratingFoldedArgument = "-CupmarkUITestRatingFolded"

    /// Launches the app on `screen`, in English (or `language`), without animations.
    @MainActor
    static func launch(screen: String, extraArguments: [String] = [], language: String = "en", locale: String = "en_US") -> XCUIApplication {
        let app = XCUIApplication()
        let opensRows = screen.hasPrefix("rating") && !extraArguments.contains(ratingFoldedArgument)
        app.launchArguments = [screenArgument, screen] + extraArguments + (opensRows ? [ratingRowsOpenArgument] : []) + [
            noAnimationsArgument,
            // No particle burst after a bag was added (M2-T101), so a screenshot or a query is never in its way.
            "-CupmarkNoParticles",
            "-AppleLanguages", "(\(language))",
            "-AppleLocale", locale,
        ]
        app.launch()
        return app
    }

    /// Opens a collapsible group of the title screen (M2-T82: "Your bags" and "Finished" start collapsed):
    /// waits for its header button `identifier`, brings it into reach and taps it when its value says
    /// "Collapsed" (already open: nothing is tapped, so it can be called again). Returns whether the group is
    /// open afterwards. The list is scrolled back to the top at the end, so the tests that follow start where
    /// they used to.
    @MainActor
    @discardableResult
    static func expandSection(_ identifier: String, in app: XCUIApplication, timeout: TimeInterval = 30) -> Bool {
        let header = app.buttons[identifier]
        // The title screen first (the list is built from its top), then scroll down to the header: a lazy list builds
        // its cells only near the window. "Finished" is a sub-header of "Your bags" since M2-T173 (it needs "Your bags" open).
        // Not when the header is built already: back from a bag the shelf is still scrolled down, where the lazy list
        // has no `shelf-scan` and the wait ran to its end.
        if !header.exists {
            _ = app.buttons["shelf-scan"].waitForExistence(timeout: timeout)
        }
        guard scrollUntilHittable(header, in: app, attempts: 25) else {
            return false
        }
        if (header.value as? String) == "Collapsed" {
            header.tap()
        }
        let open = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Expanded"), object: header)
        let isOpen = XCTWaiter().wait(for: [open], timeout: 10) == .completed
        scrollToTop(app, until: app.buttons["shelf-scan"])
        return isOpen
    }

    /// Opens one group of the bag screens (M2-T110: the groups of the confirm screen, the bag screen and the bean entry
    /// start closed): `name` is the group's identifier without `-header`, for example `form-dates`. Scrolls to the
    /// header, taps it when its value says "Collapsed" (already open: nothing is tapped) and returns whether the group
    /// is open afterwards. The rows of a closed group are not built, so a test expands before it looks for them.
    @MainActor
    @discardableResult
    static func expandFormSection(_ name: String, in app: XCUIApplication, attempts: Int = 25) -> Bool {
        let header = app.buttons["\(name)-header"]
        // Not under the bar at the bottom of the confirm screen: its Save and "Not This Coffee" cover the lower fifth.
        guard scrollToMiddle(header, in: app, band: 0.12...0.7, attempts: attempts) else {
            return false
        }
        if (header.value as? String) == "Collapsed" {
            header.tap()
        }
        let open = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Expanded"), object: header)
        return XCTWaiter().wait(for: [open], timeout: 10) == .completed
    }

    /// "All bags" (M14-T20, ADR 0089): the full list of bags is one tap behind a row of the title screen, and the bag cards
    /// `shelf-entry-row` are on that screen. Opens it from the title screen (scrolling to the row); already on it, nothing
    /// is tapped, so it can be called again after coming back from a bag. Returns whether the list is open.
    @MainActor
    @discardableResult
    static func expandBags(in app: XCUIApplication, timeout: TimeInterval = 30) -> Bool {
        let title = app.navigationBars["All bags"]
        if title.exists {
            return true
        }
        let link = app.buttons["shelf-all-bags"]
        if !link.exists {
            _ = app.buttons["shelf-scan"].waitForExistence(timeout: timeout)
        }
        guard scrollUntilHittable(link, in: app, attempts: 25) else {
            return false
        }
        link.tap()
        return title.waitForExistence(timeout: 15)
    }

    /// "Finished" on the list of all bags, open (the `shelf-finished-row` cards are built only then); the header
    /// exists only while a bag is finished. Opens "All bags" first.
    @MainActor
    @discardableResult
    static func expandFinished(in app: XCUIApplication, timeout: TimeInterval = 30) -> Bool {
        guard expandBags(in: app, timeout: timeout) else {
            return false
        }
        let header = app.buttons["shelf-finished-header"]
        guard scrollUntilHittable(header, in: app, attempts: 25) else {
            return false
        }
        if (header.value as? String) == "Collapsed" {
            header.tap()
        }
        let open = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Expanded"), object: header)
        return XCTWaiter().wait(for: [open], timeout: 10) == .completed
    }

    /// Opens a bag from its tile on the shelf with one tap (M14-T6, ADR 0074 c; until then a tap opened a small menu
    /// and "More" opened the bag). False when the bag screen did not come up, or a menu did.
    @MainActor
    static func openBag(fromTile tile: XCUIElement, in app: XCUIApplication) -> Bool {
        tile.tap()
        guard element("shelf-entry-brew", in: app).waitForExistence(timeout: 15) else {
            return false
        }
        return !app.buttons["home-bag-menu-more"].exists && !app.buttons["home-bag-menu-primary"].exists
    }

    /// A button that is greyed out but still takes the tap that says why (M2-T147): it stays enabled, and
    /// its accessibility value begins with "Not available" (English launches).
    @MainActor
    static func isOff(_ element: XCUIElement) -> Bool {
        (element.value as? String ?? "").hasPrefix("Not available")
    }

    /// The first element with `identifier`, whatever its type (SwiftUI picks the type).
    @MainActor
    static func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// A cheap picture of the scrolled list: the frames of the first and the last built cell
    /// and their number, read from one snapshot. Empty when the screen has no cells (then
    /// nothing is known).
    @MainActor
    static func fingerprint(_ app: XCUIApplication) -> String {
        let cells = app.cells.allElementsBoundByIndex
        guard let first = cells.first, let last = cells.last else {
            return ""
        }
        return "\(cells.count)|\(first.frame)|\(last.frame)"
    }

    /// The drag of the scroll helpers (M2-T113): in the right margin, x about 0.945 of the window, outside every
    /// control. On iOS 27 a drag that started on a control of the rating form moved it and did not scroll the form, so a
    /// swipe from the window's centre was intermittent there; the rows of beans (M2-T140) end before the margin too.
    /// Top and bottom 0.7 and 0.3 of the height, like a swipe.
    /// `leading` puts the drag in the left margin instead (x about 0.055), where no scroll indicator is: see `scrollDown`.
    @MainActor
    private static func marginDrag(_ app: XCUIApplication, from: CGFloat, to: CGFloat, velocity: XCUIGestureVelocity, leading: Bool = false) {
        let window = app.windows.firstMatch
        let x: CGFloat = leading ? 0.055 : 0.945
        let start = window.coordinate(withNormalizedOffset: CGVector(dx: x, dy: from))
        let end = window.coordinate(withNormalizedOffset: CGVector(dx: x, dy: to))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: velocity, thenHoldForDuration: 0)
    }

    /// Scrolls the content up (the finger moves up), in the right margin.
    @MainActor
    static func scrollUp(_ app: XCUIApplication, velocity: XCUIGestureVelocity = .default) {
        marginDrag(app, from: 0.7, to: 0.3, velocity: velocity)
    }

    /// Scrolls the content down (the finger moves down), in the right margin, or with `leading` in the left one.
    /// The left one is for a screen that is near its top and was scrolled a moment ago: the scroll indicator still
    /// shows then, at the right edge and at the height where this drag starts, and a drag that starts on it moves the
    /// indicator, as it does for a person: the finger goes down and the screen runs to its end (iOS 27.2, 2026-12-08).
    @MainActor
    static func scrollDown(_ app: XCUIApplication, velocity: XCUIGestureVelocity = .default, leading: Bool = false) {
        marginDrag(app, from: 0.3, to: 0.7, velocity: velocity, leading: leading)
    }

    /// Swipes up and returns whether the content moved. False means the end of the scroll, and
    /// only after TWO swipes in a row moved nothing: a single swipe can be swallowed (right
    /// after a menu closed, during a scroll in progress), and the "absent" proofs of the tests
    /// rest on this answer, so a swallowed swipe must not end a scan at the top and let an
    /// absence pass vacuously. A screen without cells is taken as moving, so a caller never
    /// stops early on it.
    @MainActor
    @discardableResult
    static func swipeUpIfPossible(_ app: XCUIApplication, velocity: XCUIGestureVelocity = .default) -> Bool {
        let before = fingerprint(app)
        scrollUp(app, velocity: velocity)
        let after = fingerprint(app)
        if before.isEmpty || before != after {
            return true
        }
        scrollUp(app, velocity: velocity)
        return fingerprint(app) != after
    }

    /// Scrolls the list back to its first row with the status bar tap (the system scrolls to the
    /// top), then swipes down while `top` is not hittable, at most `swipes` times.
    @MainActor
    static func scrollToTop(_ app: XCUIApplication, until top: XCUIElement, swipes: Int = 8) {
        if top.exists && top.isHittable {
            return
        }
        // The status bar belongs to SpringBoard and may exist without being hittable.
        let statusBar = app.statusBars.firstMatch
        if statusBar.exists && statusBar.isHittable {
            statusBar.tap()
        }
        for _ in 0..<swipes {
            if top.exists && top.isHittable {
                return
            }
            scrollDown(app)
        }
    }

    /// Swipes up until the list moves no more (its end), at most `swipes` times (M2-T90). At the end of the
    /// title screen the last rows are all in the window, which is what the order checks compare.
    @MainActor
    static func scrollToEnd(_ app: XCUIApplication, swipes: Int = 25) {
        for _ in 0..<swipes {
            if !swipeUpIfPossible(app) {
                return
            }
        }
    }

    /// Scrolls back towards the top until `element` is built and its middle is below the top tenth of the window,
    /// then into reach (`scrollToMiddle` looks further down for a row that is not built). For a row above the one a
    /// test just used, as the bag screen's diagram under the action bar (M2-T198) is above the group with its chips
    /// and bars. Returns whether the element is there.
    /// The drags are in the left margin: this ends near the top of the screen, where a drag in the right margin took
    /// hold of the scroll indicator and sent the screen to its end, away from the element (see `scrollDown`).
    @MainActor
    static func scrollBackUp(to element: XCUIElement, in app: XCUIApplication, attempts: Int = 12) -> Bool {
        let height = max(app.windows.firstMatch.frame.height, 1)
        var tries = 0
        while tries < attempts, !element.exists || element.frame.midY < 0.1 * height {
            scrollDown(app, velocity: .slow, leading: true)
            tries += 1
        }
        guard element.exists else {
            return false
        }
        _ = scrollToMiddle(element, in: app, band: 0.1...0.9, attempts: 8)
        return element.exists
    }

    /// Scrolls until `element` is hittable with its centre in `band` (a fraction of the window's
    /// height, so no bar and not the home indicator is over it) and returns whether it is
    /// hittable. It stops when swipes no longer move the element or the list (an element at the
    /// end of a list cannot reach the middle), and then answers with what is on screen.
    @MainActor
    static func scrollToMiddle(
        _ element: XCUIElement,
        in app: XCUIApplication,
        band: ClosedRange<CGFloat> = 0.2...0.75,
        attempts: Int = 15
    ) -> Bool {
        let height = max(app.windows.firstMatch.frame.height, 1)
        var lastMiddle: CGFloat?
        var stalls = 0
        for _ in 0..<attempts {
            guard element.exists else {
                // A list builds only the rows near the window: look further down. At the end of
                // the list the element is not there.
                if !swipeUpIfPossible(app) {
                    break
                }
                continue
            }
            let middle = element.frame.midY
            let position = middle / height
            if band.contains(position) && element.isHittable {
                return true
            }
            if let lastMiddle, abs(lastMiddle - middle) < 1 {
                stalls += 1
            } else {
                stalls = 0
            }
            // One swipe that moved nothing is conclusive for an element that can be tapped; an
            // element that cannot is given a second one (a swipe can be swallowed).
            if stalls >= (element.isHittable ? 1 : 2) {
                break
            }
            lastMiddle = middle
            // Far away: a normal swipe. Close: a slow one, which does not overshoot the band.
            let far = position > 1 || position < 0
            let velocity: XCUIGestureVelocity = far ? .default : .slow
            // In the band but not hittable (behind a bar): away from the nearer edge.
            let up = position > band.upperBound || (band.contains(position) && position > 0.5)
            if up {
                scrollUp(app, velocity: velocity)
            } else {
                scrollDown(app, velocity: velocity)
            }
        }
        return element.exists && element.isHittable
    }

    /// "Data by coffeeDB" on the coffee page (M7-T135): its own row, or, while the roaster's text shows, in brackets at the
    /// end of that paragraph.
    @MainActor
    static func coffeePageCreditShown(in app: XCUIApplication) -> Bool {
        let row = element("catalogue-coffee-page-credit", in: app)
        let words = element("catalogue-coffee-page-description", in: app)
        let either = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier IN %@", ["catalogue-coffee-page-credit", "catalogue-coffee-page-description"])).firstMatch
        _ = either.waitForExistence(timeout: 10)
        if words.exists {
            return scrollUntilHittable(words, in: app) && words.label.hasSuffix("(Data by coffeeDB)")
        }
        return scrollUntilHittable(row, in: app) && row.label == "Data by coffeeDB"
    }

    /// Scrolls until `element` can be tapped anywhere in the window.
    @MainActor
    static func scrollUntilHittable(_ element: XCUIElement, in app: XCUIApplication, attempts: Int = 15) -> Bool {
        // Not the bottom tenth: a row whose centre is under the home indicator counts as hittable but a tap there
        // does not land (M2-T107: the taller scene pushed the last rows there).
        scrollToMiddle(element, in: app, band: 0...0.9, attempts: attempts)
    }

    /// The bottom edge of what a tap can reach on the shelf: the window's. Since M2-T59 nothing floats
    /// over the shelf (no bottom bar, no pinned photo strip: the photos are the last rows of the list),
    /// so this is the window's bottom edge; it stays a function so the tests that log the geometry of a
    /// tap keep one place for it.
    @MainActor
    static func shelfFloor(in app: XCUIApplication) -> CGFloat {
        app.windows.firstMatch.frame.maxY
    }

    /// Brings a card of the shelf where a tap lands on it: hittable and with its centre above the
    /// window's bottom edge (`shelfFloor`). Swipes up (slowly) while the card is below that line or
    /// not built yet, down while it is above the window's top, and stops when a swipe moves nothing.
    /// A plain hittable check would do now that nothing floats over the cards; the line keeps a card
    /// that is only partly in view (behind the home indicator) from counting.
    @MainActor
    static func scrollShelfRowIntoReach(_ row: XCUIElement, in app: XCUIApplication, attempts: Int = 8) -> Bool {
        func inReach() -> Bool {
            row.exists && row.isHittable && row.frame.midY < shelfFloor(in: app) - 8
        }
        for _ in 0..<attempts {
            if inReach() {
                return true
            }
            if row.exists, row.frame.midY < app.windows.firstMatch.frame.minY + 80 {
                scrollDown(app, velocity: .slow)
                continue
            }
            if !swipeUpIfPossible(app, velocity: .slow) {
                break
            }
        }
        return inReach()
    }

    /// The button of a confirmation dialog named `title`: the action sheet's on iPhone, any
    /// button with that label otherwise. Waits once, for whichever shows first (the action
    /// sheet is not looked for on its own with a timeout of its own, which the happy path of an
    /// iOS version without that sheet would always run out). Never an unscoped subscript, which
    /// matches twice while the sheet animates.
    @MainActor
    static func dialogButton(_ title: String, in app: XCUIApplication, timeout: TimeInterval = 10) -> XCUIElement {
        let inSheet = app.sheets.buttons[title].firstMatch
        let anywhere = app.buttons.matching(NSPredicate(format: "label == %@", title)).firstMatch
        _ = anywhere.waitForExistence(timeout: timeout)
        return inSheet.exists ? inSheet : anywhere
    }

    // MARK: - The delete confirmation of a brew (moved here from AveragesInContextUITests, M2-T76)

    /// The popover form of a confirmation (iOS 26 and 27 on iPhone): a full-screen dismiss region behind the bubble.
    /// A tap on it outside the bubble cancels. Kept as the fallback of the Cancel button (M2-T113).
    @MainActor
    static func popoverDismissRegion(in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: "PopoverDismissRegion").firstMatch
    }

    /// The Cancel button of the confirmation: every confirmation of the app has one (M2-T113), in whatever
    /// presentation (action sheet, alert, popover, a menu-like list). The scoped queries are tried first; the
    /// popover's dismiss region is the answer only when no Cancel button exists at all, so a missing button is
    /// found out by `cancelConfirmation` and the tests, not hidden.
    @MainActor
    static func confirmationCancel(in app: XCUIApplication) -> XCUIElement {
        for scoped in [app.sheets.buttons["Cancel"], app.alerts.buttons["Cancel"], app.popovers.buttons["Cancel"]] {
            let candidate = scoped.firstMatch
            if candidate.exists {
                return candidate
            }
        }
        let flat = app.buttons.matching(NSPredicate(format: "label == %@", "Cancel"))
        return flat.allElementsBoundByIndex.last(where: { $0.exists }) ?? flat.firstMatch
    }

    /// Whether a confirmation is open now: a Cancel button exists, or, as the fallback, the popover's dismiss region.
    @MainActor
    static func isConfirmationOpen(in app: XCUIApplication) -> Bool {
        confirmationCancel(in: app).exists || popoverDismissRegion(in: app).exists
    }

    /// Cancels the open confirmation: the Cancel button first; when there is none (a popover without one), a tap
    /// outside the bubble on the dismiss region, at its leading edge. Returns whether either was found.
    @MainActor
    @discardableResult
    static func cancelConfirmation(in app: XCUIApplication) -> Bool {
        let cancel = confirmationCancel(in: app)
        if cancel.exists {
            cancel.tap()
            return true
        }
        let region = popoverDismissRegion(in: app)
        if region.exists {
            region.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5)).tap()
            return true
        }
        return false
    }

    /// Waits (bounded) until the confirmation is open: a Cancel button exists, in any presentation, or the popover's
    /// dismiss region does.
    @MainActor
    static func waitForConfirmation(in app: XCUIApplication, timeout: TimeInterval = 10) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if isConfirmationOpen(in: app) {
                return true
            }
            _ = app.buttons["Cancel"].firstMatch.waitForExistence(timeout: 0.5)
        } while Date() < deadline
        return isConfirmationOpen(in: app)
    }

    /// Waits until the confirmation is open (its Cancel is on screen), then returns the button
    /// named `title`. `confirmIdentifier` is the confirm button's own identifier (nil for Cancel).
    /// The lookup order: the identifier (may not survive inside a system dialog), then the sheet,
    /// alert or popover, then the LAST hittable button with the title that is not the delete
    /// button behind the dialog. The dialog is presented above, so it comes last. A wrong pick
    /// fails an assertion afterwards; it does not pass silently. `onMissing` is called with a
    /// short name when nothing was found (the callers attach the accessibility tree).
    @MainActor
    static func confirmationButton(
        _ title: String,
        confirmIdentifier: String? = nil,
        in app: XCUIApplication,
        onMissing: (String) -> Void = { _ in }
    ) -> XCUIElement? {
        guard waitForConfirmation(in: app) else {
            onMissing("missing: the delete confirmation")
            return nil
        }
        if title == "Cancel" {
            // The popover form may have no Cancel button on an older build: the dismiss region then stands for it.
            let cancel = confirmationCancel(in: app)
            return cancel.exists ? cancel : popoverDismissRegion(in: app)
        }
        if let confirmIdentifier {
            let byIdentifier = element(confirmIdentifier, in: app)
            if byIdentifier.exists && byIdentifier.isHittable {
                return byIdentifier
            }
        }
        for scoped in [app.sheets.buttons[title], app.alerts.buttons[title], app.popovers.buttons[title]] {
            let candidate = scoped.firstMatch
            if candidate.exists && candidate.isHittable {
                return candidate
            }
        }
        let behind: Set<String> = ["rating-delete", "brew-list-delete", "note-editor-delete"]
        let matches = app.buttons.matching(NSPredicate(format: "label == %@", title)).allElementsBoundByIndex
        if let last = matches.last(where: { $0.exists && $0.isHittable && !behind.contains($0.identifier) }) {
            return last
        }
        onMissing("missing: the confirmation button \(title)")
        return nil
    }

    // MARK: Waits on real state (M14-T50): no fixed pauses

    // MARK: Positive markers instead of waiting for nothing (M19-T52)
    //
    // A test that says "X does not appear" used to wait out a timeout (or sleep) and then look. It now waits for a
    // POSITIVE sign that the screen has settled, and only then looks once, with no wait: `exists` is false at once, or
    // the test fails. The signs are an element the screen shows when it is done, or the stub's traffic marker.

    /// The launch argument of the stub-traffic marker (`UITestFixtures.trafficArgument`): a hidden element
    /// `ui-test-stub-traffic` whose label is "answered/begun" of the stub API's requests. The UI-test bundle cannot
    /// import the app.
    static let trafficArgument = "-CupmarkUITestStubTraffic"

    /// The launches of the tests that start through `RootView` on the stub network (`UITestRootMode`): a sign-in
    /// that succeeds, a saved sign-in that can no longer be refreshed, and no network at all.
    static let signInSucceedsArgument = "-CupmarkUITestSignInSucceeds"
    static let sessionExpiredArgument = "-CupmarkUITestSessionExpired"
    static let offlineArgument = "-CupmarkUITestOffline"

    /// Waits until the stub API has answered at least the given number of requests for each path of `paths` (a path
    /// matches by its end, so `["community": 1]` is the community read of whatever bean, `["/rankings": 1]` the ranking),
    /// and none is in flight (the launch needs `trafficArgument`). The positive sign for "the answer is in" before a
    /// test checks what the answer did NOT show.
    ///
    /// Name the path of the read that matters. `atLeast` alone counts any request, including those of the launch, and
    /// proves nothing about a request that has not begun; use it only together with `paths`, or to say "something was
    /// answered since" with a count read before.
    @MainActor
    @discardableResult
    static func waitForStubAnswers(atLeast: Int = 1, paths: [String: Int] = [:], in app: XCUIApplication, timeout: TimeInterval = 10) -> Bool {
        let marker = element("ui-test-stub-traffic", in: app)
        return poll(timeout: timeout) {
            guard marker.exists else {
                return false
            }
            // "<answered>/<begun> <path>=<n> <path>=<n>"
            let words = marker.label.split(separator: " ")
            let counts = (words.first ?? "").split(separator: "/").compactMap { Int($0) }
            guard counts.count == 2, counts[0] == counts[1], counts[0] >= atLeast else {
                return false
            }
            var byPath: [String: Int] = [:]
            for word in words.dropFirst() {
                let pair = word.split(separator: "=", maxSplits: 1)
                if pair.count == 2, let number = Int(pair[1]) {
                    byPath[String(pair[0])] = number
                }
            }
            return paths.allSatisfy { wanted in byPath.filter { $0.key.hasSuffix(wanted.key) }.values.reduce(0, +) >= wanted.value }
        }
    }

    /// Waits until `marker` (an element of the screen that shows when `gone` has closed, for example the control
    /// underneath) is hittable again, then reports whether `gone` is absent, with one look and no wait.
    @MainActor
    static func waitUntilClosed(_ gone: XCUIElement, behind marker: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        poll(timeout: timeout) { marker.exists && marker.isHittable } && !gone.exists
    }

    /// For "it does not show": waits for the positive sign that the screen has settled (`anchor` exists, can be hit and
    /// its frame stands still), then reports whether `absent` is not there, with one look and no wait.
    @MainActor
    static func isAbsentOnceSettled(_ absent: XCUIElement, anchor: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        guard poll(timeout: timeout, until: { anchor.exists && anchor.isHittable }) else {
            return false
        }
        waitUntilSettled(anchor)
        return !absent.exists
    }

    /// For a claim that nothing happens after a tap or a drag, which has no positive sign of its own: watches `absent`
    /// for a short bounded window (`seconds`, polled every 0.1 s, no sleep) and reports whether it never showed.
    @MainActor
    static func staysAbsent(_ absent: XCUIElement, for seconds: TimeInterval = 1) -> Bool {
        !poll(timeout: seconds, interval: 0.1) { absent.exists }
    }

    /// The number of requests the stub has answered so far (the launch needs `trafficArgument`); 0 when unreadable.
    @MainActor
    static func stubAnswered(in app: XCUIApplication) -> Int {
        let label = element("ui-test-stub-traffic", in: app).label
        return Int((label.split(separator: " ").first ?? "").split(separator: "/").first ?? "") ?? 0
    }

    /// Waits until `reading` has given the same value at `calm` looks in a row: "it came to rest",
    /// used after a positive sign, so that something late that would still change the screen is seen.
    @MainActor
    @discardableResult
    static func waitForCalm(looks calm: Int = 3, timeout: TimeInterval = 5, interval: TimeInterval = 0.2, _ reading: () -> String) -> Bool {
        var last = reading()
        var same = 1
        return poll(timeout: timeout, interval: interval) {
            let now = reading()
            same = now == last ? same + 1 : 1
            last = now
            return same >= calm
        }
    }

    /// Waits for the frame of `element` to stand still (the positive sign that a layout shift is over), then returns it.
    @MainActor
    static func settledFrame(of element: XCUIElement, timeout: TimeInterval = 5) -> CGRect {
        waitUntilSettled(element, timeout: timeout)
        return element.frame
    }

    /// Polls `condition` until it holds or `timeout` passes; the run loop turns between the looks, there is no fixed pause.
    @MainActor
    @discardableResult
    static func poll(timeout: TimeInterval, interval: TimeInterval = 0.1, until condition: () throws -> Bool) rethrows -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if try condition() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(interval))
        }
        return try condition()
    }

    /// Waits until `reading` gives the same value for `calmReadings` looks in a row (an animation or a spring-back is over).
    /// Returns whether it came to rest within `timeout`.
    @MainActor
    @discardableResult
    static func waitUntilSettled<Value: Equatable>(timeout: TimeInterval = 5, calmReadings: Int = 3, _ reading: () -> Value) -> Bool {
        var last = reading()
        var calm = 1
        return poll(timeout: timeout, interval: 0.1) {
            let now = reading()
            calm = now == last ? calm + 1 : 1
            last = now
            return calm >= calmReadings
        }
    }

    /// Waits until the element's frame stands still.
    @MainActor
    @discardableResult
    static func waitUntilSettled(_ element: XCUIElement, timeout: TimeInterval = 5) -> Bool {
        waitUntilSettled(timeout: timeout) { element.frame }
    }
}
