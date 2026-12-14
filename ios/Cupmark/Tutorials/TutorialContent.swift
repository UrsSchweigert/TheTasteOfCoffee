import Foundation
import UIKit

// The brew tutorials (M10-T5, ADR 0082 as amended by ADR 0092). The steps of a method come from the generated data
// (`Generated/Tutorials.swift`, from contracts/reference/tutorials.v1.json); the texts are String Catalog entries, the
// shipped fallback. The server's texts and step photos join them (M10-T22, M10-T23): a server text replaces the shipped one per
// step and language, a server photo id names a picture to fetch; whatever is missing, unreadable or unknown stays shipped.
// Information only: opening a tutorial stores, sends and counts nothing (ADR 0082 point 5).

/// What one tutorial shows: the steps of one method, in order, and the shipped hero picture (ADR 0092 point 7).
struct TutorialContent: Equatable, Sendable {
    /// The vocabulary id of the method (`Vocabulary.Method.rawValue`).
    let methodID: String
    /// The steps in order. Never empty.
    let steps: [TutorialStepSpec]
    /// The asset name of the method's hero picture, or nil when none ships.
    let heroPicture: String?
    /// What the server said about this method (M10-T22), or nil: the shipped content shows alone.
    let server: TutorialServerMethod?

    /// The tutorial of a method, or nil when the method has none; the brew form hides its entry then.
    init?(
        methodID: String,
        catalogue: [String: [TutorialStepSpec]] = TutorialCatalogue.steps,
        heroes: [String: String] = TutorialCatalogue.heroes,
        server: TutorialServerMethod? = nil
    ) {
        guard let steps = catalogue[methodID], !steps.isEmpty else { return nil }
        self.methodID = methodID
        self.steps = steps
        self.heroPicture = heroes[methodID]
        self.server = server
    }

    /// The same tutorial with the server's content of its method (or none): the steps stay the shipped ones.
    func merged(with content: TutorialServerContent?) -> TutorialContent {
        TutorialContent(
            methodID: methodID,
            steps: steps,
            heroPicture: heroPicture,
            server: content?.methods[methodID]
        )
    }

    private init(methodID: String, steps: [TutorialStepSpec], heroPicture: String?, server: TutorialServerMethod?) {
        self.methodID = methodID
        self.steps = steps
        self.heroPicture = heroPicture
        self.server = server
    }

    /// The number of steps.
    var stepCount: Int { steps.count }

    /// The step at `index`, or nil outside the steps.
    func step(at index: Int) -> TutorialStepSpec? {
        steps.indices.contains(index) ? steps[index] : nil
    }

    /// The text of the card at `index` in `language`: the server's text when it has one for this step and language, else
    /// the shipped text. A server step the shipped list does not know is never looked up (it is simply ignored).
    func text(forStepAt index: Int, language: VocabularyLanguage) -> TutorialStepText? {
        guard let step = step(at: index) else { return nil }
        if let text = server?.steps[step.id]?.text(for: language), !text.isEmpty {
            return .server(text)
        }
        return .shipped(key: step.textKey)
    }

    /// The id of the server picture the card at `index` wants, or nil when it wants none (M10-T23). The hero of the method
    /// goes on the first card only: the server's hero when it has one, else the shipped hero stands and no photo is
    /// fetched for that card. Every other card wants its step's `photo_id`.
    func remotePictureID(forStepAt index: Int) -> String? {
        guard let step = step(at: index) else { return nil }
        if index == 0 {
            if let hero = server?.heroPhotoID { return hero }
            if heroPicture != nil { return nil }
        }
        return server?.steps[step.id]?.photoID
    }

    /// What the card at `index` draws (M10-T23): the server picture when it is already on the phone (`loaded` holds the ids
    /// that are), else the shipped picture of the card, else nothing. Nothing is drawn while a server picture loads or
    /// after it failed unless a shipped picture stands in, and no empty space is kept.
    func pictureSource(
        forStepAt index: Int,
        loaded: Set<String>,
        exists: (String) -> Bool = TutorialContent.bundleHasPicture
    ) -> TutorialPictureSource? {
        if let id = remotePictureID(forStepAt: index), loaded.contains(id) {
            return .remote(id)
        }
        return picture(forStepAt: index, exists: exists).map { TutorialPictureSource.asset($0) }
    }

    /// Whether the app bundle holds an image with this name.
    static func bundleHasPicture(_ name: String) -> Bool {
        UIImage(named: name) != nil
    }

    /// The picture of the card at `index` (ADR 0092 point 7 and its addendum of 2026-12-13): the method's hero on the
    /// first card; every other card shows the picture of its own step from the bundle. A card whose step has no asset
    /// shows no picture and keeps no space for one. Nothing here uses the network.
    func picture(forStepAt index: Int, exists: (String) -> Bool = TutorialContent.bundleHasPicture) -> String? {
        guard let step = step(at: index) else { return nil }
        if index == 0, let heroPicture { return heroPicture }
        return exists(step.picture) ? step.picture : nil
    }
}

/// The text of a card: the shipped String Catalog entry, or the server's text (plain text, shown with no markup).
enum TutorialStepText: Equatable, Sendable {
    case shipped(key: String)
    case server(String)
}

/// Where a card's picture comes from: an asset of the app, or a picture of the server (by id, from the cache).
enum TutorialPictureSource: Equatable, Sendable {
    case asset(String)
    case remote(String)
}

/// Which card the tutorial shows (M10-T5): the first card at the start, one step forward or back, never outside the steps.
struct TutorialPosition: Equatable, Sendable {
    let count: Int
    private(set) var index: Int = 0

    init(count: Int) {
        self.count = max(count, 0)
    }

    var isFirst: Bool { index <= 0 }
    var isLast: Bool { count == 0 || index >= count - 1 }

    /// One card forward; stays on the last card.
    mutating func next() {
        guard !isLast else { return }
        index += 1
    }

    /// One card back; stays on the first card.
    mutating func back() {
        guard !isFirst else { return }
        index -= 1
    }

    /// Jumps to a card (the swipe of the page control); a card outside the steps is ignored, and the same card is left
    /// as it is (the page control writes its selection back on layout; a write of the same value would render again).
    mutating func select(_ newIndex: Int) {
        guard (0..<count).contains(newIndex), newIndex != index else { return }
        index = newIndex
    }
}
