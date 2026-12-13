import Foundation

// How the wheels of a machine brew are shown (M9-T7, ADR 0071): by the names of their steps ("Strong, Long"), where
// another brew shows its dose and ratio. A fully automatic brew logged in grams before vocabulary 7 has no wheel and
// keeps showing its grams.

/// The wheel positions of a machine brew, for showing them (M9-T7): at least one of the two is set.
struct MachineSteps: Equatable, Sendable {
    let strength: Vocabulary.MachineStrength?
    let amount: Vocabulary.MachineAmount?

    /// Nil when neither wheel is set: a brew in grams, or a machine brew without its wheels.
    init?(strength: Vocabulary.MachineStrength?, amount: Vocabulary.MachineAmount?) {
        guard strength != nil || amount != nil else {
            return nil
        }
        self.strength = strength
        self.amount = amount
    }

    /// The step names as one text: "Strong, Long" (`brew.machine.steps %@ %@` in the String Catalog puts the two
    /// together), or the one that is set. The labels are the vocabulary's, as they are.
    func text(
        bundle: Bundle = .main,
        strength strengthLabel: (Vocabulary.MachineStrength) -> String,
        amount amountLabel: (Vocabulary.MachineAmount) -> String
    ) -> String {
        switch (strength, amount) {
        case (.some(let strength), .some(let amount)):
            return L10n.brewMachineSteps(strengthLabel(strength), amountLabel(amount), bundle: bundle)
        case (.some(let strength), .none):
            return strengthLabel(strength)
        case (.none, .some(let amount)):
            return amountLabel(amount)
        case (.none, .none):
            return ""
        }
    }

    /// The step names with the labels of `vocabulary` in `language`.
    func text(in vocabulary: VocabularyStore, language: VocabularyLanguage, bundle: Bundle = .main) -> String {
        text(
            bundle: bundle,
            strength: { step in VocabularyLabels.label(for: step, in: vocabulary, language: language) },
            amount: { step in VocabularyLabels.label(for: step, in: vocabulary, language: language) }
        )
    }
}

extension BrewDraft {
    /// The wheel positions the draft holds, nil when it holds none.
    var machineSteps: MachineSteps? {
        MachineSteps(strength: machineStrength, amount: machineAmount)
    }
}
