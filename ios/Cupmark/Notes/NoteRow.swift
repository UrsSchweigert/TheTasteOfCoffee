import Combine
import SwiftUI

/// The note row of a recipe, a brew or a place (M4-T20, ADR 0044): a section with one card that
/// shows the note as typed, or "Add a note". A tap opens the editor (`NoteEditor`).
///
/// Where the entitlement does not allow add or edit (an ended subscription, or never subscribed)
/// the row still shows and deletes an existing note, and add and edit are replaced by the upgrade
/// entry (M4-T22): a button that opens the paywall sheet (`UpgradeEntry`). In the logging flow (the
/// rating straight after a brew, `PaywallAccess.notInLoggingFlow`) it stays a plain line of text,
/// as docs/08 says the paywall never appears there.
///
/// Taps: one to open the editor (the text is typed, then Save), so a note is added in two taps
/// and the typing. Identifiers: `note-row`, `note-add`, `note-upgrade`.
struct NoteRowSection: View {
    let store: AccountStore
    let subject: PrivateNoteSubject
    /// Whether the upgrade entry opens the paywall; the caller says, so a screen of the logging flow cannot forget.
    let paywall: PaywallAccess

    /// The row's id in its form, for a scroll to it (`ScrollViewProxy.scrollTo`).
    static let anchor = "note-row-section"

    var body: some View {
        Section {
            NoteRowCard(store: store, subject: subject, paywall: paywall)
                .id(NoteRowSection.anchor)
        } header: {
            ThemeFormHeader(title: L10n.noteHeader)
        }
        .cardRow()
    }
}

/// The one row of the section. It owns the model, the reads and the editor sheet.
struct NoteRowCard: View {
    @State private var model: NoteRowModel
    @State private var isEditing = false
    @Environment(\.entitlementProvider) private var provider
    private let paywall: PaywallAccess

    init(store: AccountStore, subject: PrivateNoteSubject, paywall: PaywallAccess) {
        _model = State(initialValue: NoteRowModel(store: store, subject: subject))
        self.paywall = paywall
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if model.hasLoaded, model.failure != .loadFailed {
                content
            }
            if model.failure == .loadFailed {
                Text(L10n.noteLoadFailed)
                    .font(.footnote)
                    .foregroundStyle(Theme.errorText)
                    .accessibilityIdentifier("note-error")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 4)
        // A deleted note goes and what is below moves up (M2-T112).
        .animatesRemovals(of: model.text == nil ? [String]() : ["note"])
        .task {
            await model.reload(using: provider)
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            model.reloadStored()
        }
        // The entitlement was read again (a pull, a refresh after onboarding, a sign-out): the row follows it.
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
            Task {
                await model.reload(using: provider)
            }
        }
        .sheet(isPresented: $isEditing) {
            NoteEditor(model: model, paywall: paywall)
        }
    }

    @ViewBuilder
    private var content: some View {
        let actions = model.actions
        if let text = model.text {
            // The note is shown as typed (never through the catalogue), a few lines of it.
            Button {
                isEditing = true
            } label: {
                Text(verbatim: text)
                    .font(.body)
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(4)
                    .privacySensitive()
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L10n.noteRowLabel)
            .accessibilityValue(Text(verbatim: text))
            .accessibilityHint(Text(actions.canWrite ? L10n.noteRowEditHint : L10n.noteRowReadHint))
            .accessibilityIdentifier("note-row")
            if actions.showsUpgrade {
                upgradeEntry
            }
        } else if actions.canWrite {
            Button {
                isEditing = true
            } label: {
                Label {
                    Text(L10n.noteAdd)
                } icon: {
                    Image(systemName: "square.and.pencil")
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.accent)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L10n.noteRowLabel)
            .accessibilityValue(Text(L10n.noteValueNone))
            .accessibilityHint(Text(L10n.noteAddHint))
            .accessibilityIdentifier("note-add")
        } else {
            upgradeEntry
        }
    }

    /// The upgrade entry that replaces add and edit: opens the paywall, or is plain text in the logging flow.
    private var upgradeEntry: some View {
        UpgradeEntry(text: L10n.noteUpgrade, access: paywall, identifier: "note-upgrade")
    }
}
