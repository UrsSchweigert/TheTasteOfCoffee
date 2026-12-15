import SwiftUI

/// Keys of the String Catalog, `Localizable.xcstrings`. Every user-visible
/// string that is not a vocabulary label goes through here; vocabulary labels
/// come from contracts/i18n through `VocabularyStore`.
/// `scripts/check-ios-strings.mjs` checks that each key below exists in the
/// catalog with English and German, and that the catalog has no unused key.
enum L10n {
    static var appTitle: LocalizedStringKey { "app.title" }
    // The word after the app's name on Home (M7-T129): Trial or Premium; nothing on the free tier.
    static var appStatusTrial: LocalizedStringKey { "app.status.trial" }
    static var appStatusPremium: LocalizedStringKey { "app.status.premium" }
    // The offer preview of test builds (M2-T175; removed by M2-T176).
    static var previewPaid: LocalizedStringKey { "preview.paid" }
    static var previewFree: LocalizedStringKey { "preview.free" }
    static var previewSwitch: LocalizedStringKey { "preview.switch" }
    /// VoiceOver's value of a control on a scale without a unit ("3.5 of 5", M2-T33); both
    /// numbers in the device locale. `bundle` is the app bundle; tests pass a language's `.lproj`.
    static func valueOfScale(_ value: String, of maximum: String, bundle: Bundle = .main) -> String { String(localized: "accessibility.value_of_scale \(value) \(maximum)", bundle: bundle) }
    static var rootMethodsHeader: LocalizedStringKey { "root.methods.header" }
    static var rootVocabularyErrorTitle: LocalizedStringKey { "root.vocabulary_error.title" }
    static var rootVocabularyErrorMessage: LocalizedStringKey { "root.vocabulary_error.message" }
    static var rootScanBag: LocalizedStringKey { "root.scan_bag" }
    /// The one invitation of the first-run home screen (M14-T13).
    static var homeFirstBag: LocalizedStringKey { "home.first_bag" }
    static var scannerTitle: LocalizedStringKey { "scanner.title" }
    static var scannerChecking: LocalizedStringKey { "scanner.checking" }
    static var scannerHint: LocalizedStringKey { "scanner.hint" }
    static var scannerCameraAccessibility: LocalizedStringKey { "scanner.camera.accessibility" }
    static var scannerPickListEntry: LocalizedStringKey { "scanner.pick_list_entry" }
    static var scannerOpenSettings: LocalizedStringKey { "scanner.open_settings" }
    static var scannerScannedTitle: LocalizedStringKey { "scanner.scanned.title" }
    static var scannerUnsupportedTitle: LocalizedStringKey { "scanner.unsupported.title" }
    static var scannerUnsupportedMessage: LocalizedStringKey { "scanner.unsupported.message" }
    static var scannerPermissionDeniedTitle: LocalizedStringKey { "scanner.permission_denied.title" }
    static var scannerPermissionDeniedMessage: LocalizedStringKey { "scanner.permission_denied.message" }
    static var scannerNotAvailableTitle: LocalizedStringKey { "scanner.not_available.title" }
    static var scannerNotAvailableMessage: LocalizedStringKey { "scanner.not_available.message" }
    static var notConfiguredTitle: LocalizedStringKey { "not_configured.title" }
    static var notConfiguredMessage: LocalizedStringKey { "not_configured.message" }
    static var signInTitle: LocalizedStringKey { "sign_in.title" }
    static var signInMessage: LocalizedStringKey { "sign_in.message" }
    static var signInWithApple: LocalizedStringKey { "sign_in.apple_button" }
    static var signInInProgress: LocalizedStringKey { "sign_in.in_progress" }
    static var signInFailed: LocalizedStringKey { "sign_in.failed" }
    static var signInOffline: LocalizedStringKey { "sign_in.offline" }
    static var signInSessionExpired: LocalizedStringKey { "sign_in.session_expired" }
    static var signInRequiredByServer: LocalizedStringKey { "sign_in.required_by_server" }
    static var signInAccountDeleted: LocalizedStringKey { "sign_in.account_deleted" }
    static var signInOtherAccountDeleted: LocalizedStringKey { "sign_in.other_account_deleted" }
    static var authRestoring: LocalizedStringKey { "auth.restoring" }
    static var accountSignOut: LocalizedStringKey { "account.sign_out" }
    static var accountSignOutConfirmTitle: LocalizedStringKey { "account.sign_out.confirm_title" }
    static var lookupTitle: LocalizedStringKey { "lookup.title" }
    static var lookupLookingUp: LocalizedStringKey { "lookup.looking_up" }
    static var lookupSaving: LocalizedStringKey { "lookup.saving" }
    static var lookupConfirm: LocalizedStringKey { "lookup.confirm" }
    static var lookupReject: LocalizedStringKey { "lookup.reject" }
    /// The VoiceOver label of an info icon: "More about <section>" (M2-T115). The section's title is a
    /// catalogue key, so the label is built as a `Text` and German and English each use their own order.
    static func infoLabel(subject: LocalizedStringKey) -> Text { Text("info.label \(Text(subject))") }
    static var infoHint: LocalizedStringKey { "info.hint" }
    static var infoClose: LocalizedStringKey { "info.close" }
    static var lookupNotCoffeeTitle: LocalizedStringKey { "lookup.not_coffee.title" }
    static var lookupNotCoffeeMessage: LocalizedStringKey { "lookup.not_coffee.message" }
    static var lookupCancel: LocalizedStringKey { "lookup.cancel" }
    static var lookupConfirmTitle: LocalizedStringKey { "lookup.confirm.title" }
    static var lookupConfirmMessage: LocalizedStringKey { "lookup.confirm.message" }
    static var lookupPicksHeader: LocalizedStringKey { "lookup.picks.header" }
    static var lookupPickNotSet: LocalizedStringKey { "lookup.pick.not_set" }
    /// Header of the entries a long pick list offers first (the grinders of recent brews).
    static var pickListRecent: LocalizedStringKey { "pick_list.recent" }
    static var lookupRetry: LocalizedStringKey { "lookup.retry" }
    static var lookupRejectedTitle: LocalizedStringKey { "lookup.rejected.title" }
    static var lookupRejectedMessage: LocalizedStringKey { "lookup.rejected.message" }
    static var lookupNoProductTitle: LocalizedStringKey { "lookup.no_product.title" }
    static var lookupNoProductMessage: LocalizedStringKey { "lookup.no_product.message" }
    static var lookupLimitTitle: LocalizedStringKey { "lookup.limit.title" }
    static var lookupLimitMessage: LocalizedStringKey { "lookup.limit.message" }
    static var lookupUnavailableTitle: LocalizedStringKey { "lookup.unavailable.title" }
    static var lookupUnavailableMessage: LocalizedStringKey { "lookup.unavailable.message" }
    static var lookupFailedTitle: LocalizedStringKey { "lookup.failed.title" }
    static var lookupFailedMessage: LocalizedStringKey { "lookup.failed.message" }
    static var openFoodFactsHeader: LocalizedStringKey { "open_food_facts.header" }
    static var openFoodFactsName: LocalizedStringKey { "open_food_facts.name" }
    static var openFoodFactsBrand: LocalizedStringKey { "open_food_facts.brand" }
    static var openFoodFactsImageAccessibility: LocalizedStringKey { "open_food_facts.image.accessibility" }
    static var openFoodFactsImageLoading: LocalizedStringKey { "open_food_facts.image.loading" }
    static var beanVerified: LocalizedStringKey { "bean.verified" }
    static var beanUnverified: LocalizedStringKey { "bean.unverified" }
    static var beanVerifiedMessage: LocalizedStringKey { "bean.verified.message" }
    static var beanUnverifiedMessage: LocalizedStringKey { "bean.unverified.message" }
    static var beanAttributesHeader: LocalizedStringKey { "bean.attributes.header" }
    static var beanAttributesEmpty: LocalizedStringKey { "bean.attributes.empty" }
    static var beanAttributeOrigin: LocalizedStringKey { "bean.attribute.origin" }
    static var beanAttributeSpecies: LocalizedStringKey { "bean.attribute.species" }
    static var beanAttributeVariety: LocalizedStringKey { "bean.attribute.variety" }
    static var beanAttributeProcess: LocalizedStringKey { "bean.attribute.process" }
    static var beanAttributeRoastLevel: LocalizedStringKey { "bean.attribute.roast_level" }
    static var beanSourceOperator: LocalizedStringKey { "bean.source.operator" }
    static var beanSourcePicked: LocalizedStringKey { "bean.source.picked" }
    static var beanSourceOwn: LocalizedStringKey { "bean.source.own" }
    static var beanEntryTitle: LocalizedStringKey { "bean_entry.title" }
    static var beanEntryBarcode: LocalizedStringKey { "bean_entry.barcode" }
    static var beanEntrySave: LocalizedStringKey { "bean_entry.save" }
    /// The describe screen's button in the add flow: the bean is saved and the one confirm screen follows (M2-T101).
    static var beanEntryNext: LocalizedStringKey { "bean_entry.next" }
    static var beanEntryClear: LocalizedStringKey { "bean_entry.clear" }
    static var beanEntryRoastLevelClear: LocalizedStringKey { "bean_entry.roast_level.clear" }
    static var beanEntryRejectedTitle: LocalizedStringKey { "bean_entry.rejected.title" }
    static var beanEntryRejectedMessage: LocalizedStringKey { "bean_entry.rejected.message" }
    static var beanEntryFailedTitle: LocalizedStringKey { "bean_entry.failed.title" }
    static var beanEntryFailedMessage: LocalizedStringKey { "bean_entry.failed.message" }
    // The own photo of a stored bag (M2-T166); retake, remove, preparing and failure are the label photo's.
    static var bagPhotoMenu: LocalizedStringKey { "bag_photo.menu" }
    static var bagPhotoAdd: LocalizedStringKey { "bag_photo.add" }
    static var bagPhotoStaysHint: LocalizedStringKey { "bag_photo.stays_hint" }
    static var bagPhotoPermissionDenied: LocalizedStringKey { "bag_photo.permission_denied" }
    static var bagPhotoRemoveTitle: LocalizedStringKey { "bag_photo.remove.title" }
    // The bean rating control (M2-T139): an unset row.
    static func beanRatingNotRated(bundle: Bundle = .main) -> String { String(localized: "bean_rating.not_rated", bundle: bundle) }
    // How to photograph a package, and the note after a photo no shelf label can be made from (M2-T166).
    // Strings, not keys: the camera and the VoiceOver announcement are UIKit.
    static var packagePhotoInstruction: String { String(localized: "package_photo.instruction") }
    static var packagePhotoNoLabel: String { String(localized: "package_photo.no_label") }
    // The note names the rule the photo missed, where it is known (M2-T167).
    static var packagePhotoNoLabelFront: String { String(localized: "package_photo.no_label.front") }
    static var packagePhotoNoLabelAllInView: String { String(localized: "package_photo.no_label.all_in_view") }
    static var packagePhotoNoLabelSpaceAround: String { String(localized: "package_photo.no_label.space_around") }
    static var packagePhotoNoLabelReadable: String { String(localized: "package_photo.no_label.readable") }
    static var labelPhotoAttachedAccessibility: LocalizedStringKey { "label_photo.attached.accessibility" }
    static var labelPhotoFailedMessage: LocalizedStringKey { "label_photo.failed.message" }
    static var labelPhotoFailedTitle: LocalizedStringKey { "label_photo.failed.title" }
    static var labelPhotoFooter: LocalizedStringKey { "label_photo.footer" }
    static var labelPhotoInfoSubject: LocalizedStringKey { "label_photo.info_subject" }
    static var labelPhotoPermissionDenied: LocalizedStringKey { "label_photo.permission_denied" }
    static var labelPhotoPreparing: LocalizedStringKey { "label_photo.preparing" }
    static var labelPhotoRemove: LocalizedStringKey { "label_photo.remove" }
    static var labelPhotoRetake: LocalizedStringKey { "label_photo.retake" }
    static var labelPhotoTake: LocalizedStringKey { "label_photo.take" }
    static var labelPhotoUploadsHeader: LocalizedStringKey { "label_photo.uploads.header" }
    static var labelPhotoUploadsFooter: LocalizedStringKey { "label_photo.uploads.footer" }
    static var labelPhotoAddAnother: LocalizedStringKey { "label_photo.add_another" }
    static var labelPhotoUploading: LocalizedStringKey { "label_photo.uploading" }
    static var labelPhotoUploaded: LocalizedStringKey { "label_photo.uploaded.title" }
    static var labelPhotoUploadedMessage: LocalizedStringKey { "label_photo.uploaded.message" }
    static var labelPhotoRejectedTitle: LocalizedStringKey { "label_photo.rejected.title" }
    static var labelPhotoRejectedMessage: LocalizedStringKey { "label_photo.rejected.message" }
    static var labelPhotoUploadFailedTitle: LocalizedStringKey { "label_photo.upload_failed.title" }
    static var labelPhotoUploadFailedMessage: LocalizedStringKey { "label_photo.upload_failed.message" }
    static var labelPhotoSignInMessage: LocalizedStringKey { "label_photo.sign_in.message" }
    static var labelPhotoNotUploaded: LocalizedStringKey { "label_photo.not_uploaded" }
    static var labelPhotoNoMorePhotos: LocalizedStringKey { "label_photo.no_more_photos" }
    static var labelPhotoDailyLimit: LocalizedStringKey { "label_photo.daily_limit" }
    // Shelf, shelf entries and sync issues (M2-T18).
    static var shelfEmpty: LocalizedStringKey { "shelf.empty" }
    // A bag can be finished (M2-T68, ADR 0038).
    static var shelfFinishedHeader: LocalizedStringKey { "shelf.finished.header" }
    // The collapsible groups of the title screen (M2-T82).
    static var shelfSectionExpanded: LocalizedStringKey { "shelf.section.expanded" }
    static var shelfSectionCollapsed: LocalizedStringKey { "shelf.section.collapsed" }
    static var shelfSectionHint: LocalizedStringKey { "shelf.section.hint" }
    static var shelfEntryFinishedHeader: LocalizedStringKey { "shelf.entry.finished.header" }
    static var shelfEntryFinished: String { String(localized: "shelf.entry.finished") }
    static var shelfEntryFinishedFooter: LocalizedStringKey { "shelf.entry.finished.footer" }
    static var shelfEntryPrimaryText: String { String(localized: "shelf.entry.primary") }
    static var shelfEntryMakePrimaryHint: LocalizedStringKey { "shelf.entry.make_primary.hint" }
    static var shelfFinishedMark: LocalizedStringKey { "shelf.finished.mark" }
    static var shelfFinishedPutBack: LocalizedStringKey { "shelf.finished.put_back" }
    // Change the bag of a brew before it starts (M2-T70).
    static var brewBagChange: LocalizedStringKey { "brew.bag.change" }
    static var brewBagChangeHint: LocalizedStringKey { "brew.bag.change.hint" }
    static var brewBagChooseTitle: LocalizedStringKey { "brew.bag.choose_title" }
    static var brewBagChooseHint: LocalizedStringKey { "brew.bag.choose_hint" }
    static func brewBagChangeLabel(_ bag: String, bundle: Bundle = .main) -> String { String(localized: "brew.bag.change.label \(bag)", bundle: bundle) }
    static var shelfLoading: LocalizedStringKey { "shelf.loading" }
    static var shelfStoreErrorTitle: LocalizedStringKey { "shelf.store_error.title" }
    static var shelfStoreErrorMessage: LocalizedStringKey { "shelf.store_error.message" }
    static var shelfRoastDate: LocalizedStringKey { "shelf.roast_date" }
    static var shelfRoastDateUnknown: LocalizedStringKey { "shelf.roast_date.unknown" }
    static var shelfDaysSinceRoast: LocalizedStringKey { "shelf.days_since_roast" }
    static var shelfBrewCount: LocalizedStringKey { "shelf.brew_count" }
    static var shelfPurchaseDate: LocalizedStringKey { "shelf.purchase_date" }
    static var shelfBeanUnnamed: LocalizedStringKey { "shelf.bean.unnamed" }
    static var shelfRowIssue: LocalizedStringKey { "shelf.row.issue" }
    static var shelfAdd: LocalizedStringKey { "shelf.add" }
    static var shelfEntryAddTitle: LocalizedStringKey { "shelf.entry.add_title" }
    static var shelfEntryEditTitle: LocalizedStringKey { "shelf.entry.edit_title" }
    static var shelfEntryBeanHeader: LocalizedStringKey { "shelf.entry.bean_header" }
    static var shelfEntryDatesHeader: LocalizedStringKey { "shelf.entry.dates_header" }
    static var shelfEntryRoastDateKnown: LocalizedStringKey { "shelf.entry.roast_date_known" }
    static var shelfEntryDetailsHeader: LocalizedStringKey { "shelf.entry.details_header" }
    static var shelfEntryBagHeader: LocalizedStringKey { "shelf.entry.bag_header" }
    static var shelfEntryBagSize: LocalizedStringKey { "shelf.entry.bag_size" }
    static var shelfEntryPriceBand: LocalizedStringKey { "shelf.entry.price_band" }
    static var shelfEntrySave: LocalizedStringKey { "shelf.entry.save" }
    static var shelfEntryCancel: LocalizedStringKey { "shelf.entry.cancel" }
    static var shelfEntryDelete: LocalizedStringKey { "shelf.entry.delete" }
    static var shelfEntryDeleteConfirmTitle: LocalizedStringKey { "shelf.entry.delete.confirm_title" }
    static var shelfEntryLockedReason: LocalizedStringKey { "shelf.entry.locked_reason" }
    // Another coffee for a bag with brews (M2-T152, ADR 0064): the confirmation names what moves.
    /// What VoiceOver reads as the value of a greyed-out button (M2-T147): that it is off, and why. A `Text`
    /// inside a `Text`, so the reason keeps its own catalogue key.
    static func buttonOffValue(_ reason: LocalizedStringKey) -> Text { Text("button.off.value \(Text(reason))") }
    static var shelfEntryNotFound: LocalizedStringKey { "shelf.entry.not_found" }
    static var shelfEntrySaveFailed: LocalizedStringKey { "shelf.entry.save_failed" }
    static var shelfEntryNeedsPurchaseDate: LocalizedStringKey { "shelf.entry.needs_purchase_date" }
    static var shelfEntryOfflineNote: LocalizedStringKey { "shelf.entry.offline_note" }
    // The bag's own bean characteristics (M2-T104, ADR 0052).
    static var shelfEntryAttributesHeader: LocalizedStringKey { "shelf.entry.attributes.header" }
    static var shelfEntryAttributesFooter: LocalizedStringKey { "shelf.entry.attributes.footer" }
    static var shelfEntryAttributesUseBeanValue: LocalizedStringKey { "shelf.entry.attributes.use_bean_value" }
    static var shelfEntryAttributesUseBeanOrigin: LocalizedStringKey { "shelf.entry.attributes.use_bean.origin" }
    static var shelfEntryAttributesUseBeanSpecies: LocalizedStringKey { "shelf.entry.attributes.use_bean.species" }
    static var shelfEntryAttributesUseBeanVariety: LocalizedStringKey { "shelf.entry.attributes.use_bean.variety" }
    static var shelfEntryAttributesUseBeanProcess: LocalizedStringKey { "shelf.entry.attributes.use_bean.process" }
    static var shelfEntryAttributesUseBeanRoastLevel: LocalizedStringKey { "shelf.entry.attributes.use_bean.roast_level" }
    /// `%@` is the bean's value of the field: "Your value for this bag. The bean's: Light."
    /// The short mark of a characteristic that holds the bag's own value (M2-T183): "Own (coffee: Light)".
    static func shelfEntryAttributeOwn(beanValue: String) -> String { String(localized: "shelf.entry.attributes.own_short \(beanValue)") }
    static var shelfEntryAttributeOwnBeanNone: String { String(localized: "shelf.entry.attributes.own_short_none") }
    /// What the mark "Own" means, the second paragraph of the group's info (M2-T183).
    static var shelfEntryAttributesOwnInfo: LocalizedStringKey { "shelf.entry.attributes.own_info" }
    static var syncIssuesTitle: LocalizedStringKey { "sync_issues.title" }
    static var syncIssuesNone: LocalizedStringKey { "sync_issues.none" }
    static var syncIssuesRetry: LocalizedStringKey { "sync_issues.retry" }
    static var syncIssuesDiscard: LocalizedStringKey { "sync_issues.discard" }
    static var syncIssuesDismiss: LocalizedStringKey { "sync_issues.dismiss" }
    static var syncIssuesDiscardConfirmTitle: LocalizedStringKey { "sync_issues.discard.confirm_title" }
    static var syncIssuesDiscardHasBrews: LocalizedStringKey { "sync_issues.discard.has_brews" }
    static var syncIssuesDiscardHasEntries: LocalizedStringKey { "sync_issues.discard.has_entries" }
    static var syncIssuesSaveFailed: LocalizedStringKey { "sync_issues.save_failed" }
    static var syncIssuesLoadFailed: LocalizedStringKey { "sync_issues.load_failed" }
    static var syncIssuesProfile: LocalizedStringKey { "sync_issues.profile" }
    static var syncIssuesRecipe: LocalizedStringKey { "sync_issues.recipe" }
    static var syncIssuesBrew: LocalizedStringKey { "sync_issues.brew" }
    static var syncIssuesRejectedCreateTitle: LocalizedStringKey { "sync_issues.rejected_create.title" }
    static var syncIssuesRejectedCreateMessage: LocalizedStringKey { "sync_issues.rejected_create.message" }
    static var syncIssuesRejectedUpdateTitle: LocalizedStringKey { "sync_issues.rejected_update.title" }
    static var syncIssuesRejectedUpdateMessage: LocalizedStringKey { "sync_issues.rejected_update.message" }
    static var syncIssuesRejectedDeleteTitle: LocalizedStringKey { "sync_issues.rejected_delete.title" }
    static var syncIssuesRejectedDeleteMessage: LocalizedStringKey { "sync_issues.rejected_delete.message" }
    static var syncIssuesRejectedTitle: LocalizedStringKey { "sync_issues.rejected.title" }
    static var syncIssuesRejectedMessage: LocalizedStringKey { "sync_issues.rejected.message" }
    static var syncIssuesBeanChangeRevertedTitle: LocalizedStringKey { "sync_issues.bean_change_reverted.title" }
    static var syncIssuesBeanChangeRevertedMessage: LocalizedStringKey { "sync_issues.bean_change_reverted.message" }
    static var syncIssuesDeleteRestoredTitle: LocalizedStringKey { "sync_issues.delete_restored.title" }
    static var syncIssuesDeleteRestoredMessage: LocalizedStringKey { "sync_issues.delete_restored.message" }
    // A bean from a catalogue coffee the server could not look up (M7-T26).
    static var syncIssuesCatalogueCoffeeNotFoundTitle: LocalizedStringKey { "sync_issues.catalogue_coffee_not_found.title" }
    static var syncIssuesCatalogueCoffeeNotFoundMessage: LocalizedStringKey { "sync_issues.catalogue_coffee_not_found.message" }
    // Brew form (M2-T19).
    static var brewStart: LocalizedStringKey { "brew.start" }
    static var brewTitle: LocalizedStringKey { "brew.title" }
    static var brewCancel: LocalizedStringKey { "brew.cancel" }
    static var brewSave: LocalizedStringKey { "brew.save" }
    static var brewMethod: LocalizedStringKey { "brew.method" }
    static var brewMethodChoose: LocalizedStringKey { "brew.method.choose" }
    /// The tutorial of the chosen method (M10-T5, M10-T6, ADR 0082 as amended by ADR 0092): the button of the brew form,
    /// its hint, the screen's title and buttons, and the step counter ("Step 2 of 7"; both numbers in the device locale).
    static var howToButton: LocalizedStringKey { "howto.button" }
    static var howToHint: LocalizedStringKey { "howto.hint" }
    static var howToLockedHint: LocalizedStringKey { "howto.locked_hint" }
    static var howToTitle: LocalizedStringKey { "howto.title" }
    static var howToClose: LocalizedStringKey { "howto.close" }
    static var howToNext: LocalizedStringKey { "howto.next" }
    static var howToBack: LocalizedStringKey { "howto.back" }
    static func howToStepOf(_ step: String, _ total: String, bundle: Bundle = .main) -> String { String(localized: "howto.step_of \(step) \(total)", bundle: bundle) }
    static var brewMethodFooter: LocalizedStringKey { "brew.method.footer" }
    static var brewDose: LocalizedStringKey { "brew.dose" }
    static var brewDoseClear: LocalizedStringKey { "brew.dose.clear" }
    static var brewWater: LocalizedStringKey { "brew.water" }
    static var brewWaterClear: LocalizedStringKey { "brew.water.clear" }
    static var brewWaterCup: LocalizedStringKey { "brew.water.cup" }
    static var brewWaterCupClear: LocalizedStringKey { "brew.water.cup.clear" }
    static var brewRatio: LocalizedStringKey { "brew.ratio" }
    static var brewRatioAccessibility: LocalizedStringKey { "brew.ratio.accessibility" }
    static var brewRatioMissing: LocalizedStringKey { "brew.ratio.missing" }
    /// The ratio as shown ("1:16.2"); the catalog value places `%@`, the number in the device locale.
    /// `bundle` is the app bundle; tests pass a language's `.lproj` bundle.
    static func brewRatioValue(_ number: String, bundle: Bundle = .main) -> String { String(localized: "brew.ratio.value \(number)", bundle: bundle) }
    static var brewTemperature: LocalizedStringKey { "brew.temperature" }
    static var brewTemperatureHeated: LocalizedStringKey { "brew.temperature.heated" }
    static var brewTemperatureValue: LocalizedStringKey { "brew.temperature.value" }
    static var brewTemperatureClear: LocalizedStringKey { "brew.temperature.clear" }
    static var brewWaterType: LocalizedStringKey { "brew.water_type" }
    /// The number sheet of the brew form (M14-T15): the closing button, the chips' heading and the VoiceOver action.
    static var brewNumberDone: LocalizedStringKey { "brew.number.done" }
    static var brewNumberTypical: LocalizedStringKey { "brew.number.typical" }
    static var brewNumberChoose: LocalizedStringKey { "brew.number.choose" }
    static var brewGrind: LocalizedStringKey { "brew.grind" }
    static var brewGrindClear: LocalizedStringKey { "brew.grind.clear" }
    static var brewGrinder: LocalizedStringKey { "brew.grinder" }
    static var brewGrindSetting: LocalizedStringKey { "brew.grind_setting" }
    static var brewGrindSettingClear: LocalizedStringKey { "brew.grind_setting.clear" }
    static var brewMilk: LocalizedStringKey { "brew.milk" }
    /// The two wheels of a machine method (M9-T6, ADR 0071): the labels of their pick lists.
    static var brewMachineStrength: LocalizedStringKey { "brew.machine.strength" }
    static var brewMachineAmount: LocalizedStringKey { "brew.machine.amount" }
    /// The wheel steps of a machine brew as one text, strength then amount: "Strong, Long" (M9-T7).
    static func brewMachineSteps(_ strength: String, _ amount: String, bundle: Bundle = .main) -> String { String(localized: "brew.machine.steps \(strength) \(amount)", bundle: bundle) }
    static var brewOfflineNote: LocalizedStringKey { "brew.offline_note" }
    static var brewNotFound: LocalizedStringKey { "brew.not_found" }
    static var brewSaveFailed: LocalizedStringKey { "brew.save_failed" }
    static var brewTimer: LocalizedStringKey { "brew.timer" }
    static var brewTimerFooter: LocalizedStringKey { "brew.timer.footer" }
    static var brewTimerStart: LocalizedStringKey { "brew.timer.start" }
    static var brewTimerStartHint: LocalizedStringKey { "brew.timer.start.hint" }
    static var brewTimerStop: LocalizedStringKey { "brew.timer.stop" }
    static var brewTimerStopHint: LocalizedStringKey { "brew.timer.stop.hint" }
    static var brewTimerReset: LocalizedStringKey { "brew.timer.reset" }
    static var brewTimerResetHint: LocalizedStringKey { "brew.timer.reset.hint" }
    // VoiceOver announcements are posted as text, so these are looked up as a String.
    static var brewTimerAnnounceStarted: String { String(localized: "brew.timer.announce.started") }
    /// The stop announcement with the brew time in words; the catalog value places `%@`.
    static func brewTimerAnnounceStopped(time: String) -> String { String(localized: "brew.timer.announce.stopped_with_time \(time)") }
    static var brewTimerAnnounceReset: String { String(localized: "brew.timer.announce.reset") }
    /// "Time is up": the countdown reached zero (M14-T68). Announced only; no sound or haptic is played for it.
    static var brewTimerAnnounceEnded: String { String(localized: "brew.timer.announce.ended") }
    /// The time left of a running countdown, read as "2 minutes, 30 seconds left" (M14-T68); the catalog value places `%@`.
    static func brewTimerValueRemaining(time: String) -> String { String(localized: "brew.timer.value.remaining \(time)") }
    /// The countdown's target before the start, read as "Target 3 minutes" (M14-T68); the catalog value places `%@`.
    static func brewTimerValueTarget(time: String) -> String { String(localized: "brew.timer.value.target \(time)") }
    /// The countdown's target: its row, its wheel's title and its VoiceOver label (M14-T68).
    static var brewTimerTarget: LocalizedStringKey { "brew.timer.target" }
    static var brewTimerTargetHint: LocalizedStringKey { "brew.timer.target.hint" }
    // Brew list and rating (M2-T20).
    static var brewListTitle: LocalizedStringKey { "brew_list.title" }
    static var brewListEmpty: LocalizedStringKey { "brew_list.empty" }
    static var brewListRated: LocalizedStringKey { "brew_list.rated" }
    static var brewListNotRated: LocalizedStringKey { "brew_list.not_rated" }
    static var ratingTitle: LocalizedStringKey { "rating.title" }
    /// The fold of the seven prefilled scores (M14-T18, ADR 0080).
    static var ratingFold: LocalizedStringKey { "rating.fold" }
    static var ratingFoldHint: LocalizedStringKey { "rating.fold.hint" }
    static var ratingResultDone: LocalizedStringKey { "rating.result.done" }
    static func ratingResultAbove(_ difference: String, bundle: Bundle = .main) -> String { String(localized: "rating.result.above \(difference)", bundle: bundle) }
    static func ratingResultBelow(_ difference: String, bundle: Bundle = .main) -> String { String(localized: "rating.result.below \(difference)", bundle: bundle) }
    static func ratingResultSame(bundle: Bundle = .main) -> String { String(localized: "rating.result.same", bundle: bundle) }
    static func ratingResultBrewNumber(_ number: String, bundle: Bundle = .main) -> String { String(localized: "rating.result.brew_number \(number)", bundle: bundle) }
    static var ratingSave: LocalizedStringKey { "rating.save" }
    // The Save pill at the bottom of the rating (M14-T5): how many criteria still have no score, in the two plural
    // forms English and German have, and what VoiceOver reads ("Save, 3 still to score"; `ratingSave` alone when none is missing).
    static func ratingSaveRemainingOne(bundle: Bundle = .main) -> String { String(localized: "rating.save.remaining.one", bundle: bundle) }
    static func ratingSaveRemainingOther(_ count: String, bundle: Bundle = .main) -> String { String(localized: "rating.save.remaining.other \(count)", bundle: bundle) }
    static func ratingSaveWithRemainingOne(bundle: Bundle = .main) -> String { String(localized: "rating.save.with_remaining.one", bundle: bundle) }
    static func ratingSaveWithRemainingOther(_ count: String, bundle: Bundle = .main) -> String { String(localized: "rating.save.with_remaining.other \(count)", bundle: bundle) }
    static var ratingLater: LocalizedStringKey { "rating.later" }
    static var ratingBrewHeader: LocalizedStringKey { "rating.brew_header" }
    static var ratingBrewedAt: LocalizedStringKey { "rating.brewed_at" }
    static var ratingUseLast: LocalizedStringKey { "rating.use_last" }
    static var ratingUseLastFooter: LocalizedStringKey { "rating.use_last.footer" }
    static var ratingScoresHeader: LocalizedStringKey { "rating.scores.header" }
    static var ratingScoresFooter: LocalizedStringKey { "rating.scores.footer" }
    static var ratingScoresMissing: LocalizedStringKey { "rating.scores.missing" }
    static var ratingIntensityHeader: LocalizedStringKey { "rating.intensity.header" }
    static var ratingIntensityFooter: LocalizedStringKey { "rating.intensity.footer" }
    static var ratingIntensityClear: LocalizedStringKey { "rating.intensity.clear" }
    static var ratingNotesHeader: LocalizedStringKey { "rating.notes.header" }
    static var ratingNotesChoose: LocalizedStringKey { "rating.notes.choose" }
    static var ratingNotesUsual: LocalizedStringKey { "rating.notes.usual" }
    static var ratingNotesUsualHint: LocalizedStringKey { "rating.notes.usual.hint" }
    static var ratingNotesFooter: LocalizedStringKey { "rating.notes.footer" }
    static var ratingNotesPicked: LocalizedStringKey { "rating.notes.picked" }
    static var ratingNotesMax: LocalizedStringKey { "rating.notes.max" }
    static var ratingNotesFull: LocalizedStringKey { "rating.notes.full" }
    static var ratingNoteRemoveHint: LocalizedStringKey { "rating.note.remove_hint" }
    static var ratingBuyAgain: LocalizedStringKey { "rating.buy_again" }
    static var ratingBuyAgainYes: LocalizedStringKey { "rating.buy_again.yes" }
    static var ratingBuyAgainNo: LocalizedStringKey { "rating.buy_again.no" }
    static var ratingBuyAgainClear: LocalizedStringKey { "rating.buy_again.clear" }
    static var ratingNotFound: LocalizedStringKey { "rating.not_found" }
    static var ratingIncomplete: LocalizedStringKey { "rating.incomplete" }
    static var ratingReadOnly: LocalizedStringKey { "rating.read_only" }
    static var signInAgainTitle: LocalizedStringKey { "sign_in_again.title" }
    static var signInAgainMessage: LocalizedStringKey { "sign_in_again.message" }
    static var signInAgainButton: LocalizedStringKey { "sign_in_again.button" }
    // Offline scan and pending beans (M2-T25)
    static var pendingBeansSkip: LocalizedStringKey { "pending_beans.skip" }
    static var pendingBeansSkipHint: LocalizedStringKey { "pending_beans.skip.hint" }
    static var shelfRowBeanAwaitingDescription: LocalizedStringKey { "shelf.row.bean_awaiting_description" }
    static var beanEntryPhotoNotSavedTitle: LocalizedStringKey { "bean_entry.photo_not_saved.title" }
    static var beanEntryPhotoNotSavedMessage: LocalizedStringKey { "bean_entry.photo_not_saved.message" }
    static var beanEntryNoStoreTitle: LocalizedStringKey { "bean_entry.no_store.title" }
    static var beanEntryNoStoreMessage: LocalizedStringKey { "bean_entry.no_store.message" }
    static var beanEntryPicksNotKept: LocalizedStringKey { "bean_entry.picks_not_kept" }
    static var lookupKeepForLater: LocalizedStringKey { "lookup.keep_for_later" }
    static var lookupKeepForLaterHint: LocalizedStringKey { "lookup.keep_for_later.hint" }
    static var lookupPendingTitle: LocalizedStringKey { "lookup.pending.title" }
    static var lookupPendingMessage: LocalizedStringKey { "lookup.pending.message" }
    static var beanEntrySavedOfflineTitle: LocalizedStringKey { "bean_entry.saved_offline.title" }
    static var beanEntrySavedOfflineMessage: LocalizedStringKey { "bean_entry.saved_offline.message" }
    static var shelfRowBeanLookingUp: LocalizedStringKey { "shelf.row.bean_looking_up" }
    static var shelfRowBeanAwaitingConfirmation: LocalizedStringKey { "shelf.row.bean_awaiting_confirmation" }
    static var pendingBeansRow: LocalizedStringKey { "pending_beans.row" }
    static var pendingBeansTitle: LocalizedStringKey { "pending_beans.title" }
    static var pendingBeansLater: LocalizedStringKey { "pending_beans.later" }
    static var pendingBeansDone: LocalizedStringKey { "pending_beans.done" }
    static var pendingBeansNoneTitle: LocalizedStringKey { "pending_beans.none.title" }
    static var pendingBeansNoneMessage: LocalizedStringKey { "pending_beans.none.message" }
    static var pendingBeansSaveFailed: LocalizedStringKey { "pending_beans.save_failed" }
    // Personal statistics (M2-T28, ADR 0027)
    static var statisticsTitle: LocalizedStringKey { "statistics.title" }
    static var statisticsLoading: LocalizedStringKey { "statistics.loading" }
    static var statisticsLoadFailed: LocalizedStringKey { "statistics.load_failed" }
    static var statisticsBrewsHeader: LocalizedStringKey { "statistics.brews.header" }
    static var statisticsBrewsTotal: LocalizedStringKey { "statistics.brews.total" }
    static var statisticsBrewsRated: LocalizedStringKey { "statistics.brews.rated" }
    static var statisticsBrewsEmpty: LocalizedStringKey { "statistics.brews.empty" }
    static var statisticsWeeksHeader: LocalizedStringKey { "statistics.weeks.header" }
    /// The weeks footer; the catalog value places `%@`, the number of weeks.
    static func statisticsWeeksFooter(weeks: String) -> String { String(localized: "statistics.weeks.footer \(weeks)") }
    static var statisticsNoRatings: LocalizedStringKey { "statistics.no_ratings" }
    static var statisticsNoKnownScores: LocalizedStringKey { "statistics.no_known_scores" }
    static var statisticsTasteProfileHeader: LocalizedStringKey { "statistics.taste_profile.header" }
    static var statisticsTasteProfileFooter: LocalizedStringKey { "statistics.taste_profile.footer" }
    static var statisticsMethodPicker: LocalizedStringKey { "statistics.method.picker" }
    static var statisticsMethodAll: LocalizedStringKey { "statistics.method.all" }
    /// Shown while no method has enough rated brews; `%@` is that number.
    static func statisticsMethodsNone(brews: String) -> String { String(localized: "statistics.methods.none \(brews)") }
    static var statisticsNotesHeader: LocalizedStringKey { "statistics.notes.header" }
    static var statisticsNotesFooter: LocalizedStringKey { "statistics.notes.footer" }
    static var statisticsNotesEmpty: LocalizedStringKey { "statistics.notes.empty" }
    static var statisticsBestHeader: LocalizedStringKey { "statistics.best.header" }
    static var statisticsBestMethod: LocalizedStringKey { "statistics.best.method" }
    static var statisticsBestBean: LocalizedStringKey { "statistics.best.bean" }
    static var statisticsBestNone: LocalizedStringKey { "statistics.best.none" }
    /// The "best" footer; `%@` is the number of rated brews a method or bean needs.
    static func statisticsBestFooter(brews: String) -> String { String(localized: "statistics.best.footer \(brews)") }
    static var statisticsMeanOverall: LocalizedStringKey { "statistics.mean_overall" }
    static var statisticsBuyAgainHeader: LocalizedStringKey { "statistics.buy_again.header" }
    static var statisticsBuyAgainShare: LocalizedStringKey { "statistics.buy_again.share" }
    static var statisticsBuyAgainAnswered: LocalizedStringKey { "statistics.buy_again.answered" }
    static var statisticsBuyAgainEmpty: LocalizedStringKey { "statistics.buy_again.empty" }
    static var statisticsBuyAgainFooter: LocalizedStringKey { "statistics.buy_again.footer" }
    // My brews of this coffee, on the shelf entry screen (M2-T44).
    static var coffeeAveragesHeader: LocalizedStringKey { "coffee_averages.header" }
    static var coffeeAveragesEmpty: LocalizedStringKey { "coffee_averages.empty" }
    /// The one short line of the empty state (M2-T183); the sentence above is behind the group's info icon.
    static var coffeeAveragesEmptyShort: LocalizedStringKey { "coffee_averages.empty_short" }
    static var coffeeAveragesRatedCount: LocalizedStringKey { "coffee_averages.rated_count" }
    static var coffeeAveragesFooterMany: LocalizedStringKey { "coffee_averages.footer_many" }
    static var coffeeAveragesFooterSingle: LocalizedStringKey { "coffee_averages.footer_single" }
    /// The community mean next to the user's own (M4); `%1$@` is the mean, `%2$@` the number of raters.
    static func coffeeAveragesCommunity(mean: String, raters: String) -> String { String(localized: "coffee_averages.community \(mean) \(raters)") }
    /// "This bag", the user's own value when the bean's community value is next to it (M4-T23).
    static var coffeeAveragesOwnBag: String { String(localized: "coffee_averages.own_bag") }
    /// The sentence for a bean under the minimum of raters (M4-T23); never a number.
    static var coffeeAveragesCommunityNotEnough: LocalizedStringKey { "coffee_averages.community.not_enough" }
    /// The locked line of the community numbers: a button to the paywall, plain text in the logging flow (M4-T23).
    static var coffeeAveragesCommunityUpgrade: LocalizedStringKey { "coffee_averages.community.upgrade" }
    /// The community before the user rated (M4-T24): the confirm screen's heading, the "Not verified" label of a coffee
    /// a user added (ADR 0046), its VoiceOver form ("Community average 3.6 of 5, from 12 raters, not verified") and the
    /// caption above the community rows of a bag without a rated brew.
    static var communityHeading: LocalizedStringKey { "community.heading" }
    static var communityNotVerified: LocalizedStringKey { "community.not_verified" }
    static func communityNotVerifiedSpoken(_ text: String, bundle: Bundle = .main) -> String { String(localized: "community.not_verified_spoken \(text)", bundle: bundle) }
    static func communityRowsCaption(_ raters: String) -> String { String(localized: "community.rows_caption \(raters)") }
    // Explore (M4-T25): the bean page, the method breakdown and the rankings. Every number is the server's.
    static var exploreTitle: LocalizedStringKey { "explore.title" }
    // The New today section of the title screen (M7-T102).
    static var homeNewTodayGone: LocalizedStringKey { "home.new_today.gone" }
    static var homeNewTodayHeader: LocalizedStringKey { "home.new_today.header" }
    static var homeNewTodayWaiting: LocalizedStringKey { "home.new_today.waiting" }
    static var homeNewTodayLoading: LocalizedStringKey { "home.new_today.loading" }
    static var homeShelfSpoken: LocalizedStringKey { "home.shelf.spoken" }
    static func homeNewTodaySpoken(_ coffee: String, _ roaster: String, bundle: Bundle = .main) -> String { String(localized: "home.new_today.spoken \(coffee) \(roaster)", bundle: bundle) }
    // The roaster row and "Community" on the title screen (M7-T85, M7-T124).
    static var homeCollectionHeader: LocalizedStringKey { "home.collection.header" }
    static var homeCommunityHeader: LocalizedStringKey { "home.community.header" }
    static var homeExploreBrowse: LocalizedStringKey { "home.explore.browse" }
    static var homeExploreNear: LocalizedStringKey { "home.explore.near" }
    static var homeExploreAll: LocalizedStringKey { "home.explore.all" }
    static var homeExploreAllAccessibility: LocalizedStringKey { "home.explore.all.accessibility" }
    static var homeExploreCommunity: LocalizedStringKey { "home.explore.community" }
    static var exploreLocked: LocalizedStringKey { "explore.locked" }
    static var exploreCoffeesHeader: LocalizedStringKey { "explore.coffees.header" }
    static var exploreCoffeesEmpty: LocalizedStringKey { "explore.coffees.empty" }
    static var exploreRankingsHeader: LocalizedStringKey { "explore.rankings.header" }
    static var exploreFacet: LocalizedStringKey { "explore.facet" }
    static var exploreFacetAll: LocalizedStringKey { "explore.facet.all" }
    static var exploreMinRaters: LocalizedStringKey { "explore.min_raters" }
    /// "x of 3 ratings": the server's count against the minimum (M2-T186); both numbers are passed in, none is typed here.
    static var exploreFreshness: LocalizedStringKey { "explore.freshness" }
    static var exploreLoading: LocalizedStringKey { "explore.loading" }
    static var explorePickValue: LocalizedStringKey { "explore.pick_value" }
    static var exploreRankingsEmpty: LocalizedStringKey { "explore.rankings.empty" }
    static var exploreNotAvailable: LocalizedStringKey { "explore.not_available" }
    static var exploreFailed: LocalizedStringKey { "explore.failed" }
    static var exploreLoadMore: LocalizedStringKey { "explore.load_more" }
    static func exploreRankSpoken(_ rank: String, _ title: String, _ overall: String, bundle: Bundle = .main) -> String {
        String(localized: "explore.rank_spoken \(rank) \(title) \(overall)", bundle: bundle)
    }
    static var exploreCoffeeFallback: String { String(localized: "explore.coffee_fallback") }
    static var exploreBeanOverallOnly: LocalizedStringKey { "explore.bean.overall_only" }
    static var exploreBeanLocked: LocalizedStringKey { "explore.bean.locked" }
    static func exploreRaters(_ raters: String, bundle: Bundle = .main) -> String { String(localized: "explore.raters \(raters)", bundle: bundle) }
    static var exploreOverallHeader: LocalizedStringKey { "explore.overall.header" }
    static var exploreCriteriaHeader: LocalizedStringKey { "explore.criteria.header" }
    static func exploreMeanSpread(_ mean: String, _ spread: String, bundle: Bundle = .main) -> String {
        String(localized: "explore.mean_spread \(mean) \(spread)", bundle: bundle)
    }
    static func exploreMeanSpreadSpoken(_ mean: String, _ spread: String, bundle: Bundle = .main) -> String {
        String(localized: "explore.mean_spread_spoken \(mean) \(spread)", bundle: bundle)
    }
    static var exploreTasteHeader: LocalizedStringKey { "explore.taste.header" }
    static var exploreNotes: LocalizedStringKey { "explore.notes" }
    static var exploreBuyAgain: LocalizedStringKey { "explore.buy_again" }
    static var exploreIntensitiesHeader: LocalizedStringKey { "explore.intensities.header" }
    static var exploreMethodsHeader: LocalizedStringKey { "explore.methods.header" }
    static func exploreLevelShare(_ level: String, _ share: String, bundle: Bundle = .main) -> String {
        String(localized: "explore.level_share \(level) \(share)", bundle: bundle)
    }
    // The recipe section of the bean page (M4-T26, ADR 0047 point 8): community and reference ranges, never merged.
    static var exploreRecipesHeader: LocalizedStringKey { "explore.recipes.header" }
    static var exploreRecipesMethod: LocalizedStringKey { "explore.recipes.method" }
    static var exploreRecipesNone: LocalizedStringKey { "explore.recipes.none" }
    static var exploreRecipesFooter: LocalizedStringKey { "explore.recipes.footer" }
    static var exploreRecipesNote: LocalizedStringKey { "explore.recipes.note" }
    static var exploreRecipesFailed: LocalizedStringKey { "explore.recipes.failed" }
    static func exploreRecipeCommunity(bundle: Bundle = .main) -> String { String(localized: "explore.recipe.community", bundle: bundle) }
    static func exploreRecipeReference(bundle: Bundle = .main) -> String { String(localized: "explore.recipe.reference", bundle: bundle) }
    /// A machine method's most chosen steps on the bean page (M9-T8, ADR 0071).
    static func exploreRecipeMostChosen(bundle: Bundle = .main) -> String { String(localized: "explore.recipe.most_chosen", bundle: bundle) }
    static func exploreRecipeMachineStrength(bundle: Bundle = .main) -> String { String(localized: "explore.recipe.machine_strength", bundle: bundle) }
    static func exploreRecipeMachineAmount(bundle: Bundle = .main) -> String { String(localized: "explore.recipe.machine_amount", bundle: bundle) }
    static func exploreRecipeRange(_ low: String, _ high: String, bundle: Bundle = .main) -> String {
        String(localized: "explore.recipe.range \(low) \(high)", bundle: bundle)
    }
    static func exploreRecipeFrom(_ low: String, bundle: Bundle = .main) -> String { String(localized: "explore.recipe.from \(low)", bundle: bundle) }
    static func exploreRecipeUpTo(_ high: String, bundle: Bundle = .main) -> String { String(localized: "explore.recipe.up_to \(high)", bundle: bundle) }
    static func exploreRecipeRowSpoken(_ parameter: String, _ source: String, bundle: Bundle = .main) -> String {
        String(localized: "explore.recipe.row_spoken \(parameter) \(source)", bundle: bundle)
    }
    // Averages in context (M2-T48): the summary row on a coffee's screen, the brew list rows and
    // the markers on the rating's bean rows. Placeholders are positional; no plural forms.
    static var coffeeSummaryLabel: LocalizedStringKey { "coffee_summary.label" }
    static var coffeeSummaryHint: LocalizedStringKey { "coffee_summary.hint" }
    /// `%1$@` is the mean overall score, `%2$@` the number of rated brews.
    static func coffeeSummaryOverall(mean: String, brews: String) -> String { String(localized: "coffee_summary.overall \(mean) \(brews)") }
    /// The product line on the shelf list and a coffee's screen (M2-T49): `%1$@` is the mean
    /// overall score over all bags of the bean, `%2$@` the number of rated brews.
    static func shelfRowProductAverage(mean: String, brews: String) -> String { String(localized: "shelf.row.product_average \(mean) \(brews)") }
    /// `%1$@` is the number.
    static func brewListOverall(_ score: String) -> String { String(localized: "brew_list.overall \(score)") }
    static func brewListAverage(_ mean: String) -> String { String(localized: "brew_list.average \(mean)") }
    static func brewListAverageSpoken(_ mean: String) -> String { String(localized: "brew_list.average_spoken \(mean)") }
    /// The bean row's own-average marker: `%1$@` is the number, or "3.5 of 5" for the spoken one.
    static func ratingMarkerOwn(_ mean: String) -> String { String(localized: "rating.marker.own \(mean)") }
    static func ratingMarkerOwnSpoken(_ mean: String) -> String { String(localized: "rating.marker.own_spoken \(mean)") }
    /// VoiceOver for the community's value, "Community average 3.7 of 5, from 12 raters" (M4-T23); `%1$@` is the mean on the scale, `%2$@` the raters.
    static func ratingMarkerCommunitySpoken(_ mean: String, raters: String, bundle: Bundle = .main) -> String { String(localized: "rating.marker.community_spoken \(mean) \(raters)", bundle: bundle) }
    /// The cupping reference under a rating criterion (M2-T141): "Cuppers: 3.8 (3.6 to 4.0)", text only, never community.
    static func ratingReference(median: String, low: String, high: String, bundle: Bundle = .main) -> String { String(localized: "rating.reference \(median) \(low) \(high)", bundle: bundle) }
    static func ratingReferenceAssumed(median: String, low: String, high: String, bundle: Bundle = .main) -> String { String(localized: "rating.reference.assumed \(median) \(low) \(high)", bundle: bundle) }
    /// VoiceOver for it: "Cupping reference, 3.8 of 5, range 3.6 to 4.0"; the first value is already on the scale.
    static func ratingReferenceSpoken(_ median: String, low: String, high: String, bundle: Bundle = .main) -> String { String(localized: "rating.reference.spoken \(median) \(low) \(high)", bundle: bundle) }
    static func ratingReferenceAssumedSpoken(_ median: String, low: String, high: String, bundle: Bundle = .main) -> String { String(localized: "rating.reference.assumed_spoken \(median) \(low) \(high)", bundle: bundle) }
    // Recipes and repeats (M2-T27).
    static var brewRepeatLast: LocalizedStringKey { "brew.repeat_last" }
    static var brewRepeatHint: LocalizedStringKey { "brew.repeat.hint" }
    static var brewRepeatHeader: LocalizedStringKey { "brew.repeat.header" }
    static var brewRepeatFooter: LocalizedStringKey { "brew.repeat.footer" }
    static var brewStartedFromLastBrew: LocalizedStringKey { "brew.started_from.last_brew" }
    static var brewStartedFromRecipe: LocalizedStringKey { "brew.started_from.recipe" }
    static var brewStartNotFound: LocalizedStringKey { "brew.start_not_found" }
    static var brewRecipeSave: LocalizedStringKey { "brew.recipe.save" }
    static var brewRecipeUpdate: LocalizedStringKey { "brew.recipe.update" }
    static var recipeFooter: LocalizedStringKey { "recipe.footer" }
    static var recipeListTitle: LocalizedStringKey { "recipe_list.title" }
    static var recipeEmpty: LocalizedStringKey { "recipe_list.empty" }
    static var recipeDeleteFailed: LocalizedStringKey { "recipe_list.delete_failed" }
    static var recipeUnknownMethod: LocalizedStringKey { "recipe.unknown_method" }
    static var brewListSaveAsRecipe: LocalizedStringKey { "brew_list.save_as_recipe" }
    /// Deleting a brew (M2-T57): the swipe action, the rating screen's button, the confirmation.
    static var brewListDelete: LocalizedStringKey { "brew_list.delete" }
    static var brewListDeleteConfirm: LocalizedStringKey { "brew_list.delete.confirm" }
    static var brewListDeleteConfirmTitle: LocalizedStringKey { "brew_list.delete.confirm_title" }
    static var brewListDeleteMessage: LocalizedStringKey { "brew_list.delete.message" }
    static var brewListDeleteFailed: LocalizedStringKey { "brew_list.delete_failed" }
    static var brewListIsRecipe: LocalizedStringKey { "brew_list.is_recipe" }
    static var brewListRecipeSaveFailed: LocalizedStringKey { "brew_list.recipe_save_failed" }
    /// The grind in a recipe or brew summary; the catalog value places `%@`.
    static func recipeGrindValue(_ value: String) -> String { String(localized: "recipe.grind_value \(value)") }
    /// Between the values of a recipe or brew summary (" · ").
    static var recipeSummarySeparator: String { String(localized: "recipe.summary.separator") }
    static var brewRecipeAlreadyKept: LocalizedStringKey { "brew.recipe.already_kept" }
    static var ratingUseLastSameBean: LocalizedStringKey { "rating.use_last.same_bean" }
    static var ratingUseLastRepeatedBrew: LocalizedStringKey { "rating.use_last.repeated_brew" }
    // Onboarding and consent (M2-T29, docs/07 D1, ADR 0017).
    static var onboardingChecking: LocalizedStringKey { "onboarding.checking" }
    /// "Step 1 of 3"; the catalog value places the step and the count, both `%@`.
    static func onboardingStep(_ current: String, of total: String) -> String { String(localized: "onboarding.step \(current) \(total)") }
    static var onboardingContinue: LocalizedStringKey { "onboarding.continue" }
    static var onboardingIntroLog: LocalizedStringKey { "onboarding.intro.log" }
    static var onboardingIntroPrivate: LocalizedStringKey { "onboarding.intro.private" }
    static var onboardingIntroOffline: LocalizedStringKey { "onboarding.intro.offline" }
    static var onboardingConsentShortShared: LocalizedStringKey { "onboarding.consent.short.shared" }
    static var onboardingConsentShortSeen: LocalizedStringKey { "onboarding.consent.short.seen" }
    static var onboardingConsentShortNever: LocalizedStringKey { "onboarding.consent.short.never" }
    static var onboardingLogTitle: LocalizedStringKey { "onboarding.log.title" }
    static var onboardingConsentTitle: LocalizedStringKey { "onboarding.consent.title" }
    static var onboardingConsentMessage: LocalizedStringKey { "onboarding.consent.message" }
    static var onboardingConsentNotShared: LocalizedStringKey { "onboarding.consent.not_shared" }
    static var onboardingConsentAgree: LocalizedStringKey { "onboarding.consent.agree" }
    static var onboardingConsentChangeLater: LocalizedStringKey { "onboarding.consent.change_later" }
    static var onboardingFinish: LocalizedStringKey { "onboarding.finish" }
    static var onboardingSkip: LocalizedStringKey { "onboarding.skip" }
    static var onboardingSkipHint: LocalizedStringKey { "onboarding.skip.hint" }
    static var onboardingSaveFailed: LocalizedStringKey { "onboarding.save_failed" }
    // Settings (M2-T29).
    static var settingsTitle: LocalizedStringKey { "settings.title" }
    static var settingsLoadFailed: LocalizedStringKey { "settings.load_failed" }
    static var settingsConsentToggle: LocalizedStringKey { "settings.consent.toggle" }
    static var settingsConsentHint: LocalizedStringKey { "settings.consent.hint" }
    static var settingsConsentFooter: LocalizedStringKey { "settings.consent.footer" }
    /// One sentence beside the consent switch in Settings; the full text above is behind the icon (M2-T114).
    static var settingsConsentSummary: LocalizedStringKey { "settings.consent.summary" }
    static var settingsConsentSaveFailed: LocalizedStringKey { "settings.consent.save_failed" }
    // Brew photos in the device backup (M2-T45).
    static var settingsPhotoBackupToggle: LocalizedStringKey { "settings.photo_backup.toggle" }
    static var settingsPhotoBackupFooterOff: LocalizedStringKey { "settings.photo_backup.footer_off" }
    static var settingsPhotoBackupFooterOn: LocalizedStringKey { "settings.photo_backup.footer_on" }
    static var settingsPhotoBackupApplyFailed: LocalizedStringKey { "settings.photo_backup.apply_failed" }
    static var settingsFreshnessToggle: LocalizedStringKey { "settings.freshness.toggle" }
    static var settingsFreshnessSummary: LocalizedStringKey { "settings.freshness.summary" }
    static var settingsFreshnessHint: LocalizedStringKey { "settings.freshness.hint" }
    static var settingsFreshnessDays: LocalizedStringKey { "settings.freshness.days" }
    static var settingsFreshnessRefused: LocalizedStringKey { "settings.freshness.refused" }
    static var settingsFreshnessOpenSettings: LocalizedStringKey { "settings.freshness.open_settings" }
    static var settingsFreshnessLocked: LocalizedStringKey { "settings.freshness.locked" }
    static func freshnessRemindersDaysOption(days: String) -> String { String(localized: "settings.freshness.days.option \(days)") }
    static var freshnessReminderBody: String { String(localized: "freshness.reminder.body") }
    // Export and local data (M2-T30).
    static var exportTitle: LocalizedStringKey { "export.title" }
    static var exportStart: LocalizedStringKey { "export.start" }
    static var exportPreparing: LocalizedStringKey { "export.preparing" }
    static var exportFooter: LocalizedStringKey { "export.footer" }
    /// One sentence on the export screen (M2-T140, ADR 0057): older ratings are in the file on their own scale.
    static var exportScaleNote: LocalizedStringKey { "export.scale_note" }
    static var exportShare: LocalizedStringKey { "export.share" }
    static var exportDone: LocalizedStringKey { "export.done" }
    static var exportPendingChanges: LocalizedStringKey { "export.pending_changes" }
    static var exportFailedOffline: LocalizedStringKey { "export.failed.offline" }
    static var exportFailedTooLarge: LocalizedStringKey { "export.failed.too_large" }
    static var exportFailedSignIn: LocalizedStringKey { "export.failed.sign_in" }
    static var exportFailedTooManyRequests: LocalizedStringKey { "export.failed.too_many_requests" }
    static var exportFailedUnavailable: LocalizedStringKey { "export.failed.unavailable" }
    static var exportFailedFile: LocalizedStringKey { "export.failed.file" }
    static var localDataRemove: LocalizedStringKey { "local_data.remove" }
    static var localDataRemoveConfirm: LocalizedStringKey { "local_data.remove.confirm" }
    static var localDataConfirmTitle: LocalizedStringKey { "local_data.confirm.title" }
    static var localDataConfirmMessage: LocalizedStringKey { "local_data.confirm.message" }
    static var localDataFooter: LocalizedStringKey { "local_data.footer" }
    static var localDataNone: LocalizedStringKey { "local_data.none" }
    static var localDataRemoved: LocalizedStringKey { "local_data.removed" }
    static var localDataFailed: LocalizedStringKey { "local_data.failed" }
    // Account deletion (M2-T31).
    static var accountDeletionTitle: LocalizedStringKey { "account_deletion.title" }
    static var accountDeletionSettingsFooter: LocalizedStringKey { "account_deletion.settings_footer" }
    static var accountDeletionWhatHeader: LocalizedStringKey { "account_deletion.what.header" }
    static var accountDeletionWhatData: LocalizedStringKey { "account_deletion.what.data" }
    static var accountDeletionWhatPhotos: LocalizedStringKey { "account_deletion.what.photos" }
    static var accountDeletionWhatSignIn: LocalizedStringKey { "account_deletion.what.sign_in" }
    static var accountDeletionWhatFooter: LocalizedStringKey { "account_deletion.what.footer" }
    static var accountDeletionContinue: LocalizedStringKey { "account_deletion.continue" }
    static var accountDeletionContinueHint: LocalizedStringKey { "account_deletion.continue.hint" }
    static var accountDeletionExportHint: LocalizedStringKey { "account_deletion.export_hint" }
    static var accountDeletionCouldNotStart: LocalizedStringKey { "account_deletion.could_not_start" }
    static var accountDeletionConfirmTitle: LocalizedStringKey { "account_deletion.confirm.title" }
    static var accountDeletionConfirmMessage: LocalizedStringKey { "account_deletion.confirm.message" }
    static var accountDeletionConfirm: LocalizedStringKey { "account_deletion.confirm" }
    static var accountDeletionProgressTitle: LocalizedStringKey { "account_deletion.progress.title" }
    static var accountDeletionProgressMessage: LocalizedStringKey { "account_deletion.progress.message" }
    static var accountDeletionRetrying: LocalizedStringKey { "account_deletion.retrying" }
    static var accountDeletionRetryNow: LocalizedStringKey { "account_deletion.retry_now" }
    static var accountDeletionSignInRequired: LocalizedStringKey { "account_deletion.sign_in_required" }
    static var accountDeletionSignInAgain: LocalizedStringKey { "account_deletion.sign_in_again" }
    static var accountDeletionCleanupFailed: LocalizedStringKey { "account_deletion.cleanup_failed" }
    static var accountDeletionSignInNote: LocalizedStringKey { "account_deletion.sign_in_note" }
    static var accountDeletionDifferentAccountMessage: LocalizedStringKey { "account_deletion.different_account.message" }
    static var accountDeletionUnreadableRecordMessage: LocalizedStringKey { "account_deletion.unreadable_record.message" }
    static var accountDeletionDeleteThisAccount: LocalizedStringKey { "account_deletion.delete_this_account" }
    static var accountDeletionDeleteThisAccountHint: LocalizedStringKey { "account_deletion.delete_this_account.hint" }
    static var accountDeletionSignOutInstead: LocalizedStringKey { "account_deletion.sign_out_instead" }
    static var accountDeletionSignOutInsteadHint: LocalizedStringKey { "account_deletion.sign_out_instead.hint" }
    static var brewPhotosHeader: LocalizedStringKey { "brew_photos.header" }
    static var brewPhotosFooter: LocalizedStringKey { "brew_photos.footer" }
    static func brewPhotosCount(_ count: String, of limit: String, bundle: Bundle = .main) -> String { String(localized: "brew_photos.count \(count) \(limit)", bundle: bundle) }
    static func brewPhotosSummary(_ count: String, of limit: String, bundle: Bundle = .main) -> String { String(localized: "brew_photos.summary \(count) \(limit)", bundle: bundle) }
    static var brewPhotosEmpty: LocalizedStringKey { "brew_photos.empty" }
    static var brewPhotosTake: LocalizedStringKey { "brew_photos.take" }
    static var brewPhotosPick: LocalizedStringKey { "brew_photos.pick" }
    static var brewPhotosAdding: LocalizedStringKey { "brew_photos.adding" }
    static func brewPhotosLimitReached(_ limit: String) -> String { String(localized: "brew_photos.limit_reached \(limit)") }
    static var brewPhotosPermissionDenied: LocalizedStringKey { "brew_photos.permission_denied" }
    static func brewPhotosItem(_ position: String, of count: String, bundle: Bundle = .main) -> String { String(localized: "brew_photos.item \(position) \(count)", bundle: bundle) }
    static func brewPhotosDelete(_ position: String, of count: String, bundle: Bundle = .main) -> String { String(localized: "brew_photos.delete \(position) \(count)", bundle: bundle) }
    static var brewPhotosDeleteShort: LocalizedStringKey { "brew_photos.delete.short" }
    static var brewPhotosFileMissing: LocalizedStringKey { "brew_photos.file_missing" }
    static var brewPhotosDeleteTitle: LocalizedStringKey { "brew_photos.delete.title" }
    static var brewPhotosDeleteMessage: LocalizedStringKey { "brew_photos.delete.message" }
    static var brewPhotosDeleteConfirm: LocalizedStringKey { "brew_photos.delete.confirm" }
    static var brewPhotosFailedUnreadable: LocalizedStringKey { "brew_photos.failed.unreadable" }
    static var brewPhotosFailedTooLarge: LocalizedStringKey { "brew_photos.failed.too_large" }
    static var brewPhotosFailedLimit: LocalizedStringKey { "brew_photos.failed.limit" }
    static var brewPhotosFailedBrewNotFound: LocalizedStringKey { "brew_photos.failed.brew_not_found" }
    static var brewPhotosFailedSave: LocalizedStringKey { "brew_photos.failed.save" }

