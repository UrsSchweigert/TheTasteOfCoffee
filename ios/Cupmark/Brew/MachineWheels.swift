import Foundation

// The two wheels of a machine brew (M9-T6, ADR 0071 point 3): strength and amount, each a closed list of the
// vocabulary (`machine_strength`, `machine_amount` in brew.json) whose entries carry an `order`. Nothing here names a
// step: the lists, their order and their labels are the contract's.

/// A step of a machine wheel: an entry of a vocabulary list with an `order`.
protocol MachineWheelStep: VocabularyItem {
    /// `order` of the entry in the vocabulary, lowest first.
    var order: Int { get }
}

extension Vocabulary.MachineStrength: MachineWheelStep {}
extension Vocabulary.MachineAmount: MachineWheelStep {}

extension MachineWheelStep {
    /// The steps of the wheel by their `order`, lowest first: the order the picker lists them in.
    static var steps: [Self] {
        allCases.sorted { first, second in first.order < second.order }
    }

    /// The middle step of the wheel (the third of five; the lower of the two middle ones for an even count), where a
    /// blank form starts. Nil only for a list without entries.
    static var middleStep: Self? {
        let all = steps
        return all.isEmpty ? nil : all[(all.count - 1) / 2]
    }
}
