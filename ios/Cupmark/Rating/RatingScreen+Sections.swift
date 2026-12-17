import SwiftUI

// The sections of the rating form (M19-T71: moved out of `RatingScreen.swift`, unchanged).

extension RatingScreen {
    /// The score header card (M2-T56b): the overall score as a large number on the bean scale (it
    /// follows the bean row below, "Not rated" until it has one; VoiceOver "3.5 of 5"), then the
    /// bean, the method and the time. The row reads the draft only; the beans, their markers and
    /// the saving are the criteria rows'.
    var scoreHeader: some View {
        let criterion = Vocabulary.Criterion.overall
        let label = VocabularyLabels.label(for: criterion, in: vocabulary, language: language)
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        return layout {
            Text(verbatim: label)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            if !dynamicTypeSize.isAccessibilitySize {
                Spacer(minLength: 0)
            }
            // The card is as high as the large number from the start (M14-T35): "Not rated" is smaller, and the
            // first tap on the overall beans would make the card grow and push the rows below it down.
            ZStack(alignment: dynamicTypeSize.isAccessibilitySize ? .leading : .trailing) {
                Text(verbatim: RatingScreen.widestScoreText(locale: locale))
                    .font(Theme.titleFont(.largeTitle))
                    .monospacedDigit()
                    .hidden()
                if let text = model.scoreText(for: criterion, locale: locale) {
                    Text(verbatim: text)
                        .font(Theme.titleFont(.largeTitle))
                        .monospacedDigit()
                        .accentText()
                } else {
                    Text(verbatim: L10n.beanRatingNotRated())
                        .font(.title3)
                        .secondaryText()
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(scoreHeaderValue(for: criterion))
        .accessibilityIdentifier("rating-header-score")
    }

    /// A score as the header writes it, for the room the header keeps: the top of the shown scale, one decimal.
    static func widestScoreText(locale: Locale) -> String {
        RatingScale.shownScale.maximum.formatted(StatisticsRules.meanStyle().locale(locale))
    }

    func scoreHeaderValue(for criterion: Vocabulary.Criterion) -> Text {
        if let text = model.spokenScoreText(for: criterion, locale: locale) {
            return Text(verbatim: text)
        }
        return Text(verbatim: L10n.beanRatingNotRated())
    }

    var brewSection: some View {
        Section {
            if model.overallLeads {
                // No Overall score when the screen opened (M7-T138): the control itself is the first thing in the first
                // section and keeps its place for the life of the screen. Once it has a value the score header
                // comes in above it, so the row is never moved under a finger or away from VoiceOver focus.
                if model.showsScoreHeaderAboveOverall {
                    scoreHeader
                }
                beanRow(for: .overall)
            } else {
                scoreHeader
            }
            BeanSummaryView(summary: model.bean, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("rating-bean")
            if let method = model.method {
                LabeledContent {
                    Text(verbatim: VocabularyLabels.label(for: method, in: vocabulary, language: language))
                } label: {
                    Text(L10n.brewMethod)
                }
                .accessibilityElement(children: .combine)
            }
            if let brewedAt = model.brewedAt {
                LabeledContent {
                    Text(brewedAt, format: DisplayDate.dayAndTime)
                } label: {
                    Text(L10n.ratingBrewedAt)
                }
                .accessibilityElement(children: .combine)
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.ratingBrewHeader)
        }
        .surfaceRow()
    }

    var lastRatingSection: some View {
        Section {
            // The icon is beside the button it explains, in its row (M2-T114).
            HStack(spacing: 4) {
                Button {
                    model.useLastRating()
                } label: {
                    // The dark pill with the arrow-back symbol (the art set has no such picture, M2-T79c).
                    ThemePillLabel(kind: .dark, systemImage: "arrow.uturn.backward", title: lastRatingTitle)
                }
                .buttonStyle(.titlePill(.dark))
                .accessibilityIdentifier("rating-use-last")
                InfoButton(L10n.ratingUseLastFooter, identifier: "info-rating-use-last-footer", subject: L10n.ratingUseLast)
            }
        }
        .themePillRow()
    }

    /// The offer says where its rating comes from (ADR 0026, Addendum M2-T27).
    var lastRatingTitle: LocalizedStringKey {
        switch model.lastRatingSource {
        case .sameBean:
            return L10n.ratingUseLastSameBean
        case .repeatedBrew:
            return L10n.ratingUseLastRepeatedBrew
        case .sameBag, .none:
            return L10n.ratingUseLast
        }
    }

    /// One criterion's bean row. Overall is first and large while the other seven are folded (M14-T18) and while it
    /// leads the screen (M7-T138).
    func beanRow(for criterion: Vocabulary.Criterion) -> some View {
        RatingBeanRow(
            title: VocabularyLabels.label(for: criterion, in: vocabulary, language: language),
            question: question(for: criterion),
            rules: BeanRatingRules(scale: RatingDraft.scale),
            value: scoreBinding(for: criterion),
            markers: model.markers(for: criterion),
            markerIdentifier: "rating-marker-\(criterion.rawValue)",
            rowIdentifier: "rating-score-\(criterion.rawValue)",
            reference: model.referenceLine(for: criterion),
            referenceIdentifier: "rating-reference-\(criterion.rawValue)",
            reservedMarkers: model.markersOnceScored(for: criterion),
            reservedReference: model.referenceLineOnceScored(for: criterion)
        )
        .font((model.usesFold || model.overallLeads) && criterion == .overall ? .title3.weight(.semibold) : nil)
    }

    var scoresSection: some View {
        Section {
            // Above the bean rows, so it is read before the first one is set.
            communityLine
            ForEach(model.scoresSectionCriteria) { criterion in
                beanRow(for: criterion)
            }
            if model.showsFold {
                foldRow
            }
            // While the rating can be changed the row stays, down to 0 (M14-T35): the tap that scores the last
            // criterion does not take a row away and move what is below.
            if !model.draft.isComplete || !model.isReadOnly {
                LabeledContent {
                    Text(model.draft.missingCriteria.count, format: .number)
                } label: {
                    Text(L10n.ratingScoresMissing)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("rating-scores-missing")
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.ratingScoresHeader, info: InfoSpec(L10n.ratingScoresFooter, identifier: "info-rating-scores-footer"))
        }
        .surfaceRow()
    }

    /// "Same as last time: change" (M14-T18, ADR 0080): the seven other scores are the bag's last rating's; a tap opens
    /// their rows with those values.
    var foldRow: some View {
        Button {
            withAnimation {
                model.openFold()
            }
        } label: {
            HStack(spacing: 8) {
                Text(L10n.ratingFold)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: "chevron.down")
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
            }
            .minimumTapTarget()
        }
        .buttonStyle(.borderless)
        .accessibilityHint(Text(L10n.ratingFoldHint))
        .accessibilityIdentifier("rating-fold")
    }

    var intensitySection: some View {
        Section {
            ForEach(Vocabulary.IntensityDimension.allCases) { dimension in
                IntensityPicker(
                    title: VocabularyLabels.label(for: dimension, in: vocabulary, language: language),
                    selection: intensityBinding(for: dimension),
                    vocabulary: vocabulary,
                    language: language
                )
                .accessibilityIdentifier("rating-intensity-\(dimension.rawValue)")
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.ratingIntensityHeader)
        } footer: {
            Text(L10n.ratingIntensityFooter)
                .sectionNotePlate()
        }
        .surfaceRow()
    }

    /// "Your usual notes" (M14-T16): the person's most-picked notes as chips, one tap each, above the link to the
    /// category list. A chip toggles its note; once five are picked the others are disabled, as in the lists.
    @ViewBuilder
    var usualNotesRow: some View {
        if !model.usualNotes.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text(L10n.ratingNotesUsual)
                    .font(.footnote)
                    .secondaryText()
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("rating-usual-notes-title")
                ThemeChipFlow(spacing: ThemeBlockMetrics.chipSpacing) {
                    ForEach(model.usualNotes) { note in
                        ThemeChipButton(isSelected: model.draft.isPicked(note)) {
                            model.toggle(note)
                        } label: {
                            Text(verbatim: VocabularyLabels.label(for: note, in: vocabulary, language: language))
                        }
                        .disabled(!model.draft.canToggle(note))
                        .opacity(model.draft.canToggle(note) ? 1 : 0.5)
                        .accessibilityHint(Text(model.draft.isPicked(note) ? L10n.ratingNoteRemoveHint : L10n.ratingNotesUsualHint))
                        .accessibilityIdentifier("rating-usual-note")
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)
        }
    }

    var flavourNotesSection: some View {
        Section {
            usualNotesRow
            NavigationLink {
                FlavourCategoryList(model: model, vocabulary: vocabulary, language: language)
            } label: {
                LabeledContent {
                    Text(model.draft.flavourNotes.count, format: .number)
                } label: {
                    Text(L10n.ratingNotesChoose)
                }
            }
            .accessibilityIdentifier("rating-notes")
            ForEach(model.draft.flavourNotes) { note in
                Button {
                    model.toggle(note)
                } label: {
                    HStack {
                        Text(verbatim: VocabularyLabels.label(for: note, in: vocabulary, language: language))
                        Spacer()
                        ThemeGlyph(Theme.Icon.clear)
                            .secondaryText()
                            .accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .tint(Theme.accent)
                .accessibilityHint(Text(L10n.ratingNoteRemoveHint))
                .accessibilityIdentifier("rating-picked-note")
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.ratingNotesHeader)
        } footer: {
            Text(L10n.ratingNotesFooter)
                .sectionNotePlate()
        }
        .surfaceRow()
    }

    var buyAgainSection: some View {
        Section {
            BuyAgainPicker(selection: $model.draft.buyAgain)
                .accessibilityIdentifier("rating-buy-again")
        } footer: {
            Text(L10n.brewOfflineNote)
                .sectionNotePlate()
        }
        .surfaceRow()
    }

    /// A visible delete button for the brew (M2-T57); it asks first. Works on a read-only
    /// rating too: the brew is the user's to remove.
    var deleteSection: some View {
        Section {
            // Not straight after a brew (the logging flow, in a sheet): the brew list's rating is where a brew is
            // moved (ADR 0104).
            if mode == .later {
                moveRow
            }
            Button(role: .destructive) {
                confirmingDelete = true
            } label: {
                Label {
                    Text(L10n.brewListDelete)
                } icon: {
                    ThemeGlyph(Theme.Icon.trash)
                        .accessibilityHidden(true)
                }
                .frame(minHeight: 44)
            }
            .accessibilityIdentifier("rating-delete")
        }
        .surfaceRow()
    }

    /// "Move to another bag" (ADR 0104): the list of the person's other bags, then the confirmation. Off, with the
    /// reason, for a brew saved with a newer vocabulary (the store never moves it); a tap says why.
    var moveRow: some View {
        let isOff = model.isReadOnly
        return Button {
            if isOff {
                explainingMove = true
            } else {
                moveFlow = MoveBrewsFlow(store: noteStore, brews: [brewLocalID], vocabulary: vocabulary, language: language)
                isMovingBrew = true
            }
        } label: {
            Label {
                Text(L10n.moveBrewsBrewRow)
                    .foregroundStyle(isOff ? Theme.textSecondary : Theme.textPrimary)
            } icon: {
                ThemeIcon(.system("arrow.right.arrow.left"), family: .row)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .offReason(isShowing: $explainingMove, text: L10n.moveBrewsBrewReadOnly, identifier: "rating-move-reason")
        .accessibilityValue(isOff ? L10n.buttonOffValue(L10n.moveBrewsBrewReadOnly) : Text(verbatim: String()))
        .accessibilityHint(Text(L10n.moveBrewsBrewHint))
        .accessibilityIdentifier("rating-move")
    }
}