    // Brew photo gallery (M2-T43)
    static var galleryTitle: LocalizedStringKey { "gallery.title" }
    static var gallerySummaryLabel: LocalizedStringKey { "gallery.summary.label" }
    static func galleryCount(_ count: String, bundle: Bundle = .main) -> String { String(localized: "gallery.count \(count)", bundle: bundle) }
    static func galleryCountFiltered(_ count: String, filter: String, bundle: Bundle = .main) -> String { String(localized: "gallery.count.filtered \(count) \(filter)", bundle: bundle) }
    static var galleryEmptyTitle: LocalizedStringKey { "gallery.empty.title" }
    static var galleryEmptyMessage: LocalizedStringKey { "gallery.empty.message" }
    static var galleryEmptyFiltered: LocalizedStringKey { "gallery.empty.filtered" }
    static var galleryFilterMethod: LocalizedStringKey { "gallery.filter.method" }
    static var galleryFilterBag: LocalizedStringKey { "gallery.filter.bag" }
    static var galleryFilterAnyMethod: LocalizedStringKey { "gallery.filter.any_method" }
    static var galleryFilterAnyBag: LocalizedStringKey { "gallery.filter.any_bag" }
    static var galleryFilterClear: LocalizedStringKey { "gallery.filter.clear" }
    static func galleryPhotoLabel(_ method: String, bag: String, date: String, bundle: Bundle = .main) -> String { String(localized: "gallery.photo.label \(method) \(bag) \(date)", bundle: bundle) }
    static func galleryPhotoBag(_ bean: String, bundle: Bundle = .main) -> String { String(localized: "gallery.photo.bag \(bean)", bundle: bundle) }
    static func galleryMethodUnknown(bundle: Bundle = .main) -> String { String(localized: "gallery.photo.method_unknown", bundle: bundle) }
    static func galleryNoBag(bundle: Bundle = .main) -> String { String(localized: "gallery.photo.no_bag", bundle: bundle) }
    static func galleryBagOption(_ bean: String, bought date: String, bundle: Bundle = .main) -> String { String(localized: "gallery.bag.option \(bean) \(date)", bundle: bundle) }
    static func galleryBeanUnnamed(bundle: Bundle = .main) -> String { String(localized: "gallery.bean.unnamed", bundle: bundle) }
    static var galleryViewerNotFound: LocalizedStringKey { "gallery.viewer.not_found" }
    static func galleryCountValueFiltered(_ count: String, filter: String, bundle: Bundle = .main) -> String { String(localized: "gallery.count.value.filtered \(count) \(filter)", bundle: bundle) }

