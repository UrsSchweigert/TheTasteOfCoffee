import SwiftUI
import UIKit
import XCTest
@testable import Cupmark

/// A SwiftUI view on screen in a window of a chosen size and text size, read through its accessibility elements, so a
/// unit test can state a layout fact (a frame, a label, a value) the way a UI test reads it, without a launch of the
/// app (M19-T54). The frames are the elements' `accessibilityFrame`, in the window's coordinates (the window sits at the
/// screen's origin).
///
/// SwiftUI builds its accessibility elements only while an assistive technology or UI automation is on. A UI test
/// turns automation on for the app it drives; this turns it on for the test's own process through libAccessibility
/// (test code only, never in the app) and `close()` turns it off. A missing switch fails the test: a layout check that
/// cannot read the layout is not a pass.
@MainActor
final class HostedScreen {
    /// One element as the accessibility tree gives it.
    struct Element {
        let label: String
        let value: String
        let frame: CGRect
        let traits: UIAccessibilityTraits

        var isEnabled: Bool {
            !traits.contains(.notEnabled)
        }
    }

    /// The smallest phone the app supports: 375 by 667 points (iPhone SE).
    static let smallPhone = CGSize(width: 375, height: 667)
    /// The phone of the UI-test runs: 402 by 874 points.
    static let standardPhone = CGSize(width: 402, height: 874)

    let window: UIWindow
    private let host: UIViewController
    private var isOpen = true

    /// The accessibility text size category the UI tests pass as `UICTContentSizeCategoryAccessibilityXXXL`.
    static let largestText = UIContentSizeCategory.accessibilityExtraExtraExtraLarge

    init<Content: View>(_ content: Content, size: CGSize, textSize: UIContentSizeCategory? = nil) throws {
        guard Self.setAccessibilityAutomation(true) else {
            throw HostedScreenError.noAutomationSwitch
        }
        let host = UIHostingController(rootView: content)
        if let textSize {
            host.traitOverrides.preferredContentSizeCategory = textSize
        }
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.layoutIfNeeded()
        self.host = host
        self.window = window
    }

    /// Turns UI automation off again and takes the window down. Call it in a `defer`.
    func close() {
        guard isOpen else {
            return
        }
        isOpen = false
        window.isHidden = true
        window.rootViewController = nil
        Self.setAccessibilityAutomation(false)
    }

    /// The element with `identifier`, waiting up to `timeout` seconds for the tree to be built.
    func element(_ identifier: String, timeout: TimeInterval = 3) -> Element? {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            host.view.layoutIfNeeded()
            if let found = Self.find(identifier, under: host.view) {
                return Element(
                    label: found.accessibilityLabel ?? "",
                    value: found.accessibilityValue ?? "",
                    frame: found.accessibilityFrame,
                    traits: found.accessibilityTraits
                )
            }
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        } while Date() < deadline
        return nil
    }

    /// True when no element with `identifier` shows up within `timeout` seconds. The wait is for the tree to be built:
    /// `settledIdentifier` must be there first, so an empty tree is not read as "absent".
    func lacks(_ identifier: String, settledOn settledIdentifier: String, timeout: TimeInterval = 1) -> Bool {
        guard element(settledIdentifier) != nil else {
            return false
        }
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            host.view.layoutIfNeeded()
            if Self.find(identifier, under: host.view) != nil {
                return false
            }
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        } while Date() < deadline
        return true
    }

    // MARK: - The accessibility tree

    /// The accessibility element with `identifier` under `root`, as UIKit gives it to VoiceOver: through each object's
    /// `accessibilityElements` (or its indexed elements) and the subviews of a view.
    private static func find(_ identifier: String, under root: NSObject, depth: Int = 0) -> NSObject? {
        // SwiftUI's elements answer `accessibilityIdentifier` without declaring the protocol to Swift.
        let selector = NSSelectorFromString("accessibilityIdentifier")
        if root.isAccessibilityElement, root.responds(to: selector), root.value(forKey: "accessibilityIdentifier") as? String == identifier {
            return root
        }
        guard depth < 40 else {
            return nil
        }
        var children: [NSObject] = []
        if let elements = root.accessibilityElements {
            children += elements.compactMap { item in item as? NSObject }
        } else {
            let count = root.accessibilityElementCount()
            if count != NSNotFound, count > 0 {
                for index in 0..<count {
                    if let child = root.accessibilityElement(at: index) as? NSObject {
                        children.append(child)
                    }
                }
            }
        }
        if let view = root as? UIView {
            children += view.subviews
        }
        for child in children {
            if let found = find(identifier, under: child, depth: depth + 1) {
                return found
            }
        }
        return nil
    }

    /// UI automation on or off for this process. False when the switch is not there (another iOS may not have it).
    @discardableResult
    private static func setAccessibilityAutomation(_ enabled: Bool) -> Bool {
        guard let library = dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW),
              let symbol = dlsym(library, "_AXSSetAutomationEnabled") else {
            return false
        }
        typealias SetEnabled = @convention(c) (Int32) -> Void
        unsafeBitCast(symbol, to: SetEnabled.self)(enabled ? 1 : 0)
        return true
    }
}

enum HostedScreenError: Error, CustomStringConvertible {
    case noAutomationSwitch

    var description: String {
        "libAccessibility has no _AXSSetAutomationEnabled on this iOS, so SwiftUI builds no accessibility tree in a unit test"
    }
}
