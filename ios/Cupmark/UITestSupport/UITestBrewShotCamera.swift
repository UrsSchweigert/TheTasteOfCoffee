#if DEBUG
import SwiftUI
import UIKit

/// The simulator has no camera, so the Brew Shot pill is dimmed there. With the launch argument
/// `-CupmarkUITestBrewShotCamera` the title screen's Brew Shot has a camera (M14-T34), and in the camera's place a
/// plain screen with "Use Photo" delivers the made-up package picture of the fixtures. For UI tests only.
struct UITestBrewShotCamera: LabelPhotoCameraEnvironment {
    static let argument = "-CupmarkUITestBrewShotCamera"

    static var isOn: Bool {
        ProcessInfo.processInfo.arguments.contains(argument)
    }

    func availability() -> LabelPhotoCameraAvailability {
        .available
    }
}

/// What stands where the camera would: two buttons, as the system camera ends in "Use Photo" or "Cancel".
struct UITestBrewShotCameraView: View {
    let onCapture: (LabelPhotoCapture) -> Void
    let onCancel: () -> Void

    var body: some View {
        VStack(spacing: 24) {
            Button {
                if let capture = UITestBagCamera.capture() {
                    onCapture(capture)
                } else {
                    onCancel()
                }
            } label: {
                Text(L10n.homeCupShotSelectTake)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityIdentifier("uitest-brew-shot-use")
            Button {
                onCancel()
            } label: {
                Text(L10n.commonCancel)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityIdentifier("uitest-brew-shot-cancel")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
#endif
