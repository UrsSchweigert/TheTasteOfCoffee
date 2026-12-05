import SwiftUI
import UIKit

/// The rows of "Information" for the own photo of a stored bag (M2-T166): "Add Photo" without one, else "Retake
/// Photo" and "Remove Photo". With camera access denied the Settings link stands in the place of the camera button.
/// Without a camera there is no row at all. The info icon says that the photo stays on this phone. Under the button
/// stands how to take the photo, and above it, after a photo no shelf label can be made from, a hint (the button then
/// retakes it).
///
/// Taps to add a photo from the bag screen: "Add Photo", the shutter, "Use Photo" (3).
struct BagOwnPhotoRows: View {
    let model: BagOwnPhotoModel
    /// True while another coffee is chosen and not saved: the camera button is off, and a line says why.
    let isCoffeeUnsaved: Bool
    /// Opens the camera.
    let capture: @MainActor () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        if model.availability != .unavailable {
            RowWithInfo(InfoSpec(L10n.bagPhotoFooter, identifier: "info-bag-photo-footer"), subject: L10n.bagPhotoInfoSubject) {
                main
            }
            if model.activity == .failed {
                failure
            }
            if model.hasPhoto, model.activity != .preparing {
                removeButton
            }
        }
    }

    @ViewBuilder
    private var main: some View {
        if model.activity == .preparing {
            HStack(spacing: 12) {
                ProgressView()
                    .accessibilityHidden(true)
                Text(L10n.labelPhotoPreparing)
            }
            .frame(minHeight: 44)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("bag-photo-preparing")
        } else if model.availability == .permissionDenied {
            permissionDenied
        } else {
            VStack(alignment: .leading, spacing: 2) {
                if model.hasNoLabel {
                    NoShelfLabelHint(rule: model.noLabelRule, identifier: "bag-photo-no-label")
                }
                captureButton
                PackagePhotoInstruction(identifier: "bag-photo-instruction")
                // The photo is kept as soon as it is taken; "Save" is not needed for it (M2-T167).
                Text(L10n.bagPhotoSavedAtOnce)
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("bag-photo-saved-at-once")
                if isCoffeeUnsaved {
                    Text(L10n.bagPhotoSaveFirst)
                        .font(.footnote)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("bag-photo-save-first")
                }
            }
        }
    }

    private var captureButton: some View {
        Button {
            capture()
        } label: {
            actionLabel(model.hasPhoto ? L10n.labelPhotoRetake : L10n.bagPhotoAdd, colour: isCoffeeUnsaved ? Theme.textSecondary : Theme.textPrimary) {
                Image(systemName: "camera")
                    .foregroundStyle(isCoffeeUnsaved ? Theme.textSecondary : Theme.accent)
                    .accessibilityHidden(true)
            }
        }
        .ownTapInSharedRow()
        .disabled(isCoffeeUnsaved)
        .accessibilityIdentifier(model.hasPhoto ? "bag-photo-retake" : "bag-photo-add")
    }

    private var removeButton: some View {
        Button(role: .destructive) {
            model.isConfirmingRemoval = true
        } label: {
            actionLabel(L10n.labelPhotoRemove, colour: Theme.errorText) {
                ThemeGlyph(Theme.Art.iconTrash)
                    .foregroundStyle(Theme.errorText)
            }
        }
        .buttonStyle(.borderless)
        .minimumTapTarget()
        .accessibilityIdentifier("bag-photo-remove")
    }

    private func actionLabel<Icon: View>(_ title: LocalizedStringKey, colour: Color, @ViewBuilder icon: () -> Icon) -> some View {
        Label {
            Text(title)
                .foregroundStyle(colour)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            icon()
                .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }

    private var permissionDenied: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(L10n.bagPhotoPermissionDenied)
                .font(.footnote)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("bag-photo-denied")
            Button {
                guard let url = URL(string: UIApplication.openSettingsURLString) else {
                    return
                }
                openURL(url)
            } label: {
                Text(L10n.scannerOpenSettings)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.accent)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .ownTapInSharedRow()
            .accessibilityIdentifier("bag-photo-settings")
        }
    }

    private var failure: some View {
        Label {
            VStack(alignment: .leading, spacing: 4) {
                Text(L10n.labelPhotoFailedTitle)
                    .font(.headline)
                Text(L10n.labelPhotoFailedMessage)
                    .font(.footnote)
            }
        } icon: {
            ThemeGlyph(Theme.Art.iconWarning, side: 16, relativeTo: .footnote)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("bag-photo-error")
    }
}

