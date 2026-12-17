import SwiftUI

// The name, the bag graphic and the score at the top of the bag screen, and its actions (M19-T72: moved out of
// `ShelfEntryEditorScreen.swift`, unchanged).

extension ShelfEntryEditorScreen {
    func titleSection(scrollTo proxy: ScrollViewProxy) -> some View {
        // The very top: the name, the largest text, with the score under it (M2-T118). A tap on the score scrolls
        // to the dimension section below. A swipe on it turns to the neighbouring bag (M2-T144).
        Section {
            Group {
                if let paging, brewRoute != nil {
                    BagSwipeArea(paging: paging, clock: swipeClock) {
                        titleView(scrollTo: proxy)
                    }
                    .listRowInsets(EdgeInsets())
                } else {
                    titleView(scrollTo: proxy)
                }
            }
            .sheet(isPresented: $isNaming) {
                BagNameSheet(model: model)
            }
        }
        .surfaceRow()
    }

    func titleView(scrollTo proxy: ScrollViewProxy) -> some View {
        BagTitleView(
            summary: model.titleSummary.withCatalogueRoaster(shownRoaster?.name),
            vocabulary: vocabulary,
            language: language,
            isAwaitingName: model.isAwaitingName,
            onEdit: editNameAction,
            onPrevious: turnAction(paging?.neighbours.previous),
            onNext: turnAction(paging?.neighbours.next),
            identifier: "shelf-entry-bean"
        ) {
            // The bag graphic of the shelf (M2-T177): the look once made, else the stock art; never the photo taken.
            if brewRoute != nil, let graphic = graphicChoice {
                // No accessibility modifier on the stack: one there gives the button the frame of the whole graphic, and a
                // tap in its middle misses the badge. The button carries its own (the name is read before it).
                // The button stands on the bag's top leading corner, a little outside it (owner, 2026-12-08): the name and
                // the score are written on the bag as on the shelf, and the button covers neither (the score is at the
                // top trailing corner of a front, the name below).
                ZStack(alignment: .topLeading) {
                    BagGraphicView(
                        choice: graphic,
                        layout: BagPackagePhotoSize.layout(screen: wholeScreen),
                        title: model.titleSummary.title(vocabulary: vocabulary, language: language),
                        score: bagScore,
                        photo: graphicPhoto,
                        popIn: graphicPopIn
                    )
                    .overlay(alignment: .bottomLeading) {
                        // UI tests only: which label the bag is drawn with.
                        BagFigureMarker(choice: graphic, hasText: true, prefix: "shelf-entry-bag")
                    }
                    ownPhotoButton
                        .offset(x: -BagOwnPhotoButton.cornerOverhang, y: -BagOwnPhotoButton.cornerOverhang)
                }
            }
        } details: {
            if brewRoute != nil {
                CoffeeSummaryRow(averages: model.averages, product: model.productAverage) {
                    // Not at the end of a swipe that started on the score (M2-T144).
                    guard swipeClock.allowsTap else {
                        return
                    }
                    // The group starts closed: open it, then scroll once its rows are there.
                    averagesGroup.expand()
                    Task { @MainActor in
                        try? await Task.sleep(for: .milliseconds(150))
                        withAnimation {
                            proxy.scrollTo(CoffeeAveragesSection.anchor, anchor: .top)
                        }
                    }
                }
                // The bean's community overall at once, under the bag's own score and before any rating (M4-T24),
                // for a user who may read it.
                CommunityOverallLine(state: community.state, identifier: "bag-community-overall")
                primaryControl
            }
        }
    }

    /// "Set as primary" under the maker line of the top box, or the label "Primary" for the first bag (M2-T178). Its tap
    /// is its own: it neither turns the page nor starts the swipe of the title area.
    @ViewBuilder
    var primaryControl: some View {
        if model.canMakePrimary {
            Button {
                guard swipeClock.allowsTap else {
                    return
                }
                // The Home keeps its order until this screen is closed, so its tile can move there (M14-T74).
                if case .edit(let entryID) = model.mode {
                    onMakingPrimary(entryID)
                }
                if model.makePrimary() == .moved {
                    // The button turns into the label: say so, so VoiceOver's focus does not drop silently.
                    AccessibilityNotification.Announcement(L10n.shelfEntryPrimaryText).post()
                }
            } label: {
                Text(L10n.homeBagMakeDefault)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.borderless)
            .minimumTapTarget()
            .accessibilityHint(Text(L10n.shelfEntryMakePrimaryHint))
            .accessibilityIdentifier("shelf-entry-make-primary")
        } else if model.isPrimary {
            Text(verbatim: L10n.shelfEntryPrimaryText)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("shelf-entry-primary")
        }
    }

    /// VoiceOver's "Previous bag" and "Next bag" (M2-T144): the same turn as the swipe. Nil where there is no such bag.
    func turnAction(_ other: UUID?) -> (@MainActor () -> Void)? {
        guard let paging, let other, brewRoute != nil else {
            return nil
        }
        return {
            paging.turn(other)
        }
    }

