import SwiftUI

/// "My brews of this coffee" on the shelf entry screen (M2-T44, ADR 0027 addendum): the
/// user's own mean of each rating criterion over the rated brews of this bag, with the
/// number of rated brews. A row of chips (M2-T52, chips since M2-T56b) switches between all
/// methods and each method with enough rated brews; the count, the rows and the footer follow
/// it. The choice is view state only: it resets when the screen is left. The section is a card
/// on `Surface` under the header style of the form.
///
/// - Read-only and offline: it shows what `StatisticsRules.coffeeAverages` made from the
///   local store. Nothing is typed, nothing is sent.
/// - No rated brew: one short line, "No rated brew yet", never zeros; "Rate a brew to see your averages here" is
///   behind the header's info icon (M2-T183).
/// - One rated brew: its values, and a footer that says they are the one brew's, not an
///   average.
/// - A row is a label, the value (one decimal, device locale) and a bar of the mean as a
///   share of the top of the scale, drawn with shapes in the accent colour. The community
///   value (M4) shows under the row only when the row has one.
/// - With three or more criteria that have a value (M2-T182, M2-T198) the bag screen draws the diagram of the shown
///   choice in a card of its own under the action bar (`CoffeeDiagramSection`), not in this group. The group then
///   holds the chips, the count and the bars inside a nested group "Details" (`form-averages-details`) that starts
///   closed. With fewer there is no diagram and the bars show directly. The choice is the screen's, so the chips
///   here switch the diagram above too.
struct CoffeeAveragesSection: View {
    let averages: CoffeeAverages
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The taste reference of the bag (M2-T92, ADR 0050), nil when nothing matches: the bands on the bars. The
    /// reference card itself is on the bag screen under "Information" (M2-T130), not in this section.
    var reference: TasteReferenceMatch? = nil
    /// Whether the group is open (M2-T110): it starts closed, and the summary row at the top of the bag screen opens it.
    var expansion: Binding<SectionCollapse>? = nil
    /// What the community read of the bean says (M4-T23). The rows already carry the numbers
    /// (`CoffeeAverages.withCommunity`); this adds the line for the two states without a number: "not
    /// enough ratings yet" and the locked entry to the paywall (this screen is not the logging flow).
    var community: CommunityState = .hidden

    /// The scroll anchor of the section, for `CoffeeSummaryRow`.
    static let anchor = "coffee-averages-section"

