import Foundation

// The tutorial content the server sends (M10-T22, ADR 0092 point 7), reduced to what the app uses and made safe.
//
// The step texts are operator-written text from `GET /tutorials`: untrusted, response only, shown read-only and as plain
// text (the seventh typing exception of CLAUDE.md, invariant 1). Nothing here is typed by a person or sent to the server.
// The shipped steps decide which steps exist and in which order; the server only replaces texts and adds picture ids.

/// What the server says about one step: its texts in both languages and the id of its photo. Every field may be missing.
struct TutorialServerStep: Codable, Equatable, Sendable {
    var textEn: String?
    var textDe: String?
    var photoID: String?

    /// The text for a language, or nil when the server has none for it (the shipped text shows then).
    func text(for language: VocabularyLanguage) -> String? {
        switch language {
        case .en: return textEn
        case .de: return textDe
        }
    }
}

/// What the server says about one method: its steps by step id and the id of its hero picture.
struct TutorialServerMethod: Codable, Equatable, Sendable {
    var heroPhotoID: String?
    var steps: [String: TutorialServerStep]
}

/// The published tutorials as the app keeps them: by method id, with the revision they came with.
struct TutorialServerContent: Codable, Equatable, Sendable {
    /// The longest step text the app shows, in characters. The contract allows 160 and the generated decoder already drops longer texts; this is only a backstop.
    static let maximumTextLength = 200

    var contractVersion: Int
    var revision: Int
    var methods: [String: TutorialServerMethod]

    /// The content of an answer, or nil when there is none to use: the feature is off (`available: false`), the answer
    /// lacks its revision, or it was made for another version of the step list than the one this build ships.
    init?(_ answer: API.Tutorials, knownContractVersion: Int = TutorialCatalogue.referenceVersion) {
        guard answer.available,
              answer.contractVersion == knownContractVersion,
              let revision = answer.revision,
              let list = answer.methods else {
            return nil
        }
        var methods: [String: TutorialServerMethod] = [:]
        for method in list {
            let steps = method.steps.reduce(into: [String: TutorialServerStep]()) { result, step in
                result[step.stepId] = TutorialServerStep(
                    textEn: TutorialServerContent.safeText(step.textEn),
                    textDe: TutorialServerContent.safeText(step.textDe),
                    photoID: TutorialServerContent.safeID(step.photoId)
                )
            }
            methods[method.methodId.rawValue] = TutorialServerMethod(heroPhotoID: TutorialServerContent.safeID(method.heroPhotoId), steps: steps)
        }
        self.contractVersion = knownContractVersion
        self.revision = revision
        self.methods = methods
    }

    init(contractVersion: Int, revision: Int, methods: [String: TutorialServerMethod]) {
        self.contractVersion = contractVersion
        self.revision = revision
        self.methods = methods
    }

    /// The `If-None-Match` value of this revision: the revision in double quotes, as the contract's `TutorialETag`.
    var entityTag: String { "\"\(revision)\"" }

    /// Every picture id the content names, for cleaning the picture cache.
    var pictureIDs: Set<String> {
        var ids = Set<String>()
        for method in methods.values {
            if let hero = method.heroPhotoID { ids.insert(hero) }
            for step in method.steps.values {
                if let photo = step.photoID { ids.insert(photo) }
            }
        }
        return ids
    }

    /// A step text made safe to show: control characters removed, white space trimmed and folded, cut at
    /// `maximumTextLength`; nil when nothing is left.
    static func safeText(_ text: String?) -> String? {
        guard let text else { return nil }
        let space: Unicode.Scalar = " "
        let scalars: [Unicode.Scalar] = text.unicodeScalars.map { scalar in
            CharacterSet.controlCharacters.contains(scalar) || CharacterSet.newlines.contains(scalar) ? space : scalar
        }
        var view = String.UnicodeScalarView()
        view.append(contentsOf: scalars)
        let cleaned = String(view)
        let collapsed = cleaned.split(separator: " ", omittingEmptySubsequences: true).joined(separator: " ")
        guard !collapsed.isEmpty else { return nil }
        return String(collapsed.prefix(maximumTextLength))
    }

    /// A picture id, only when it is a well-formed server id (it becomes a path segment and a file name).
    static func safeID(_ id: String?) -> String? {
        guard let id, let valid = ResourceID(id) else { return nil }
        return valid.rawValue
    }
}
