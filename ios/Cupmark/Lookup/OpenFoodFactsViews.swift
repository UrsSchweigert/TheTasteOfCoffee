import SwiftUI
import UIKit

/// Loads a catalogue image by its server id (`LookupModel.image(_:)`).
typealias CatalogueImageLoader = @MainActor (API.Id) async -> Data?

/// A catalogue image, loaded through our API with the token (`GET /catalogue_images/{image_id}`),
/// never from Open Food Facts (ADR 0011). Shows nothing if it cannot be loaded.
struct CatalogueImageView: View {
    let imageID: API.Id
    let load: CatalogueImageLoader
    /// What VoiceOver reads for the picture: by default the Open Food Facts photo.
    var accessibilityLabel: LocalizedStringKey = L10n.openFoodFactsImageAccessibility
    @State private var image: UIImage? = nil
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxHeight: 240)
                    .accessibilityLabel(Text(accessibilityLabel))
            } else if !failed {
                ProgressView()
                    .accessibilityLabel(Text(L10n.openFoodFactsImageLoading))
            }
        }
        .frame(maxWidth: .infinity)
        .task(id: imageID) {
            guard image == nil else {
                return
            }
            if let data = await load(imageID), let decoded = UIImage(data: data) {
                image = decoded
            } else {
                failed = true
            }
        }
    }
}

/// The Open Food Facts name, brand and image of a product. The credit is on the Sources page of Settings (M2-T146).
/// Name and brand are untrusted text from Open Food Facts: shown with `Text(verbatim:)`, so
/// they are never read as a localisation key or as Markdown (ADR 0005).
struct OpenFoodFactsSection<Lead: View>: View {
    let product: API.OpenFoodFactsProduct
    let loadImage: CatalogueImageLoader
    var title: LocalizedStringKey
    /// False where the name already stands at the top of the screen (the confirm screen, M2-T121).
    var showsName: Bool
    var titleStyle: Font.TextStyle
    /// Rows before the product's own.
    let lead: Lead

    init(
        product: API.OpenFoodFactsProduct,
        loadImage: @escaping CatalogueImageLoader,
        title: LocalizedStringKey = L10n.openFoodFactsHeader,
        showsName: Bool = true,
        titleStyle: Font.TextStyle = .title2,
        @ViewBuilder lead: () -> Lead
    ) {
        self.product = product
        self.loadImage = loadImage
        self.title = title
        self.showsName = showsName
        self.titleStyle = titleStyle
        self.lead = lead()
    }

    var body: some View {
        Section {
            lead
            if let imageID = product.imageId {
                CatalogueImageView(imageID: imageID, load: loadImage)
            }
            if showsName, let name = product.name {
                LabeledContent {
                    Text(verbatim: name)
                        .multilineTextAlignment(.trailing)
                } label: {
                    Text(L10n.openFoodFactsName)
                }
            }
            if let brand = product.brand {
                LabeledContent {
                    Text(verbatim: brand)
                        .multilineTextAlignment(.trailing)
                } label: {
                    Text(L10n.openFoodFactsBrand)
                }
            }
        } header: {
            ThemeBeanFormHeader(title: title, singleLine: true, titleStyle: titleStyle)
        }
        .surfaceRow()
    }
}

/// The published curated entry of a bean (ADR 0069): its picture, name and maker, put together by the Mokiva Team.
/// Name and maker are response-only text an admin published (`x-free-text-from: curated`): shown with `Text(verbatim:)`,
/// never translated, never read as a localisation key or Markdown, never sent back or logged.
struct CuratedEntrySection: View {
    let curated: API.BeanCurated
    let loadImage: CatalogueImageLoader

    var body: some View {
        Section {
            if let imageID = curated.imageId {
                CatalogueImageView(imageID: imageID, load: loadImage, accessibilityLabel: L10n.curatedImageAccessibility)
            }
            LabeledContent {
                Text(verbatim: curated.name)
                    .multilineTextAlignment(.trailing)
            } label: {
                Text(L10n.curatedName)
            }
            .accessibilityIdentifier("curated-name")
            LabeledContent {
                Text(verbatim: curated.maker)
                    .multilineTextAlignment(.trailing)
            } label: {
                Text(L10n.curatedMaker)
            }
            .accessibilityIdentifier("curated-maker")
        } header: {
            ThemeBeanFormHeader(title: L10n.curatedHeader, singleLine: true)
        }
        .surfaceRow()
    }
}

