import SwiftUI

// MARK: - The Brew Shot's camera

extension ShelfScreen {
    /// The device's camera; a UI test can put a stand-in in its place (the simulator has no camera).
    @MainActor
    static func brewShotCameraEnvironment() -> any LabelPhotoCameraEnvironment {
        #if DEBUG
        if UITestBrewShotCamera.isOn {
            return UITestBrewShotCamera()
        }
        #endif
        return LiveLabelPhotoCameraEnvironment()
    }

    /// The camera of the Brew Shot; in a UI test with the stand-in, a plain screen with "Use Photo" that delivers
    /// the fixture's picture.
    @ViewBuilder
    var brewShotCamera: some View {
        #if DEBUG
        if UITestBrewShotCamera.isOn {
            UITestBrewShotCameraView(
                onCapture: { capture in
                    Task {
                        await cupShot.add(capture)
                    }
                },
                onCancel: {
                    cupShot.cancel()
                }
            )
        } else {
            liveBrewShotCamera
        }
        #else
        liveBrewShotCamera
        #endif
    }

    var liveBrewShotCamera: some View {
        LabelPhotoCamera(
            onCapture: { capture in
                Task {
                    await cupShot.add(capture)
                }
            },
            onCancel: {
                cupShot.cancel()
            }
        )
    }
}
