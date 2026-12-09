import Foundation

/// Where the coffee page gets the roaster's description (M7-T119, ADR 0076): the session's held answer of
/// `GET /catalogue_coffees/{id}`, else one read. The text is CoffeeDB's: held in memory only (`CatalogueSession`; the API
/// client's URL session has no disk cache), never stored, queued, exported or logged, and shown on the coffee page only.
@MainActor
struct CatalogueDescriptionSource {
    typealias Read = @MainActor (ResourceID) async throws -> API.CatalogueCoffeeDetail

    let session: CatalogueSession
    let read: Read

    static func live(client: APIClient, session: CatalogueSession) -> CatalogueDescriptionSource {
        CatalogueDescriptionSource(session: session) { id in
            try await client.getCatalogueCoffee(id)
        }
    }

    /// The text to show; nil without one, and for every failure (offline, 404, 429, 503): the page then has no section
    /// and no message.
    func text(of catalogueCoffeeID: String) async -> String? {
        let detail: API.CatalogueCoffeeDetail
        if let held = session.coffee(catalogueCoffeeID) {
            detail = held
        } else {
            guard let id = ResourceID(catalogueCoffeeID), let answer = try? await read(id), answer.catalogueCoffeeId == catalogueCoffeeID else {
                return nil
            }
            session.hold(answer)
            detail = answer
        }
        let text = detail.roasterDescription?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return text.isEmpty ? nil : text
    }

    /// "From the roaster: <name>"; nil without a name, and then the text is not shown.
    static func heading(roaster name: String?, bundle: Bundle = .main) -> String? {
        guard let name = name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else {
            return nil
        }
        return L10n.catalogueDescriptionHeader(name, bundle: bundle)
    }

    /// The paragraph of the coffee page: the roaster's text, a space, and the credit in brackets as a link to the record
    /// (M7-T135). The link is the one part that opens anything, and only on a tap.
    static func paragraph(text: String, credit: String, url: URL) -> AttributedString {
        var result = AttributedString(text + " (")
        var link = AttributedString(credit)
        link.link = url
        link.underlineStyle = .single
        result += link
        result += AttributedString(")")
        return result
    }
}
