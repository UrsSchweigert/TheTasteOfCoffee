import Combine
import PhotosUI
import SwiftUI
import UIKit

/// The "Photos" section of a saved brew (M2-T42b, ADR 0033), in the rating screen of the brew:
/// small thumbnails, a delete button on each, and two ways to add one, both optional:
///
/// - the camera (`LabelPhotoCamera`, hidden without a camera; with access denied a Settings
///   link instead);
/// - the system photo picker (`PhotosPicker`, which runs out of process and needs no photo
///   library permission and no Info.plist key).
///
/// No captions, no text field. At 6 photos both add controls are dimmed but still take a tap, which
/// shows why (M2-T172: the always-visible line is gone; VoiceOver has the sentence as the hint). Deleting asks first. Everything is a form row, so the section scrolls at every text size.
///
/// Taps to add a photo from the camera: "Take a Photo", the shutter, "Use Photo" (3). From the
/// library: "Choose from Library", the photo (2).
struct BrewPhotosSection: View {
    /// Owned by the screen, which also applies `brewPhotoPresentations(_:)` to its form: the
    /// camera and the confirmation are presented from one place, not from every row.
    @Bindable var model: BrewPhotosModel
    @State private var pickedItem: PhotosPickerItem?
    /// The dimmed control that was tapped (M2-T172): the sentence's popover opens from that button, not from a row that may be scrolled away.
    @State private var tappedControl: AddControl?
    @Environment(\.openURL) private var openURL
#if DEBUG
    @Environment(\.uiTestBrewPhotoPicker) private var uiTestPicker
#endif

    private enum AddControl {
        case take
        case pick
    }

    init(model: BrewPhotosModel) {
        self.model = model
    }

    var body: some View {
        if model.isOffered {
            Section {
                content
            } header: {
                ThemeFormHeader(title: L10n.brewPhotosHeader)
            } footer: {
                Text(L10n.brewPhotosFooter)
                    .sectionNotePlate()
            }
            .surfaceRow()
            // A deleted photo goes and the rows below move up (M2-T112).
            .animatesRemovals(of: model.items.map(\.id))
        }
    }

    @ViewBuilder
    private var content: some View {
        summary
        if model.items.isEmpty {
            Text(L10n.brewPhotosEmpty)
                .secondaryText()
                .accessibilityIdentifier("brew-photos-empty")
        }
        ForEach(model.items) { item in
            BrewPhotoRow(item: item, position: model.position(of: item), count: model.count) {
                model.requestDelete(item)
            }
        }
        addControls
        if model.isAdding {
            HStack(spacing: 12) {
                ProgressView()
                    .accessibilityHidden(true)
                Text(L10n.brewPhotosAdding)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("brew-photos-adding")
        }
        if let failure = model.failure {
            Label {
                Text(BrewPhotosSection.message(for: failure))
                    .font(.footnote)
            } icon: {
                ThemeGlyph(Theme.Icon.warning, relativeTo: .footnote)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(Theme.errorText)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("brew-photos-error")
        }
    }

    /// "2 of 6 photos", read as "Brew photos, 2 of 6".
    private var summary: some View {
        Text(verbatim: L10n.brewPhotosCount(model.count.formatted(), of: model.limit.formatted()))
            .accentText()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: L10n.brewPhotosSummary(model.count.formatted(), of: model.limit.formatted())))
            .accessibilityIdentifier("brew-photos-summary")
    }

    @ViewBuilder
    private var addControls: some View {
        if model.cameraAvailability == .available {
            Button {
                tappedControl = .take
                if model.requestAdd() {
                    model.isCapturing = true
                }
            } label: {
                Label {
                    Text(L10n.brewPhotosTake)
                } icon: {
                    Image(systemName: "camera")
                        .accessibilityHidden(true)
                }
            }
            // No fixed colour on this label (M2-T81); at the limit it is dimmed by hand, so a tap can say why (M2-T172).
            .disabled(!model.canAdd && !model.isFull)
            .dimmedAtLimit(model.isFull)
            .offReason(isShowing: limitBinding(.take), text: limitText, identifier: "brew-photos-limit")
            .accessibilityValue(addValue)
            .accessibilityIdentifier("brew-photo-take")
        } else if model.cameraAvailability == .permissionDenied {
            VStack(alignment: .leading, spacing: 8) {
                Text(L10n.brewPhotosPermissionDenied)
                    .font(.footnote)
                Button {
                    guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                    openURL(url)
                } label: {
                    Label {
                        Text(L10n.scannerOpenSettings)
                    } icon: {
                        Image(systemName: "gear")
                            .foregroundStyle(Theme.accent)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.textPrimary)
                }
                .accessibilityIdentifier("brew-photo-settings")
            }
        }
        picker
    }

