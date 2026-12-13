import SwiftUI

/// What a bag is drawn as (M2-T177, M7-T108): the generated look of the bag (M2-T156) once it exists, else the stock
/// art (kraft, black or cream). The shelf, the bag screen's top box, its backdrop and a "New today" card all draw the
/// same choice with the same view (`BagFigure`), so a bag looks the same everywhere. Never the photo itself.
enum BagGraphicChoice {
    case look(BagLook)
    case art(String)

    /// The choice for a stored bag: its look, else the stock art of its local id.
    static func choose(look: BagLook?, localID: UUID) -> BagGraphicChoice {
        choose(look: look, art: HomeBagArt.name(for: localID))
    }

    /// The choice with a given stock art (a "New today" card has no local id).
    static func choose(look: BagLook?, art: String) -> BagGraphicChoice {
        if let look {
            return .look(look)
        }
        return .art(art)
    }

    /// The stock art of the bag; nil where the look is drawn.
    var artName: String? {
        if case .art(let name) = self {
            return name
        }
        return nil
    }

    var look: BagLook? {
        if case .look(let look) = self {
            return look
        }
        return nil
    }
}

/// The layers `BagFigure` draws for a choice, as plain values (M7-T108): the one place that decides what is on a bag,
/// so a test can say the shelf and the bag screen draw the same for the same look.
///
/// A label is paper to write on: the cream plate and the cream strip are drawn only where a name or a score is
/// written on them (the shelf). A bag drawn without texts (the bag screen's top box and backdrop, a "New today" card)
/// never shows an empty one (owner's phone check, 2026-12-08): the front stands alone, and a look without a front is
/// the bag in the package's colour with no label at all.
struct BagFigureComposition: Equatable {
    enum Picture: Equatable {
        /// The bag in the package's colour (the look).
        case tinted
        /// The stock art with this name.
        case art(String)
    }

    enum Label: Equatable {
        /// The art's own label area, nothing drawn on it but the texts.
        case plain
        /// A cream label with bands of the package's second colour and the texts on it (a look without a good front).
        case colour
        /// The package's front with a cream strip under it, the name on the strip.
        case photo
        /// The package's front alone, where the art's label is: no strip, as nothing is written.
        case front
        /// No label: where the tinted art has a printed one, it takes the colour of the bag's body.
        case bare
        /// The coffee's whole picture where the label is, shown whole and not distorted (M7-T111): a "New today"
        /// card and the coffee page, where no front could be cut or the picture gives no look at all.
        case picture
        /// The coffee's whole picture with the cream strip and the name under it, like the photo label (M14-T49): a
        /// bag of a lower shelf of the title screen that has a picture but no front and carries its name.
        case pictureStrip

        /// What a UI test reads (`BagFigureMarker`).
        var marker: String {
            switch self {
            case .plain: return "plain"
            case .colour: return "colour"
            case .photo: return "photo"
            case .front: return "front"
            case .bare: return "bare"
            case .picture: return "picture"
            case .pictureStrip: return "picture-strip"
            }
        }
    }

    let picture: Picture
    let label: Label

    /// `hasText`: a name or a score is written on the bag. `hasPhoto`: the caller has the coffee's whole picture to
    /// put on a bag (M7-T111): alone where nothing is written, above the strip with the name where something is (a
    /// lower shelf of the title screen, M14-T49). A cut front always comes first. The title shelf and the bag screen
    /// give a picture only for a catalogue bag with a look that has no front (M7-T161), so the rest draw what they always drew.
    init(_ choice: BagGraphicChoice, hasText: Bool, hasPhoto: Bool = false) {
        switch choice {
        case .art(let name):
            picture = .art(name)
            switch (hasPhoto, hasText) {
            case (true, false): label = .picture
            case (true, true): label = .pictureStrip
            case (false, _): label = .plain
            }
        case .look(let look):
            picture = .tinted
            switch (look.label != nil, hasText) {
            case (true, true): label = .photo
            case (true, false): label = .front
            case (false, true): label = hasPhoto ? .pictureStrip : .colour
            case (false, false): label = hasPhoto ? .picture : .bare
            }
        }
    }
}