    // Brew photo viewer (M2-T43b)
    static var viewerTitle: LocalizedStringKey { "viewer.title" }
    /// The viewer's title for a photo whose brew has no bag (or whose bag was removed) (M2-T98).
    static func viewerTitleNoBag(bundle: Bundle = .main) -> String { String(localized: "viewer.title.no_bag", bundle: bundle) }
    static var viewerDetailsHeader: LocalizedStringKey { "viewer.details.header" }
    static func viewerDetailMethod(bundle: Bundle = .main) -> String { String(localized: "viewer.detail.method", bundle: bundle) }
    static func viewerDetailDose(bundle: Bundle = .main) -> String { String(localized: "viewer.detail.dose", bundle: bundle) }
    /// The wheel steps of a machine brew in the viewer (M9-T7).
    static func viewerDetailStrength(bundle: Bundle = .main) -> String { String(localized: "viewer.detail.strength", bundle: bundle) }
    static func viewerDetailAmount(bundle: Bundle = .main) -> String { String(localized: "viewer.detail.amount", bundle: bundle) }
    static func viewerDetailRatio(bundle: Bundle = .main) -> String { String(localized: "viewer.detail.ratio", bundle: bundle) }
    static func viewerDetailTemperature(bundle: Bundle = .main) -> String { String(localized: "viewer.detail.temperature", bundle: bundle) }
    static func viewerDetailGrind(bundle: Bundle = .main) -> String { String(localized: "viewer.detail.grind", bundle: bundle) }
    static var viewerLinksHeader: LocalizedStringKey { "viewer.links.header" }
    static var viewerLinksFooter: LocalizedStringKey { "viewer.links.footer" }
    static var viewerLinkBrew: LocalizedStringKey { "viewer.link.brew" }
    static var viewerLinkBrewHint: LocalizedStringKey { "viewer.link.brew.hint" }
    static var viewerLinkBag: LocalizedStringKey { "viewer.link.bag" }
    static var viewerLinkBagHint: LocalizedStringKey { "viewer.link.bag.hint" }
    static var viewerLinkRecipe: LocalizedStringKey { "viewer.link.recipe" }
    static var viewerLinkRecipeHint: LocalizedStringKey { "viewer.link.recipe.hint" }
    static var viewerDeleteLabel: LocalizedStringKey { "viewer.delete.label" }
    static var viewerDeleteFailed: LocalizedStringKey { "viewer.delete.failed" }