    /// The system picker. A Debug UI-test launch swaps it for a button that adds the fixture
    /// photo, since the out-of-process picker cannot be driven by the harness.
    @ViewBuilder
    private var picker: some View {
#if DEBUG
        if let uiTestPicker {
            Button {
                tappedControl = .pick
                guard model.requestAdd() else { return }
                Task {
                    await model.addPicked { uiTestPicker.data() }
                }
            } label: {
                pickLabel
            }
            .disabled(!model.canAdd && !model.isFull)
            .dimmedAtLimit(model.isFull)
            .offReason(isShowing: limitBinding(.pick), text: limitText, identifier: "brew-photos-limit")
            .accessibilityValue(addValue)
            .accessibilityIdentifier("brew-photo-pick")
        } else {
            systemPicker
        }
#else
        systemPicker
#endif
    }

    /// The system picker; at the limit a plain button in its place (the picker would open and let the user choose a
    /// photo that cannot be added), which says why on a tap (M2-T172).
    @ViewBuilder
    private var systemPicker: some View {
        if model.isFull {
            Button {
                tappedControl = .pick
                _ = model.requestAdd()
            } label: {
                pickLabel
            }
            .dimmedAtLimit(true)
            .offReason(isShowing: limitBinding(.pick), text: limitText, identifier: "brew-photos-limit")
            .accessibilityValue(addValue)
            .accessibilityIdentifier("brew-photo-pick")
        } else {
            // The label is built here, not read from `pickLabel`: the picker's label closure is `@Sendable` in newer SDKs.
            PhotosPicker(selection: $pickedItem, matching: .images) {
                Label {
                    Text(L10n.brewPhotosPick)
                } icon: {
                    Image(systemName: "photo.on.rectangle")
                        .accessibilityHidden(true)
                }
            }
            .disabled(!model.canAdd)
            .accessibilityValue(addValue)
            .accessibilityIdentifier("brew-photo-pick")
            .onChange(of: pickedItem) { _, item in
                guard let item else { return }
                pickedItem = nil
                Task {
                    await model.addPicked { try await item.loadTransferable(type: Data.self) }
                }
            }
        }
    }

    private var pickLabel: some View {
        Label {
            Text(L10n.brewPhotosPick)
        } icon: {
            Image(systemName: "photo.on.rectangle")
                .accessibilityHidden(true)
        }
    }

    /// Whether the sentence's popover is up on `control`: the model says the sentence is wanted, the screen says from which button.
    private func limitBinding(_ control: AddControl) -> Binding<Bool> {
        Binding(
            get: { model.isExplainingLimit && tappedControl == control },
            set: { isShowing in
                if !isShowing {
                    model.isExplainingLimit = false
                }
            }
        )
    }

    /// "Not available" with the sentence while the controls are dimmed (M2-T147's pattern), nothing otherwise.
    private var addValue: Text {
        model.isFull ? L10n.buttonOffValue(limitText) : Text(verbatim: String())
    }

    /// The sentence already localised (it carries the limit), shown as it is.
    private var limitText: LocalizedStringKey {
        LocalizedStringKey(L10n.brewPhotosLimitReached(model.limit.formatted()))
    }

    static func message(for failure: BrewPhotosModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .unreadable: L10n.brewPhotosFailedUnreadable
        case .tooLarge: L10n.brewPhotosFailedTooLarge
        case .limitReached: L10n.brewPhotosFailedLimit
        case .brewNotFound: L10n.brewPhotosFailedBrewNotFound
        case .saveFailed: L10n.brewPhotosFailedSave
        }
    }
}

extension View {
    /// The presentations of the photos section, applied once to the screen's form: the camera,
    /// the delete confirmation, and the refresh when the screen appears and after every save of
    /// the store (a pull may have removed the brew).
    func brewPhotoPresentations(_ model: BrewPhotosModel) -> some View {
        modifier(BrewPhotoPresentations(model: model))
    }
}

