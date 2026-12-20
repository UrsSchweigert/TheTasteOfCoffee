#if DEBUG
import Foundation

/// "Help me choose" on a simulator, which has no camera (ADR 0078 addendum of 2026-12-19). `-CupmarkUITestShopScan on`
/// puts a scripted barcode source in the camera's place: it reports the made-up barcodes below at once, the first one
/// twice (a repeat must count once). Nothing leaves the process.
///
/// - `known` is the first bag's barcode, so the shelf's own bean answers it with no request.
/// - `other` is a bean only the stub catalogue knows, with other attributes.
/// - `unknown` is a barcode the stub catalogue answers with 404.
///
/// `-CupmarkUITestShopHistory` gives the fixture three more rated brews (`UITestFixtures.seed`), enough to rank.
/// Every shop explanation request that reached the stub is noted in the traffic marker as
/// `/coach/shop_explanations#asked`; the stub answers it like the dial-in route (`UITestCoach`).
enum UITestShopScan {
    static let argument = "-CupmarkUITestShopScan"
    static let historyArgument = "-CupmarkUITestShopHistory"

    static let known = UITestFixtures.barcode
    static let other = "4006381333948"
    static let unknown = "4006381333955"

    static var isOn: Bool {
        ProcessInfo.processInfo.arguments.contains(argument)
    }

    /// The scripted camera, nil without the launch argument.
    @MainActor
    static var kit: ShopScannerKit? {
        guard isOn else {
            return nil
        }
        return ShopScannerKit(environment: AvailableScanner(), makeSource: { ScriptedBarcodeSource(payloads: [known, known, other, unknown]) })
    }

    /// The stub catalogue's answer for a barcode of the script, nil for any other path.
    static func answer(method: String, path: String) -> (status: Int, body: Data)? {
        guard isOn, method == "GET" else {
            return nil
        }
        if path == "/barcodes/\(other)" {
            var bean = UITestFixtures.describedBean()
            bean.barcode = other
            return (200, (try? JSONEncoder().encode(bean)) ?? Data())
        }
        if path == "/barcodes/\(unknown)" {
            return (404, Data())
        }
        return nil
    }
}

@MainActor
private struct AvailableScanner: ScannerEnvironment {
    func availability() async -> ScannerAvailability {
        .available
    }
}

/// Reports a fixed list of payloads, then waits (like a camera that sees nothing more) until it is stopped.
@MainActor
private final class ScriptedBarcodeSource: BarcodeSource {
    let events: AsyncStream<BarcodeSourceEvent>
    private let continuation: AsyncStream<BarcodeSourceEvent>.Continuation

    init(payloads: [String]) {
        let (stream, continuation) = AsyncStream.makeStream(of: BarcodeSourceEvent.self)
        events = stream
        self.continuation = continuation
        for payload in payloads {
            continuation.yield(.payload(payload))
        }
    }

    func stop() {
        continuation.finish()
    }
}
#endif
