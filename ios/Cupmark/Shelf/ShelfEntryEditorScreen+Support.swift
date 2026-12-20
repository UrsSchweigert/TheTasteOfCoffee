import SwiftUI

// What the bag screen reads besides the model: the own photo, the graphic, the averages, the community and the
// roaster (M19-T72: moved out of `ShelfEntryEditorScreen.swift`, unchanged).

extension ShelfEntryEditorScreen {
    /// What "Information" says about the own photo (M2-T166): only the notes, never the buttons (M2-T189).
    @ViewBuilder
    var ownPhotoRows: some View {
        if let ownPhoto {
            BagOwnPhotoRows(model: ownPhoto)
        }
    }

    /// "Add Photo", or the menu "Retake Photo" and "Remove Photo", on the bag graphic (M2-T189).
    @ViewBuilder
    var ownPhotoButton: some View {
        if let ownPhoto {
            BagOwnPhotoButton(model: ownPhoto, allowsTap: { swipeClock.allowsTap }) {
                takeOwnPhoto(ownPhoto)
            }
        }
    }

    func takeOwnPhoto(_ ownPhoto: BagOwnPhotoModel) {
#if DEBUG
        // UI tests: the simulator has no camera to open.
        if uiTestBagCapture, let capture = UITestBagCamera.capture() {
            Task {
                await ownPhoto.attach(capture)
            }
            return
        }
#endif
        ownPhoto.isCapturing = true
    }

    func readCamera() {
        ownPhoto?.refresh(camera: bagPhotoCamera ?? LiveLabelPhotoCameraEnvironment())
    }

    /// The size of the whole screen: `BagScreen`'s measure for its pages, so a page coming in has its layout from
    /// the start (M2-T159), else this screen's own.
    var wholeScreen: CGSize {
        paging?.screen ?? screenSize
    }

    /// The whole picture of a catalogue bag whose look has no front (M7-T161); nil for any other bag.
    var graphicPhoto: CGImage? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return model.store.bagLookLibrary.photo(of: localID)
    }

    /// The pop-in of the top box's bag (M14-T60); still while adding.
    var graphicPopIn: BagPopInSource {
        guard case .edit(let localID) = model.mode else {
            return .still
        }
        return model.store.bagLookLibrary.popIn(of: localID)
    }

    /// What the top box draws (M2-T177); nil while adding.
    var graphicChoice: BagGraphicChoice? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return BagGraphicChoice.choose(look: model.store.bagLookLibrary.look(of: localID), localID: localID)
    }

    /// The bag's own averages with the bean's community numbers on the rows the server gave them (M4-T23): what the
    /// diagram and "My brews" both show.
    var shownAverages: CoffeeAverages {
        model.averages.withCommunity(community.state.values)
    }

    /// The rating card of this bag (M12-T25): nil unless it is a catalogue coffee with a rated brew.
    var ratingCard: RatingCard? {
        RatingCard.make(
            summary: model.titleSummary.withCatalogueRoaster(shownRoaster?.name),
            averages: model.averages,
            labels: ShareCardLabels(vocabulary: vocabulary, language: language)
        )
    }

    /// The score the shelf writes on this bag (`HomeBagScore`): the bag's own mean overall, nil without a rated brew.
    var bagScore: String? {
        guard let mean = model.averages.summaryOverall else {
            return nil
        }
        return HomeBagScore.text(OverallAverage(mean: mean, ratedBrews: model.averages.ratedBrews), locale: locale)
    }

    func refreshLook() {
        guard case .edit(let localID) = model.mode else {
            return
        }
        model.store.bagLookLibrary.refresh([localID], client: apiClient)
    }

    /// The bean the community read is for: the stored bag's bean, or the catalogue bean of the confirm screen (M4-T24);
    /// nil for the other ways of adding a bag.
    var communityReadKey: String? {
        if brewRoute != nil || model.isConfirmingCatalogueBean {
            return model.communityBeanID
        }
        return nil
    }

    /// `GET /beans/{bean_id}` of the app's client; nil without one (no stage configured).
    var beanRead: CatalogueRoasterReader.Read? {
        guard let apiClient else {
            return nil
        }
        return { beanID in
            try await apiClient.getBean(beanID)
        }
    }

    /// The roaster to name: the one the server answered with the confirm screen's bean, else the one read now.
    var shownRoaster: API.Roaster? {
        model.catalogue.answeredRoaster ?? roasterReader.roaster
    }

    /// Reads the roaster of the screen's bean when CoffeeDB may be asked for this person; without paid access the screen
    /// keeps the bean's kept name and credit and shows no roaster.
    func showRoaster() async {
        let isOpen = CoffeeDBAccess.level(of: await coffeeDBProvider?.current()) == .open
        await roasterReader.show(
            beanServerID: model.catalogue.readBeanID,
            isFromCatalogueCoffee: model.catalogue.isFromCatalogueCoffee,
            isOpen: isOpen,
            store: model.store,
            read: beanRead
        )
    }

    /// The CoffeeDB parts of the screen's bean (M7-T16), in the app's language for the country's name.
    var catalogueRecord: CatalogueRecord {
        model.catalogue.record(sessionRoaster: roasterReader.roaster, locale: BeanEntryScreen.locale(for: language))
    }

    func loadCommunity() async {
        guard let bean = communityReadKey else {
            return
        }
        await community.load(bean: bean, loader: communityLoader, provider: entitlementProvider)
    }
}
