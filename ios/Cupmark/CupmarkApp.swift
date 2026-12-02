import SwiftUI

@main
struct CupmarkApp: App {
    private let vocabulary = VocabularyLoadState.load(from: .main)
    private let stage: StageConfigLoadState
    /// Sign-in and the app's `TokenProvider` (M2-T11). Nil when the stage is not configured.
    private let auth: AuthModel?
    /// The API with the signed-in account's token (M2-T14). Nil when the stage is not configured.
    private let apiClient: APIClient?
    /// The signed-in account's store and outbox (M2-T16). Nil when the stage is not configured.
    private let sync: SyncHost?
    /// Account deletion, which goes on after a restart (M2-T31). Nil when the stage is not
    /// configured.
    private let deletion: AccountDeletionModel?
    /// The StoreKit purchase layer (M4-T21). Its `Transaction.updates` listener starts here, at
    /// launch; `subscriptionBinding` binds it to the signed-in account. Nil when the stage is not
    /// configured and when the app hosts the unit tests (they make their own stores, and the
    /// simulator's defaults stay untouched).
    private let subscriptions: StoreKitSubscriptionStore?
    #if DEBUG
    /// Set when the UI tests launched the app with `-CupmarkUITestScreen` (M2-T33,
    /// `UITestLaunch`): the window then shows `UITestRootView` instead, and nothing below runs,
    /// so no Keychain, file or network is touched. Debug builds only; Release has no such path.
    private let uiTestLaunch: UITestLaunch?
    #endif

    init() {
        // The control appearance is not set here (M2-T81): a precaution, not a proven cause of the blue: `init` runs
        // before UIKit has started, so the appearance proxy might be lost. The root view sets it in its first `onAppear`.
        #if DEBUG
        if let launch = UITestLaunch(arguments: ProcessInfo.processInfo.arguments) {
            uiTestLaunch = launch
            stage = StageConfigLoadState.load(from: .main)
            auth = nil
            apiClient = nil
            sync = nil
            deletion = nil
            subscriptions = nil
            return
        }
        uiTestLaunch = nil
        #endif
        // An export file an earlier run left behind (M2-T30).
        ExportFileStore().removeAll()
        let stage = StageConfigLoadState.load(from: .main)
        self.stage = stage
        if case .configured(let config) = stage {
            // The record of a running account deletion (M2-T31): while it exists nothing but
            // `DELETE /account` is sent, for any account.
            let deletions = KeychainAccountDeletionStore(stage: config.stage)
            let model = AuthModel.live(config: config, deletions: deletions)
            let client = APIClient(baseURL: config.apiBaseURL, tokenProvider: model.session)
            let host = SyncHost.live(client: client, session: model.session, deletions: deletions)
            auth = model
            apiClient = client
            sync = host
            deletion = AccountDeletionModel(
                records: deletions,
                requests: .live(client: client, session: model.session),
                auth: model,
                sync: host
            )
            if CupmarkApp.isUnitTestHost {
                subscriptions = nil
            } else {
                let store = StoreKitSubscriptionStore()
                store.startListening()
                subscriptions = store
            }
        } else {
            auth = nil
            apiClient = nil
            sync = nil
            deletion = nil
            subscriptions = nil
        }
    }

    var body: some Scene {
        WindowGroup {
            #if DEBUG
            if let uiTestLaunch {
                UITestRootView(launch: uiTestLaunch, vocabulary: vocabulary)
            } else {
                root
            }
            #else
            root
            #endif
        }
    }

    /// The app's window content.
    @MainActor
    private var root: some View {
        RootView(state: vocabulary, stage: stage)
            .preferredColorScheme(.dark)
            // The accent is set explicitly at the root (M2-T81), so a control that takes the inherited tint does
            // not depend on the asset catalogue's global accent reaching SwiftUI.
            .tint(Theme.accent)
            .onAppear {
                Theme.applyControlAppearanceOnce()
            }
            .environment(auth)
            .environment(\.apiClient, apiClient)
            .environment(sync)
            .environment(deletion)
            .environment(\.subscriptionStore, subscriptions)
            .syncHost(sync, auth: auth)
            .accountDeletion(deletion, auth: auth)
            .subscriptionBinding(subscriptions, client: apiClient, sync: sync)
    }

    /// True when the app runs as the host of the unit tests (XCTest sets this variable in the host
    /// process only).
    private static var isUnitTestHost: Bool {
        ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
    }
}

/// Marks the app bundle, so tests can find its resources with `Bundle(for:)`.
final class AppBundleToken {}
