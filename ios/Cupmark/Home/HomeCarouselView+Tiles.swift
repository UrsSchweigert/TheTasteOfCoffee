import SwiftUI

// The carousel's tiles: the bags, the scan tile and the bag's accessibility actions (M19-T73: moved out of
// `HomeCarouselView.swift`, unchanged).

extension HomeCarouselView {
    // MARK: - Tiles

    /// The tiles stand in one row, clipped to the scene's width, and the row is moved by whole
    /// pages: there is no scroll view, because paging a disabled scroll view could not be verified (M2-T85).
    /// The pages stand one scene width apart (`HomeSceneLayout.pageGap`), so no tile of the next or previous
    /// page shows in the margins. At rest a tile that is not on the shown page is not built, so it is
    /// invisible, not hittable and hidden from VoiceOver (M2-T107). During a slide (M2-T131) the tiles of
    /// the leaving and the arriving page are both built and visible and move together; only those of the
    /// arriving page can be touched and read. A tile keeps its identity for the whole slide: a view that is
    /// inserted or removed in the same update as the move would fade in or out in place instead of sliding.
    var tiles: some View {
        let perPage = model.tilesPerPage
        let direction: CGFloat = layoutDirection == .rightToLeft ? 1 : -1
        let slide = slide
        return HStack(alignment: .top, spacing: layout.tileGap) {
            ForEach(Array(model.items.enumerated()), id: \.element) { index, item in
                let isBuilt = slide.isBuilt(index: index, perPage: perPage)
                let isActive = HomeSceneLayout.isOnPage(index: index, selectedIndex: model.selectedIndex, perPage: perPage)
                Group {
                    if isBuilt {
                        tileColumn(item)
                            .transition(.opacity)
                    } else {
                        // Keeps the tile's place in the row; no button, so there is nothing to touch, read or
                        // find (M2-T107: an accessibility-hidden button is still found by UI test queries).
                        Color.clear
                            .frame(width: layout.bagWidth, height: layout.bagHeight)
                            .transition(.opacity)
                    }
                }
                    .opacity(isBuilt ? 1 : 0)
                    // A tile that is leaving is seen but takes no touch and is not read.
                    .allowsHitTesting(isActive)
                    .accessibilityHidden(!isActive)
                    // The room between two pages, before the first tile of every page but the first.
                    .padding(.leading, index > 0 && index % max(1, perPage) == 0 ? layout.pageGap(perPage: perPage) : 0)
                    // An earlier tile is drawn over the next one's shadow, which reaches
                    // a little to the left of its bag.
                    .zIndex(Double(model.items.count - index))
            }
        }
        // As wide as all the tiles need (M2-T107): without it the row shares the scene's width among the
        // bags, a tile shrinks below the bag's width and the page offset no longer lands on a page.
        .fixedSize(horizontal: true, vertical: false)
        // The bags slide to their new places when only their order changed (M2-T87: Set as primary or
        // Move up and down). Placed before the page offset, so it never animates the paging.
        .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: model.reorderCount)
        // A bag that is removed or finished goes and its neighbours close the gap (M2-T112).
        .animatesRemovals(of: model.items)
        // Pinned to the top of the scene (`HomeSceneLayout.tilesTop`, 0), so no bag sinks behind the
        // front lip of the shelf.
        .padding(.leading, layout.leadingMargin)
        .frame(width: layout.width, height: sceneHeight, alignment: .topLeading)
        .offset(x: direction * CGFloat(slide.offsetPage) * layout.pageStride(perPage: perPage) + slide.dragOffset)
        .frame(width: layout.width, height: sceneHeight, alignment: .topLeading)
        // Clipped to the row's width (the paging) and a little above and below it, so the glow of a bag while its look is
        // made is not cut at the row's edge (M14-T63).
        .clipShape(BagGlowReachClip())
        .contentShape(Rectangle())
    }

    /// A tile and, for a bag of a shelf that shows tags, its community tag under the shelf board: the tag pages with its
    /// bag and VoiceOver reads it right after the bag.
    @ViewBuilder
    func tileColumn(_ item: HomeCarouselItem) -> some View {
        if showsTags, case .bag(let id) = item {
            VStack(spacing: 0) {
                tile(item)
                tagSlot(for: id)
            }
        } else {
            tile(item)
        }
    }

    /// The reserved place of a bag's tag: empty without one, the tag fading in when the answer arrives.
    func tagSlot(for id: UUID) -> some View {
        let item = tagOf(id)
        return ZStack(alignment: .top) {
            if let item {
                HomeCommunityTagView(item: item, height: tagHeight) { beanID in
                    tap { onTag(beanID) }
                }
                .transition(.opacity)
            }
        }
        .frame(width: layout.bagWidth, height: tagHeight, alignment: .top)
        .padding(.top, layout.height - layout.bagHeight + HomeCommunityTagMetrics.gap)
        .animation(reduceMotion ? nil : .easeIn(duration: 0.25), value: item)
    }

    @ViewBuilder
    func tile(_ item: HomeCarouselItem) -> some View {
        switch item {
        case .scan:
            let width = isInvitation ? layout.invitationWidth : layout.bagWidth
            Button {
                tap(onScan)
            } label: {
                Group {
                    if isInvitation {
                        invitationTile
                    } else {
                        scanTile
                    }
                }
                .minimumTapTarget()
            }
            .buttonStyle(ShelfTileButtonStyle())
            .accessibilityIdentifier("shelf-scan")
            // The card has a bag's footprint and stands on the same line (the shadow is placed from the
            // top of that frame). The invitation is as wide as a page of bags (M14-T13).
            .frame(width: width, height: layout.bagHeight, alignment: .bottom)
            .background(alignment: .topLeading) {
                shadow(under: width)
            }
        case .bag(let id):
            let row = rows.first { $0.id == id }
            let title = row?.bean.title(vocabulary: vocabulary, language: language) ?? ""
            let score = HomeBagScore.text(row?.averages.bag, locale: locale)
            let place = ShelfOrder.place(of: id, in: rows.map(\.id))
            let isDefault = place.isFirst
            // A tap opens the bag (M14-T6); the end of a swipe is no tap.
            Button {
                tap { onOpen(id) }
            } label: {
                bagFace(title: title, score: score, art: HomeBagArt.name(for: id), look: lookOf(id), photo: photoOf(id), popIn: popInOf(id))
                    .overlay(alignment: .topTrailing) {
                        if isDefault {
                            defaultMark
                        }
                    }
                    .minimumTapTarget()
            }
            .buttonStyle(ShelfTileButtonStyle())
            // Last, so they label the tile (the identifier stays).
            .accessibilityLabel(Text(verbatim: HomeBagScore.accessibilityLabel(title: title, score: score)))
            .accessibilityHint(Text(isDefault ? L10n.homeBagTileDefaultHint : L10n.homeBagTileHint))
            .accessibilityIdentifier("home-bag-tile")
            .accessibilityFocused($focusedBag, equals: id)
            .accessibilityActions {
                ForEach(HomeBagTileAction.actions(for: place), id: \.self) { action in
                    Button {
                        perform(action, on: id)
                    } label: {
                        Label {
                            Text(action.title)
                        } icon: {
                            Image(systemName: action.systemImage)
                        }
                    }
                }
            }
            // The same fixed outer frame as the scan tile (M2-T107): the minimum tap target below sets only
            // a minimum, so a crowded row could squeeze the bag narrower than its picture.
            .frame(width: layout.bagWidth, height: layout.bagHeight)
            .background(alignment: .topLeading) {
                shadow(under: layout.bagWidth)
            }
        }
    }

    // MARK: - The bag's accessibility actions and the primary bag

    /// One accessibility action of a bag's tile (M14-T6): the same store paths as the tap and the bag screen.
    func perform(_ action: HomeBagTileAction, on id: UUID) {
        switch action {
        case .open:
            onOpen(id)
        case .makePrimary:
            makePrimary(id)
        case .moveUp:
            onMove(id, -1)
        case .moveDown:
            onMove(id, 1)
        }
    }

    /// Writes the order, goes to the first page (M2-T153) and takes VoiceOver's focus there. The tick is the
    /// model's (`HomeCarouselModel.makePrimary`, M14-T7).
    @discardableResult
    func makePrimary(_ id: UUID) -> Bool {
        guard model.makePrimary(id, write: onMakeDefault) else {
            return false
        }
        primaryFocus = PrimaryFocus(bagID: id, count: (primaryFocus?.count ?? 0) + 1)
        return true
    }

    /// The mark of the primary bag, which Add Brew uses: a small star on a marble plate at the bag's top
    /// corner. Decorative (the tile's hint says it), no touches.
    var defaultMark: some View {
        ThemeIcon(.art(.starFill), family: .plate(.mini))
            .marblePlate(cornerRadius: 10)
            .padding(2)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// The soft contact shadow under a tile of `width`: wider than the tile by as much as under a bag, centred
    /// under it, drawn behind it. Decorative, no touches.
    func shadow(under width: CGFloat) -> some View {
        Image(decorative: Theme.Art.bagShadow)
            .resizable()
            .frame(width: layout.shadowWidth + (width - layout.bagWidth), height: layout.shadowHeight)
            .offset(x: layout.shadowOffsetX, y: layout.shadowTop)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    // MARK: - The scan tile

    /// A card with the footprint of a bag (M2-T107), with the scan icon (the row family, M14-T42) and the label centred
    /// under it.
    var scanTile: some View {
        VStack(spacing: 4) {
            // The tile is a `Surface` card, so the icon is the row family's caramel (M14-T42).
            ThemeIcon(.art(.scan), family: .row)
            Text(L10n.rootScanBag)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.center)
                .lineLimit(3)
                .minimumScaleFactor(0.6)
        }
        .padding(6)
        .frame(width: layout.bagWidth, height: layout.scanHeight)
        .themeCard(cornerRadius: 14)
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    /// The first-run invitation (M14-T13): the scan tile's card as wide as a page of bags, the icon beside the words
    /// "Add your first bag" in the size of a header. The words shrink and wrap before they are cut.
    var invitationTile: some View {
        HStack(spacing: 12) {
            ThemeIcon(.art(.scan), family: .row)
            Text(L10n.homeFirstBag)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.leading)
                .lineLimit(3)
                .minimumScaleFactor(0.5)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .frame(width: layout.invitationWidth, height: layout.scanHeight)
        .themeCard(cornerRadius: 14)
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    // MARK: - A bag

    /// The bag's picture with its name and score on the label: the one bag view of the app (`BagFigure`, M7-T108),
    /// so the bag screen draws the same bag. All pictures are decorative.
    func bagFace(title: String, score: String?, art: String, look: BagLook?, photo: CGImage?, popIn: BagPopInSource) -> some View {
        BagFigure(choice: BagGraphicChoice.choose(look: look, art: art), layout: layout, title: title, score: score, photo: photo, popIn: popIn)
            .contentShape(Rectangle())
    }
}
