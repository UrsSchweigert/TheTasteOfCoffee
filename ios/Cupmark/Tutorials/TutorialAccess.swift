import Foundation

/// Which tutorial opens for whom (M12-T29, ADR 0083 point d, ADR 0084 point 3: the first tutorial is free, the rest are
/// paid).
///
/// The free tutorial is the one of the basic method (any vocabulary `tier` but `advanced`) the person brews most often among their
/// own brews; a tie goes to the method that comes first in the vocabulary's `order`. A person with no brew of a basic
/// method yet (a new person) gets one fixed tutorial free: the first basic method in the vocabulary's `order`. The
/// fallback never follows the method picked in the form, so switching the picker opens nothing more (review of
/// M12-T29). Nothing is stored or counted to decide it (ADR 0082 point 5): it is worked out from the brews on the phone.
///
/// Subscribers and people in the trial open every tutorial; a free person opens the free one and sees the plans for the
/// others. The "How to brew" entry stays visible for every method that has a tutorial.
enum TutorialAccess {
    /// The basic method whose tutorial is free, or nil when the vocabulary has no basic method. `brewMethodIDs` are the
    /// `methodID`s of the person's brews (any order, unknown ids are ignored).
    static func freeMethod(brewMethodIDs: [String]) -> Vocabulary.Method? {
        var counts: [Vocabulary.Method: Int] = [:]
        for id in brewMethodIDs {
            guard let method = Vocabulary.Method(rawValue: id), isBasic(method) else { continue }
            counts[method, default: 0] += 1
        }
        let mostBrewed = counts.max { lhs, rhs in
            if lhs.value != rhs.value { return lhs.value < rhs.value }
            // Same count: the one earlier in the vocabulary's order wins, so it must compare as the larger.
            return lhs.key.order > rhs.key.order
        }
        if let mostBrewed {
            return mostBrewed.key
        }
        return fallback
    }

    /// The free tutorial of a person with no basic brew yet: the first basic method in the vocabulary's `order`.
    static var fallback: Vocabulary.Method? {
        Vocabulary.Method.byOrder.first(where: isBasic)
    }

    /// Whether the tutorial of `method` opens for this person: always for the free method, every one for a subscriber or
    /// a person in the trial. An entitlement not known yet counts as free (never as paid).
    static func opens(_ method: Vocabulary.Method, freeMethod: Vocabulary.Method?, entitlement: Entitlement?) -> Bool {
        if method == freeMethod { return true }
        return entitlement?.canAddOrEditPaidContent() ?? false
    }

    /// Whether the entry shows the lock: the method is not the free one and the person is not paying (and not in the trial).
    static func isLocked(_ method: Vocabulary.Method, freeMethod: Vocabulary.Method?, entitlement: Entitlement?) -> Bool {
        !opens(method, freeMethod: freeMethod, entitlement: entitlement)
    }

    /// A basic method of the vocabulary: any tier but `advanced`, as the brew form's picker reads it (M9-T5).
    static func isBasic(_ method: Vocabulary.Method) -> Bool {
        !method.isAdvanced
    }
}