    // Recipe screen reached from the viewer (M2-T43b)
    static var recipeDetailTitle: LocalizedStringKey { "recipe_detail.title" }
    static var recipeDetailBrew: LocalizedStringKey { "recipe_detail.brew" }
    static var recipeDetailBrewHint: LocalizedStringKey { "recipe_detail.brew.hint" }
    static var recipeDetailNotFound: LocalizedStringKey { "recipe_detail.not_found" }

    // Reference recipes (formerly "Starting points", M2-T116) in the recipe list (M2-T47)
    static var recipeListOwnHeader: LocalizedStringKey { "recipe_list.own.header" }
    static var startingPointsTitle: LocalizedStringKey { "starting_points.title" }
    static var startingPointsFooter: LocalizedStringKey { "starting_points.footer" }
    static var startingPointsGroupHint: LocalizedStringKey { "starting_points.group.hint" }
    /// What VoiceOver reads as the value of a method's row; `%@` is the number of recipes.
    static func startingPointsGroupCount(_ count: String, bundle: Bundle = .main) -> String { String(localized: "starting_points.group.count \(count)", bundle: bundle) }
    static var startingPointRowHint: LocalizedStringKey { "starting_point.row.hint" }
    static var startingPointTitle: LocalizedStringKey { "starting_point.title" }
    static var startingPointFooter: LocalizedStringKey { "starting_point.footer" }
    static var startingPointInferredFooter: LocalizedStringKey { "starting_point.inferred.footer" }
    static var startingPointInferredSubject: LocalizedStringKey { "starting_point.inferred.info_subject" }
    static func startingPointFieldDose(bundle: Bundle = .main) -> String { String(localized: "starting_point.field.dose", bundle: bundle) }
    static func startingPointFieldWater(bundle: Bundle = .main) -> String { String(localized: "starting_point.field.water", bundle: bundle) }
    static func startingPointFieldCup(bundle: Bundle = .main) -> String { String(localized: "starting_point.field.cup", bundle: bundle) }
    static func startingPointFieldRatio(bundle: Bundle = .main) -> String { String(localized: "starting_point.field.ratio", bundle: bundle) }
    static func startingPointFieldTemperature(bundle: Bundle = .main) -> String { String(localized: "starting_point.field.temperature", bundle: bundle) }
    static func startingPointFieldTime(bundle: Bundle = .main) -> String { String(localized: "starting_point.field.time", bundle: bundle) }
    static func startingPointFieldGrind(bundle: Bundle = .main) -> String { String(localized: "starting_point.field.grind", bundle: bundle) }
    /// The mark next to a number that was not published for the recipe.
    static func startingPointInferred(bundle: Bundle = .main) -> String { String(localized: "starting_point.inferred", bundle: bundle) }
    /// What VoiceOver reads for such a number; `%@` is the number as it is read.
    static func startingPointInferredSpoken(_ value: String, bundle: Bundle = .main) -> String { String(localized: "starting_point.inferred.spoken \(value)", bundle: bundle) }
    static var startingPointCopy: LocalizedStringKey { "starting_point.copy" }
    static var startingPointCopyHint: LocalizedStringKey { "starting_point.copy.hint" }
    static var startingPointKept: LocalizedStringKey { "starting_point.kept" }
    /// Also the announcement after a copy.
    static func startingPointCopied(bundle: Bundle = .main) -> String { String(localized: "starting_point.copied", bundle: bundle) }
    static var startingPointCopyFailed: LocalizedStringKey { "starting_point.copy_failed" }
    /// The label of the typical ranges the paid Explore screens show (M4).
    static var referenceLabel: LocalizedStringKey { "reference.label" }
    // The taste reference card on the bag screen and the confirm screen (M2-T92, ADR 0050). Placeholders are positional.
    /// Species, origin, process, number of coffees: the group matched on all three.
    static func referenceLevelSpeciesOriginProcess(species: String, origin: String, process: String, count: String) -> String { String(localized: "reference_card.level_sop \(species) \(origin) \(process) \(count)") }
    /// Species, origin, number of coffees: no process group matched.
    static func referenceLevelSpeciesOrigin(species: String, origin: String, count: String) -> String { String(localized: "reference_card.level_so \(species) \(origin) \(count)") }
    /// Species, process, number of coffees: no origin group matched.
    static func referenceLevelSpeciesProcess(species: String, process: String, count: String) -> String { String(localized: "reference_card.level_sp \(species) \(process) \(count)") }
    /// Species, number of coffees: only the species matched.
    static func referenceLevelSpecies(species: String, count: String) -> String { String(localized: "reference_card.level_s \(species) \(count)") }
    /// No species is set: the arabica reference is shown, and the card says so (M2-T97).
    static var referenceAssumedArabica: LocalizedStringKey { "reference_card.assumed_arabica" }
    static var referenceAssumedHint: LocalizedStringKey { "reference_card.assumed_hint" }
    /// Only where the species can be set.
    static var referenceAssumedSetHint: LocalizedStringKey { "reference_card.assumed_set_hint" }
    /// `%@` is the species' label: no reference exists for it.
    static func referenceUnavailable(species: String) -> String { String(localized: "reference_card.unavailable \(species)") }
    static var referenceStandardRobusta: LocalizedStringKey { "reference_card.standard_robusta" }
    static var referenceNote: LocalizedStringKey { "reference_card.note" }
    static var referenceLegend: LocalizedStringKey { "reference_card.legend" }
    static var referenceRoastLabel: LocalizedStringKey { "reference_card.roast_label" }
    static var referenceTendencyHeading: LocalizedStringKey { "reference_card.tendency_heading" }
    /// `%@` is the dimension's label: "Acidity, typical tendency, estimate".
    static func referenceTendencyAccessibility(dimension: String) -> String { String(localized: "reference_card.tendency_accessibility \(dimension)") }
    /// Two adjacent levels: "Medium to High".
    static func referenceTendencySpan(from: String, to: String) -> String { String(localized: "reference_card.tendency_span \(from) \(to)") }
    /// A range beside a criterion: "3.5 to 4.0".
    static func referenceBandRange(low: String, high: String) -> String { String(localized: "reference_band.range \(low) \(high)") }
    /// Spoken when the reference is the assumed arabica one: "assumed arabica reference range 3.5 to 4.0".
    static func referenceBandSpokenAssumed(low: String, high: String) -> String { String(localized: "reference_band.spoken_assumed \(low) \(high)") }
    /// The spoken range of a criterion: "reference range 3.5 to 4.0".
    static func referenceBandSpoken(low: String, high: String) -> String { String(localized: "reference_band.spoken \(low) \(high)") }
    // The criteria diagram (M2-T181).
    /// VoiceOver label of the diagram.
    static var radarLabel: String { String(localized: "radar.label") }
    /// What the info icon on the diagram explains, for VoiceOver's "More about ..." (M2-T198).
    static var radarInfoSubject: LocalizedStringKey { "radar.info.subject" }
    /// Legend entries: the own shape and the community shape.
    static var radarLegendYou: String { String(localized: "radar.legend.you") }
    static var radarLegendCommunity: String { String(localized: "radar.legend.community") }
    /// One criterion of the diagram's spoken value: "Aroma 3.5 of 5" (the score is already spoken on the scale).
    static func radarValueOwn(_ criterion: String, score: String, bundle: Bundle = .main) -> String { String(localized: "radar.value.own \(criterion) \(score)", bundle: bundle) }
    /// "Community Aroma 3.7 of 5".
    static func radarValueCommunity(_ criterion: String, score: String, bundle: Bundle = .main) -> String { String(localized: "radar.value.community \(criterion) \(score)", bundle: bundle) }
    // The title screen (M2-T55): carousel, Cup Shot, Add Brew, last photos.
    static var homeCupShot: LocalizedStringKey { "home.cup_shot" }
    static var homeAddBrew: LocalizedStringKey { "home.add_brew" }
    static var homeCupShotNoCamera: LocalizedStringKey { "home.cup_shot.no_camera" }
    static var homeAddBrewNoBag: LocalizedStringKey { "home.add_brew.no_bag" }
    static var homeAddBrewAllFinished: LocalizedStringKey { "home.add_brew.all_finished" }
    static var homeCupShotHint: LocalizedStringKey { "home.cup_shot.hint" }
    /// The Brew Shot's choice of the one brew the photo belongs to (several brews in the last 20 minutes; M14-T34, a
    /// single choice since M14-T37).
    static var homeCupShotSelectTitle: LocalizedStringKey { "home.cup_shot.select_title" }
    static var homeCupShotSelectNote: LocalizedStringKey { "home.cup_shot.select_note" }
    static var homeCupShotSelectTake: LocalizedStringKey { "home.cup_shot.select_take" }
    /// Also the announcement after a Cup Shot photo was saved.
    static func homeCupShotSaved(bundle: Bundle = .main) -> String { String(localized: "home.cup_shot.saved", bundle: bundle) }
    /// The announcement after a bag was added (M2-T101); `name` is the bag's title on the shelf.
    static func homeBagAdded(_ name: String, bundle: Bundle = .main) -> String { String(localized: "home.bag_added \(name)", bundle: bundle) }
    static var homeCarouselPrevious: LocalizedStringKey { "home.carousel.previous" }
    static var homeCarouselNext: LocalizedStringKey { "home.carousel.next" }
    static var homeCarouselPages: LocalizedStringKey { "home.carousel.pages" }
    static var homeCarouselAdjustHint: LocalizedStringKey { "home.carousel.adjust_hint" }
    static var homeBagTileHint: LocalizedStringKey { "home.bag_tile.hint" }
    static var homeBagTileDefaultHint: LocalizedStringKey { "home.bag_tile.default_hint" }
    static var homeBagMoveUp: LocalizedStringKey { "home.bag_tile.move_up" }
    static var homeBagMoveDown: LocalizedStringKey { "home.bag_tile.move_down" }
    static var homeBagMakeDefault: LocalizedStringKey { "home.bag_tile.make_default" }
    static var homeBagOpen: LocalizedStringKey { "home.bag_tile.open" }
    // The Sources page of Settings (M2-T146).
    static var sourcesTitle: LocalizedStringKey { "sources.title" }
    static var sourcesOpenFoodFactsName: LocalizedStringKey { "sources.open_food_facts.name" }
    static var sourcesOpenFoodFactsData: LocalizedStringKey { "sources.open_food_facts.data" }
    static var sourcesOpenFoodFactsPictures: LocalizedStringKey { "sources.open_food_facts.pictures" }
    static var sourcesLinkOpenDatabase: LocalizedStringKey { "sources.link.odbl" }
    static var sourcesLinkAttributionShareAlike: LocalizedStringKey { "sources.link.cc_by_sa" }
    // CoffeeDB on the Sources page (M7-T17, ADR 0067).
    static var sourcesCoffeeDBName: LocalizedStringKey { "sources.coffeedb.name" }
    static var sourcesCoffeeDBData: LocalizedStringKey { "sources.coffeedb.data" }
    static var sourcesCoffeeDBPictures: LocalizedStringKey { "sources.coffeedb.pictures" }
    static var sourcesLinkCoffeeDB: LocalizedStringKey { "sources.link.coffeedb" }
    // The swipe to the neighbouring bag on the bag screen (M2-T144).
    static var bagPrevious: LocalizedStringKey { "bag.previous" }
    static var bagNext: LocalizedStringKey { "bag.next" }
    static var homePhotoHint: LocalizedStringKey { "home.photo.hint" }
    static var homePhotosHeader: LocalizedStringKey { "home.photos.header" }
    // The home screen's "Your week" card and the rows to all bags (M14-T20, ADR 0089).
    static var homeWeekTitle: LocalizedStringKey { "home.week.title" }
    static var homeWeekBrews: LocalizedStringKey { "home.week.brews" }
    static var homeWeekAverage: LocalizedStringKey { "home.week.average" }
    static var homeWeekTopNote: LocalizedStringKey { "home.week.top_note" }
    static var homeWeekEmpty: LocalizedStringKey { "home.week.empty" }
    static var homeWeekHint: LocalizedStringKey { "home.week.hint" }
    static func homeWeekNone(bundle: Bundle = .main) -> String { String(localized: "home.week.none", bundle: bundle) }
    static var homeAllBags: LocalizedStringKey { "home.all_bags" }
    // "What's new" after an update (M7-T136): the title, the button, the Settings row and the lines of version 0.1.0.
    static var whatsNewTitle: LocalizedStringKey { "whats_new.title" }
    static var whatsNewHideForVersion: LocalizedStringKey { "whats_new.hide_for_version" }
    static var whatsNewGotIt: LocalizedStringKey { "whats_new.got_it" }
    static var settingsWhatsNewRow: LocalizedStringKey { "settings.whats_new" }
    // Test data of TestFlight builds (M7-T144).
    static var settingsTestDataRow: LocalizedStringKey { "settings.test_data" }
    static var testDataTitle: LocalizedStringKey { "test_data.title" }
    static var testDataAdd: LocalizedStringKey { "test_data.add" }
    static var testDataRemove: LocalizedStringKey { "test_data.remove" }
    static var testDataHint: LocalizedStringKey { "test_data.hint" }
    static var testDataRemoveConfirmTitle: LocalizedStringKey { "test_data.remove.confirm.title" }
    static var testDataRemoveConfirmMessage: LocalizedStringKey { "test_data.remove.confirm.message" }
    static var testDataAdded: LocalizedStringKey { "test_data.added" }
    static var testDataAlreadyThere: LocalizedStringKey { "test_data.already_there" }
    static var testDataRemoved: LocalizedStringKey { "test_data.removed" }
    static var testDataFailed: LocalizedStringKey { "test_data.failed" }
    static var testDataLookStart: LocalizedStringKey { "test_data.look.start" }
    static var testDataLookStop: LocalizedStringKey { "test_data.look.stop" }
    static var testDataLookStartOver: LocalizedStringKey { "test_data.look.start_over" }
    static var testDataLookNext: LocalizedStringKey { "test_data.look.next" }
    static var testDataLogCopy: LocalizedStringKey { "test_data.log.copy" }
    static var testDataLogCopied: LocalizedStringKey { "test_data.log.copied" }
    static func testDataLookAllTriedText(bundle: Bundle = .main) -> String { String(localized: "test_data.look.all_tried", bundle: bundle) }
    static func testDataLookCounts(_ offered: String, _ alreadyTested: String, _ new: String, bundle: Bundle = .main) -> String { String(localized: "test_data.look.counts \(offered) \(alreadyTested) \(new)", bundle: bundle) }
    static func testDataLookFailedText(bundle: Bundle = .main) -> String { String(localized: "test_data.look.failed", bundle: bundle) }
    static func testDataLookNoneText(bundle: Bundle = .main) -> String { String(localized: "test_data.look.none", bundle: bundle) }
    static var testDataLookPaid: LocalizedStringKey { "test_data.look.paid" }
    static func testDataLookProgress(_ done: String, _ total: String, bundle: Bundle = .main) -> String { String(localized: "test_data.look.progress \(done) \(total)", bundle: bundle) }
    static func testDataLookFinished(_ done: String, _ total: String, bundle: Bundle = .main) -> String { String(localized: "test_data.look.finished \(done) \(total)", bundle: bundle) }
    static func testDataLookStopped(_ done: String, _ total: String, bundle: Bundle = .main) -> String { String(localized: "test_data.look.stopped \(done) \(total)", bundle: bundle) }
    /// "2 test bags, 9 brews"; the catalog value places the two numbers, both `%@`.
    static func testDataSummary(_ bags: String, _ brews: String, bundle: Bundle = .main) -> String { String(localized: "test_data.summary \(bags) \(brews)", bundle: bundle) }
    /// The "Bag looks" row of the test data screen (M7-T154): the counters since the app started, in fixed text.
    static var testDataLooksTitle: LocalizedStringKey { "test_data.looks.title" }
    static func testDataLooksPictures(_ read: String, _ notRead: String, bundle: Bundle = .main) -> String { String(localized: "test_data.looks.pictures \(read) \(notRead)", bundle: bundle) }
    static func testDataLooksMade(_ good: String, _ fallback: String, _ poor: String, _ couldNotRun: String, bundle: Bundle = .main) -> String { String(localized: "test_data.looks.made \(good) \(fallback) \(poor) \(couldNotRun)", bundle: bundle) }
    static func testDataLooksLast(_ stage: String, bundle: Bundle = .main) -> String { String(localized: "test_data.looks.last \(stage)", bundle: bundle) }
    static func testDataLooksStageNone(bundle: Bundle = .main) -> String { String(localized: "test_data.looks.stage.none", bundle: bundle) }
    static func testDataLooksStageDecode(bundle: Bundle = .main) -> String { String(localized: "test_data.looks.stage.decode", bundle: bundle) }
    static func testDataLooksStageVision(_ code: String, bundle: Bundle = .main) -> String { String(localized: "test_data.looks.stage.vision \(code)", bundle: bundle) }
    static func testDataLooksStageArt(bundle: Bundle = .main) -> String { String(localized: "test_data.looks.stage.art", bundle: bundle) }
    static func testDataLooksStagePixels(bundle: Bundle = .main) -> String { String(localized: "test_data.looks.stage.pixels", bundle: bundle) }
    static func testDataLooksStageCrop(bundle: Bundle = .main) -> String { String(localized: "test_data.looks.stage.crop", bundle: bundle) }
    // The lines of each release of `WhatsNew/WhatsNewNotes.json` (M14-T55); the screen reads them by the file's keys.
    static var whatsNewR1Line1: LocalizedStringKey { "whats_new.r1.line1" }
    static var whatsNewR1Line2: LocalizedStringKey { "whats_new.r1.line2" }
    static var whatsNewR1Line3: LocalizedStringKey { "whats_new.r1.line3" }
    static var whatsNewR1Line4: LocalizedStringKey { "whats_new.r1.line4" }
    static var whatsNewR2Line1: LocalizedStringKey { "whats_new.r2.line1" }
    static var whatsNewR2Line2: LocalizedStringKey { "whats_new.r2.line2" }
    static var whatsNewR2Line3: LocalizedStringKey { "whats_new.r2.line3" }
    static var whatsNewR2Line4: LocalizedStringKey { "whats_new.r2.line4" }
    static var whatsNewR3Line1: LocalizedStringKey { "whats_new.r3.line1" }
    static var whatsNewR3Line2: LocalizedStringKey { "whats_new.r3.line2" }
    static var whatsNewR4Line1: LocalizedStringKey { "whats_new.r4.line1" }
    static var whatsNewR4Line2: LocalizedStringKey { "whats_new.r4.line2" }
    static var whatsNewR4Line3: LocalizedStringKey { "whats_new.r4.line3" }
    static var whatsNewR5Line1: LocalizedStringKey { "whats_new.r5.line1" }
    static var whatsNewR5Line2: LocalizedStringKey { "whats_new.r5.line2" }
    static var whatsNewR6Line1: LocalizedStringKey { "whats_new.r6.line1" }
    static var whatsNewR6Line2: LocalizedStringKey { "whats_new.r6.line2" }
    static var whatsNewR7Line1: LocalizedStringKey { "whats_new.r7.line1" }
    static var whatsNewR7Line2: LocalizedStringKey { "whats_new.r7.line2" }
    static var whatsNewR8Line1: LocalizedStringKey { "whats_new.r8.line1" }
    static var whatsNewR8Line2: LocalizedStringKey { "whats_new.r8.line2" }
    static var whatsNewR9Line1: LocalizedStringKey { "whats_new.r9.line1" }
    static var whatsNewR9Line2: LocalizedStringKey { "whats_new.r9.line2" }
    static var whatsNewR10Line1: LocalizedStringKey { "whats_new.r10.line1" }
    static var whatsNewR10Line2: LocalizedStringKey { "whats_new.r10.line2" }
    static var whatsNewR11Line1: LocalizedStringKey { "whats_new.r11.line1" }
    static var whatsNewR11Line2: LocalizedStringKey { "whats_new.r11.line2" }
    static var whatsNewR12Line1: LocalizedStringKey { "whats_new.r12.line1" }
    static var whatsNewR12Line2: LocalizedStringKey { "whats_new.r12.line2" }
    static var whatsNewR13Line1: LocalizedStringKey { "whats_new.r13.line1" }
    static var whatsNewR13Line2: LocalizedStringKey { "whats_new.r13.line2" }
    static var whatsNewR14Line1: LocalizedStringKey { "whats_new.r14.line1" }
    static var whatsNewR14Line2: LocalizedStringKey { "whats_new.r14.line2" }
    static var whatsNewR15Line1: LocalizedStringKey { "whats_new.r15.line1" }
    static var whatsNewR15Line2: LocalizedStringKey { "whats_new.r15.line2" }
    static var whatsNewR16Line1: LocalizedStringKey { "whats_new.r16.line1" }
    static var whatsNewR16Line2: LocalizedStringKey { "whats_new.r16.line2" }
    static var whatsNewR17Line1: LocalizedStringKey { "whats_new.r17.line1" }
    static var whatsNewR17Line2: LocalizedStringKey { "whats_new.r17.line2" }
    static var whatsNewR18Line1: LocalizedStringKey { "whats_new.r18.line1" }
    static var whatsNewR18Line2: LocalizedStringKey { "whats_new.r18.line2" }
    static var whatsNewR19Line1: LocalizedStringKey { "whats_new.r19.line1" }
    static var whatsNewR19Line2: LocalizedStringKey { "whats_new.r19.line2" }
    static var whatsNewR20Line1: LocalizedStringKey { "whats_new.r20.line1" }
    static var whatsNewR20Line2: LocalizedStringKey { "whats_new.r20.line2" }
    static var whatsNewR21Line1: LocalizedStringKey { "whats_new.r21.line1" }
    static var whatsNewR21Line2: LocalizedStringKey { "whats_new.r21.line2" }
    static var whatsNewR22Line1: LocalizedStringKey { "whats_new.r22.line1" }
    static var whatsNewR22Line2: LocalizedStringKey { "whats_new.r22.line2" }
    static var whatsNewR23Line1: LocalizedStringKey { "whats_new.r23.line1" }
    static var whatsNewR23Line2: LocalizedStringKey { "whats_new.r23.line2" }
    static var whatsNewR24Line1: LocalizedStringKey { "whats_new.r24.line1" }
    static var whatsNewR24Line2: LocalizedStringKey { "whats_new.r24.line2" }
    static var whatsNewR24Line3: LocalizedStringKey { "whats_new.r24.line3" }
    static var whatsNewR25Line1: LocalizedStringKey { "whats_new.r25.line1" }
    static var whatsNewR25Line2: LocalizedStringKey { "whats_new.r25.line2" }
    static var whatsNewR26Line1: LocalizedStringKey { "whats_new.r26.line1" }
    static var whatsNewR26Line2: LocalizedStringKey { "whats_new.r26.line2" }
    static var whatsNewR26Line3: LocalizedStringKey { "whats_new.r26.line3" }
    static var whatsNewR27Line1: LocalizedStringKey { "whats_new.r27.line1" }
    static var whatsNewR27Line2: LocalizedStringKey { "whats_new.r27.line2" }
    static var whatsNewR28Line1: LocalizedStringKey { "whats_new.r28.line1" }
    static var whatsNewR28Line2: LocalizedStringKey { "whats_new.r28.line2" }
    static var whatsNewR29Line1: LocalizedStringKey { "whats_new.r29.line1" }
    static var whatsNewR29Line2: LocalizedStringKey { "whats_new.r29.line2" }
    static var whatsNewR30Line1: LocalizedStringKey { "whats_new.r30.line1" }
    static var whatsNewR30Line2: LocalizedStringKey { "whats_new.r30.line2" }
    static var whatsNewR31Line1: LocalizedStringKey { "whats_new.r31.line1" }
    static var whatsNewR31Line2: LocalizedStringKey { "whats_new.r31.line2" }
    static var whatsNewR32Line1: LocalizedStringKey { "whats_new.r32.line1" }
    static var whatsNewR32Line2: LocalizedStringKey { "whats_new.r32.line2" }
    static var whatsNewR33Line1: LocalizedStringKey { "whats_new.r33.line1" }
    static var whatsNewR33Line2: LocalizedStringKey { "whats_new.r33.line2" }
    static var whatsNewR34Line1: LocalizedStringKey { "whats_new.r34.line1" }
    static var whatsNewR34Line2: LocalizedStringKey { "whats_new.r34.line2" }
    static var whatsNewR35Line1: LocalizedStringKey { "whats_new.r35.line1" }
    static var whatsNewR35Line2: LocalizedStringKey { "whats_new.r35.line2" }
    static var whatsNewR35Line3: LocalizedStringKey { "whats_new.r35.line3" }
    static var whatsNewR35Line4: LocalizedStringKey { "whats_new.r35.line4" }
    static var whatsNewR36Line1: LocalizedStringKey { "whats_new.r36.line1" }
    static var whatsNewR36Line2: LocalizedStringKey { "whats_new.r36.line2" }
    static var whatsNewR37Line1: LocalizedStringKey { "whats_new.r37.line1" }
    static var whatsNewR37Line2: LocalizedStringKey { "whats_new.r37.line2" }
    static var whatsNewR38Line1: LocalizedStringKey { "whats_new.r38.line1" }
    static var whatsNewR38Line2: LocalizedStringKey { "whats_new.r38.line2" }
    static var whatsNewR39Line1: LocalizedStringKey { "whats_new.r39.line1" }
    static var whatsNewR39Line2: LocalizedStringKey { "whats_new.r39.line2" }
    static var whatsNewR40Line1: LocalizedStringKey { "whats_new.r40.line1" }
    static var whatsNewR40Line2: LocalizedStringKey { "whats_new.r40.line2" }
    static var whatsNewR41Line1: LocalizedStringKey { "whats_new.r41.line1" }
    static var whatsNewR41Line2: LocalizedStringKey { "whats_new.r41.line2" }
    static var whatsNewR42Line1: LocalizedStringKey { "whats_new.r42.line1" }
    static var whatsNewR42Line2: LocalizedStringKey { "whats_new.r42.line2" }
    static var whatsNewR43Line1: LocalizedStringKey { "whats_new.r43.line1" }
    static var whatsNewR43Line2: LocalizedStringKey { "whats_new.r43.line2" }
    static var whatsNewR44Line1: LocalizedStringKey { "whats_new.r44.line1" }
    static var whatsNewR44Line2: LocalizedStringKey { "whats_new.r44.line2" }
    static var whatsNewR45Line1: LocalizedStringKey { "whats_new.r45.line1" }
    static var whatsNewR45Line2: LocalizedStringKey { "whats_new.r45.line2" }
    static var whatsNewR45Line3: LocalizedStringKey { "whats_new.r45.line3" }
    static var whatsNewR46Line1: LocalizedStringKey { "whats_new.r46.line1" }
    static var whatsNewR46Line2: LocalizedStringKey { "whats_new.r46.line2" }
    static var whatsNewR47Line1: LocalizedStringKey { "whats_new.r47.line1" }
    static var whatsNewR47Line2: LocalizedStringKey { "whats_new.r47.line2" }
    static var whatsNewR48Line1: LocalizedStringKey { "whats_new.r48.line1" }
    static var whatsNewR48Line2: LocalizedStringKey { "whats_new.r48.line2" }
    // The four headings of Settings (M14-T22).
    static var settingsGroupYourData: LocalizedStringKey { "settings.group.your_data" }
    static var settingsGroupPrivacy: LocalizedStringKey { "settings.group.privacy" }
    static var settingsGroupSubscription: LocalizedStringKey { "settings.group.subscription" }
    static var settingsGroupAbout: LocalizedStringKey { "settings.group.about" }
    /// What VoiceOver reads for the "Your week" card: the three numbers with their names, or the invitation.
    static func homeWeekSpoken(_ brews: String, _ average: String, _ note: String, bundle: Bundle = .main) -> String { String(localized: "home.week.spoken \(brews) \(average) \(note)", bundle: bundle) }
    static func homeWeekEmptySpoken(bundle: Bundle = .main) -> String { String(localized: "home.week.empty_spoken", bundle: bundle) }
    static func homePhotoCaption(_ method: String, day: String, bundle: Bundle = .main) -> String { String(localized: "home.photo.caption \(method) \(day)", bundle: bundle) }
    static func homeAddBrewHint(_ bag: String, bundle: Bundle = .main) -> String { String(localized: "home.add_brew.hint \(bag)", bundle: bundle) }
    // The Add Brew pill names its bag (M14-T3): what VoiceOver reads, "Add Brew, <bag>" (without a bag `homeAddBrew` alone).
    static func homeAddBrewWithBag(_ bag: String, bundle: Bundle = .main) -> String { String(localized: "home.add_brew.with_bag \(bag)", bundle: bundle) }
    static func homeCarouselPosition(_ position: String, of count: String, bundle: Bundle = .main) -> String { String(localized: "home.carousel.position \(position) \(count)", bundle: bundle) }
    // Nearby roasters and coffee shops (M2-T73b).
    static var nearbyRoastersHeader: LocalizedStringKey { "nearby.roasters.header" }
    static var nearbyCoffeeShopsHeader: LocalizedStringKey { "nearby.coffee_shops.header" }
    static var nearbySearching: LocalizedStringKey { "nearby.searching" }
    static var nearbyFailedOffline: LocalizedStringKey { "nearby.failed.offline" }
    static var nearbyFailedThrottled: LocalizedStringKey { "nearby.failed.throttled" }
    static var nearbyFailedUnavailable: LocalizedStringKey { "nearby.failed.unavailable" }
    static var nearbyRetry: LocalizedStringKey { "nearby.retry" }
    static var nearbyPermissionMessage: LocalizedStringKey { "nearby.permission.message" }
    static var nearbyPermissionShort: LocalizedStringKey { "nearby.permission.short" }
    static var nearbyPermissionSubject: LocalizedStringKey { "nearby.permission.subject" }
    static var nearbyPermissionButton: LocalizedStringKey { "nearby.permission.button" }
    static var nearbyPermissionHintAsk: LocalizedStringKey { "nearby.permission.hint_ask" }
    static var nearbyPermissionHintSettings: LocalizedStringKey { "nearby.permission.hint_settings" }
    static var nearbyNoteButton: LocalizedStringKey { "nearby.note.button" }
    static var nearbyRoasterTileHint: LocalizedStringKey { "nearby.roaster_tile.hint" }
    static func nearbyRoasterSource(_ distance: String, bundle: Bundle = .main) -> String { String(localized: "nearby.roaster_tile.source \(distance)", bundle: bundle) }
    static func nearbyRoasterSourceTown(_ distance: String, bundle: Bundle = .main) -> String { String(localized: "nearby.roaster_tile.source_town \(distance)", bundle: bundle) }
    static var nearbyTileHint: LocalizedStringKey { "nearby.tile.hint" }
    static var nearbyTileHintSheet: LocalizedStringKey { "nearby.tile.hint_sheet" }
    /// The fixed roaster search phrase in the app's language (not typed by the user).
    static func nearbyRoasterPhrase(bundle: Bundle = .main) -> String { String(localized: "nearby.roaster_phrase", bundle: bundle) }
    /// The second fixed roaster phrase (M14-T70); searched in both languages, never typed.
    static func nearbyRoasterPhraseAlt(bundle: Bundle = .main) -> String { String(localized: "nearby.roaster_phrase_alt", bundle: bundle) }
    /// The website link row of a nearby place (M14-T71): its label and hint.
    static var nearbyWebsiteLabel: LocalizedStringKey { "nearby.website.label" }
    static var nearbyWebsiteHint: LocalizedStringKey { "nearby.website.hint" }
    /// Settings > Brewing methods (M9-T5, ADR 0071): the row and title, the master switch and what it means.
    static var settingsMethodsTitle: LocalizedStringKey { "settings.methods.title" }
    static var settingsMethodsAllAdvanced: LocalizedStringKey { "settings.methods.all_advanced" }
    static var settingsMethodsFooter: LocalizedStringKey { "settings.methods.footer" }
    static var settingsNearbyToggle: LocalizedStringKey { "settings.nearby.toggle" }
    static var settingsNearbyRoasterRadius: LocalizedStringKey { "settings.nearby.roaster_radius" }
    static var settingsNearbyNearMeDistance: LocalizedStringKey { "settings.nearby.near_me_distance" }
    static var settingsNearbyCoffeeShopRadius: LocalizedStringKey { "settings.nearby.coffee_shop_radius" }
    static var settingsNearbyFooter: LocalizedStringKey { "settings.nearby.footer" }
    // Private notes (M4-T20).
    static var noteHeader: LocalizedStringKey { "note.header" }
    static var noteAdd: LocalizedStringKey { "note.add" }
    static var noteAddHint: LocalizedStringKey { "note.add.hint" }
    static var noteRowLabel: LocalizedStringKey { "note.row.label" }
    static var noteRowEditHint: LocalizedStringKey { "note.row.edit_hint" }
    static var noteRowReadHint: LocalizedStringKey { "note.row.read_hint" }
    static var noteValueNone: LocalizedStringKey { "note.value.none" }
    static var noteUpgrade: LocalizedStringKey { "note.upgrade" }
    static var noteLoadFailed: LocalizedStringKey { "note.load_failed" }
    // The person's own name and maker for a bag (M2-T128, ADR 0058).
    static var bagNameHeader: LocalizedStringKey { "bag_name.header" }
    static var bagMakerHeader: LocalizedStringKey { "bag_maker.header" }
    static var bagNameSheetTitle: LocalizedStringKey { "bag_name.sheet_title" }
    static var bagNameEdit: LocalizedStringKey { "bag_name.edit" }
    static var bagNameFieldLabel: LocalizedStringKey { "bag_name.field.label" }
    static var bagNameFieldPrompt: LocalizedStringKey { "bag_name.field.prompt" }
    static var bagNameClear: LocalizedStringKey { "bag_name.clear" }
    static var bagMakerFieldLabel: LocalizedStringKey { "bag_maker.field.label" }
    static var bagMakerFieldPrompt: LocalizedStringKey { "bag_maker.field.prompt" }
    static var bagMakerClear: LocalizedStringKey { "bag_maker.clear" }
    static var bagNamePlaceholderTitle: LocalizedStringKey { "bag_name.placeholder_title" }
    static var bagNameRequired: LocalizedStringKey { "bag_name.required" }
    static var bagNameDeviceInfo: LocalizedStringKey { "bag_name.device_info" }
    static var bagNameTooLong: LocalizedStringKey { "bag_name.too_long" }
    static var bagNameCounterLabel: LocalizedStringKey { "bag_name.counter.label" }
    static func bagNameCounter(_ count: String, _ limit: String) -> String { String(localized: "bag_name.counter \(count) \(limit)") }
    static func bagNameCounterSpoken(_ count: String, _ limit: String) -> String { String(localized: "bag_name.counter.spoken \(count) \(limit)") }
    static func bagNameCatalogue(_ name: String) -> String { String(localized: "bag_name.catalogue \(name)") }
    static func bagMakerCatalogue(_ maker: String) -> String { String(localized: "bag_maker.catalogue \(maker)") }
    // A coffee picked from CoffeeDB and its roaster on the bean screens (M7-T16, ADR 0053 point 6, ADR 0067).
    static var catalogueCoffeeHeader: LocalizedStringKey { "catalogue.header.coffee" }
    static var catalogueRoasterHeader: LocalizedStringKey { "catalogue.header.roaster" }
    static var catalogueCoffee: LocalizedStringKey { "catalogue.coffee" }
    /// The per-record credit CoffeeDB's terms ask for, linked to the record's page on coffeedb.pro.
    static var catalogueCredit: LocalizedStringKey { "catalogue.credit" }
    static func catalogueCreditText(bundle: Bundle = .main) -> String { String(localized: "catalogue.credit.inline", bundle: bundle) }
    static var catalogueCoffeeCreditHint: LocalizedStringKey { "catalogue.coffee_credit.hint" }
    static var catalogueRoasterCreditHint: LocalizedStringKey { "catalogue.roaster_credit.hint" }
    static var catalogueWebsite: LocalizedStringKey { "catalogue.website" }
    static var catalogueWebsiteHint: LocalizedStringKey { "catalogue.website.hint" }
    /// VoiceOver's "Roaster, <name>" and "Roaster, <name>, <city>". `bundle` is the app bundle; tests pass a language's `.lproj`.
    static func catalogueRoasterAccessibility(name: String, bundle: Bundle = .main) -> String { String(localized: "catalogue.roaster.accessibility \(name)", bundle: bundle) }
    static func catalogueRoasterCityAccessibility(name: String, city: String, bundle: Bundle = .main) -> String { String(localized: "catalogue.roaster.accessibility_city \(name) \(city)", bundle: bundle) }
    // The pick flow of a bag without a barcode: country, roaster, coffee (M7-T27, ADR 0067).
    static var cataloguePickEntry: LocalizedStringKey { "catalogue_pick.entry" }
    static var cataloguePickEntryHint: LocalizedStringKey { "catalogue_pick.entry.hint" }
    static var cataloguePickCountriesTitle: LocalizedStringKey { "catalogue_pick.countries.title" }
    static var cataloguePickCountriesCreditHint: LocalizedStringKey { "catalogue_pick.countries.credit_hint" }
    static var cataloguePickLoading: LocalizedStringKey { "catalogue_pick.loading" }
    static var cataloguePickLoadingMore: LocalizedStringKey { "catalogue_pick.loading_more" }
    static var cataloguePickIndexLabel: LocalizedStringKey { "catalogue_pick.index.label" }
    static var cataloguePickRecent: LocalizedStringKey { "catalogue_pick.recent" }
    static var cataloguePickListUnreachable: LocalizedStringKey { "catalogue_pick.list.unreachable" }
    static var cataloguePickListUnavailable: LocalizedStringKey { "catalogue_pick.list.unavailable" }
    static var cataloguePickCoffeeUnreachable: LocalizedStringKey { "catalogue_pick.coffee.unreachable" }
    static var cataloguePickCoffeeUnavailable: LocalizedStringKey { "catalogue_pick.coffee.unavailable" }
    // Browse: the two buttons of a coffee row and the coffee page (M7-T95, ADR 0072).
    static var catalogueCoffeeLearnMore: LocalizedStringKey { "catalogue.coffee.learn_more" }
    static var catalogueCoffeeAddToShelf: LocalizedStringKey { "catalogue.coffee.add_to_shelf" }
    static var catalogueCoffeeAddToShelfHint: LocalizedStringKey { "catalogue.coffee.add_to_shelf.hint" }
    static func catalogueCoffeeLearnMoreSpoken(_ coffee: String, bundle: Bundle = .main) -> String { String(localized: "catalogue.coffee.learn_more_spoken \(coffee)", bundle: bundle) }
    static func catalogueCoffeeAddToShelfSpoken(_ coffee: String, bundle: Bundle = .main) -> String { String(localized: "catalogue.coffee.add_to_shelf_spoken \(coffee)", bundle: bundle) }
    /// "Buy now" on a coffee's page (M14-T73): the button, its hint and its VoiceOver label with the coffee's name.
    static var catalogueCoffeeBuyNow: LocalizedStringKey { "catalogue.coffee.buy_now" }
    static var catalogueCoffeeBuyNowHint: LocalizedStringKey { "catalogue.coffee.buy_now.hint" }
    static func catalogueCoffeeBuyNowSpoken(_ coffee: String, bundle: Bundle = .main) -> String { String(localized: "catalogue.coffee.buy_now_spoken \(coffee)", bundle: bundle) }
    static var cataloguePickNoRoasters: LocalizedStringKey { "catalogue_pick.no_roasters" }
    static var cataloguePickNoCoffees: LocalizedStringKey { "catalogue_pick.no_coffees" }
    static var noteEditorTitle: LocalizedStringKey { "note.editor.title" }
    static var noteEditorTextLabel: LocalizedStringKey { "note.editor.text_label" }
    static var noteCancel: LocalizedStringKey { "note.cancel" }
    /// The Cancel button of every confirmation of a deletion or another irreversible step (M2-T113).
    static var commonCancel: LocalizedStringKey { "common.cancel" }
    static var noteClose: LocalizedStringKey { "note.close" }
    static var noteSave: LocalizedStringKey { "note.save" }
    static var noteKeyboardDone: LocalizedStringKey { "note.keyboard_done" }
    static var noteDelete: LocalizedStringKey { "note.delete" }
    static var noteDeleteConfirmTitle: LocalizedStringKey { "note.delete.confirm_title" }
    static var noteDeleteConfirm: LocalizedStringKey { "note.delete.confirm" }
    static var noteDeleteConfirmMessage: LocalizedStringKey { "note.delete.confirm_message" }
    static var noteSaveFailed: LocalizedStringKey { "note.save_failed" }
    static var noteDeleteFailed: LocalizedStringKey { "note.delete_failed" }
    static var noteCounterLabel: LocalizedStringKey { "note.counter.label" }
    static func noteCounter(_ count: String, _ limit: String) -> String { String(localized: "note.counter \(count) \(limit)") }
    static func noteCounterSpoken(_ count: String, _ limit: String) -> String { String(localized: "note.counter.spoken \(count) \(limit)") }
    static func noteTooLong(_ over: String) -> String { String(localized: "note.too_long \(over)") }
    // Paywall, trial banner and the subscription row of Settings (M4-T22).
    static var paywallTitle: LocalizedStringKey { "paywall.title" }
    static var paywallIntroTitle: LocalizedStringKey { "paywall.intro.title" }
    static var paywallIntroBody: LocalizedStringKey { "paywall.intro.body" }
    static var paywallCoverage: LocalizedStringKey { "paywall.coverage" }
    static var paywallFeaturesPersonal: LocalizedStringKey { "paywall.features.personal" }
    static var paywallFeaturesCommunity: LocalizedStringKey { "paywall.features.community" }
    static var paywallFeatureDialIn: String { String(localized: "paywall.feature.dial_in") }
    static var paywallFeaturePrivateNotes: String { String(localized: "paywall.feature.private_notes") }
    static var paywallFeatureCoffeeYear: String { String(localized: "paywall.feature.coffee_year") }
    static var paywallFeatureCommunityAverages: String { String(localized: "paywall.feature.community_averages") }
    static var paywallFeatureRankings: String { String(localized: "paywall.feature.rankings") }
    static var paywallFeatureFreshnessReminders: String { String(localized: "paywall.feature.freshness_reminders") }
    static var paywallFeatureDialInSentence: String { String(localized: "paywall.feature.dial_in.sentence") }
    static var paywallFeaturePrivateNotesSentence: String { String(localized: "paywall.feature.private_notes.sentence") }
    static var paywallFeatureCoffeeYearSentence: String { String(localized: "paywall.feature.coffee_year.sentence") }
    static var paywallFeatureCommunityAveragesSentence: String { String(localized: "paywall.feature.community_averages.sentence") }
    static var paywallFeatureRankingsSentence: String { String(localized: "paywall.feature.rankings.sentence") }
    static var paywallFeatureFreshnessRemindersSentence: String { String(localized: "paywall.feature.freshness_reminders.sentence") }
    static var paywallSituationTrial: LocalizedStringKey { "paywall.situation.trial" }
    static func paywallSituationTrialDays(_ value: String) -> String { String(localized: "paywall.situation.trial_days \(value)") }
    static var paywallSituationFree: LocalizedStringKey { "paywall.situation.free" }
    static var paywallSituationSubscribed: LocalizedStringKey { "paywall.situation.subscribed" }
    static var paywallLoading: LocalizedStringKey { "paywall.loading" }
    static var paywallUnavailable: LocalizedStringKey { "paywall.unavailable" }
    static func paywallSubscribeYear(_ value: String) -> String { String(localized: "paywall.subscribe.year \(value)") }
    static func paywallSubscribeMonth(_ value: String) -> String { String(localized: "paywall.subscribe.month \(value)") }
    static func paywallRenewalYear(_ value: String) -> String { String(localized: "paywall.renewal.year \(value)") }
    static func paywallRenewalMonth(_ value: String) -> String { String(localized: "paywall.renewal.month \(value)") }
    static var paywallTerms: LocalizedStringKey { "paywall.terms" }
    static var paywallRestore: LocalizedStringKey { "paywall.restore" }
    static var paywallTermsLink: LocalizedStringKey { "paywall.terms_link" }
    static var paywallPrivacyLink: LocalizedStringKey { "paywall.privacy_link" }
    static var paywallLinkUnavailable: LocalizedStringKey { "paywall.link_unavailable" }
    static var paywallNotNow: LocalizedStringKey { "paywall.not_now" }
    static var paywallNoticeNotConfirmed: LocalizedStringKey { "paywall.notice.not_confirmed" }
    static var paywallNoticeRefused: LocalizedStringKey { "paywall.notice.refused" }
    static var paywallNoticePending: LocalizedStringKey { "paywall.notice.pending" }
    static var paywallNoticeFailed: LocalizedStringKey { "paywall.notice.failed" }
    static var paywallNoticeNothingToRestore: LocalizedStringKey { "paywall.notice.nothing_to_restore" }
    static var upgradeEntryHint: LocalizedStringKey { "upgrade_entry.hint" }
    // My coffee year (M12-T24, paid).
    static var coffeeYearTitle: LocalizedStringKey { "coffee_year.title" }
    static var coffeeYearOpen: LocalizedStringKey { "coffee_year.open" }
    static var coffeeYearOpenHint: LocalizedStringKey { "coffee_year.open.hint" }
    static var coffeeYearLocked: LocalizedStringKey { "coffee_year.locked" }
    static var coffeeYearPicker: LocalizedStringKey { "coffee_year.picker" }
    static var coffeeYearEmpty: LocalizedStringKey { "coffee_year.empty" }
    static var coffeeYearCupsHeader: LocalizedStringKey { "coffee_year.cups.header" }
    static var coffeeYearCupsTotal: LocalizedStringKey { "coffee_year.cups.total" }
    static var coffeeYearMonthAxis: LocalizedStringKey { "coffee_year.month_axis" }
    static var coffeeYearCupsAxis: LocalizedStringKey { "coffee_year.cups_axis" }
    static func coffeeYearCupsSummary(_ total: String, _ month: String, _ cups: String, bundle: Bundle = .main) -> String { String(localized: "coffee_year.cups.summary \(total) \(month) \(cups)", bundle: bundle) }
    static func coffeeYearCupsSummaryNone(bundle: Bundle = .main) -> String { String(localized: "coffee_year.cups.summary_none", bundle: bundle) }
    static var coffeeYearTasteHeader: LocalizedStringKey { "coffee_year.taste.header" }
    static var coffeeYearCriterion: LocalizedStringKey { "coffee_year.criterion" }
    static var coffeeYearTasteFooter: LocalizedStringKey { "coffee_year.taste.footer" }
    static func coffeeYearTasteSummary(_ criterion: String, _ highMonth: String, _ high: String, _ lowMonth: String, _ low: String, bundle: Bundle = .main) -> String { String(localized: "coffee_year.taste.summary \(criterion) \(highMonth) \(high) \(lowMonth) \(low)", bundle: bundle) }
    static func coffeeYearTasteSummaryOne(_ criterion: String, _ month: String, _ value: String, bundle: Bundle = .main) -> String { String(localized: "coffee_year.taste.summary_one \(criterion) \(month) \(value)", bundle: bundle) }
    static func coffeeYearTasteSummaryNone(_ criterion: String, bundle: Bundle = .main) -> String { String(localized: "coffee_year.taste.summary_none \(criterion)", bundle: bundle) }
    static var coffeeYearBestHeader: LocalizedStringKey { "coffee_year.best.header" }
    static var coffeeYearCostHeader: LocalizedStringKey { "coffee_year.cost.header" }
    static var coffeeYearCostYear: LocalizedStringKey { "coffee_year.cost.year" }
    static var coffeeYearCostNone: LocalizedStringKey { "coffee_year.cost.none" }
    static var coffeeYearCostFooter: LocalizedStringKey { "coffee_year.cost.footer" }
    static func coffeeYearCostRange(_ low: String, _ high: String, bundle: Bundle = .main) -> String { String(localized: "coffee_year.cost.range \(low) \(high)", bundle: bundle) }
    static func coffeeYearCostFrom(_ low: String, bundle: Bundle = .main) -> String { String(localized: "coffee_year.cost.from \(low)", bundle: bundle) }
    // Share images (M12-T25).
    static var shareYearTitle: String { String(localized: "share.year.title") }
    static func shareYearCups(_ cups: String) -> String { String(localized: "share.year.cups \(cups)") }
    static func shareScoreOf(_ value: String, _ maximum: String) -> String { String(localized: "share.score_of \(value) \(maximum)") }
    static var shareRatingTitle: String { String(localized: "share.card.title") }
    static func shareRatedBrews(_ brews: String) -> String { String(localized: "share.rated_brews \(brews)") }
    static var shareHint: LocalizedStringKey { "share.hint" }
    static var shareMaking: LocalizedStringKey { "share.making" }
    static var coffeeYearShare: LocalizedStringKey { "coffee_year.share" }
    static var bagShareRating: LocalizedStringKey { "bag.share_rating" }
    static var dialInNextTimeTitle: LocalizedStringKey { "dial_in.next_time.title" }
    static var dialInNextTimeNote: LocalizedStringKey { "dial_in.next_time.note" }
    static var dialInNextTimeLocked: LocalizedStringKey { "dial_in.next_time.locked" }
    static func trialBannerDays(_ value: String) -> String { String(localized: "trial_banner.days \(value)") }
    static func trialBannerIncluded(_ value: String) -> String { String(localized: "trial_banner.included \(value)") }
    static var trialBannerEndingTitle: LocalizedStringKey { "trial_banner.ending.title" }
    static func trialBannerEndingBody(_ value: String) -> String { String(localized: "trial_banner.ending.body \(value)") }
    static var trialBannerStayFree: LocalizedStringKey { "trial_banner.stay_free" }
    static var trialBannerStayFreeHint: LocalizedStringKey { "trial_banner.stay_free.hint" }
    static var trialBannerViewPlans: LocalizedStringKey { "trial_banner.view_plans" }
    static var trialBannerViewPlansHint: LocalizedStringKey { "trial_banner.view_plans.hint" }
    static var trialBannerHide: LocalizedStringKey { "trial_banner.hide" }
    static var trialBannerHideHint: LocalizedStringKey { "trial_banner.hide.hint" }
    // M2-T124: the welcome screen and the explainer video row of Settings.
    static var welcomeTitle: LocalizedStringKey { "welcome.title" }
    static var welcomeClose: LocalizedStringKey { "welcome.close" }
    static var welcomeFirstMonthTitle: LocalizedStringKey { "welcome.first_month.title" }
    static var welcomeFirstMonthBody: LocalizedStringKey { "welcome.first_month.body" }
    static var welcomeTrialTitle: LocalizedStringKey { "welcome.trial.title" }
    static var welcomeTrialBody: LocalizedStringKey { "welcome.trial.body" }
    static var welcomeAfterTrialTitle: LocalizedStringKey { "welcome.after_trial.title" }
    static var welcomeAfterTrialBody: LocalizedStringKey { "welcome.after_trial.body" }
    static var welcomeSubscribedTitle: LocalizedStringKey { "welcome.subscribed.title" }
    static var welcomeSubscribedBody: LocalizedStringKey { "welcome.subscribed.body" }
    static var welcomeAfterwardsTitle: LocalizedStringKey { "welcome.afterwards.title" }
    static var welcomeWaysTitle: LocalizedStringKey { "welcome.ways.title" }
    static var welcomeFreeTitle: LocalizedStringKey { "welcome.free.title" }
    static var welcomeFreeBody: LocalizedStringKey { "welcome.free.body" }
    static var welcomeSubscriptionTitle: LocalizedStringKey { "welcome.subscription.title" }
    static var welcomeSubscriptionBody: LocalizedStringKey { "welcome.subscription.body" }
    // M14-T10: the welcome's row in Settings (the sheet itself shows once).
    static var settingsWelcomeRow: LocalizedStringKey { "settings.welcome.row" }
    static var settingsWelcomeRowHint: LocalizedStringKey { "settings.welcome.row.hint" }
    static var welcomeWatchVideo: LocalizedStringKey { "welcome.watch_video" }
    static var welcomeWatchVideoHint: LocalizedStringKey { "welcome.watch_video.hint" }
    static var settingsSubscriptionState: LocalizedStringKey { "settings.subscription.state" }
    static var settingsSubscriptionStateTrial: LocalizedStringKey { "settings.subscription.state.trial" }
    static var settingsSubscriptionStateSubscribed: LocalizedStringKey { "settings.subscription.state.subscribed" }
    static var settingsSubscriptionStateExpired: LocalizedStringKey { "settings.subscription.state.expired" }
    static var settingsSubscriptionStateFree: LocalizedStringKey { "settings.subscription.state.free" }
    static func settingsSubscriptionTrialEnds(_ value: String) -> String { String(localized: "settings.subscription.trial_ends \(value)") }
    static func settingsSubscriptionActiveUntil(_ value: String) -> String { String(localized: "settings.subscription.active_until \(value)") }
    static func settingsSubscriptionEndedOn(_ value: String) -> String { String(localized: "settings.subscription.ended_on \(value)") }
    static var settingsSubscriptionManage: LocalizedStringKey { "settings.subscription.manage" }
    static var settingsSubscriptionManageHint: LocalizedStringKey { "settings.subscription.manage.hint" }
    static var settingsSubscriptionPlans: LocalizedStringKey { "settings.subscription.plans" }
    static var settingsSubscriptionPlansHint: LocalizedStringKey { "settings.subscription.plans.hint" }
    static var settingsSubscriptionRestored: LocalizedStringKey { "settings.subscription.restored" }
    static var settingsSubscriptionFooter: LocalizedStringKey { "settings.subscription.footer" }
    static var settingsNotesRow: LocalizedStringKey { "settings.notes.row" }
    static var settingsNotesFooter: LocalizedStringKey { "settings.notes.footer" }
    static var settingsFeedbackRow: LocalizedStringKey { "settings.feedback.row" }
    static var settingsFeedbackFooter: LocalizedStringKey { "settings.feedback.footer" }
    static var settingsRateRow: LocalizedStringKey { "settings.rate.row" }
    static var settingsRateHint: LocalizedStringKey { "settings.rate.hint" }
    static var feedbackTitle: LocalizedStringKey { "feedback.title" }
    static var feedbackNotice: LocalizedStringKey { "feedback.notice" }
    static var feedbackOperatorReads: LocalizedStringKey { "feedback.operator_reads" }
    static var feedbackTopicLabel: LocalizedStringKey { "feedback.topic.label" }
    static var feedbackSatisfactionLabel: LocalizedStringKey { "feedback.satisfaction.label" }
    static var feedbackSatisfactionNone: LocalizedStringKey { "feedback.satisfaction.none" }
    static var feedbackMessageLabel: LocalizedStringKey { "feedback.message.label" }
    static func feedbackCounter(_ count: String, _ limit: String) -> String { String(localized: "feedback.counter \(count) \(limit)") }
    static var feedbackCounterLabel: LocalizedStringKey { "feedback.counter.label" }
    static func feedbackCounterSpoken(_ count: String, _ limit: String) -> String { String(localized: "feedback.counter.spoken \(count) \(limit)") }
    static func feedbackTooLong(_ over: String) -> String { String(localized: "feedback.too_long \(over)") }
    static var feedbackKeyboardDone: LocalizedStringKey { "feedback.keyboard_done" }
    static var feedbackSend: LocalizedStringKey { "feedback.send" }
    static var feedbackSending: LocalizedStringKey { "feedback.sending" }
    static var feedbackSent: LocalizedStringKey { "feedback.sent" }
    static var feedbackLimit: LocalizedStringKey { "feedback.limit" }
    static func feedbackLimitRetry(_ duration: String) -> String { String(localized: "feedback.limit.retry \(duration)") }
    static var feedbackTryLater: LocalizedStringKey { "feedback.try_later" }
    static var feedbackOffline: LocalizedStringKey { "feedback.offline" }
    static var feedbackFailed: LocalizedStringKey { "feedback.failed" }
    static var feedbackRejected: LocalizedStringKey { "feedback.rejected" }
    static var feedbackSignInRequired: LocalizedStringKey { "feedback.sign_in_required" }
    static var placeSheetTitle: LocalizedStringKey { "place.sheet.title" }
    static var placeOpenMaps: LocalizedStringKey { "place.open_maps" }
    static var placeClose: LocalizedStringKey { "place.close" }
    static var shelfEntryInformationHeader: LocalizedStringKey { "shelf.entry.information_header" }
    static var shelfEntryPhotosHeader: LocalizedStringKey { "shelf.entry.photos_header" }
    static var shelfEntryPhotosEmpty: LocalizedStringKey { "shelf.entry.photos_empty" }
    /// The one short line of the empty photos group (M2-T183); the sentence above is behind the group's info icon.
    static var shelfEntryPhotosEmptyShort: LocalizedStringKey { "shelf.entry.photos_empty_short" }
    static var shelfEntryStatusInUse: LocalizedStringKey { "shelf.entry.status.in_use" }
    static var shelfEntryFinishedOn: LocalizedStringKey { "shelf.entry.finished.on" }
    static var shelfEntryFinishedOff: LocalizedStringKey { "shelf.entry.finished.off" }
    static var shelfEntryActionBrew: String { String(localized: "shelf.entry.action.brew") }
    static var shelfEntryActionRepeat: String { String(localized: "shelf.entry.action.repeat") }
    static var shelfEntryActionRemove: String { String(localized: "shelf.entry.action.remove") }
    static var shelfEntryLastBrew: LocalizedStringKey { "shelf.entry.last_brew" }
    // "More Artisans", the roasters near the person (M7-T88; named so by M7-T124) and the GeoNames credit on the Sources page.
    static var nearMeWithinHeader: LocalizedStringKey { "near.within.header" }
    static func nearMeRowDistance(_ city: String, _ distance: String, bundle: Bundle = .main) -> String { String(localized: "near.row.distance \(city) \(distance)", bundle: bundle) }
    static func nearMeRowClose(_ city: String, bundle: Bundle = .main) -> String { String(localized: "near.row.close \(city)", bundle: bundle) }
    static func nearMeRowSpoken(_ name: String, _ city: String, _ distance: String, bundle: Bundle = .main) -> String { String(localized: "near.row.spoken \(name) \(city) \(distance)", bundle: bundle) }
    static func nearMeRowSpokenClose(_ name: String, _ city: String, bundle: Bundle = .main) -> String { String(localized: "near.row.spoken_close \(name) \(city)", bundle: bundle) }
    static func nearMeSourceApple(bundle: Bundle = .main) -> String { String(localized: "near.source.apple", bundle: bundle) }
    /// The sort control, the filter field and its clear button, and the "no match" line (M14-T72, ADR 0097).
    static var nearMeSortLabel: LocalizedStringKey { "near.sort.label" }
    static var nearMeSortDistance: LocalizedStringKey { "near.sort.distance" }
    static var nearMeSortName: LocalizedStringKey { "near.sort.name" }
    static var nearMeSearchLabel: LocalizedStringKey { "near.search.label" }
    static var nearMeSearchHint: LocalizedStringKey { "near.search.hint" }
    static var nearMeSearchClear: LocalizedStringKey { "near.search.clear" }
    static var nearMeNoMatch: LocalizedStringKey { "near.no_match" }
    /// The switch that adds coffee houses to the list, off by default, and the spoken kind of such a row (M14-T72).
    static var nearMeCafesToggle: LocalizedStringKey { "near.cafes.toggle" }
    static var nearMeCafesHint: LocalizedStringKey { "near.cafes.hint" }
    static var nearMeCafeKind: LocalizedStringKey { "near.cafe.kind" }
    /// The line under the cafés switch when their search failed or found none (M14-T80).
    static var nearMeCafesFailed: LocalizedStringKey { "near.cafes.failed" }
    static var nearMeCafesNone: LocalizedStringKey { "near.cafes.none" }
    static var nearMeAppleCreditHint: LocalizedStringKey { "near.apple.credit_hint" }
    static var nearMeNoteCatalogueOff: LocalizedStringKey { "near.note.catalogue_off" }
    static var nearMeNoteCatalogueFailed: LocalizedStringKey { "near.note.catalogue_failed" }
    static var nearMeNoteAppleFailed: LocalizedStringKey { "near.note.apple_failed" }
    static var nearMeCentre: LocalizedStringKey { "near.centre" }
    static var nearMeUnrecognisedHeader: LocalizedStringKey { "near.unrecognised.header" }
    static var nearMeUnrecognisedExplain: LocalizedStringKey { "near.unrecognised.explain" }
    static var nearMeHonest: LocalizedStringKey { "near.honest" }
    static func nearMeNone(_ distance: String, bundle: Bundle = .main) -> String { String(localized: "near.none \(distance)", bundle: bundle) }
    static var nearMeDistanceLabel: LocalizedStringKey { "near.distance.label" }
    static var nearMeIncomplete: LocalizedStringKey { "near.incomplete" }
    static var nearMeLocating: LocalizedStringKey { "near.locating" }
    static var nearMePermissionAsk: LocalizedStringKey { "near.permission.ask" }
    static var nearMePermissionAskButton: LocalizedStringKey { "near.permission.ask_button" }
    static var nearMePermissionDenied: LocalizedStringKey { "near.permission.denied" }
    static var nearMePermissionSettingsButton: LocalizedStringKey { "near.permission.settings_button" }
    static var nearMePositionFailed: LocalizedStringKey { "near.position_failed" }
    static var nearMeUnavailable: LocalizedStringKey { "near.unavailable" }
    static var sourcesGeoNamesName: LocalizedStringKey { "sources.geonames.name" }
    static var sourcesGeoNamesData: LocalizedStringKey { "sources.geonames.data" }
    static var sourcesLinkGeoNames: LocalizedStringKey { "sources.link.geonames" }
    static var sourcesLinkAttribution: LocalizedStringKey { "sources.link.cc_by" }
}
