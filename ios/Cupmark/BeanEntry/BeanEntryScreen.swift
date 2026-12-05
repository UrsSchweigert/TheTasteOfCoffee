import SwiftUI

/// F1 step 4 on screen (M2-T22): the pick lists for origin, species, process, variety and
/// roast level, all optional, and Save ("Next" in the add flow). After the save it shows the catalogue bean, or with a
/// shelf the one confirm screen of the bag (M2-T101).
///
/// - Origin and variety are long lists: pushed `IndexedPickList`s with an A to Z index, the
///   origins grouped by country (ADR 0011). Species and process are short pushed lists.
///   Roast level is a row of the five roast swatches (M2-T97).
/// - Every list offers "Not set" and the vocabulary's own `other` and `unknown` entries where
///   the list has them. No roaster list (ADR 0006) and no search field (invariant 1).
/// - Top of the screen (M2-T117), two cards without headers: the label photo (M2-T23, only when the
///   device has a camera, `LabelPhotoSection`), then the picks, always open. The taste reference (a card
///   without a header or a collapsing group, M2-T125) and the barcode follow. The photo is kept in memory on the model until the bean is saved. For an
///   unverified bean the saved screen then shows `LabelPhotoUploadSection` (M2-T24): the
///   form's photo uploads at once, and up to 3 can be added.
/// - The save runs in an unstructured task, so leaving the screen does not cancel a request the
///   server may already act on.
struct BeanEntryScreen: View {
    @Bindable var model: BeanEntryModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Where the saved bean is put on the shelf (M2-T18); nil offers no "Add to Shelf".
    var shelf: ShelfAddContext? = nil
    /// Whether the label photo step is offered (M2-T23). Read on appear and on return to the
    /// foreground, since camera access may have been changed in Settings.
    let camera: any LabelPhotoCameraEnvironment

    @State private var cameraAvailability: LabelPhotoCameraAvailability = .unavailable
    @Environment(\.scenePhase) private var scenePhase

    /// Written out because the private state above would otherwise limit the memberwise one.
    init(
        model: BeanEntryModel,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        shelf: ShelfAddContext? = nil,
        camera: any LabelPhotoCameraEnvironment = LiveLabelPhotoCameraEnvironment()
    ) {
        self.model = model
        self.vocabulary = vocabulary
        self.language = language
        self.shelf = shelf
        self.camera = camera
    }

    var body: some View {
        content
            .navigationTitle(Text(L10n.beanEntryTitle))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                cameraAvailability = camera.availability()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    cameraAvailability = camera.availability()
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        if case .saved(let bean) = model.state, let shelf {
            // With a shelf the saved bean leads straight to the one confirm screen of the add flow (M2-T101).
            confirmBag(.add(bean), shelf: shelf)
        } else if case .savedOffline(let beanID) = model.state, let shelf {
            confirmBag(.addStored(beanID), shelf: shelf)
        } else if case .saved(let bean) = model.state {
            BeanDetailView(
                bean: bean,
                vocabulary: vocabulary,
                language: language,
                loadImage: loadImage,
                labelPhotos: model.labelPhotoUploads.map { LabelPhotoUploadSection(model: $0, availability: cameraAvailability) }
            )
        } else if case .savedOffline = model.state {
            // Saved on the device while offline (M2-T25): the outbox creates it later.
            ThemeMessageCard(icon: Theme.Art.iconClock, title: L10n.beanEntrySavedOfflineTitle) {
                VStack(spacing: 8) {
                    Text(L10n.beanEntrySavedOfflineMessage)
                    if model.picksNotKept {
                        Text(L10n.beanEntryPicksNotKept)
                    }
                }
            }
            .accessibilityIdentifier("bean-entry-saved-offline")
        } else if model.state == .failed(.signInRequired) {
            SignInAgainView()
        } else {
            form
        }
    }

    /// The one confirm screen after the description (M2-T101): the bag screen for the saved bean, pushed in
    /// place, whose one Save writes the bag and closes the flow.
    private func confirmBag(_ mode: ShelfEntryEditorModel.Mode, shelf: ShelfAddContext) -> some View {
        ShelfEntryEditorScreen(
            store: shelf.store,
            mode: mode,
            vocabulary: vocabulary,
            language: language,
            isEmbedded: true,
            replacing: shelf.replacing,
            onFinished: { [model] localID in
                if let localID {
                    // The photo of the describe screen becomes the bag's own photo on the device (M2-T129), written
                    // off the main actor while the flow closes; nothing is sent.
                    Task { @MainActor in
                        await model.keepLabelPhoto(forShelfEntry: localID, in: shelf.store)
                    }
                    shelf.onSaved(localID)
                }
            }
        )
    }