    /// The pencil next to the name of a stored bag; nil while adding (M2-T128).
    var editNameAction: (@MainActor () -> Void)? {
        guard brewRoute != nil else {
            return nil
        }
        return {
            if swipeClock.allowsTap {
                isNaming = true
            }
        }
    }

    /// The one row of actions of a stored bag (M2-T118). Every button has its own tap (`.borderless`). While the bag
    /// has brews, the removal is off: greyed out, and a tap shows why instead of asking to remove (M2-T147).
    /// "Finished" writes at once, like every change of a stored bag (M2-T68, M2-T168).
    func actionsSection(_ route: BrewRoute) -> some View {
        let isDeleteLocked = model.lockReason != nil
        return Section {
            BagActionRow(captions: actionCaptions) {
                Button {
                    brewing = route
                } label: {
                    BagActionTile(icon: .art(Theme.Icon.addBrew), title: L10n.shelfEntryActionBrew, isPrimary: true)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(Text(L10n.brewStart))
                .accessibilityIdentifier("shelf-entry-brew")
                // One tap from a repeat of the last brew (M2-T27); only with one.
                if let repeats, repeats.lastBrew != nil {
                    Button {
                        brewing = repeats.route(.lastBrew)
                    } label: {
                        BagActionTile(icon: .system("arrow.clockwise"), title: L10n.shelfEntryActionRepeat)
                            .minimumTapTarget()
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(Text(L10n.brewRepeatLast))
                    .accessibilityHint(Text(L10n.brewRepeatHint))
                    .accessibilityIdentifier("shelf-entry-repeat-last")
                }
                if model.canSetFinished {
                    Button {
                        model.setFinished(!model.isFinished)
                    } label: {
                        BagActionTile(icon: .system(model.isFinished ? "checkmark.circle.fill" : "circle"), title: L10n.shelfEntryFinished, isSelected: model.isFinished)
                            .minimumTapTarget()
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(Text(L10n.shelfEntryFinished))
                    .accessibilityValue(Text(model.isFinished ? L10n.shelfEntryFinishedOn : L10n.shelfEntryFinishedOff))
                    .accessibilityAddTraits(.isToggle)
                    .accessibilityIdentifier("shelf-entry-finished")
                }
                // The way out of a wrong scan, in plain sight and not behind a gesture (M2-T110).
                Button(role: .destructive) {
                    if model.canDelete {
                        confirmingDelete = true
                    } else {
                        explainingDelete = true
                    }
                } label: {
                    BagActionTile(icon: .art(Theme.Icon.trash), title: L10n.shelfEntryActionRemove, isDestructive: true, isOff: isDeleteLocked)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                // Off for a reason, it stays tappable and says why (M2-T147).
                .disabled(!model.canDelete && !isDeleteLocked)
                .offReason(isShowing: $explainingDelete, text: L10n.shelfEntryLockedReason, identifier: "shelf-entry-delete-reason")
                .accessibilityLabel(Text(L10n.shelfEntryDelete))
                .accessibilityValue(offValue)
                .accessibilityIdentifier("shelf-entry-delete")
            }
            .listRowInsets(EdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8))
        }
        .surfaceRow()
    }

    /// The accessibility value of the removal: empty while it can be used, else that it is off and why (M2-T147).
    var offValue: Text {
        model.lockReason == nil ? Text(verbatim: String()) : L10n.buttonOffValue(L10n.shelfEntryLockedReason)
    }

    /// The captions of the buttons the row shows now, under the same conditions as the buttons themselves.
    var actionCaptions: [String] {
        var captions = [L10n.shelfEntryActionBrew]
        if let repeats, repeats.lastBrew != nil {
            captions.append(L10n.shelfEntryActionRepeat)
        }
        if model.canSetFinished {
            captions.append(L10n.shelfEntryFinished)
        }
        captions.append(L10n.shelfEntryActionRemove)
        return captions
    }

    /// The brews of this bag, to rate one later (M2-T20), with their number. A value link, resolved at the stack
    /// root (M2-T40).
    func brewsLink(_ route: BrewRoute) -> some View {
        Group {
            NavigationLink(value: BrewListRoute(shelfEntryLocalID: route.shelfEntryLocalID)) {
                LabeledContent {
                    Text(model.brewCount, format: .number)
                } label: {
                    Label {
                        Text(L10n.brewListTitle)
                            .foregroundStyle(Theme.textPrimary)
                    } icon: {
                        // The row family's caramel, not the inherited tint (M2-T81, M14-T42).
                        ThemeIcon(.art(.list), family: .row)
                    }
                }
                .minimumTapTarget()
            }
            .accessibilityIdentifier("shelf-entry-brews")
            // Right under the brews, while there is one to move (ADR 0104); nothing without brews.
            if model.brewCount > 0 {
                Button {
                    isMovingBrews = true
                } label: {
                    Label {
                        Text(L10n.moveBrewsTitle)
                            .foregroundStyle(Theme.textPrimary)
                    } icon: {
                        ThemeIcon(.system("arrow.right.arrow.left"), family: .row)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint(Text(L10n.moveBrewsRowHint))
                .accessibilityIdentifier("shelf-entry-move-brews")
            }
        }
    }
}