    /// The method the chips chose: the screen's state, shared with the diagram above the groups (M2-T198).
    @Binding var choice: CoffeeAveragesChoice
    /// The nested "Details" group with the bars (M2-T182): closed when the screen is made, view state only.
    @State private var details = SectionCollapse()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.locale) private var locale

    var body: some View {
        summarySection
    }

    /// The explanation in the header plate: one brew is not an average, several are (M2-T116: it was the last row).
    private var averagesInfo: InfoSpec? {
        if averages.isEmpty {
            // The empty state is one short line; the sentence that says what to do is here (M2-T183).
            return InfoSpec(L10n.coffeeAveragesEmpty, identifier: "info-coffee-averages-footer")
        }
        return InfoSpec(shown.ratedBrews == 1 ? L10n.coffeeAveragesFooterSingle : L10n.coffeeAveragesFooterMany, identifier: "info-coffee-averages-footer")
    }

    private var summarySection: some View {
        CollapsibleFormSection(title: L10n.coffeeAveragesHeader, identifier: "form-averages", icon: Theme.Art.iconStatistics, expansion: expansion, info: averagesInfo) {
            if averages.isEmpty {
                Text(L10n.coffeeAveragesEmptyShort)
                    .secondaryText()
                    .accessibilityIdentifier("coffee-averages-empty")
                // Before the first rated brew the bean's community numbers stand on their own (M4-T24).
                communityRows
                communityLine
            } else {
                if averages.choices.count > 1 {
                    methodChips
                }
                LabeledContent {
                    Text(shown.ratedBrews, format: .number)
                } label: {
                    Text(L10n.coffeeAveragesRatedCount)
                }
                .frame(minHeight: 44)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("coffee-averages-count")
                .anchoredIf(averages.choices.count <= 1)
                if averages.hasNoKnownScores {
                    // Rated, but only on criteria a newer vocabulary has.
                    Text(L10n.statisticsNoKnownScores)
                        .secondaryText()
                }
                if shown.offersDiagram {
                    // The diagram of these numbers stands under the action bar (M2-T198); the bars are one tap away.
                    // What the community's shape is missing for stands here, above the closed bars.
                    communityNotes
                    NestedGroupHeader(title: L10n.shelfEntryDetailsHeader, isExpanded: details.isExpanded, identifier: "form-averages-details-header") {
                        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) {
                            details.toggle()
                        }
                    }
                    if details.isExpanded {
                        bars
                    }
                } else {
                    // Too few criteria for a diagram: the bars as before, not nested, so nothing is lost.
                    bars
                    communityNotes
                }
            }
        }
    }

    /// The marks under the numbers: "unverified" and the community's state without a number.
    @ViewBuilder
    private var communityNotes: some View {
        if community.isUnverified {
            CommunityUnverifiedLabel()
        }
        communityLine
    }

    /// The bean's community numbers while the bag has no rated brew (M4-T24): the number of raters once, then one row
    /// per criterion the server returned, in vocabulary order, each with the community's ring on its track. Nothing
    /// without numbers.
    @ViewBuilder
    private var communityRows: some View {
        let values = community.values
        if let overall = community.overall {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: L10n.communityRowsCaption(overall.raters.formatted(.number.locale(locale))))
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                if community.isUnverified {
                    CommunityUnverifiedLabel()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("coffee-averages-community-caption")
            ForEach(Vocabulary.Criterion.allCases) { criterion in
                if let value = values[criterion] {
                    CommunityAverageRowView(criterion: criterion, label: label(criterion), value: value)
                }
            }
        }
    }

    /// The community's two states without a number (M4-T23): a sentence, or the locked entry that opens
    /// the paywall. Nothing for numbers (the rows show them) and nothing while hidden.
    @ViewBuilder
    private var communityLine: some View {
        switch community {
        case .notEnoughRatings:
            Text(L10n.coffeeAveragesCommunityNotEnough)
                .font(.footnote)
                .secondaryText()
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("coffee-averages-community-not-enough")
        case .fewRatings(let n):
            Text(verbatim: L10n.communityProgress(seen: String(n), needed: String(CommunityState.minimumRaters)))
                .font(.footnote)
                .secondaryText()
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("coffee-averages-community-not-enough")
        case .locked:
            UpgradeEntry(text: L10n.coffeeAveragesCommunityUpgrade, access: .allowed, identifier: "coffee-averages-community-upgrade")
        case .hidden, .numbers:
            EmptyView()
        }
    }

    private var shown: CoffeeAveragesShown {
        averages.shown(for: choice)
    }

    /// The bars: one row per criterion with the reference band and the community lines.
    private var bars: some View {
        ForEach(shown.rows) { row in
            CoffeeAverageRowView(row: row, label: label(row.criterion), reference: reference?.range(for: row.criterion), referenceAssumed: reference?.assumedArabica ?? false)
        }
    }

    /// The method switcher (M2-T52, chips in M2-T56b): "All Methods" and each method with enough
    /// rated brews, one chip each, wrapping to more rows at large text. The chosen one has the
    /// check mark, the thick edge and the selected trait. The group carries the scroll anchor of
    /// the summary row at the top of the screen (M2-T48), so the tap lands on the chips with the
    /// count and rows right below them.
    private var methodChips: some View {
        ThemeChipFlow(spacing: ThemeBlockMetrics.chipSpacing) {
            ThemeChipButton(isSelected: averages.resolved(choice) == .all) {
                choice = .all
            } label: {
                Text(L10n.statisticsMethodAll)
            }
            .accessibilityIdentifier("coffee-averages-method-all")
            ForEach(averages.methods) { entry in
                ThemeChipButton(isSelected: averages.resolved(choice) == .method(entry.method)) {
                    choice = .method(entry.method)
                } label: {
                    Text(verbatim: label(entry.method))
                }
                .accessibilityIdentifier("coffee-averages-method-option")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(L10n.statisticsMethodPicker))
        .accessibilityIdentifier("coffee-averages-method-picker")
        .id(CoffeeAveragesSection.anchor)
    }

    /// A vocabulary label from contracts/i18n, the id if the bundle has none.
    private func label<Item: VocabularyItem>(_ item: Item) -> String {
        (try? vocabulary.label(for: item, language: language)) ?? item.rawValue
    }
}

private extension View {
    /// The scroll anchor of the averages section on this row, while no picker carries it.
    @ViewBuilder
    func anchoredIf(_ condition: Bool) -> some View {
        if condition {
            id(CoffeeAveragesSection.anchor)
        } else {
            self
        }
    }
}

