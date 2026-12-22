import SwiftUI

/// The one confirm screen of a coffee picked from CoffeeDB that has no bean yet (M7-T27, M2-T101, M2-T121): the
/// coffee's name as the largest text, the coffee and its roaster with their credits (`CatalogueRecordSection`), the
/// section "Details" with the picks prefilled from `prefill_attributes` and all editable (always open), the community
/// line, the reference, and the bag's dates, size and price band. One button creates the bean and saves the bag
/// (`CatalogueCoffeeConfirmModel`). The coffee's picture stands at the top when it has one (M7-T94). Nothing is typed.
struct CatalogueCoffeeConfirmScreen: View {
    let flow: CataloguePickFlow
    let roaster: API.RoasterSummary
    let countryCode: String
    @State private var model: CatalogueCoffeeConfirmModel
    @State private var community = CommunityModel()
    @State private var describing: BeanEntryModel?
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.sharingMode) private var sharingMode

    init(flow: CataloguePickFlow, coffee: API.CatalogueCoffeeDetail, roaster: API.RoasterSummary, countryCode: String) {
        self.flow = flow
        self.roaster = roaster
        self.countryCode = countryCode
        let bag = ShelfEntryEditorModel(mode: .addConfirming, store: flow.store)
        _model = State(initialValue: CatalogueCoffeeConfirmModel(coffee: coffee, bag: bag, client: flow.client))
    }

    var body: some View {
        if model.state == .failed(.signInRequired) {
            SignInAgainView()
        } else {
            form
        }
    }

    private var form: some View {
        Form {
            if model.coffee.imageId != nil {
                Section {
                    CataloguePictureView(imageID: model.coffee.imageId, loader: flow.listContext.pictures, style: .confirm)
                        .listRowInsets(EdgeInsets())
                }
                .listRowBackground(Color.clear)
            }
            Section {
                BagTitleView(
                    summary: ShelfBeanSummary(name: model.coffee.name, brand: nil, attributes: []),
                    vocabulary: flow.vocabulary,
                    language: flow.language,
                    showsBrand: false,
                    identifier: "catalogue-confirm-name"
                ) {
                    EmptyView()
                }
            }
            .surfaceRow()
            CatalogueRecordSection(record: record)
            if let failure = failure {
                failureSection(failure)
            }
            // "Details" is always open (M2-T121): the coffee's values, each one to change.
            Section {
                IndexedPickListRow(
                    title: BeanAttributeField.origin.title,
                    selection: $model.picks.origin,
                    vocabulary: flow.vocabulary,
                    language: flow.language,
                    sections: { [vocabulary = flow.vocabulary, language = flow.language] in
                        PickListSections.origins(locale: BeanEntryScreen.locale(for: language)) { origin in
                            VocabularyLabels.label(for: origin, in: vocabulary, language: language)
                        }
                    }
                )
                .accessibilityIdentifier("catalogue-confirm-origin")
                OptionalVocabularyPicker(title: BeanAttributeField.species.title, selection: $model.picks.species, vocabulary: flow.vocabulary, language: flow.language)
                    .accessibilityIdentifier("catalogue-confirm-species")
                OptionalVocabularyPicker(title: BeanAttributeField.process.title, selection: $model.picks.process, vocabulary: flow.vocabulary, language: flow.language)
                    .accessibilityIdentifier("catalogue-confirm-process")
                IndexedPickListRow(
                    title: BeanAttributeField.variety.title,
                    selection: $model.picks.variety,
                    vocabulary: flow.vocabulary,
                    language: flow.language,
                    sections: { [vocabulary = flow.vocabulary, language = flow.language] in
                        PickListSections.alphabetical(Vocabulary.Variety.self, locale: BeanEntryScreen.locale(for: language)) { variety in
                            VocabularyLabels.label(for: variety, in: vocabulary, language: language)
                        }
                    }
                )
                .accessibilityIdentifier("catalogue-confirm-variety")
                RoastLevelPicker(selection: $model.picks.roastLevel, vocabulary: flow.vocabulary, language: flow.language)
            } header: {
                ThemeBeanFormHeader(title: L10n.lookupPicksHeader, titleStyle: BagTypeScale.sectionTitleStyle)
            }
            .surfaceRow()
            .disabled(!model.isEditable)
            // The coffee is not in our catalogue yet, so it has no raters (M4-T24).
            CommunityConfirmSection(state: community.state)
            TasteReferenceSection(query: TasteReferenceQuery(attributes: model.picks), vocabulary: flow.vocabulary, language: flow.language, speciesCanBeSet: true, collapsible: true)
            ShelfEntryDatesSection(model: model.bag, showsDaysSinceRoast: true)
                .disabled(model.isSaving)
            ShelfEntryBagSection(model: model.bag, vocabulary: flow.vocabulary, language: flow.language, showsOfflineNote: false)
                .disabled(model.isSaving)
            if let bagFailure = model.bag.failure {
                Section {
                    Label {
                        Text(ShelfEntryEditorScreen.message(for: bagFailure))
                    } icon: {
                        ThemeGlyph(Theme.Icon.warning)
                            .accessibilityHidden(true)
                    }
                    .accessibilityIdentifier("shelf-entry-error")
                }
                .surfaceRow()
            }
        }
        // The text inside the sections is smaller than their titles and the name (M2-T121).
        .font(BagTypeScale.text)
        .listSectionSpacing(.compact)
        .seeThroughCards()
        .marbleScreen()
        .navigationTitle(Text(L10n.lookupTitle))
        .navigationBarTitleDisplayMode(.inline)
        .task(id: sharingMode) {
            await community.loadWithoutCatalogueBean(provider: entitlementProvider, mode: sharingMode)
        }
        .safeAreaInset(edge: .bottom) {
            saveBar
        }
        .cataloguePickDescribe(flow: flow, entry: $describing)
    }

    /// The coffee and the roaster it was picked from, with their credits; the country in the app's language.
    private var record: CatalogueRecord {
        CatalogueRecord(picked: model.coffee, roaster: roaster, countryCode: countryCode, locale: flow.locale)
    }

    private var failure: CatalogueCoffeeConfirmModel.Failure? {
        if case .failed(let failure) = model.state {
            return failure
        }
        return nil
    }

    /// Why the bean was not made, in one sentence; for a coffee that cannot be looked up any more, the way out keeps
    /// the picks.
    private func failureSection(_ failure: CatalogueCoffeeConfirmModel.Failure) -> some View {
        Section {
            Label {
                Text(CatalogueCoffeeConfirmScreen.message(for: failure))
            } icon: {
                ThemeGlyph(failure == .coffeeGone || failure == .beanUnavailable ? Theme.Icon.cloudSlash : Theme.Icon.warning)
                    .accessibilityHidden(true)
            }
            .accessibilityIdentifier("catalogue-confirm-error")
            if failure == .coffeeGone || failure == .beanUnavailable {
                Button {
                    describing = flow.makeEntry(model.picks)
                } label: {
                    Text(L10n.scannerPickListEntry)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .tint(Theme.accent)
                .accessibilityIdentifier("catalogue-confirm-describe")
            }
        }
        .surfaceRow()
    }

    private var saveBar: some View {
        Button {
            Task {
                if let localID = await model.save() {
                    flow.shelf.onSaved(localID)
                }
            }
        } label: {
            ThemePillLabel(kind: .amber, title: saveTitle, showsProgress: model.isSaving)
        }
        .buttonStyle(.titlePill(.amber))
        .disabled(!model.canSave)
        .accessibilityIdentifier("catalogue-confirm-save")
        .padding()
        .background(.regularMaterial)
    }

    private var saveTitle: LocalizedStringKey {
        switch model.state {
        case .saving: L10n.lookupSaving
        case .failed(.coffeeGone), .failed(.retryable): L10n.lookupRetry
        case .editing, .saved, .failed(.rejected), .failed(.signInRequired), .failed(.beanUnavailable): L10n.shelfAdd
        }
    }

    static func message(for failure: CatalogueCoffeeConfirmModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .coffeeGone, .beanUnavailable: L10n.cataloguePickCoffeeUnavailable
        case .retryable: L10n.beanEntryFailedMessage
        case .rejected: L10n.beanEntryRejectedMessage
        case .signInRequired: L10n.signInAgainMessage
        }
    }
}