private struct BrewPhotoPresentations: ViewModifier {
    @Bindable var model: BrewPhotosModel
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .onAppear {
                model.refresh()
            }
            .onChange(of: scenePhase) { _, phase in
                // Access may have been changed in Settings meanwhile.
                if phase == .active {
                    model.refresh()
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
                model.refresh()
            }
            .fullScreenCover(isPresented: $model.isCapturing) {
                LabelPhotoCamera(
                    onCapture: { capture in
                        model.isCapturing = false
                        Task {
                            await model.add(capture)
                        }
                    },
                    onCancel: {
                        model.isCapturing = false
                    }
                )
                .ignoresSafeArea()
            }
            .alert(L10n.brewPhotosDeleteTitle, isPresented: $model.isConfirmingDelete) {
                Button(L10n.commonCancel, role: .cancel) {}
                Button(role: .destructive) {
                    model.confirmDelete()
                } label: {
                    Text(L10n.brewPhotosDeleteConfirm)
                }
                .accessibilityIdentifier("brew-photo-delete-confirm")
            } message: {
                Text(L10n.brewPhotosDeleteMessage)
            }
    }
}

/// One photo: its thumbnail and date, read as "Photo 2 of 3" with the date as the value, and a
/// delete button of at least 44 points. At accessibility text sizes the button moves under the
/// date.
private struct BrewPhotoRow: View {
    let item: BrewPhotosModel.Item
    let position: Int
    let count: Int
    let onDelete: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 64

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            HStack(spacing: 12) {
                BrewPhotoThumbnailView(url: item.fileURL, side: side)
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.createdAt, format: DisplayDate.dayAndTime)
                        .font(.subheadline)
                    if item.fileURL == nil {
                        Text(L10n.brewPhotosFileMissing)
                            .font(.footnote)
                            .secondaryText()
                    }
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: L10n.brewPhotosItem(position.formatted(), of: count.formatted())))
            .accessibilityValue(Text(item.createdAt, format: DisplayDate.dayAndTime))
            .accessibilityIdentifier("brew-photo-thumbnail")
            if !dynamicTypeSize.isAccessibilitySize {
                Spacer(minLength: 0)
            }
            Button(role: .destructive) {
                onDelete()
            } label: {
                Label {
                    Text(L10n.brewPhotosDeleteShort)
                } icon: {
                    ThemeGlyph(Theme.Icon.trash)
                        .accessibilityHidden(true)
                }
                .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(Text(verbatim: L10n.brewPhotosDelete(position.formatted(), of: count.formatted())))
            .accessibilityIdentifier("brew-photo-delete")
        }
        .padding(.vertical, 2)
    }
}

/// A thumbnail made off the main actor (`BrewPhotoThumbnails`), a plain placeholder while it
/// loads or when the file is missing. Decorative: the row names the photo.
private struct BrewPhotoThumbnailView: View {
    let url: URL?
    let side: CGFloat
    @State private var loaded: BrewPhotoThumbnails.Loaded?
    @Environment(\.displayScale) private var displayScale
    @Environment(\.scenePhase) private var scenePhase

    /// What a load is for: the file, the pixel size, and whether the app is active, so a thumbnail
    /// that failed is tried again when the app comes back.
    private struct LoadKey: Hashable {
        let url: URL?
        let pixels: Int
        let isActive: Bool
    }

    var body: some View {
        ZStack {
            if let loaded, loaded.url == url {
                Image(decorative: loaded.thumbnail.image, scale: 1)
                    .resizable()
                    .scaledToFill()
                    // The overflow of a scaled-to-fill image takes touches unless it is told not to.
                    .allowsHitTesting(false)
            } else {
                // Not the row's own colour, so a missing file still shows a frame.
                Theme.formBackground
                Image(systemName: "photo")
                    .secondaryText()
                    .accessibilityHidden(true)
            }
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .accessibilityHidden(true)
        .task(id: LoadKey(url: url, pixels: pixels, isActive: scenePhase == .active)) {
            // One more try for a file that was not readable the first time; a failed load keeps
            // the image already shown, and one that is shown is not read again.
            loaded = await BrewPhotoThumbnails.updated(loaded, for: url, maxPixelSize: pixels)
        }
    }

    private var pixels: Int {
        max(1, Int((side * displayScale).rounded(.up)))
    }
}

private extension View {
    /// The dimmed look of a control that is off but still takes a tap (M2-T172); SwiftUI has no "dimmed" trait, so VoiceOver gets the
    /// value "Not available" with the reason (`addValue`, the pattern of M2-T147).
    func dimmedAtLimit(_ isDimmed: Bool) -> some View {
        opacity(isDimmed ? 0.45 : 1)
    }
}