/// The score at the top of a stored bag's screen, under its name (M2-T48; in the name's card since M2-T118): "Overall
/// 3.7, rated brews 3" and, with more than one bag of the bean, the product line. The overall line is shown only with a
/// rated brew that scores `overall` (no zeros, no empty state: the section below has that). A tap calls `onSelect`,
/// which scrolls to the dimension section. At least 44 points; VoiceOver reads the label "Your ratings of this
/// coffee", the text as the value and the hint says where the tap goes.
struct CoffeeSummaryRow: View {
    let averages: CoffeeAverages
    /// The mean over all the user's bags of this bean (M2-T49), nil with one bag of it or no
    /// rated brew: the line is then not shown.
    var product: OverallAverage?
    let onSelect: () -> Void
    @Environment(\.locale) private var locale

    var body: some View {
        if averages.summaryOverall != nil || product != nil {
            VStack(alignment: .leading, spacing: 2) {
                if let mean = averages.summaryOverall {
                    bagButton(mean: mean)
                }
                // The product line under the bag summary (M2-T49), the wording of the shelf list.
                if let product {
                    Text(verbatim: ShelfAverageLines.productText(product, locale: locale))
                        .font(.footnote)
                        .monospacedDigit()
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("coffee-summary-product")
                }
            }
        }
    }

    private func bagButton(mean: Double) -> some View {
        let text = L10n.coffeeSummaryOverall(
            mean: mean.formatted(StatisticsRules.meanStyle().locale(locale)),
            brews: averages.ratedBrews.formatted(.number.locale(locale))
        )
        return Button(action: onSelect) {
            HStack(spacing: 8) {
                Text(verbatim: text)
                    .font(.headline)
                    .monospacedDigit()
                    .accentText()
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.down")
                    .font(.footnote)
                    .secondaryText()
                    .accessibilityHidden(true)
            }
            .minimumTapTarget()
        }
        // Its own tap: the name above it in the same row is not a button.
        .buttonStyle(.borderless)
        .accessibilityLabel(Text(L10n.coffeeSummaryLabel))
        .accessibilityValue(Text(verbatim: text))
        .accessibilityHint(Text(L10n.coffeeSummaryHint))
        .accessibilityIdentifier("coffee-summary")
    }
}

/// One criterion: its label and value, a bar, and the community value when there is one.
/// VoiceOver reads the label and value as one element, "Aroma, 3.5 of 5"
/// (`RatingFormat.spokenScore`), and the reference band, when there is one, as the next element,
/// "Aroma, reference range 3.5 to 4.0".
///
/// The reference band (M2-T92, ADR 0050) is the range graders gave coffees like this one, drawn on
/// the same track as the user's own bar. A row with a community value shows that and no band
/// (community replaces reference per row).
struct CoffeeAverageRowView: View {
    let row: CoffeeAverageRow
    let label: String
    /// The cupping range of the criterion for this bag, nil when there is none (sweetness, no match).
    var reference: ReferenceSpread? = nil
    /// The band is the assumed arabica reference (no species set): VoiceOver says so.
    var referenceAssumed = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.locale) private var locale

    /// The band shown on this row: none once the community has numbers for it.
    private var band: ReferenceSpread? {
        row.community == nil ? reference : nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            // Label above value at the accessibility sizes, so neither is cut off.
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(spacing: 8))
            layout {
                Text(verbatim: label)
                if !dynamicTypeSize.isAccessibilitySize {
                    Spacer(minLength: 0)
                }
                // With the bean's numbers below, the user's own value says it is the bag's (M4-T23).
                if row.community != nil {
                    Text(verbatim: L10n.coffeeAveragesOwnBag)
                        .font(.footnote)
                        .secondaryText()
                }
                Text(row.mean, format: StatisticsRules.meanStyle())
                    .monospacedDigit()
                    .accentText()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: label))
            .accessibilityValue(Text(verbatim: spokenValue))
            .accessibilityIdentifier("coffee-average-row")
            bar
            if let community = row.community {
                Text(verbatim: communityText(community))
                    .font(.footnote)
                    .monospacedDigit()
                    .secondaryText()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityHidden(true)
            }
        }
        .frame(minHeight: 44, alignment: .leading)
    }

    /// The bar. With a band it is its own element (so the band can be found and read); without,
    /// decoration only.
    @ViewBuilder
    private var bar: some View {
        if let band {
            AverageBar(fraction: row.barFraction, reference: band, community: row.community?.mean)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: label))
                .accessibilityValue(Text(verbatim: ReferenceText.spoken(band, locale: locale, assumed: referenceAssumed)))
                .accessibilityIdentifier("coffee-average-band-\(row.criterion.rawValue)")
        } else {
            AverageBar(fraction: row.barFraction, community: row.community?.mean)
                .accessibilityHidden(true)
        }
    }

    private func communityText(_ community: CommunityValue) -> String {
        L10n.coffeeAveragesCommunity(
            mean: community.mean.formatted(StatisticsRules.meanStyle().locale(locale)),
            raters: community.raters.formatted(.number.locale(locale))
        )
    }

    /// "3.5 of 5", then the community's value when there is one.
    private var spokenValue: String {
        let own = RatingFormat.spokenShownScore(row.mean, locale: locale)
        guard let community = row.community else {
            return own
        }
        return "\(L10n.coffeeAveragesOwnBag), \(own), \(CommunitySpoken.text(community, locale: locale))"
    }
}

