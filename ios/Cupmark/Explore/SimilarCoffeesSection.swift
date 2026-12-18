import SwiftUI

/// What the section needs from outside Explore: the person's rated bags (read from the local store when asked), the one
/// request of a roaster's coffees, and the session that keeps the day's answers. Explore itself never touches the store.
struct SimilarCoffeesSource {
    let bags: @MainActor () -> (bags: [SimilarBag], roasterNames: [String: String])
    let read: SimilarCoffeesModel.Read?
    let session: CatalogueSession?
}

extension SimilarCoffeesSource {
    /// The source of a signed-in account: its store, and the roaster route of its API client when there is one.
    @MainActor
    static func live(store: AccountStore, client: APIClient?) -> SimilarCoffeesSource {
        SimilarCoffeesSource(
            bags: { SimilarBag.list(from: store) },
            read: client.map { client in
                { @Sendable roasterID in
                    try await client.roasterCoffeesResult(roasterID, limit: SimilarCoffeesModel.pageLimit)
                }
            },
            session: store.catalogueSession
        )
    }
}

/// The words of one suggestion's reason: "Washed, Ethiopia, floral".
enum SimilarReason {
    static func text(_ shared: [SimilarAttribute], vocabulary: VocabularyStore, language: VocabularyLanguage) -> String {
        shared.map { attribute in
            switch attribute {
            case .process(let item): return VocabularyLabels.label(for: item, in: vocabulary, language: language)
            case .origin(let item): return VocabularyLabels.label(for: item, in: vocabulary, language: language)
            case .roastLevel(let item): return VocabularyLabels.label(for: item, in: vocabulary, language: language)
            case .flavour(let item): return VocabularyLabels.label(for: item, in: vocabulary, language: language)
            }
        }.joined(separator: ", ")
    }
}

/// "Beans like yours" on Explore: the title with up to five coffees and what each shares with the person's best-rated
/// bags, or, without a subscription, the title and one locked line that opens the paywall. Nothing at all while there is
/// nothing to show. It is not a placement and carries no offer. Identifiers: `similar-section`, `similar-row`,
/// `teaser-similar`.
struct SimilarCoffeesSection: View {
    let model: SimilarCoffeesModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    var body: some View {
        switch model.state {
        case .hidden:
            EmptyView()
        case .locked:
            Section {
                CoffeeDBTeaserLine(teaser: CoffeeDBTeaserModel(kind: .similar))
            } header: {
                header
            }
            .cardRow()
        case .suggestions(let suggestions):
            Section {
                ForEach(suggestions) { suggestion in
                    VStack(alignment: .leading, spacing: 0) {
                        SimilarCoffeeRow(
                            suggestion: suggestion,
                            maker: model.roasterNames[suggestion.candidate.roasterID],
                            reason: SimilarReason.text(suggestion.shared, vocabulary: vocabulary, language: language)
                        )
                        // The credit stands next to each record and opens its page only on a tap (a link that is not https on
                        // coffeedb.pro was dropped, so its credit is plain text).
                        if let url = suggestion.candidate.creditURL {
                            CataloguePickCredit(url: url, hint: L10n.catalogueCoffeeCreditHint, identifier: "similar-credit")
                        } else {
                            Text(L10n.catalogueCredit)
                                .font(.footnote)
                                .secondaryText()
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        }
                    }
                }
                Text(L10n.similarNote)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            } header: {
                header
            }
            .cardRow()
        }
    }

    private var header: some View {
        ThemeBeanFormHeader(title: L10n.similarTitle, icon: Theme.Icon.star)
            .accessibilityIdentifier("similar-section")
    }
}

/// One suggested coffee: its name and maker (catalogue text, plain text only) and the reason. One element for VoiceOver.
struct SimilarCoffeeRow: View {
    let suggestion: SimilarSuggestion
    let maker: String?
    let reason: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: suggestion.candidate.name)
                .font(.body.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
            if let maker {
                Text(verbatim: maker)
                    .font(.footnote)
                    .secondaryText()
            }
            Text(verbatim: reason)
                .font(.footnote)
                .accentText()
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spoken))
        .accessibilityIdentifier("similar-row")
    }

    private var spoken: String {
        guard let maker else {
            return L10n.similarRowSpokenNoMaker(suggestion.candidate.name, reason)
        }
        return L10n.similarRowSpoken(suggestion.candidate.name, maker, reason)
    }
}