/// The camera and the question before a removal, for the screen that shows `BagOwnPhotoRows`: on the screen, not on a
/// row, which the list may drop while the camera is up.
private struct BagOwnPhotoPresentation: ViewModifier {
    let model: BagOwnPhotoModel?

    func body(content: Content) -> some View {
        content
            .fullScreenCover(isPresented: isCapturing) {
                LabelPhotoCamera(
                    instruction: L10n.packagePhotoInstruction,
                    onCapture: { capture in
                        model?.isCapturing = false
                        guard let model else {
                            return
                        }
                        Task {
                            await model.attach(capture)
                        }
                    },
                    onCancel: {
                        model?.isCapturing = false
                    }
                )
                .ignoresSafeArea()
            }
            .alert(L10n.bagPhotoRemoveTitle, isPresented: isConfirmingRemoval) {
                Button(L10n.commonCancel, role: .cancel) {}
                Button(role: .destructive) {
                    model?.remove()
                } label: {
                    Text(L10n.labelPhotoRemove)
                }
            }
    }

    private var isCapturing: Binding<Bool> {
        Binding(
            get: { model?.isCapturing ?? false },
            set: { isShown in model?.isCapturing = isShown }
        )
    }

    private var isConfirmingRemoval: Binding<Bool> {
        Binding(
            get: { model?.isConfirmingRemoval ?? false },
            set: { isShown in model?.isConfirmingRemoval = isShown }
        )
    }
}

extension View {
    /// The camera and the removal question of a bag's own photo (M2-T166); nil: neither.
    func presentsBagOwnPhoto(_ model: BagOwnPhotoModel?) -> some View {
        modifier(BagOwnPhotoPresentation(model: model))
    }
}

/// How to photograph a package so a shelf label can be made from it (M2-T166): under the camera button of the bag
/// screen and of the describe screen, and on the camera itself (`LabelPhotoCamera.instruction`).
struct PackagePhotoInstruction: View {
    let identifier: String

    var body: some View {
        Text(verbatim: L10n.packagePhotoInstruction)
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier(identifier)
    }
}

/// No shelf label can be made from the photo just taken (M2-T166). A note only: the photo stays, and the screen's
/// "Retake Photo" beside it takes another one. It names the rule the photo missed where the check knows it (M2-T167).
/// VoiceOver is told once, by the model, when the answer arrives (`NoShelfLabelNote.announce`), not each time the row
/// scrolls back into view.
struct NoShelfLabelHint: View {
    let rule: BagLabelCheck.Rule?
    let identifier: String

    var body: some View {
        Label {
            Text(verbatim: NoShelfLabelNote.text(rule))
                .font(.footnote)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            ThemeGlyph(Theme.Art.iconWarning, side: 16, relativeTo: .footnote)
                .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

/// The text of the note after a photo no shelf label can be made from (M2-T167): the rule it missed, or the general
/// note where the reason is not known.
enum NoShelfLabelNote {
    static func text(_ rule: BagLabelCheck.Rule?) -> String {
        guard let rule else {
            return L10n.packagePhotoNoLabel
        }
        switch rule {
        case .front:
            return L10n.packagePhotoNoLabelFront
        case .allInView:
            return L10n.packagePhotoNoLabelAllInView
        case .spaceAround:
            return L10n.packagePhotoNoLabelSpaceAround
        case .readable:
            return L10n.packagePhotoNoLabelReadable
        }
    }

    /// Tells VoiceOver the note once.
    @MainActor
    static func announce(_ text: String) {
        AccessibilityNotification.Announcement(text).post()
    }
}

private struct BagPhotoCameraKey: EnvironmentKey {
    static var defaultValue: (any LabelPhotoCameraEnvironment)? {
        nil
    }
}

extension EnvironmentValues {
    /// Answers whether the bag screen can offer its camera (M2-T166); nil, as in the app: the device does. Set by the
    /// UI-test harness.
    var bagPhotoCamera: (any LabelPhotoCameraEnvironment)? {
        get { self[BagPhotoCameraKey.self] }
        set { self[BagPhotoCameraKey.self] = newValue }
    }
}