    private var form: some View {
        Form {
            // The two ways to describe the bag lead, without headers (M2-T117): the label photo, then the picks.
            LabelPhotoSection(draft: model.labelPhoto, availability: cameraAvailability)
                .disabled(!model.isEditable)

            Section {
                IndexedPickListRow(
                    title: BeanAttributeField.origin.title,
                    selection: $model.picks.origin,
                    vocabulary: vocabulary,
                    language: language,
                    sections: { [vocabulary, language] in
                        PickListSections.origins(locale: BeanEntryScreen.locale(for: language)) { origin in
                            VocabularyLabels.label(for: origin, in: vocabulary, language: language)
                        }
                    }
                )
                .accessibilityIdentifier("bean-entry-origin")
                OptionalVocabularyPicker(
                    title: BeanAttributeField.species.title,
                    selection: $model.picks.species,
                    vocabulary: vocabulary,
                    language: language
                )
                .pickerStyle(.navigationLink)
                .accessibilityIdentifier("bean-entry-species")
                OptionalVocabularyPicker(
                    title: BeanAttributeField.process.title,
                    selection: $model.picks.process,
                    vocabulary: vocabulary,
                    language: language
                )
                .pickerStyle(.navigationLink)
                .accessibilityIdentifier("bean-entry-process")
                IndexedPickListRow(
                    title: BeanAttributeField.variety.title,
                    selection: $model.picks.variety,
                    vocabulary: vocabulary,
                    language: language,
                    sections: { [vocabulary, language] in
                        PickListSections.alphabetical(Vocabulary.Variety.self, locale: BeanEntryScreen.locale(for: language)) { variety in
                            VocabularyLabels.label(for: variety, in: vocabulary, language: language)
                        }
                    }
                )
                .accessibilityIdentifier("bean-entry-variety")
                RoastLevelPicker(selection: $model.picks.roastLevel, vocabulary: vocabulary, language: language)
            }
            .disabled(!model.isEditable)
            .surfaceRow()
            // The taste reference for the picks so far, following each change (M2-T97). Shown directly (M2-T125);
            // the roast swatches are the editable ones above, so the card does not draw them again.
            TasteReferenceSection(query: TasteReferenceQuery(attributes: model.picks), vocabulary: vocabulary, language: language, speciesCanBeSet: true, showsRoastScale: false)

            if let barcode = model.barcode {
                Section {
                    LabeledContent {
                        // Digits only, checked by CanonicalBarcode; not translatable text.
                        Text(verbatim: barcode.digits)
                            .monospacedDigit()
                    } label: {
                        Text(L10n.beanEntryBarcode)
                    }
                    .accessibilityElement(children: .combine)
                }
                .surfaceRow()
            }
            if case .failed(let failure) = model.state {
                Section {
                    Label {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(BeanEntryScreen.title(for: failure))
                                .font(.headline)
                            Text(BeanEntryScreen.message(for: failure))
                                .font(.footnote)
                        }
                    } icon: {
                        ThemeGlyph(failure == .rejected || failure == .noStore ? Theme.Art.iconWarning : Theme.Art.iconCloudSlash)
                            .accessibilityHidden(true)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("bean-entry-error")
                }
                .surfaceRow()
            }
        }
        .bagTypeHierarchy()
        .marbleScreen()
        .safeAreaInset(edge: .bottom) {
            saveBar
        }
    }

    private var saveBar: some View {
        Button {
            Task {
                await model.save()
            }
        } label: {
            ThemePillLabel(kind: .amber, title: saveTitle, showsProgress: model.state == .saving)
        }
        .buttonStyle(.titlePill(.amber))
        .disabled(!model.canSave)
        .accessibilityIdentifier("bean-entry-save")
        .padding()
        .background(.regularMaterial)
    }

    private var saveTitle: LocalizedStringKey {
        switch model.state {
        case .saving: L10n.lookupSaving
        case .failed(.retryable), .failed(.photoNotSaved): L10n.lookupRetry
        case .editing, .saved, .savedOffline, .failed(.rejected), .failed(.signInRequired), .failed(.noStore): shelf == nil ? L10n.beanEntrySave : L10n.beanEntryNext
        }
    }

    private var loadImage: CatalogueImageLoader {
        { [model] imageID in
            await model.image(imageID)
        }
    }

    /// The locale the labels of `language` are sorted in.
    static func locale(for language: VocabularyLanguage) -> Locale {
        Locale(identifier: language.rawValue)
    }

    static func title(for failure: BeanEntryModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .rejected: L10n.beanEntryRejectedTitle
        case .photoNotSaved: L10n.beanEntryPhotoNotSavedTitle
        case .noStore: L10n.beanEntryNoStoreTitle
        case .retryable: L10n.beanEntryFailedTitle
        case .signInRequired: L10n.signInAgainTitle
        }
    }

    static func message(for failure: BeanEntryModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .rejected: L10n.beanEntryRejectedMessage
        case .photoNotSaved: L10n.beanEntryPhotoNotSavedMessage
        case .noStore: L10n.beanEntryNoStoreMessage
        case .retryable: L10n.beanEntryFailedMessage
        case .signInRequired: L10n.signInAgainMessage
        }
    }
}
