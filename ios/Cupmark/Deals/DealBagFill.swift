import SwiftUI

/// What a bag added from a deal takes from the shop (ADR 0124 point 4): the product name and brand, cut to the limit of
/// a bag's own name and maker (ADR 0058), and the id of the bag's picture. They fill only what the coffee lacks, field by
/// field: the name only where the coffee has no name, the maker only where it has no brand or maker. On the phone only:
/// none of the three is ever sent, synced, exported, uploaded, aggregated or logged.
struct DealBagFill: Equatable, Sendable {
    /// The shop's product name as an own name, without pack size and form: one line, at most `BagTextRules.maxCharacters`; nil when nothing is left.
    let productLine: String?
    /// The shop's brand as an own maker, cut the same way.
    let makerLine: String?
    /// The picture of the deal's bag (`GET /deals/pictures/{image_id}`).
    let imageID: String

    init(bag: API.DealBag) {
        self.init(productLine: DealBagFill.cut(DealBagFill.shortName(bag.productName)), makerLine: DealBagFill.cut(bag.brand), imageID: bag.imageId)
    }

    init(productLine: String?, makerLine: String?, imageID: String) {
        self.productLine = productLine
        self.makerLine = makerLine
        self.imageID = imageID
    }

    /// A pack size with what belongs to it: "ca.", a multiplier, a full stop, "-Beutel". One digit and a capital "G"
    /// is a name ("5G").
    private static let size = #"(?<![\p{L}\p{N}])(?!\d(?-i:G)(?![\p{L}\p{N}]))(?:(?:ca|circa)\.?\s*)?(?:\d+\s*[x×]\s*)?"#
        + #"\d+(?:[.,]\d+)?\s*(?:kg|gramm|gr|g)(?![\p{L}\p{N}])\.?"#
        + #"(?:-(?:beutel|packung|pack|dose|tüte)|\s+(?:beutel|packung|tüte))?(?![\p{L}\p{N}])"#
    /// Words that say the form wherever a part ends with them.
    private static let form = #"(?:ganze[nr]?\s+(?:(?:kaffee|espresso)[- ]?)?bohnen?|whole\s+(?:coffee\s+)?beans?|kaffeebohnen|gemahlen)"#
    /// "ground", "Bohne" and "Bohnen" end names too ("Higher Ground"): they say the form only in a part of their own.
    private static let bare = "(?:\(form)|ground|bohnen?)"
    private static let joined = #"\s*(?:oder|or|und|/|&)\s*"#
    private static let lead = #"(?:(?:in|als)\s+)?"#
    private static let separator = #"\s*\|\s*|\s+[-–—]\s+|\s*,\s*"#
    private static let edges = CharacterSet(charactersIn: "-–—|,;/·").union(.whitespaces)

    /// A shop's product name without what a bag on the shelf does not need: pack sizes, and the parts that only say the
    /// form (whole or ground). Words inside a name stay. The line as it was when nothing else is left.
    static func shortName(_ text: String) -> String {
        let line = BagTextRules.singleLine(text)
        func remove(_ pattern: String, from text: String) -> String {
            text.replacingOccurrences(of: pattern, with: " ", options: [.regularExpression, .caseInsensitive])
        }
        func tidy(_ text: String) -> String {
            remove(#"[(\[]\s*[)\]]"#, from: text)
                .split(whereSeparator: \.isWhitespace)
                .joined(separator: " ")
                .trimmingCharacters(in: edges)
        }
        /// The part without the form words at its end; nothing for a part that only says the form.
        func withoutForm(_ part: String) -> String {
            let part = tidy(part)
            let only = "^[(\\[]?\(lead)\(bare)(?:\(joined)\(lead)\(bare))*[)\\]]?$"
            if part.range(of: only, options: [.regularExpression, .caseInsensitive]) != nil {
                return ""
            }
            let end = "(?:^|[\\s(\\[]+)\(lead)\(form)(?:\(joined)\(lead)\(bare))*[)\\]]?$"
            return tidy(remove(end, from: part))
        }
        // Sizes first: "0,5 kg" has a comma that is no separator.
        var rest = remove(size, from: line)
        var result = ""
        var before = ""
        while true {
            let found = rest.range(of: separator, options: .regularExpression)
            let part = withoutForm(String(rest[..<(found?.lowerBound ?? rest.endIndex)]))
            if !part.isEmpty {
                result += result.isEmpty ? part : before + part
            }
            guard let found else {
                break
            }
            let mark = rest[found].trimmingCharacters(in: .whitespaces)
            before = mark == "," ? ", " : " \(mark) "
            rest = String(rest[found.upperBound...])
        }
        return result.isEmpty ? line : result
    }

    /// `text` as one line of at most `limit` characters: cut after the last whole word that fits, and a single word
    /// longer than the limit at the limit. Nil when nothing is left. Shop text only: text a person types is refused, not
    /// cut (`BagTextRules`).
    static func cut(_ text: String, limit: Int = BagTextRules.maxCharacters) -> String? {
        let line = BagTextRules.singleLine(text)
        guard line.count > limit else {
            return line.isEmpty ? nil : line
        }
        let end = line.index(line.startIndex, offsetBy: limit)
        let head = line[..<end]
        let kept: Substring
        if line[end].isWhitespace {
            kept = head
        } else if let space = head.lastIndex(where: \.isWhitespace) {
            kept = head[..<space]
        } else {
            kept = head
        }
        let result = kept.trimmingCharacters(in: .whitespaces)
        return result.isEmpty ? String(head) : result
    }

    /// The own name the bag gets: the shop's, only for a coffee without a name of the catalogue, a curated entry or Open
    /// Food Facts (a catalogue coffee always has one).
    func ownName(for coffee: ShelfBeanSummary) -> String? {
        coffee.name == nil && !coffee.isCatalogueCoffee ? productLine : nil
    }

    /// The own maker the bag gets: the shop's brand, only for a coffee without a brand or maker.
    func ownMaker(for coffee: ShelfBeanSummary) -> String? {
        coffee.catalogueMaker == nil && !coffee.isCatalogueCoffee ? makerLine : nil
    }
}

private struct DealBagFillKey: EnvironmentKey {
    static let defaultValue: DealBagFill? = nil
}

extension EnvironmentValues {
    /// Set by the add flow of a deal's bag (`DealAddFlowView`): the bag being added takes the shop's name and maker where
    /// the coffee has none. Nil for every other add.
    var dealBagFill: DealBagFill? {
        get { self[DealBagFillKey.self] }
        set { self[DealBagFillKey.self] = newValue }
    }
}

extension AccountStore {
    /// The bag on the shelf now (not finished, not removed) whose coffee has `barcode`, for "On your shelf" (ADR 0124
    /// point 2); the first in the shelf's order when there are several. Nil without one, and without a barcode.
    func currentBag(barcode: String?) -> UUID? {
        guard let barcode, let digits = CanonicalBarcode(barcode)?.digits else {
            return nil
        }
        let bags = (try? currentShelfEntriesInOrder()) ?? []
        return bags.first { entry in entry.bean?.barcode == digits }?.localID
    }
}