extension OpenFoodFactsSection where Lead == EmptyView {
    init(product: API.OpenFoodFactsProduct, loadImage: @escaping CatalogueImageLoader) {
        self.init(product: product, loadImage: loadImage, lead: { EmptyView() })
    }
}

/// An optional pick from one vocabulary list, labelled from contracts/i18n. "Not set" is nil.
/// Only for short lists; long lists (origins, varieties) get the A to Z pick list of M2-T22.
struct OptionalVocabularyPicker<Item: VocabularyItem>: View {
    let title: LocalizedStringKey
    @Binding var selection: Item?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    var body: some View {
        Picker(selection: $selection) {
            Text(L10n.lookupPickNotSet)
                .tag(Optional<Item>.none)
            ForEach(Item.allCases) { item in
                Text(verbatim: label(for: item))
                    .tag(Optional<Item>.some(item))
            }
        } label: {
            Text(title)
        }
    }

    private func label(for item: Item) -> String {
        (try? vocabulary.label(for: item, language: language)) ?? item.rawValue
    }
}

/// F1 step 3: an Open Food Facts hit for confirmation. Confirm stores it as an unverified
/// bean, with the optional picks; Reject leads to the pick-list entry.
///
/// The order (M2-T121): the product's name, as the largest text; the section "Bean" (the question, the picture, the
/// brand); the section "Details" (the picks), always open; then the reference and the bag's groups.
///
/// With a `bag` (M2-T101) this is the one confirm screen of the add flow: below the picks and the reference
/// it shows the bag's dates, size and price band, and the one button saves the bean and the bag together
/// ("Add to Shelf"). Without one it is the plain confirmation.
struct OpenFoodFactsConfirmView: View {
    let product: API.OpenFoodFactsProduct
    let isSaving: Bool
    @Binding var picks: API.BeanAttributes
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    let loadImage: CatalogueImageLoader
    let onConfirm: @MainActor () -> Void
    let onReject: @MainActor () -> Void
    /// The bag being added on this screen; nil when the screen only confirms the bean.
    var bag: ShelfEntryEditorModel? = nil
    /// False when the lookup says the product is not coffee (M2-T110); nil or true: no notice. The notice
    /// offers the two ways out, "Not My Coffee" (describe the bean) and "Don't add this bag" (`onCancel`).
    var looksLikeCoffee: Bool? = nil
    /// Leaves the flow without adding anything; nil hides "Don't add this bag".
    var onCancel: (@MainActor () -> Void)? = nil
    /// The community line of a coffee the catalogue does not have yet (M4-T24): no request, see `CommunityState.withoutCatalogueBean`.
    @State private var community = CommunityModel()
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.sharingMode) private var sharingMode

    var body: some View {
        Form {
            Section {
                BagTitleView(
                    summary: ShelfBeanSummary(name: product.name, brand: product.brand, attributes: []).named(bag?.titleSummary.ownName),
                    vocabulary: vocabulary,
                    language: language,
                    showsBrand: false,
                    isAwaitingName: bag?.isAwaitingName ?? false,
                    identifier: "lookup-product-name"
                ) {
                    EmptyView()
                }
            }
            .surfaceRow()
            // A hit without a name or a brand: the bag is named here (M2-T128).
            if let bag, bag.needsName {
                BagNameSection(model: bag)
                    .disabled(isSaving)
            }
            if looksLikeCoffee == false {
                Section {
                    Label {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(L10n.lookupNotCoffeeTitle)
                                .font(.headline)
                            Text(L10n.lookupNotCoffeeMessage)
                                .font(.footnote)
                        }
                    } icon: {
                        ThemeGlyph(Theme.Icon.warning)
                            .accessibilityHidden(true)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("lookup-not-coffee")
                    if let onCancel {
                        Button(role: .destructive) {
                            onCancel()
                        } label: {
                            Text(L10n.lookupCancel)
                                .multilineTextAlignment(.center)
                                // Centred in the notice (M2-T120); the whole width is the target.
                                .frame(maxWidth: .infinity)
                                .minimumTapTarget()
                        }
                        .accessibilityIdentifier("lookup-cancel")
                    }
                }
                .surfaceRow()
            }
            OpenFoodFactsSection(
                product: product,
                loadImage: loadImage,
                title: L10n.shelfEntryBeanHeader,
                showsName: false,
                titleStyle: BagTypeScale.sectionTitleStyle
            ) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(L10n.lookupConfirmTitle)
                        .fontWeight(.semibold)
                    Text(L10n.lookupConfirmMessage)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("lookup-confirm-question")
            }
            // "Details" is always open (M2-T121); the groups below start closed (M2-T110).
            Section {
                IndexedPickListRow(
                    title: BeanAttributeField.origin.title,
                    selection: $picks.origin,
                    vocabulary: vocabulary,
                    language: language,
                    sections: { [vocabulary, language] in
                        PickListSections.origins(locale: BeanEntryScreen.locale(for: language)) { origin in
                            VocabularyLabels.label(for: origin, in: vocabulary, language: language)
                        }
                    }
                )
                .accessibilityIdentifier("lookup-origin")
                OptionalVocabularyPicker(title: BeanAttributeField.species.title, selection: $picks.species, vocabulary: vocabulary, language: language)
                OptionalVocabularyPicker(title: BeanAttributeField.process.title, selection: $picks.process, vocabulary: vocabulary, language: language)
                // The roast level on the five swatches of the reference scale (M2-T97), next to the process.
                RoastLevelPicker(selection: $picks.roastLevel, vocabulary: vocabulary, language: language)
            } header: {
                ThemeBeanFormHeader(title: L10n.lookupPicksHeader, titleStyle: BagTypeScale.sectionTitleStyle)
            }
            .surfaceRow()
            .disabled(isSaving)
            // The taste reference for the bean as picked so far (M2-T92): read from `picks`, so it follows each
            // change of the pick lists; absent while nothing matches (no species yet).
            // A bag with no species gets the arabica reference, labelled as assumed; a species with no reference
            // gets one line saying so (M2-T97). Its roast scale is left out: the swatches above are the one place
            // the roast level is shown and set (M2-T110).
            // The community (M4-T24, ADR 0046 point 3c): the coffee is not in the catalogue yet, so it has no raters.
            CommunityConfirmSection(state: community.state)
            TasteReferenceSection(query: TasteReferenceQuery(attributes: picks), vocabulary: vocabulary, language: language, speciesCanBeSet: true, collapsible: true)
            if let bag {
                ShelfEntryDatesSection(model: bag, showsDaysSinceRoast: true)
                    .disabled(isSaving)
                ShelfEntryBagSection(model: bag, vocabulary: vocabulary, language: language, showsOfflineNote: false)
                    .disabled(isSaving)
                // A bag that could not be written after its bean was created: the draft stays, the reason shows.
                if let failure = bag.failure {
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
            }
        }
        // The text inside the sections is smaller than their titles and the name (M2-T121).
        .font(BagTypeScale.text)
        .listSectionSpacing(.compact)
        .scrollDismissesKeyboard(.interactively)
        .onAppear {
            bag?.setConfirmingProduct(name: product.name, brand: product.brand)
        }
        // The bag is made when the lookup screen appears, which may be after this view.
        .onChange(of: bag == nil) {
            bag?.setConfirmingProduct(name: product.name, brand: product.brand)
        }
        .task(id: sharingMode) {
            await community.loadWithoutCatalogueBean(provider: entitlementProvider, mode: sharingMode)
        }
        .marbleScreen()
        .safeAreaInset(edge: .bottom) {
            actions
        }
    }

    private var actions: some View {
        VStack(spacing: 8) {
            Button {
                onConfirm()
            } label: {
                ThemePillLabel(kind: .amber, title: isSaving ? L10n.lookupSaving : (bag == nil ? L10n.lookupConfirm : L10n.shelfAdd), showsProgress: isSaving)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(bag.map { !$0.canSave } ?? false)
            .accessibilityIdentifier("lookup-confirm")
            Button {
                onReject()
            } label: {
                ThemePillLabel(kind: .dark, title: L10n.lookupReject)
            }
            .buttonStyle(.titlePill(.dark))
            .accessibilityIdentifier("lookup-reject")
        }
        .disabled(isSaving)
        .padding()
        .background(.regularMaterial)
    }
}