/// A bag as the shelf draws it (M2-T59, M2-T156; one view for every place since M7-T108): the bag's picture and, on
/// it, its label. With `title` and `score` (the shelf) the name and the score are written on the label; without
/// them (the bag screen, where the name stands beside the bag, and a "New today" card) no paper for them is drawn
/// (`BagFigureComposition`). Everything is decoration: the caller labels the bag for VoiceOver.
///
/// With a look the bag has the package's colour. On the shelf its label is the package's front with a cream strip
/// under it (the name on the strip, the score on a small plate in the photo's corner) or, where there is no good
/// front, a cream label with bands of the second colour and the name and score where they always are. Without texts
/// it is the front alone or, without a front, no label.
@MainActor
struct BagFigure: View {
    let choice: BagGraphicChoice
    /// The numbers of the shelf scene the bag is drawn with: its size and where the labels are.
    let layout: HomeSceneLayout
    var title: String? = nil
    var score: String? = nil
    /// The coffee's whole picture (M7-T111), for a bag without texts whose look has no front or that has no look:
    /// drawn where the label is. A "New today" card, the coffee page, and a catalogue bag on the shelf or its bag screen
    /// (M7-T161, for a look with no front, a fallback or a poor look) give one. Held in memory by the caller, never
    /// written anywhere (ADR 0072).
    var photo: CGImage? = nil
    /// The name on a bag (M2-T90): 12 pt, scaled with the text size; the cap is `HomeSceneLayout.bagNameLargestSize`.
    @ScaledMetric(relativeTo: .caption2) private var scaledNameSize: CGFloat = HomeSceneLayout.bagNameBaseSize

    /// The score's size: fixed, so it never shrinks below what reads on a bag (M2-T65).
    static let scoreSize: CGFloat = 11

    /// Where the bag is in its pop-in (M14-T60): the source of its look (the key, whether it is being made).
    let popIn: BagPopInSource
    /// The pop-in's state: the silhouette while the look is made, the reveal when it is ready, then shown.
    @State private var machine: BagPopInMachine
    /// The reveal's progress: 0 hidden, 1 shown (a spring may pass 1). Set to 0 while the look is made.
    @State private var reveal: Double = 1
    /// The flash's progress: 0 before it, 1 when it has swelled and faded (M14-T63).
    @State private var flash: Double = 0
    /// The flash is passing now (only while one is free on screen, `BagPopInBudget`).
    @State private var flashing = false
    /// The stock art the bag was drawn with before its look came: the shape of the silhouette (M14-T63).
    @State private var priorArt: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(
        choice: BagGraphicChoice,
        layout: HomeSceneLayout,
        title: String? = nil,
        score: String? = nil,
        photo: CGImage? = nil,
        popIn: BagPopInSource = .still
    ) {
        self.choice = choice
        self.layout = layout
        self.title = title
        self.score = score
        self.photo = photo
        self.popIn = popIn
        let input = popIn.input(hasLook: choice.look != nil, lookHasLabel: choice.look?.label != nil, hasPhoto: photo != nil)
        _machine = State(initialValue: BagPopInMachine(input: input, key: popIn.key, ledger: BagPopInLedger.shared))
        _priorArt = State(initialValue: choice.artName)
    }

    var body: some View {
        let composition = BagFigureComposition(choice, hasText: title != nil || score != nil, hasPhoto: photo != nil)
        let input = popIn.input(hasLook: choice.look != nil, lookHasLabel: choice.look?.label != nil, hasPhoto: photo != nil)
        ZStack(alignment: .topLeading) {
            subject(composition)
            silhouetteLayer
            flashLayer
            #if DEBUG
            BagPopInMarker(showsGhost: machine.phase == .ghost, prefix: popIn.marker)
            #endif
        }
        .frame(width: layout.bagWidth, height: layout.bagHeight)
        .allowsHitTesting(false)
        .onChange(of: choice.artName) { _, newName in
            if let newName {
                priorArt = newName
            }
        }
        .onChange(of: input) { _, newInput in
            machine.receive(newInput, key: popIn.key, ledger: BagPopInLedger.shared)
        }
        .onChange(of: popIn.key) { _, newKey in
            machine.receive(input, key: newKey, ledger: BagPopInLedger.shared)
        }
        .task(id: machine.phase) {
            await runPhase(machine.phase)
        }
        .onAppear {
            machine.arrivedOnScreen()
        }
        .onDisappear {
            machine.leftScreen()
        }
    }

