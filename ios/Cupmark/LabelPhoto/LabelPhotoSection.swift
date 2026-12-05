import SwiftUI
import UIKit

/// The label photo step of the bean entry form (M2-T23, F1 step 4): photograph the label with
/// the camera, see the result, retake or remove it. Hidden when the device has no camera;
/// with camera access denied it offers Settings. Camera only, no photo library.
///
/// It leads the form as a card without a header (M2-T117); its explanation is the info icon
/// beside the step's main control, in the same row. With a photo attached the card is one row
/// (M2-T125): a small preview, compact "Retake Photo" and "Remove Photo" buttons one above the
/// other, and the icon; at the accessibility text sizes the buttons go below the preview.
///
/// How to take the photo stands under the camera button and on the camera (M2-T166); after a photo no shelf label can
/// be made from, a hint stands under the attached card. The photo stays attached and is used as before.
///
/// Taps for the optional photo: "Photograph the Label", the shutter, "Use Photo" (3).
struct LabelPhotoSection: View {
    let draft: LabelPhotoDraft
    let availability: LabelPhotoCameraAvailability

    @State private var isCapturing = false
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(draft: LabelPhotoDraft, availability: LabelPhotoCameraAvailability) {
        self.draft = draft
        self.availability = availability
    }

    var body: some View {
        if availability != .unavailable {
            Section {
                content
            }
            .surfaceRow()
            .fullScreenCover(isPresented: $isCapturing) {
                LabelPhotoCamera(
                    instruction: L10n.packagePhotoInstruction,
                    onCapture: { capture in
                        isCapturing = false
                        Task {
                            await draft.attach(capture)
                        }
                    },
                    onCancel: {
                        isCapturing = false
                    }
                )
                .ignoresSafeArea()
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch draft.state {
        case .empty:
            withInfo {
                if availability == .permissionDenied {
                    permissionDenied
                } else {
                    VStack(alignment: .leading, spacing: 6) {
                        captureButton(L10n.labelPhotoTake, icon: Theme.Art.iconScan, identifier: "label-photo-take")
                        PackagePhotoInstruction(identifier: "label-photo-instruction")
                    }
                }
            }
        case .preparing:
            withInfo {
                HStack(spacing: 12) {
                    ProgressView()
                        .accessibilityHidden(true)
                    Text(L10n.labelPhotoPreparing)
                    Spacer(minLength: 0)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("label-photo-preparing")
            }
        case .attached(let prepared):
            withInfo {
                attached(prepared)
            }
            if draft.hasNoLabel {
                VStack(alignment: .leading, spacing: 4) {
                    NoShelfLabelHint(rule: draft.noLabelRule, identifier: "label-photo-no-label")
                    PackagePhotoInstruction(identifier: "label-photo-instruction")
                }
            }
        case .failed:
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
            .accessibilityIdentifier("label-photo-error")
            withInfo {
                if availability == .available {
                    VStack(alignment: .leading, spacing: 6) {
                        captureButton(L10n.labelPhotoRetake, identifier: "label-photo-retake")
                        PackagePhotoInstruction(identifier: "label-photo-instruction")
                    }
                } else {
                    permissionDenied
                }
            }
        }
    }

    /// A row of the step with the explanation icon beside its control (never alone in a row, M2-T116).
    private func withInfo<Row: View>(@ViewBuilder _ row: () -> Row) -> some View {
        HStack(spacing: 8) {
            row()
            InfoButton(L10n.labelPhotoFooter, identifier: "info-label-photo-footer", subject: L10n.labelPhotoInfoSubject)
        }
    }

    /// The attached photo and its two actions.
    private func attached(_ prepared: PreparedLabelPhoto) -> some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            preview(prepared)
            VStack(alignment: .leading, spacing: 4) {
                if availability == .available {
                    retakeButton
                }
                removeButton
            }
            .font(.subheadline)
            .multilineTextAlignment(.leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var retakeButton: some View {
        Button {
            isCapturing = true
        } label: {
            Label {
                Text(L10n.labelPhotoRetake)
                    .foregroundStyle(Theme.textPrimary)
            } icon: {
                Image(systemName: "camera")
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
        }
        // Borderless, so a tap in the row it shares with the other buttons is its own.
        .buttonStyle(.borderless)
        .accessibilityIdentifier("label-photo-retake")
    }

    private var removeButton: some View {
        Button(role: .destructive) {
            draft.remove()
        } label: {
            Label {
                Text(L10n.labelPhotoRemove)
            } icon: {
                ThemeGlyph(Theme.Art.iconTrash)
                    .accessibilityHidden(true)
            }
            // The whole width left of the info icon is the target.
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
        }
        // Borderless, so a tap in a row it shares with the info icon is its own.
        .buttonStyle(.borderless)
        .accessibilityIdentifier("label-photo-remove")
    }

    /// The longest side of the preview, in points.
    private static let previewSide: CGFloat = 96

    @ViewBuilder
    private func preview(_ prepared: PreparedLabelPhoto) -> some View {
        if let preview = prepared.preview {
            Image(preview, scale: 1, label: Text(L10n.labelPhotoAttachedAccessibility))
                .resizable()
                .scaledToFit()
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .accessibilityIdentifier("label-photo-preview")
                .frame(width: Self.previewSide, height: Self.previewSide)
        } else {
            Image(systemName: "photo")
                .font(.title)
                .accessibilityLabel(Text(L10n.labelPhotoAttachedAccessibility))
                .accessibilityIdentifier("label-photo-preview")
                .frame(width: Self.previewSide, height: Self.previewSide)
        }
    }

    private func captureButton(_ title: LocalizedStringKey, icon: String? = nil, identifier: String) -> some View {
        Button {
            isCapturing = true
        } label: {
            ThemePillLabel(kind: .dark, icon: icon, title: title)
        }
        .buttonStyle(.titlePill(.dark))
        .accessibilityIdentifier(identifier)
    }

    private var permissionDenied: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.labelPhotoPermissionDenied)
                .font(.footnote)
            Button {
                guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                openURL(url)
            } label: {
                ThemePillLabel(kind: .dark, title: L10n.scannerOpenSettings)
            }
            .buttonStyle(.titlePill(.dark))
            .accessibilityIdentifier("label-photo-settings")
        }
    }
}
