import Foundation

// The method rules of vocabulary v3 applied to brew parameters (M2-T26, docs/04 F2, ADR 0021).
//
// The rules and the grinder scales are the generated ones (`Vocabulary.Method.allows(_:)`,
// `Vocabulary.Grinder.scale`); nothing here lists a method, a field or a grinder. The server
// answers 400 for a field its method does not allow, for a grind setting off the grinder's
// scale or without a grinder that has one, and for a grinder under vocabulary 1 or 2, so the
// app never sends one: the brew form builds its parameters through `BrewDraft`, which keeps
// these rules by construction, and a copy of a stored brew or recipe (a repeat, a recipe kept
// from a brew) passes through `conformingToMethodRules()` first.
//
// From M9-T4 (ADR 0071 point 5) the rules are those of a vocabulary version: a brew keeps the
// rules of the `vocabulary_version` stored with it, which is what the server checks it against.
// `Vocabulary.fieldRulesByVersion` holds the rules of every published version (generated, also
// of versions this build does not bundle), and `BrewVersionRules` reads them. So a fully automatic
// brew logged in grams with vocabulary 6 keeps its grams and its version when it is shown,
// repeated, kept as a recipe, edited or rated by a build that bundles vocabulary 7, whose rules
// allow that method no grams; and a machine wheel is never sent with a version older than 7.

/// The method rules of a vocabulary version, and the version a brew or recipe is written with.
enum BrewVersionRules {
    /// Whether `method` allows `field` under the rules of vocabulary `version`. A version this
    /// build does not know (one published after it was built) reads as the bundled rules; the
    /// app never writes a brew of such a version.
    static func allows(_ field: Vocabulary.BrewField, method: Vocabulary.Method, version: Int = Vocabulary.version) -> Bool {
        guard let rules = Vocabulary.fieldRulesByVersion[version] else {
            return method.allows(field)
        }
        guard let methods = rules[field] else {
            return true
        }
        return methods.contains(method.rawValue)
    }

    /// Whether vocabulary `version` rules `field` at all: some method does not allow it. The brew
    /// form shows no such field while no method is picked.
    static func rules(_ field: Vocabulary.BrewField, version: Int = Vocabulary.version) -> Bool {
        guard let rules = Vocabulary.fieldRulesByVersion[version] else {
            return Vocabulary.Method.fieldRules[field] != nil
        }
        return rules[field] != nil
    }

    /// The vocabulary version a build that bundles `appVersion` writes `parameters` with:
    /// `appVersion` when its rules allow every field they set; else the newest older version, not
    /// older than `oldest`, whose rules do and whose score scale is that of `appVersion` (the brew
    /// is rated on the app's scale, M2-T137). Nil when there is none.
    static func writeVersion(for parameters: API.BrewParameters, notOlderThan oldest: Int, appVersion: Int = Vocabulary.version) -> Int? {
        var version = appVersion
        while version >= max(oldest, 1) {
            let usable = version == appVersion
                || (Vocabulary.fieldRulesByVersion[version] != nil && RatingScale.sameScale(version, appVersion))
            if usable, !parameters.violatesMethodRules(ofVersion: version) {
                return version
            }
            version -= 1
        }
        return nil
    }

    /// The copy of the parameters of a brew or recipe stored with vocabulary `version` that a
    /// build bundling `appVersion` shows, repeats and keeps as a recipe, with the version it is
    /// written with. The parameters lose what their own version's rules do not allow, and nothing
    /// else, when a version can hold them (`writeVersion`): a fully automatic brew of vocabulary 6
    /// keeps its grams and its version under vocabulary 7. When none can (a brew of vocabulary 1 or
    /// 2, which had no rules, with a field its method no longer allows), and for a brew of a newer
    /// vocabulary than `appVersion`, they lose what the rules of `appVersion` do not allow and are
    /// written with `appVersion`, as before M9-T4.
    static func copy(
        _ parameters: API.BrewParameters,
        storedWith version: Int,
        appVersion: Int = Vocabulary.version
    ) -> (parameters: API.BrewParameters, version: Int) {
        guard version <= appVersion else {
            return (parameters.conformingToMethodRules(ofVersion: appVersion), appVersion)
        }
        let own = parameters.conformingToMethodRules(ofVersion: version)
        if let kept = writeVersion(for: own, notOlderThan: version, appVersion: appVersion) {
            return (own, kept)
        }
        return (own.conformingToMethodRules(ofVersion: appVersion), appVersion)
    }
}

extension Vocabulary.Grinder {
    /// Whether `setting` is a setting of this grinder: it has a scale, and the value lies on it.
    func accepts(_ setting: Double) -> Bool {
        scale?.contains(setting) ?? false
    }
}

extension API.BrewParameters {
    /// Whether the parameters set a field that only vocabulary v3 has (`grinder`,
    /// `grind_setting`): they cannot be sent with version 1 or 2.
    var setsV3OnlyField: Bool {
        grinder != nil || grindSetting != nil
    }

    /// The fields these parameters set (every field of `Vocabulary.BrewField` but `method`).
    var setFields: Set<Vocabulary.BrewField> {
        var fields = Set<Vocabulary.BrewField>()
        for field in Vocabulary.BrewField.allCases where isSet(field) {
            fields.insert(field)
        }
        return fields
    }

