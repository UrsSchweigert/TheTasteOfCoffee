import Foundation

/// The paid features, in the order the paywall and the trial banner name them (M12-T19, ADR 0083 point b): the personal
/// features first (they work from the person's own brews, so they show value from the first week), the community features
/// after (they need other raters and stay empty for many coffees at first), then what Mokiva Team picks (the editorial
/// lists: neither the person's brews nor community numbers). A model test pins the order.
///
/// A feature is named only when the app has it (`isAvailable`): the paywall never sells what is not there. The task that
/// builds a feature (M12-T23 Beans like yours, T24 the coffee year, T26 freshness reminders) adds its text and sets it to
/// available. This list changes no product, price or entitlement rule.
enum PaywallFeature: CaseIterable, Sendable {
    // Personal.
    case dialIn
    case coach
    case beansLikeYours
    case coffeeYear
    case freshnessReminders
    case privateNotes
    // Community.
    case communityAverages
    case rankings
    // Editorial.
    case curatedLists

    enum Group: Sendable {
        case personal
        case community
        case editorial
    }

    var group: Group {
        switch self {
        case .dialIn, .coach, .beansLikeYours, .coffeeYear, .freshnessReminders, .privateNotes:
            return .personal
        case .communityAverages, .rankings:
            return .community
        case .curatedLists:
            return .editorial
        }
    }

    /// The app has this feature today. The coach counts only while its status says available (`CoachAvailability`): the
    /// paywall never sells what the server has switched off.
    var isAvailable: Bool {
        isAvailable(coachIsAvailable: CoachAvailability.shared.isAvailable)
    }

    func isAvailable(coachIsAvailable: Bool) -> Bool {
        switch self {
        case .coach:
            return coachIsAvailable
        case .dialIn, .coffeeYear, .freshnessReminders, .privateNotes, .communityAverages, .rankings, .curatedLists:
            return true
        case .beansLikeYours:
            return false
        }
    }

    /// The name in the person's language, or nil for a feature the app does not have yet.
    var name: String? {
        switch self {
        case .dialIn: return L10n.paywallFeatureDialIn
        case .coach: return L10n.paywallFeatureCoach
        case .coffeeYear: return L10n.paywallFeatureCoffeeYear
        case .freshnessReminders: return L10n.paywallFeatureFreshnessReminders
        case .privateNotes: return L10n.paywallFeaturePrivateNotes
        case .communityAverages: return L10n.paywallFeatureCommunityAverages
        case .rankings: return L10n.paywallFeatureRankings
        case .curatedLists: return L10n.paywallFeatureCuratedLists
        case .beansLikeYours: return nil
        }
    }
}

extension PaywallFeature {
    /// The name inside a sentence ("Included: dial-in help, private notes ..."): lower case in English, German nouns keep
    /// their capital.
    var sentenceName: String? {
        switch self {
        case .dialIn: return L10n.paywallFeatureDialInSentence
        case .coach: return L10n.paywallFeatureCoachSentence
        case .coffeeYear: return L10n.paywallFeatureCoffeeYearSentence
        case .freshnessReminders: return L10n.paywallFeatureFreshnessRemindersSentence
        case .privateNotes: return L10n.paywallFeaturePrivateNotesSentence
        case .communityAverages: return L10n.paywallFeatureCommunityAveragesSentence
        case .rankings: return L10n.paywallFeatureRankingsSentence
        case .curatedLists: return L10n.paywallFeatureCuratedListsSentence
        case .beansLikeYours: return nil
        }
    }
}

/// What the paywall and the trial banner list.
enum PaywallFeatureList {
    /// Every feature in the order of the lists: all personal ones, then the community ones, then the editorial ones.
    static var order: [PaywallFeature] { PaywallFeature.allCases }

    /// The features to show: the available ones, in order. In local-only mode the editorial lists are left out: they are
    /// reached through Explore only, which that mode has no way into, so they are not promised there.
    static func shown(
        _ features: [PaywallFeature] = PaywallFeature.allCases,
        coachIsAvailable: Bool = CoachAvailability.shared.isAvailable,
        localOnly: Bool = false
    ) -> [PaywallFeature] {
        features.filter { feature in
            feature.isAvailable(coachIsAvailable: coachIsAvailable) && feature.name != nil && !(localOnly && feature.group == .editorial)
        }
    }

    static func shown(
        in group: PaywallFeature.Group,
        of features: [PaywallFeature] = PaywallFeature.allCases,
        coachIsAvailable: Bool = CoachAvailability.shared.isAvailable,
        localOnly: Bool = false
    ) -> [PaywallFeature] {
        shown(features, coachIsAvailable: coachIsAvailable, localOnly: localOnly).filter { $0.group == group }
    }

    /// The names of the shown features as one sentence part, in the person's list style ("a, b and c"): the trial
    /// banner's line. Personal features come first.
    static func sentence(
        _ features: [PaywallFeature] = PaywallFeature.allCases,
        locale: Locale = .current,
        coachIsAvailable: Bool = CoachAvailability.shared.isAvailable,
        localOnly: Bool = false
    ) -> String {
        shown(features, coachIsAvailable: coachIsAvailable, localOnly: localOnly).compactMap(\.sentenceName).formatted(.list(type: .and).locale(locale))
    }
}
