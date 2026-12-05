#if DEBUG
import SwiftUI
import UIKit

/// The simulator has no camera, so the bag screen offers no photo there (M2-T166). With the launch argument
/// `-CupmarkUITestBagCamera` it does, and the camera button delivers a made-up package instead of opening a camera;
/// with `-CupmarkUITestBagCameraDenied` it shows the screen of denied access, and with `-CupmarkUITestNoBagCamera` it
/// is as without a camera (newer simulators report one). Without any, the device answers. With
/// `-CupmarkUITestNoLabelText` the stand-in for Vision finds no words, so no shelf label can be made from a photo.
struct UITestBagCamera: LabelPhotoCameraEnvironment {
    static let availableArgument = "-CupmarkUITestBagCamera"
    static let deniedArgument = "-CupmarkUITestBagCameraDenied"
    static let noCameraArgument = "-CupmarkUITestNoBagCamera"
    // Read from the fixtures' stand-in for Vision, off the main actor.
    nonisolated static let noLabelTextArgument = "-CupmarkUITestNoLabelText"

    let answer: LabelPhotoCameraAvailability

    func availability() -> LabelPhotoCameraAvailability {
        answer
    }

    static func forLaunch() -> UITestBagCamera? {
        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains(availableArgument) {
            return UITestBagCamera(answer: .available)
        }
        if arguments.contains(deniedArgument) {
            return UITestBagCamera(answer: .permissionDenied)
        }
        if arguments.contains(noCameraArgument) {
            return UITestBagCamera(answer: .unavailable)
        }
        return nil
    }

    /// The made-up package of `UITestFixtures.packageJPEG` as a camera capture.
    static func capture() -> LabelPhotoCapture? {
        guard let image = UIImage(data: UITestFixtures.packageJPEG()) else {
            return nil
        }
        return LabelPhotoCapture(image)
    }
}

private struct UITestBagCaptureKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Set by the UI-test harness: the bag screen's camera button takes the fixture picture at once.
    var uiTestBagCapture: Bool {
        get { self[UITestBagCaptureKey.self] }
        set { self[UITestBagCaptureKey.self] = newValue }
    }
}
#endif