    /// The bag and its labels as the look or the stock art draws them. Not drawn while the look is made: the silhouette
    /// stands for the bag then, so no stock bag with a box shows (M14-T63). The reveal brings the bag and its label in as
    /// one layer.
    @ViewBuilder
    private func subject(_ composition: BagFigureComposition) -> some View {
        if !machine.isMaking {
            ZStack(alignment: .topLeading) {
                picture
                labels(composition)
            }
            .frame(width: layout.bagWidth, height: layout.bagHeight)
            .modifier(
                BagPopRevealEffect(
                    progress: machine.isRevealing ? reveal : 1,
                    startScale: BagPopInTiming.revealStartScale,
                    reduceMotion: reduceMotion
                )
            )
        }
    }

    /// The labels of the bag, as its composition says. The shelf's name and score are always drawn; a look's label comes
    /// with the reveal (the subject), never before.
    @ViewBuilder
    private func labels(_ composition: BagFigureComposition) -> some View {
        switch composition.label {
        case .photo:
            if let front = choice.look?.label {
                photoLabel(front: front)
            }
        case .front:
            if let front = choice.look?.label {
                frontLabel(front: front)
            }
        case .colour:
            ZStack(alignment: .topLeading) {
                if let look = choice.look {
                    colourLabel(accent: look.accent)
                }
                plainLabel
            }
        case .bare:
            if let look = choice.look, look.hasPrintedLabel {
                bareLabel(body: look.body)
            }
        case .picture:
            ZStack(alignment: .topLeading) {
                // Under the picture a tinted bag's printed label takes the body's colour, as without one.
                if let look = choice.look, look.hasPrintedLabel {
                    bareLabel(body: look.body)
                }
                if let photo {
                    pictureLabel(photo)
                }
            }
        case .pictureStrip:
            if let photo {
                pictureStripLabel(photo)
            }
        case .plain:
            plainLabel
        }
    }

    /// The silhouette while the look is made and while it is revealed (it fades in the reveal). Its shape is the stock
    /// art the bag was drawn with; a bag that started with its look takes the look's own bag picture.
    @ViewBuilder
    private var silhouetteLayer: some View {
        if machine.showsSilhouette, let alpha = silhouetteAlpha {
            BagSilhouetteLayer(
                alpha: alpha,
                width: layout.bagWidth,
                height: layout.bagHeight,
                glowing: machine.showsGlow,
                animated: !reduceMotion,
                opacity: machine.isRevealing ? min(max(1 - reveal, 0), 1) : 1
            )
        }
    }

    /// The flash of the reveal: one cream copy of the silhouette that swells once (M14-T63).
    @ViewBuilder
    private var flashLayer: some View {
        if flashing, let alpha = silhouetteAlpha {
            BagFlash(alpha: alpha, width: layout.bagWidth, height: layout.bagHeight, progress: flash)
        }
    }

    /// The bag's shape: its stock art, else the look's own bag picture (the same outline). Nil only for a bag with neither.
    private var silhouetteAlpha: Image? {
        if let priorArt {
            return Image(decorative: priorArt)
        }
        if let bag = choice.look?.bag {
            return Image(decorative: bag, scale: 1)
        }
        return nil
    }

    /// The machine's work for a phase: the grace before the glow, the reveal and its flash, and the reset of the picture
    /// the phase needs. A task per phase, cancelled when the phase changes or the bag leaves the screen.
    private func runPhase(_ phase: BagPopInMachine.Phase) async {
        switch phase {
        case .waiting:
            reveal = 0
            guard await sleep(BagPopInTiming.grace) else {
                return
            }
            machine.graceElapsed()
        case .ghost:
            reveal = 0
            // Never a ghost for good (M14-T64): after the limit the stock bag shows, unless the look came first. The task is
            // cancelled when the phase changes or the bag leaves the screen, so a reveal or a return starts no timeout.
            guard await sleep(BagPopInTiming.ghostLimit) else {
                return
            }
            machine.ghostTimedOut()
        case .revealing:
            await playReveal()
        case .plain:
            reveal = 0
        case .shown:
            reveal = 1
        }
    }

