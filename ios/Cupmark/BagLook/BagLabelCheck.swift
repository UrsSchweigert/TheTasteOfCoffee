import CoreGraphics
import Foundation

/// Whether a photo just taken of a package can become the label of its shelf bag (M2-T166): the same steps as the
/// look of M2-T156, on the same small copy the look is made from, only for the answer. On the device, off the main
/// actor; nothing is kept, uploaded or sent because of it.
enum BagLabelCheck: Equatable, Sendable {
    /// The rule of a good package photo that a photo missed (M2-T167): the camera instruction names all four, and the
    /// note after a photo without a label names the one that failed. Taken from the existing reasons only.
    enum Rule: Equatable, Sendable, CaseIterable {
        /// No words on the package: not its front.
        case front
        /// Something of the package is cut off by the photo's border.
        case allInView
        /// The package fills the photo: no space around it.
        case spaceAround
        /// The package, and so its words, is too small in the photo.
        case readable
    }

    /// The package was found and its front can be the label.
    case usable
    /// No package, or its front cannot be the label (cut off, too small, no words): the screen says so and offers
    /// to retake. The photo stays all the same. The rule that failed, where the reason is known (M2-T167).
    case noLabel(Rule?)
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
        guard let mask, let shape = PackageShape(mask: mask) else {
            return .noLabel(nil)
        }
        guard BagLookMaker.packageAreaRange.contains(shape.area) else {
            return .noLabel(rule(forArea: shape.area, range: BagLookMaker.packageAreaRange))
        }
        switch PackageFront.make(image: image, mask: mask, shape: shape, vision: vision, aspect: labelAspect) {
        case .label:
            return .usable
        case .rejected(.failed):
            return .notChecked
        case .rejected(.size):
            return .noLabel(rule(forArea: shape.area, range: PackageFront.areaRange))
        case .rejected(let reason):
            return .noLabel(rule(for: reason))
        }
    }

    /// The rule a package of `area` (a share of the photo) outside `range` missed: too large leaves no space around
    /// it, too small leaves its words unreadable.
    static func rule(forArea area: Double, range: ClosedRange<Double>) -> Rule? {
        if area > range.upperBound {
            return .spaceAround
        }
        if area < range.lowerBound {
            return .readable
        }
        return nil
    }

    /// The rule behind a reason of `PackageFront`; nil where the reason is no rule a person can follow (an irregular
    /// outline, a word the label's shape would cut): the general note stays.
    static func rule(for reason: PackageFront.Rejection) -> Rule? {
        switch reason {
        case .noText:
            return .front
        case .cutOff:
            return .allInView
        case .resolution:
            return .readable
        case .size, .outline, .wordsCut, .failed:
            return nil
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

extension BagLabelCheck {
    /// True for an answer that no label can be made.
    var isNoLabel: Bool {
        if case .noLabel = self {
            return true
        }
        return false
    }

    /// The rule that failed, for an answer that no label can be made and a known reason.
    var missedRule: Rule? {
        if case .noLabel(let rule) = self {
            return rule
        }
        return nil
    }
}
