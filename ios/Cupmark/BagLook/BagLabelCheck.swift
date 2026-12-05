import CoreGraphics
import Foundation

/// Whether a photo just taken of a package can become the label of its shelf bag (M2-T166): the same steps as the
/// look of M2-T156, on the same small copy the look is made from, only for the answer. On the device, off the main
/// actor; nothing is kept, uploaded or sent because of it.
enum BagLabelCheck: Equatable, Sendable {
    /// The package was found and its front can be the label.
    case usable
    /// No package, or its front cannot be the label (cut off, too small, no words): the screen says so and offers
    /// to retake. The photo stays all the same.
    case noLabel
    /// The check could not run (a system request failed, as in some simulators): nothing is said.
    case notChecked

    /// Runs the check on `jpeg`, a photo as encoded for the upload. `labelAspect` is the label's width over its height.
    static func of(_ jpeg: Data, vision: PackageVision, labelAspect: CGFloat) -> BagLabelCheck {
        guard let copy = try? LabelPhotoEncoder.encode(jpeg, limits: BagLabelPhotoLimits.encoding),
              let image = BagLookMaker.decode(copy.data, maxPixelSize: BagLookMaker.workingPixelSize) else {
            return .notChecked
        }
        let mask: CGImage?
        do {
            mask = try vision.mask(image)
        } catch {
            return .notChecked
        }
        guard let mask, let shape = PackageShape(mask: mask), BagLookMaker.packageAreaRange.contains(shape.area) else {
            return .noLabel
        }
        switch PackageFront.make(image: image, mask: mask, shape: shape, vision: vision, aspect: labelAspect) {
        case .label:
            return .usable
        case .rejected(.failed):
            return .notChecked
        case .rejected:
            return .noLabel
        }
    }

    /// The check as the screens run it: off the main actor, with the shelf's label shape.
    static func run(_ jpeg: Data, vision: PackageVision) async -> BagLabelCheck {
        let aspect = await MainActor.run { HomeSceneLayout.photoLabelAspect }
        return await Task.detached(priority: .utility) {
            BagLabelCheck.of(jpeg, vision: vision, labelAspect: aspect)
        }.value
    }
}
