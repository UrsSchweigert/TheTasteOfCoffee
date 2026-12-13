import Foundation
import UIKit

// The brew tutorials (M10-T5, ADR 0082 as amended by ADR 0092). The steps of a method come from the generated data
// (`Generated/Tutorials.swift`, from contracts/reference/tutorials.v1.json); the texts are String Catalog entries, the
// shipped fallback. The server's texts and step photos join later (M10-T22); until then the app shows only what ships.
// Information only: opening a tutorial stores, sends and counts nothing (ADR 0082 point 5).

/// What one tutorial shows: the steps of one method, in order, and the shipped hero picture (ADR 0092 point 7).
struct TutorialContent: Equatable, Sendable {
    /// The vocabulary id of the method (`Vocabulary.Method.rawValue`).
    let methodID: String
    /// The steps in order. Never empty.
    let steps: [TutorialStepSpec]
    /// The asset name of the method's hero picture, or nil when none ships.
    let heroPicture: String?

    /// The tutorial of a method, or nil when the method has none; the brew form hides its entry then.
    init?(
        methodID: String,
        catalogue: [String: [TutorialStepSpec]] = TutorialCatalogue.steps,
        heroes: [String: String] = TutorialCatalogue.heroes
    ) {
        guard let steps = catalogue[methodID], !steps.isEmpty else { return nil }
        self.methodID = methodID
        self.steps = steps
        self.heroPicture = heroes[methodID]
    }

    /// The number of steps.
    var stepCount: Int { steps.count }

    /// The step at `index`, or nil outside the steps.
    func step(at index: Int) -> TutorialStepSpec? {
        steps.indices.contains(index) ? steps[index] : nil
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
