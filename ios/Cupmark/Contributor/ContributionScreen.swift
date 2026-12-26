import SwiftUI

/// What the contributor's entry screens share.
struct ContributionContext {
    let client: APIClient
    let account: AccountID
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
}

/// Makes the model of one submission and keeps it while its screen lives.
struct ContributionEntryDestination: View {
    let context: ContributionContext
    let target: ContributionTarget
    @Environment(AuthModel.self) private var auth: AuthModel?
    @State private var model: ContributionModel?

    var body: some View {
        Group {
            if let model {
                ContributionScreen(model: model, context: context)
            } else {
                ProgressView()
                    .accessibilityLabel(Text(L10n.contributorLoading))
            }
        }
        .onAppear {
            if model == nil {
                model = makeModel()
            }
        }
    }

    private func makeModel() -> ContributionModel {
        let files = LabelPhotoFileStore(directory: FileManager.default.temporaryDirectory.appending(path: "ContributionPhotos", directoryHint: .isDirectory))
        let account = context.account
        let signedIn: @Sendable (AccountID) async -> Bool
        if let auth {
            signedIn = LabelPhotoAccount.live(account: account, session: auth.session).isSignedIn
        } else {
            signedIn = { _ in true }
        }
        let store = context.store
        return ContributionModel(
            target: target,
            api: context.client,
            account: account,
            uploader: LabelPhotoUploader(api: ContributionPhotoAPI(client: context.client), files: files, isCurrentAccount: signedIn),
            files: files,
            onConsentRefused: { store.noteConsentRefusal() }
        )
    }
}

