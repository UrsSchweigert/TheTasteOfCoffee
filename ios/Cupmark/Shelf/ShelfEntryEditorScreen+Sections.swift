import SwiftUI

// The sections of the bag screen's form (M19-T72: moved out of `ShelfEntryEditorScreen.swift`, unchanged).

extension ShelfEntryEditorScreen {
    func sections(scrollTo proxy: ScrollViewProxy) -> some View {
        Form {
            titleSection(scrollTo: proxy)
            // A bag without a catalogue name is named as it is added (M2-T128).
            if model.isAdding, model.needsName {
                BagNameSection(model: model)
            }
            // The coffee picked from CoffeeDB and its roaster, with the credits (M7-T16): on the confirm screen here.
            if brewRoute == nil {
                CatalogueRecordSection(record: catalogueRecord)
            }
            if let route = brewRoute {
                actionsSection(route)
                // The criteria diagram, first under the action bar and in no group (M2-T198); nothing with fewer
                // than three criteria with a value.
                CoffeeDiagramSection(averages: shownAverages, choice: averagesChoice, vocabulary: vocabulary, language: language, reference: model.tasteReference)
            }
            if let issue = model.issue {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(SyncIssueTexts.title(for: issue))
                            .font(.headline)
                        Text(SyncIssueTexts.message(for: issue))
                            .font(.footnote)
                    }
                    .accessibilityElement(children: .combine)
                }
                .surfaceRow()
            }
            // Not while the screen closes after its own removal.
            if let failure = model.failure, !model.didDelete {
                Section {
                    Label {
                        Text(ShelfEntryEditorScreen.message(for: failure))
                    } icon: {
                        ThemeGlyph(Theme.Icon.warning)
                            .accessibilityHidden(true)
                    }
                    .accessibilityIdentifier("shelf-entry-error")
                }
                .surfaceRow()
            }
            if let route = brewRoute {
                // The order of a stored bag (M2-T180): "Information", the bag's characteristics ("Merkmale"), the catalogue
                // record, the recipes, the taste reference (the reference of the criteria, so directly above "My brews"),
                // "My brews", the photos, then "Details" below.
                ShelfEntryInformationSection(model: model, vocabulary: vocabulary, language: language) {
                    brewsLink(route)
                } photo: {
                    ownPhotoRows
                }
                // The bag's own characteristics, editable with brews or without (M2-T104, ADR 0052).
                if model.canEditAttributes {
                    ShelfEntryCharacteristicsSection(model: model, vocabulary: vocabulary, language: language, startsOpen: true)
                }
                // "Buy again" (ADR 0127): nothing and no space without an offer.
                if offersState == .on, let offer = bagOffer.offer {
                    bagOfferSection(offer)
                }
                // The coffee picked from CoffeeDB and its roaster, with the credits (M7-T16).
                CatalogueRecordSection(record: catalogueRecord)
                // The recipes, one tap from a brew once open (M2-T27).
                if let repeats {
                    BrewStartSection(model: repeats, vocabulary: vocabulary, language: language) { start in
                        brewing = start
                    }
                }
                // The taste reference (M2-T130): its own card, no header, directly above "My brews"; nothing without a match.
                TasteReferenceSection(query: model.tasteReferenceQuery, vocabulary: vocabulary, language: language, showsRoastScale: false)
                // The user's own averages for this bag (M2-T44), with the reference's bands. The rows carry the bean's
                // community numbers when the server gave them (M4-T23).
                CoffeeAveragesSection(averages: shownAverages, vocabulary: vocabulary, language: language, reference: model.tasteReference, expansion: $averagesGroup, community: community.state, choice: $averagesChoice)
                // A rated catalogue coffee shares a rating card image (M12-T25): the catalogue's name and maker and the
                // person's own means, never an own name, a note or a photo.
                if let card = ratingCard {
                    Section {
                        ShareImageButton(
                            title: L10n.bagShareRating,
                            previewTitle: L10n.shareRatingTitle,
                            identifier: "bag-share-rating",
                            key: card
                        ) { [locale] in
                            ShareImageRenderer.image(of: RatingCardImageView(card: card, locale: locale), locale: locale)
                        }
                    }
                    .surfaceRow()
                }
                // Always there and open, with no photos too (M2-T180).
                if let photos {
                    BagPhotosSection(model: photos)
                }
                // A coffee of the curated database can be reported (ADR 0069 point 9): the feedback screen on `problem`.
                if model.bean.isCuratedEntry {
                    curatedReportSection
                }
            } else {
                // The bag's own characteristics, editable with brews or without (M2-T104, ADR 0052).
                if model.canEditAttributes {
                    ShelfEntryCharacteristicsSection(model: model, vocabulary: vocabulary, language: language, startsOpen: false)
                }
                // The confirm screen of a coffee the catalogue has, after its characteristics and before the reference as on
                // the Open Food Facts confirm screen: the bean's community overall before the bag exists, for a user who may
                // read it, else the teaser (M4-T24, ADR 0046 point 3).
                if model.isConfirmingCatalogueBean {
                    CommunityConfirmSection(state: community.state)
                }
                if model.hasBean {
                    // A bag being added has no averages: the reference of the chosen bean stands on its own (M2-T97).
                    TasteReferenceSection(query: model.tasteReferenceQuery, vocabulary: vocabulary, language: language, collapsible: true)
                }
            }
            // A stored bag shows its dates once, in "Information" (M2-T179).
            if brewRoute == nil {
                ShelfEntryDatesSection(model: model, showsDaysSinceRoast: true)
            }
            ShelfEntryBagSection(model: model, vocabulary: vocabulary, language: language)
        }
    }

    /// The card's button opens the server's redirect in Safari; no placement event is recorded (ADR 0127 point 6).
    func bagOfferSection(_ offer: BagOffer) -> some View {
        Section {
            BagOfferCard(offer: offer, locale: locale) {
                if let url = DealsListModel.shopURL(placement: offer.coffee.placementId, baseURL: apiClient?.baseURL) {
                    openURL(url)
                }
            }
        }
        .surfaceRow()
    }

    /// "Report a problem with this entry" of a curated coffee: opens the feedback screen with the topic `problem` and a
    /// hint to name the coffee, as the request carries no bean id (ADR 0069 point 9).
    var curatedReportSection: some View {
        Section {
            Button {
                isReportingEntry = true
            } label: {
                Label {
                    Text(L10n.curatedReport)
                        .foregroundStyle(Theme.textPrimary)
                } icon: {
                    ThemeGlyph(Theme.Icon.warning)
                        .accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .accessibilityHint(Text(L10n.curatedReportHint))
            .accessibilityIdentifier("curated-report")
        }
        .surfaceRow()
    }
}
