import SwiftUI
import UIKit

/// What "Information" says about the own photo of a stored bag (M2-T166, M2-T189): only what needs saying, never the
/// buttons. With camera access denied the Settings link; while a capture is prepared a progress line; after a failed
/// capture the error; after a photo no shelf label can be made from, the hint (the button on the bag graphic retakes
/// it). Without a camera there is nothing. "Add Photo", "Retake Photo" and "Remove Photo" are on the bag graphic in the
/// top box (`BagOwnPhotoButton`).
struct BagOwnPhotoRows: View {
    let model: BagOwnPhotoModel
    @Environment(\.openURL) private var openURL

    var body: some View {
        if model.availability != .unavailable {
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
            } else if model.hasNoLabel {
                NoShelfLabelHint(rule: model.noLabelRule, identifier: "bag-photo-no-label")
            }
            if model.activity == .failed {
                failure
            }
        }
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
            .buttonStyle(.borderless)
            .minimumTapTarget()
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

/// The small button on the top leading corner of the bag graphic of the top box (M2-T189; moved from the bottom
/// trailing corner on 2026-12-08, where it would cover the name now written on the bag): "Add Photo" while the bag has no own photo, else a
/// menu with "Retake Photo" and "Remove Photo" (which asks first). 44 points, VoiceOver label, no button without a
/// camera, with access denied (the Settings link is in "Information") or while a capture is prepared. The photo stays on
/// this phone.
struct BagOwnPhotoButton: View {
    /// How far the button stands out over the bag's top leading corner (owner, 2026-12-08): its round badge then
    /// lies on the bag's folded top and beside it, clear of the name and the score written on the bag.
    static let cornerOverhang: CGFloat = 10

    let model: BagOwnPhotoModel
    /// False at the end of a swipe that started on the title area (`ShelfDragClock.allowsTap`): such a tap is ignored.
    var allowsTap: @MainActor () -> Bool = { true }
    /// Opens the camera.
    let capture: @MainActor () -> Void

    var body: some View {
        if model.availability == .available, model.activity != .preparing {
            if model.hasPhoto {
                Menu {
                    Button {
                        if allowsTap() {
                            capture()
                        }
                    } label: {
                        Label {
                            Text(L10n.labelPhotoRetake)
                        } icon: {
                            Image(systemName: "camera")
                        }
                    }
                    .accessibilityIdentifier("bag-photo-retake")
                    Button(role: .destructive) {
                        if allowsTap() {
                            model.isConfirmingRemoval = true
                        }
                    } label: {
                        Label {
                            Text(L10n.labelPhotoRemove)
                        } icon: {
                            Image(systemName: "trash")
                        }
                    }
                    .accessibilityIdentifier("bag-photo-remove")
                } label: {
                    badge
                }
                .fixedSize()
                // VoiceOver reads the name column of the top box first, then this button.
                .accessibilitySortPriority(-1)
                .accessibilityLabel(Text(L10n.bagPhotoMenu))
                .accessibilityHint(Text(L10n.bagPhotoStaysHint))
                .accessibilityIdentifier("bag-photo-menu")
            } else {
                Button {
                    if allowsTap() {
                        capture()
                    }
                } label: {
                    badge
                }
                .buttonStyle(.borderless)
                .fixedSize()
                .minimumTapTarget()
                .accessibilitySortPriority(-1)
                .accessibilityLabel(Text(L10n.bagPhotoAdd))
                .accessibilityHint(Text(L10n.bagPhotoStaysHint))
                .accessibilityIdentifier("bag-photo-add")
            }
        }
    }

    /// The picture of the button: a small round badge in a 44 by 44 point target. The size is exact (`.frame`, not a
    /// minimum), so the button never grows to the whole graphic.
    private var badge: some View {
        Image(systemName: "camera.fill")
            // The button and the menu carry the label.
            .accessibilityHidden(true)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Theme.onAccent)
            .padding(8)
            .background(Theme.accent, in: Circle())
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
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

/// No shelf label can be made from the photo just taken (M2-T166). A note only: the photo stays, and the
/// photo button on the bag graphic ("Retake Photo" in its menu) takes another one. It names the rule the photo missed where the check knows it (M2-T167).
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