    /// The reveal: after its place in the batch's stagger, the bag and its label come in as one layer and the silhouette
    /// fades; one flash passes if one is free on screen. The reveal ends with the flash (or the fade, under Reduce Motion).
    private func playReveal() async {
        let style = BagPopInStyle.of(reduceMotion: reduceMotion, flashSwitchedOn: !BagBurst.isSkippedByLaunch)
        let delay = BagPopInBudget.shared.reserveStart(now: ProcessInfo.processInfo.systemUptime)
        var holdsFlash = false
        // A cancelled reveal (the bag left the screen) never leaves its flash or its place behind.
        defer {
            flashing = false
            flash = 0
            if holdsFlash {
                BagPopInBudget.shared.releaseFlash()
            }
        }
        guard await sleep(delay) else {
            return
        }
        let motion: Animation = style.spring
            ? .spring(duration: BagPopInTiming.revealSpringDuration, bounce: BagPopInTiming.revealSpringBounce)
            : .easeOut(duration: BagPopInTiming.reduceMotionFade)
        withAnimation(motion) {
            reveal = 1
        }
        if style.flashes, BagPopInBudget.shared.acquireFlash() {
            holdsFlash = true
            flashing = true
            withAnimation(.easeOut(duration: BagPopInTiming.flashDuration)) {
                flash = 1
            }
        }
        let length = reduceMotion ? BagPopInTiming.reduceMotionFade : BagPopInTiming.flashDuration
        guard await sleep(length) else {
            return
        }
        machine.revealEnded()
    }

    /// Sleeps `seconds`; false when the task was cancelled meanwhile.
    private func sleep(_ seconds: TimeInterval) async -> Bool {
        do {
            try await Task.sleep(for: .seconds(seconds))
            return !Task.isCancelled
        } catch {
            return false
        }
    }

    /// The bag's picture: the look's bag, or the stock art. While the look is made the silhouette is drawn instead.
    @ViewBuilder
    private var picture: some View {
        switch choice {
        case .look(let look):
            Image(decorative: look.bag, scale: 1)
                .resizable()
        case .art(let name):
            Image(decorative: name)
                .resizable()
        }
    }