/// A bar: a track and the filled part, both capsules, in the accent colour; `fraction` nil draws the track
/// only (the confirm screen has no own value). With `reference` (M2-T92) the cupping range of the criterion
/// is drawn on the same track: a band from p10 to p90 in a lower-key colour (`Theme.referenceBandOpacity`
/// of `textSecondary`, with a thin edge) and a thin tick at the median. The band is a little taller than the
/// bar and is an overlay, so it never changes the row's height. Decoration only: the callers give the
/// values to VoiceOver.
struct AverageBar: View {
    /// 0 to 1, or nil for no own bar.
    let fraction: Double?
    var reference: ReferenceSpread? = nil
    /// The bean's community mean (M4-T24), drawn as a ring on the track, the shape of the community's marker on the
    /// rating's bean rows; nil for none.
    var community: Double? = nil
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    /// The height of the band and the tick; the bar is 8, so the row's spacing of 6 holds it.
    private static let bandHeight: CGFloat = 14

    var body: some View {
        // Back to front: the track, the reference band, then the user's own bar on top of the band, so the
        // own bar is never dimmed by it. The median tick is drawn last (above the own bar) so it stays visible
        // where the bar covers the band.
        Capsule()
            .fill(Theme.accent.opacity(0.2))
            .frame(height: 8)
            .overlay {
                if let reference {
                    band(reference)
                }
            }
            .overlay(alignment: .leading) {
                GeometryReader { proxy in
                    if let fraction {
                        Capsule()
                            .fill(Theme.accent)
                            .frame(width: proxy.size.width * min(1, max(0, fraction)))
                    }
                }
            }
            .overlay {
                if let reference {
                    tick(reference)
                }
            }
            .overlay {
                if let community {
                    ring(community)
                }
            }
    }

    /// The community's ring, 12 points, its centre at the mean, kept inside the track.
    private func ring(_ mean: Double) -> some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let side: CGFloat = 12
            let centre = width * CoffeeAverageRow.barFraction(of: mean)
            let start = min(max(0, centre - side / 2), max(0, width - side))
            Circle()
                .strokeBorder(Theme.textPrimary, lineWidth: 2)
                .background(Circle().fill(Theme.surface))
                .frame(width: side, height: side)
                .padding(.leading, start)
                .frame(width: width, height: proxy.size.height, alignment: .leading)
        }
        .allowsHitTesting(false)
    }

    private var isStrong: Bool {
        reduceTransparency || contrast == .increased
    }

    /// The band from p10 to p90, placed by a leading padding (right-to-left safe) and clamped to the track, at
    /// least 4 points wide and never past either end.
    private func band(_ spread: ReferenceSpread) -> some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let low = width * CoffeeAverageRow.barFraction(of: spread.p10)
            let high = width * CoffeeAverageRow.barFraction(of: spread.p90)
            let bandWidth = min(width, max(4, high - low))
            let start = min(max(0, low), max(0, width - bandWidth))
            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .fill(Theme.textSecondary.opacity(isStrong ? Theme.referenceBandStrongOpacity : Theme.referenceBandOpacity))
                .overlay {
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .strokeBorder(Theme.textSecondary, lineWidth: isStrong ? 1.5 : 1)
                }
                .frame(width: bandWidth, height: AverageBar.bandHeight)
                .padding(.leading, start)
                .frame(width: width, height: proxy.size.height, alignment: .leading)
        }
        .allowsHitTesting(false)
    }

    /// The median tick, 2 points wide, kept inside the track.
    private func tick(_ spread: ReferenceSpread) -> some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let centre = width * CoffeeAverageRow.barFraction(of: spread.median)
            let start = min(max(0, centre - 1), max(0, width - 2))
            Rectangle()
                .fill(Theme.textSecondary)
                .frame(width: 2, height: AverageBar.bandHeight)
                .padding(.leading, start)
                .frame(width: width, height: proxy.size.height, alignment: .leading)
        }
        .allowsHitTesting(false)
    }
}