/// A contributor's entry of one coffee (ADR 0060, ADR 0069 point 4): its name and maker (typed, or a maker picked from
/// the list), what it is like from the vocabulary, up to three photos of the package, then "Send". The typed fields are
/// the ones of `ContributorTextFields`; nothing else is typed (invariant 1).
struct ContributionScreen: View {
    @Bindable var model: ContributionModel
    let context: ContributionContext
    @State private var isCapturing = false
    @State private var isPickingMaker = false
    /// The last capture could not be turned into a photo.
    @State private var captureFailed = false
    @State private var cameraAvailability: LabelPhotoCameraAvailability = .unavailable
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        content
            .navigationTitle(Text(L10n.contributorEntryTitle))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                cameraAvailability = LiveLabelPhotoCameraEnvironment().availability()
            }
            .onDisappear {
                if model.state == .sent {
                    model.releaseFiles()
                }
            }
            .navigationDestination(isPresented: $isPickingMaker) {
                ContributionMakerScreen(client: context.client) { maker in
                    model.pickedMaker = maker
                }
            }
            .fullScreenCover(isPresented: $isCapturing) {
                LabelPhotoCamera(
                    instruction: String(localized: "contributor.photo.instruction"),
                    onCapture: { capture in
                        isCapturing = false
                        captureFailed = false
                        Task {
                            do {
                                model.add(try await PreparedLabelPhoto.prepare(capture, limits: .contribution))
                            } catch {
                                captureFailed = true
                            }
                        }
                    },
                    onCancel: { isCapturing = false }
                )
                .ignoresSafeArea()
            }
    }

    @ViewBuilder
    private var content: some View {
        if model.state == .sent {
            sent
        } else if model.state == .failed(.roleGone) {
            ThemeMessageCard(icon: Theme.Icon.warning, title: L10n.contributorRoleGoneTitle) {
                Text(L10n.contributorRoleGoneMessage)
                    .accessibilityIdentifier("contributor-role-gone")
            } actions: {
                doneButton
            }
        } else {
            form
        }
    }

    private var form: some View {
        Form {
            Section {
                switch model.target {
                case .barcode(let barcode):
                    LabeledContent {
                        // Digits only, checked by CanonicalBarcode; not translatable text.
                        Text(verbatim: barcode.digits)
                            .monospacedDigit()
                    } label: {
                        Text(L10n.beanEntryBarcode)
                    }
                case .bean(_, let title):
                    if let title {
                        // Catalogue text: verbatim, never a key.
                        Text(verbatim: title)
                            .font(.headline)
                    }
                }
            }
            .surfaceRow()
            Section {
                ContributorTextFields(name: $model.name, maker: $model.maker, showsMaker: model.pickedMaker == nil)
                makerRows
            }
            .disabled(!model.isEditable)
            .surfaceRow()
            Section {
                BeanPicksRows(picks: $model.picks, vocabulary: context.vocabulary, language: context.language)
            }
            .disabled(!model.isEditable)
            .surfaceRow()
            photoSection
            if case .failed(let failure) = model.state {
                Section {
                    Text(ContributionTexts.message(for: failure))
                        .foregroundStyle(Theme.errorText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("contributor-send-problem")
                }
                .surfaceRow()
            }
        }
        .marbleScreen()
        .safeAreaInset(edge: .bottom) {
            sendBar
        }
    }

    @ViewBuilder
    private var makerRows: some View {
        if let maker = model.pickedMaker {
            LabeledContent {
                // Curated text of the server: verbatim.
                Text(verbatim: maker.name)
            } label: {
                Text(L10n.contributorFieldMaker)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("contributor-picked-maker")
            rowButton(L10n.contributorMakerType, identifier: "contributor-maker-type") {
                model.pickedMaker = nil
            }
        } else {
            rowButton(L10n.contributorMakerPick, identifier: "contributor-maker-pick") {
                isPickingMaker = true
            }
        }
    }

    private func rowButton(_ title: LocalizedStringKey, identifier: String, action: @escaping () -> Void) -> some View {
        Button {
            action()
        } label: {
            Text(title)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
        }
        .buttonStyle(.borderless)
        .tint(Theme.accent)
        .accessibilityIdentifier(identifier)
    }

    private var photoSection: some View {
        Section {
            ForEach(Array(model.photos.enumerated()), id: \.element.id) { index, photo in
                HStack(spacing: 12) {
                    preview(photo, number: index + 1)
                    Spacer(minLength: 0)
                    Button(role: .destructive) {
                        model.removePhoto(photo.id)
                    } label: {
                        Text(L10n.labelPhotoRemove)
                            .minimumTapTarget()
                    }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("contributor-photo-remove-\(index + 1)")
                }
            }
            if model.canAddPhoto {
                switch cameraAvailability {
                case .available:
                    rowButton(L10n.contributorPhotoAdd, identifier: "contributor-photo-add") {
                        isCapturing = true
                    }
                case .permissionDenied:
                    Text(L10n.labelPhotoPermissionDenied)
                        .font(.footnote)
                case .unavailable:
                    EmptyView()
                }
            }
            if captureFailed {
                Text(L10n.labelPhotoFailedMessage)
                    .font(.footnote)
                    .foregroundStyle(Theme.errorText)
            }
            Text(L10n.contributorPhotoFooter)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
        }
        .disabled(!model.isEditable)
        .surfaceRow()
    }

    @ViewBuilder
    private func preview(_ photo: ContributionModel.Photo, number: Int) -> some View {
        let label = Text(L10n.contributorPhotoNumber(number.formatted(.number)))
        if let image = photo.prepared.preview {
            Image(image, scale: 1, label: label)
                .resizable()
                .scaledToFit()
                .frame(width: 72, height: 72)
                .clipShape(RoundedRectangle(cornerRadius: 8))
        } else {
            Image(systemName: "photo")
                .accessibilityLabel(label)
                .frame(width: 72, height: 72)
        }
    }

    private var sendBar: some View {
        VStack(spacing: 6) {
            if !model.hasContent {
                Text(L10n.contributorSendNeeds)
                    .font(.footnote)
                    .secondaryText()
                    .multilineTextAlignment(.center)
            }
            Button {
                Task {
                    await model.send()
                }
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.contributorSend, showsProgress: model.state == .sending)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(!model.canSend)
            .accessibilityIdentifier("contributor-send")
        }
        .padding()
        .background(.regularMaterial)
    }

    /// The submission is stored; what is left are its photos.
    private var sent: some View {
        ThemeMessageCard(icon: Theme.Icon.clock, title: L10n.contributorSentTitle) {
            VStack(spacing: 8) {
                Text(L10n.contributorSentMessage)
                    .accessibilityIdentifier("contributor-sent")
                ForEach(ContributionTexts.photoMessages(model.photos.map(\.status)), id: \.self) { key in
                    Text(LocalizedStringKey(key))
                        .accessibilityIdentifier("contributor-photo-status")
                }
            }
        } actions: {
            if model.hasPhotosToRetry {
                Button {
                    Task {
                        await model.uploadPhotos()
                    }
                } label: {
                    ThemePillLabel(kind: .amber, title: L10n.lookupRetry)
                }
                .buttonStyle(.titlePill(.amber))
                .accessibilityIdentifier("contributor-photo-retry")
            }
            doneButton
        }
    }

    private var doneButton: some View {
        Button {
            dismiss()
        } label: {
            ThemePillLabel(kind: .dark, title: L10n.contributorDone)
        }
        .buttonStyle(.titlePill(.dark))
        .accessibilityIdentifier("contributor-done")
    }
}

/// The sentences of the entry screen.
enum ContributionTexts {
    static func message(for failure: ContributionModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .rejected: L10n.contributorSendRejected
        case .roleGone: L10n.contributorRoleGoneMessage
        case .notFound: L10n.contributorSendNotFound
        case .conflict: L10n.contributorSendConflict
        case .tryTomorrow: L10n.contributorSendTomorrow
        case .offline: L10n.contributorSendOffline
        case .signInRequired: L10n.signInAgainMessage
        case .failed: L10n.contributorProblemFailed
        }
    }

    /// The String Catalog keys of what the photos have to say, each once, in a fixed order.
    static func photoMessages(_ statuses: [ContributionModel.PhotoStatus]) -> [String] {
        let all: [(ContributionModel.PhotoStatus, String)] = [
            (.uploading, "contributor.photo.status.uploading"),
            (.needsSharingAnswers, "contributor.photo.status.sharing"),
            (.failed, "contributor.photo.status.failed"),
            (.signInRequired, "contributor.photo.status.sign_in"),
            (.dailyLimit, "contributor.photo.status.tomorrow"),
            (.refused, "contributor.photo.status.refused"),
        ]
        return all.filter { statuses.contains($0.0) }.map(\.1)
    }
}
