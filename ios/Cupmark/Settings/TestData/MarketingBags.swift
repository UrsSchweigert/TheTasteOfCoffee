#if DEBUG
import Foundation
import SwiftData

/// Marketing screenshots only (ADR 0091, `scripts/marketing/take-screenshots.sh`): with the launch argument
/// `-CupmarkMarketingBags <folder>`, "Add test bags and brews" also gives the test bags made-up names and makers and the
/// front photos `bag1.jpg`, `bag2.jpg` and `bag3.jpg` of that folder (`scripts/marketing/bags/`), so the shelf shows
/// proper bags and not the stock art with the coffee's pick-list words. Debug builds only: none of it is in a TestFlight
/// or App Store build, and without the argument nothing changes. The texts are fixed here, nothing is typed
/// (invariant 1); like every own name and photo they stay on the device (ADR 0058), and the test bags are local-only.
@MainActor
enum MarketingBags {
    static let argument = "-CupmarkMarketingBags"

    /// Made-up coffees and roasters (no real brand), in the order of `TestDataPlan.bags`.
    static let texts: [(name: String, maker: String)] = [
        ("Sunrise Ridge", "Hollowpine Roasters"),
        ("Night Orchard", "Kestrelfield Coffee"),
        ("Copper Bloom", "Velmora Roastery"),
    ]

    /// The folder of the photos, nil without the argument.
    static func folder(arguments: [String] = ProcessInfo.processInfo.arguments) -> URL? {
        guard let index = arguments.firstIndex(of: argument), index + 1 < arguments.endIndex,
              !arguments[index + 1].isEmpty else {
            return nil
        }
        return URL(fileURLWithPath: arguments[index + 1], isDirectory: true)
    }

    /// Names the test bags and keeps their photos, when the argument asks for it. A missing photo leaves that bag with
    /// the stock art.
    static func apply(to store: AccountStore) async {
        guard let folder = folder() else {
            return
        }
        let marked = Set((try? store.localOnlyMarks(tag: .testData).map(\.localID)) ?? [])
        // The plan's bags were bought newest first.
        let bags = ((try? store.context.fetch(FetchDescriptor<StoredShelfEntry>())) ?? [])
            .filter { entry in marked.contains(entry.localID) }
            .sorted { lhs, rhs in lhs.purchaseDateRaw > rhs.purchaseDateRaw }
        for (index, bag) in bags.enumerated() where index < texts.count {
            _ = try? store.setOwnTexts(name: texts[index].name, maker: texts[index].maker, for: bag)
            let photo = folder.appending(path: "bag\(index + 1).jpg", directoryHint: .notDirectory)
            if let jpeg = try? Data(contentsOf: photo) {
                await BagLabelPhotoKeeper.keep(jpeg, forShelfEntries: [bag.localID], in: store)
            }
        }
    }
}
#endif