    private func isSet(_ field: Vocabulary.BrewField) -> Bool {
        switch field {
        case .doseDg:
            return doseDg != nil
        case .waterG:
            return waterG != nil
        case .waterTempC:
            if case .some(.celsius) = waterTemperature {
                return true
            }
            return false
        case .waterTempSpecial:
            if case .some(.special) = waterTemperature {
                return true
            }
            return false
        case .brewTimeS:
            return brewTimeS != nil
        case .grindNormalised:
            return grindNormalised != nil
        case .waterType:
            return waterType != nil
        case .milk:
            return milk != nil
        case .grinder:
            return grinder != nil
        case .grindSetting:
            return grindSetting != nil
        case .machineStrength:
            return machineStrength != nil
        case .machineAmount:
            return machineAmount != nil
        }
    }

    /// Whether the method allows `field` under the bundled vocabulary's rules.
    func allows(_ field: Vocabulary.BrewField) -> Bool {
        BrewVersionRules.allows(field, method: method)
    }

    /// Whether the parameters break a method rule of the bundled vocabulary: a field the method
    /// does not allow, or a grind setting that is not on the scale of the grinder (or has no
    /// grinder with a scale).
    var violatesMethodRules: Bool {
        violatesMethodRules(ofVersion: Vocabulary.version)
    }

    /// Whether the parameters break a method rule of vocabulary `version`.
    func violatesMethodRules(ofVersion version: Int) -> Bool {
        self != conformingToMethodRules(ofVersion: version)
    }

    /// The parameters without any field the method does not allow under the rules of vocabulary
    /// `version` (the bundled one unless another is given), and without a grind setting that is
    /// not on its grinder's scale. Everything else is kept as it is.
    func conformingToMethodRules(ofVersion version: Int = Vocabulary.version) -> API.BrewParameters {
        var result = self
        for field in Vocabulary.BrewField.allCases where !BrewVersionRules.allows(field, method: method, version: version) {
            result.clear(field)
        }
        if let setting = result.grindSetting {
            if let grinder = result.grinder, grinder.accepts(setting) {
                // On the scale: kept.
            } else {
                result.grindSetting = nil
            }
        }
        return result
    }

    private mutating func clear(_ field: Vocabulary.BrewField) {
        switch field {
        case .doseDg:
            doseDg = nil
        case .waterG:
            waterG = nil
        case .waterTempC:
            if case .some(.celsius) = waterTemperature {
                waterTemperature = nil
            }
        case .waterTempSpecial:
            if case .some(.special) = waterTemperature {
                waterTemperature = nil
            }
        case .brewTimeS:
            brewTimeS = nil
        case .grindNormalised:
            grindNormalised = nil
        case .waterType:
            waterType = nil
        case .milk:
            milk = nil
        case .grinder:
            grinder = nil
            grindSetting = nil
        case .grindSetting:
            grindSetting = nil
        case .machineStrength:
            machineStrength = nil
        case .machineAmount:
            machineAmount = nil
        }
    }
}

extension StoredBrew {
    /// Takes `parameters` as an edit of this brew (no screen edits a stored brew yet; this is
    /// the rule for when one does). A brew keeps its `vocabulary_version` and the rules of that
    /// version (M9-T4, ADR 0071 point 5): the parameters lose any field its method does not allow
    /// under them, so a fully automatic brew of vocabulary 6 keeps its grams and takes no wheel,
    /// whatever version this build bundles. A brew older than v3 keeps its version and its values
    /// as they are (those versions have no method rules), unless the edit sets a field that only
    /// v3 has: then it moves to the bundled version (`appVersion`; tests inject another) and its
    /// rules apply. A brew of a newer version than this build bundles is never changed.
    ///
    /// A rated brew never moves to a version with another score scale here (M2-T137, ADR 0057):
    /// its scores would then be read and sent on the wrong scale (a v1 score of 8 as 8 of 5).
    /// Such an edit throws `ratingScaleWouldChange` and changes nothing; the rating has to be
    /// replaced on the new scale first (`AccountStore.rateBrew`, which moves the brew with it).
    func setEditedParameters(_ parameters: API.BrewParameters, appVersion: Int = Vocabulary.version) throws {
        guard vocabularyVersion <= appVersion else {
            return
        }
        var version = vocabularyVersion
        if parameters.setsV3OnlyField && vocabularyVersion < Self.firstVersionWithMethodRules {
            if ratingData != nil, !RatingScale.sameScale(vocabularyVersion, appVersion) {
                throw LocalStoreError.ratingScaleWouldChange(from: vocabularyVersion, to: appVersion)
            }
            version = appVersion
        }
        if version != vocabularyVersion {
            vocabularyVersion = version
        }
        setParameters(parameters.conformingToMethodRules(ofVersion: version))
    }

    /// The first vocabulary version with method field rules (v3, D13).
    private static let firstVersionWithMethodRules = 3

    /// The `vocabulary_version` the brew has once a build bundling `appVersion` rates it
    /// (`AccountStore.rateBrew`): `appVersion`, unless its rules do not allow the brew's values
    /// and an older version with the same score scale does (`BrewVersionRules.writeVersion`); the
    /// brew then stays on that version, so a fully automatic brew of vocabulary 6 is rated under
    /// vocabulary 7 without losing its grams and without being refused by the server. A brew
    /// whose values cannot be sent at all (an unknown id) reads as `appVersion`, as before.
    func versionWhenRated(appVersion: Int = Vocabulary.version) -> Int {
        guard let parameters = try? apiParameters() else {
            return appVersion
        }
        return BrewVersionRules.writeVersion(for: parameters, notOlderThan: vocabularyVersion, appVersion: appVersion) ?? appVersion
    }
}