    /// The name takes the room the score leaves (it wraps, then scales down); the score is
    /// on a line of its own at the bottom of the label with a fixed size, so it is never the
    /// part that shrinks or is cut. Both are in the label's frame and clip nothing.
    @ViewBuilder
    private var plainLabel: some View {
        if title != nil || score != nil {
            VStack(spacing: 1) {
                if let title {
                    Text(verbatim: title)
                        .font(.system(size: HomeSceneLayout.bagNameSize(scaled: scaledNameSize), weight: .semibold))
                        .foregroundStyle(Theme.espresso)
                        .multilineTextAlignment(.center)
                        .lineLimit(score == nil ? HomeSceneLayout.bagNameLinesWithoutScore : 2)
                        .minimumScaleFactor(HomeSceneLayout.bagNameMinimumScale)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                if let score {
                    scoreText(score)
                }
            }
            .frame(width: layout.labelSize.width, height: layout.labelSize.height)
            .offset(x: layout.labelOrigin.x, y: layout.labelOrigin.y)
            .allowsHitTesting(false)
        }
    }

    private func scoreText(_ score: String) -> some View {
        Text(verbatim: score)
            .font(.system(size: BagFigure.scoreSize, weight: .bold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(Theme.espresso)
            .lineLimit(1)
            .minimumScaleFactor(0.9)
            .fixedSize()
    }

    private func photoScore(_ score: String) -> some View {
        scoreText(score)
            .padding(.horizontal, HomeSceneLayout.photoScorePadding.width)
            .padding(.vertical, HomeSceneLayout.photoScorePadding.height)
            .background(Theme.cream, in: RoundedRectangle(cornerRadius: 3, style: .continuous))
            .padding(HomeSceneLayout.photoScoreInset)
    }

    private func colourLabel(accent: PackageRGB) -> some View {
        let frame = layout.colourLabelFrame
        return VStack(spacing: 0) {
            Theme.packageColour(accent)
                .frame(height: layout.colourBandTop)
            Theme.cream
            Theme.packageColour(accent)
                .frame(height: layout.colourBandBottom)
        }
        .frame(width: frame.width, height: frame.height)
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        .offset(x: frame.minX, y: frame.minY)
        .allowsHitTesting(false)
    }

    /// The art's printed label in the colour of the bag's body: a bag without a front and without texts has no
    /// label, never an empty one.
    private func bareLabel(body: PackageRGB) -> some View {
        let frame = layout.colourLabelFrame
        return Theme.packageColour(body)
            .frame(width: frame.width, height: frame.height)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .offset(x: frame.minX, y: frame.minY)
            .allowsHitTesting(false)
    }

    /// The package's front alone, over the art's label area: no cream strip, as no name is written.
    ///
    /// Drawn on a canvas, not as an image view: in the bag screen's backdrop the figure is scaled up behind the list,
    /// and an image view there, although decorative and hidden, came after the list in the accessibility tree and
    /// took every accessibility hit of the screen (the title, the photo button and the swipe area were "not
    /// hittable" in the UI tests). A canvas is no element at all.
    private func frontLabel(front: CGImage) -> some View {
        let frame = layout.frontLabelFrame
        return Canvas { context, size in
            let width = CGFloat(front.width), height = CGFloat(front.height)
            guard width > 0, height > 0 else {
                return
            }
            // Fills the frame, cut at the middle, like `scaledToFill`.
            let scale = max(size.width / width, size.height / height)
            let drawn = CGSize(width: width * scale, height: height * scale)
            let origin = CGPoint(x: (size.width - drawn.width) / 2, y: (size.height - drawn.height) / 2)
            context.draw(Image(decorative: front, scale: 1), in: CGRect(origin: origin, size: drawn))
        }
        .frame(width: frame.width, height: frame.height)
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        .offset(x: frame.minX, y: frame.minY)
        .allowsHitTesting(false)
    }

    /// The coffee's whole picture where the label is (M7-T111): shown whole inside the label's frame, as large as it
    /// fits, never stretched and never cut. A canvas, like `frontLabel`, so it is no accessibility element.
    private func pictureLabel(_ picture: CGImage) -> some View {
        let frame = BagFigure.pictureFrame(for: choice, layout: layout)
        return Canvas { context, size in
            let fitted = BagFigure.fitted(CGSize(width: picture.width, height: picture.height), in: size)
            guard fitted.width > 0, fitted.height > 0 else {
                return
            }
            var clipped = context
            clipped.clip(to: Path(roundedRect: fitted, cornerRadius: 3, style: .continuous))
            clipped.draw(Image(decorative: picture, scale: 1), in: fitted)
        }
        .frame(width: frame.width, height: frame.height)
        .offset(x: frame.minX, y: frame.minY)
        .allowsHitTesting(false)
    }

    /// The room the whole picture has on the bag: on a look, where the front would be (it covers the art's printed
    /// label); on the stock art, inside the art's own label, where a name would be written, so the label frames it.
    nonisolated static func pictureFrame(for choice: BagGraphicChoice, layout: HomeSceneLayout) -> CGRect {
        switch choice {
        case .look:
            return layout.frontLabelFrame
        case .art:
            return CGRect(origin: layout.labelOrigin, size: layout.labelSize)
        }
    }

    /// Where a picture of `size` is drawn in a box of `box`: whole, centred, with its own proportions (aspect fit).
    /// Empty for a picture or a box without a size.
    nonisolated static func fitted(_ size: CGSize, in box: CGSize) -> CGRect {
        guard size.width > 0, size.height > 0, box.width > 0, box.height > 0 else {
            return .zero
        }
        let scale = min(box.width / size.width, box.height / size.height)
        let drawn = CGSize(width: size.width * scale, height: size.height * scale)
        return CGRect(x: (box.width - drawn.width) / 2, y: (box.height - drawn.height) / 2, width: drawn.width, height: drawn.height)
    }

    /// The name has the strip's full width and up to two lines (M2-T167); the score is on a small cream plate in the
    /// photo's top trailing corner, so it never takes room from the name. Drawn only with a name or a score.
    private func photoLabel(front: CGImage) -> some View {
        let frame = layout.photoLabelFrame
        return VStack(spacing: 0) {
            Image(decorative: front, scale: 1)
                .resizable()
                .scaledToFill()
                .frame(width: layout.photoSize.width, height: layout.photoSize.height)
                .clipped()
                .overlay(alignment: .topTrailing) {
                    if let score {
                        photoScore(score)
                    }
                }
            stripName
                .frame(width: frame.width)
                .background(Theme.cream)
        }
        .frame(width: frame.width, height: frame.height)
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        .offset(x: frame.minX, y: frame.minY)
        .allowsHitTesting(false)
    }

    /// The name on the cream strip under a front or a picture: the strip's full width, up to two lines.
    private var stripName: some View {
        Text(verbatim: title ?? String())
            .font(.system(size: layout.stripNameSize(scaled: scaledNameSize), weight: .semibold))
            .foregroundStyle(Theme.espresso)
            .multilineTextAlignment(.center)
            .lineLimit(2)
            .minimumScaleFactor(HomeSceneLayout.bagNameMinimumScale)
            .frame(width: layout.stripNameWidth, height: layout.photoStripHeight)
    }

    /// The coffee's whole picture with the name under it (M14-T49): the photo label's frame and strip, the picture
    /// shown whole on cream above the strip (never stretched or cut), the score on its plate in the corner. A canvas,
    /// like `pictureLabel`, so the picture is no accessibility element.
    private func pictureStripLabel(_ picture: CGImage) -> some View {
        let frame = layout.photoLabelFrame
        return VStack(spacing: 0) {
            Canvas { context, size in
                let fitted = BagFigure.fitted(CGSize(width: picture.width, height: picture.height), in: size)
                guard fitted.width > 0, fitted.height > 0 else {
                    return
                }
                context.draw(Image(decorative: picture, scale: 1), in: fitted)
            }
            .frame(width: layout.photoSize.width, height: layout.photoSize.height)
            .background(Theme.cream)
            .overlay(alignment: .topTrailing) {
                if let score {
                    photoScore(score)
                }
            }
            stripName
                .frame(width: frame.width)
                .background(Theme.cream)
        }
        .frame(width: frame.width, height: frame.height)
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        .offset(x: frame.minX, y: frame.minY)
        .allowsHitTesting(false)
    }
}

/// UI tests only (a Debug build's UI-test launch with `BagFigureMarker.argument`): an element that says which label
/// a bag is drawn with, `<prefix>-label-<photo|front|colour|bare|picture|plain>`. The bag itself is decoration and stays
/// hidden from VoiceOver, so a test could not tell an empty label from a front otherwise. Nothing in a launch
/// without the argument, and nothing in a Release build.
struct BagFigureMarker: View {
    #if DEBUG
    static let argument = "-CupmarkUITestBagMarkers"
    #endif

    let choice: BagGraphicChoice
    var hasText = false
    /// The caller draws the bag with the coffee's whole picture (`BagFigure.photo`, M7-T111).
    var hasPhoto = false
    let prefix: String

    var body: some View {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains(BagFigureMarker.argument) {
            let identifier = "\(prefix)-label-\(BagFigureComposition(choice, hasText: hasText, hasPhoto: hasPhoto).label.marker)"
            Color.clear
                .frame(width: 1, height: 1)
                .allowsHitTesting(false)
                .accessibilityElement()
                .accessibilityIdentifier(identifier)
                // A new element for another label: the identifier of a kept element is not always read again
                // (seen in a UI test: the bag had its front, the element still said "plain").
                .id(identifier)
        }
        #endif
    }
}
