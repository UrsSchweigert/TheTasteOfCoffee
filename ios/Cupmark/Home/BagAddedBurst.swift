import SwiftUI

/// A bag was just added (M2-T101): where and when the shelf scene shows the particle burst, or, with Reduce
/// Motion, the plain highlight. Equatable so a view can react to a new one.
struct BagBurst: Equatable, Sendable {
    /// The new bag's local id.
    let bagID: UUID
    /// When the effect starts, a little after the save, so it begins once the add flow has closed.
    let start: Date

    /// How long the particles live, in seconds (the owner asked for one to two).
    static let duration: TimeInterval = 1.7
    /// The highlight that replaces the particles with Reduce Motion, in seconds.
    static let highlightDuration: TimeInterval = 1.2
    /// Launch argument that skips the effect, so UI tests stay stable (read in Debug builds only, M19-T14).
    /// Since M14-T60 it also switches off the light pulse of a bag's pop-in (`BagPopInStyle`): one switch for both, so the UI tests keep their screens still.
    static let skipArgument = "-CupmarkNoParticles"

    static var isSkippedByLaunch: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains(skipArgument)
        #else
        return false
        #endif
    }

    /// After the save, the Home screen waits this long for the add flow to close, then scrolls the shelf into view
    /// (M14-T64, `ShelfScreen`). The scroll takes `scrollDuration` (none under Reduce Motion).
    static let scrollDelay: TimeInterval = 0.7
    static let scrollDuration: TimeInterval = 0.35
    /// The burst starts once the scroll is over, so the new bag is on screen when its particles fly (M14-T64).
    static let afterScroll: TimeInterval = scrollDelay + scrollDuration + 0.1
    /// When the effect's state is dropped, counted from the save: once the burst is over, with a tail of 0.5 s (M14-T64).
    static let endsAfterSave: TimeInterval = afterScroll + duration + 0.5

    /// The burst for a bag saved now, starting once the shelf is in view (`afterScroll`).
    static func starting(for bagID: UUID, now: Date = Date()) -> BagBurst {
        BagBurst(bagID: bagID, start: now.addingTimeInterval(afterScroll))
    }
}

/// One particle of the burst: a coffee bean or a sparkle, thrown up in a fan and falling back.
struct BagBurstParticle: Sendable {
    enum Kind: Sendable {
        case bean
        case sparkle
    }

    let kind: Kind
    /// The direction of the throw in radians, in screen coordinates (negative y is up): an upward fan.
    let angle: Double
    /// The speed of the throw, in scene heights per second.
    let speed: Double
    /// The size in points.
    let size: CGFloat
    /// The turning speed in radians per second.
    let spin: Double
    /// The start delay in seconds, so the burst is not one flat puff.
    let delay: Double
    /// Picks one of the two colours of the kind.
    let alternate: Bool

    /// `count` random particles, two beans to one sparkle.
    static func make(count: Int) -> [BagBurstParticle] {
        var generator = SystemRandomNumberGenerator()
        return (0..<count).map { index in
            let isSparkle = index % 3 == 0
            return BagBurstParticle(
                kind: isSparkle ? .sparkle : .bean,
                angle: Double.random(in: (-Double.pi * 0.92)...(-Double.pi * 0.08), using: &generator),
                speed: Double.random(in: 0.7...1.8, using: &generator),
                size: CGFloat.random(in: 6...12, using: &generator),
                spin: Double.random(in: -9...9, using: &generator),
                delay: Double.random(in: 0...0.18, using: &generator),
                alternate: Bool.random(using: &generator)
            )
        }
    }

    /// Where the particle is `time` seconds after its start, relative to the origin of the burst, in points.
    /// A throw under gravity: `sceneHeight` scales speed and gravity, so the burst fits the scene.
    func offset(at time: Double, sceneHeight: CGFloat) -> CGPoint {
        let height = Double(sceneHeight)
        let gravity = 2.4 * height
        return CGPoint(
            x: cos(angle) * speed * height * time,
            y: sin(angle) * speed * height * time + 0.5 * gravity * time * time
        )
    }

    /// 1 while the particle lives its first 55 per cent, then fading to 0 at the end of the burst.
    static func opacity(progress: Double) -> Double {
        progress < 0.55 ? 1 : max(0, 1 - (progress - 0.55) / 0.45)
    }
}

/// The particle burst: many small coffee beans and sparkles thrown up from `origin` and falling back, drawn
/// with a SwiftUI `Canvas` in a `TimelineView` (Apple frameworks only, shapes drawn in code, no images).
/// Decorative: no touches, hidden from VoiceOver, so it never blocks input.
struct BagBurstView: View {
    let burst: BagBurst
    /// The point the particles start from, in this view's coordinates.
    let origin: CGPoint
    /// The height of the shelf scene, which scales the throw.
    let sceneHeight: CGFloat
    @State private var particles = BagBurstParticle.make(count: 72)

    var body: some View {
        TimelineView(.animation) { timeline in
            Canvas { context, _ in
                let elapsed = timeline.date.timeIntervalSince(burst.start)
                for particle in particles {
                    let time = elapsed - particle.delay
                    guard time > 0, time < BagBurst.duration else {
                        continue
                    }
                    let place = particle.offset(at: time, sceneHeight: sceneHeight)
                    let opacity = BagBurstParticle.opacity(progress: time / BagBurst.duration)
                    context.drawLayer { layer in
                        layer.translateBy(x: origin.x + place.x, y: origin.y + place.y)
                        layer.rotate(by: .radians(particle.spin * time))
                        layer.opacity = opacity
                        switch particle.kind {
                        case .bean:
                            Self.drawBean(particle, in: &layer)
                        case .sparkle:
                            Self.drawSparkle(particle, time: time, in: &layer)
                        }
                    }
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// An oval bean with its centre crease.
    private static func drawBean(_ particle: BagBurstParticle, in layer: inout GraphicsContext) {
        let width = particle.size
        let height = particle.size * 0.65
        let body = Path(ellipseIn: CGRect(x: -width / 2, y: -height / 2, width: width, height: height))
        layer.fill(body, with: .color(particle.alternate ? Theme.espresso : Theme.accent))
        var crease = Path()
        crease.move(to: CGPoint(x: -width * 0.38, y: 0))
        crease.addQuadCurve(to: CGPoint(x: width * 0.38, y: 0), control: CGPoint(x: 0, y: height * 0.35))
        layer.stroke(crease, with: .color(Theme.cream), lineWidth: 1)
    }

    /// A four-pointed star that twinkles (its size pulses).
    private static func drawSparkle(_ particle: BagBurstParticle, time: Double, in layer: inout GraphicsContext) {
        let pulse = 0.65 + 0.35 * abs(sin(time * 9 + particle.spin))
        let outer = particle.size * pulse
        let inner = outer * 0.3
        var star = Path()
        for point in 0..<8 {
            let radius = point % 2 == 0 ? outer : inner
            let angle = Double(point) * Double.pi / 4
            let corner = CGPoint(x: cos(angle) * radius, y: sin(angle) * radius)
            if point == 0 {
                star.move(to: corner)
            } else {
                star.addLine(to: corner)
            }
        }
        star.closeSubpath()
        layer.fill(star, with: .color(particle.alternate ? Theme.cream : Theme.accent))
    }
}

/// What Reduce Motion gets instead of the particles: an outline round the new bag that fades out.
struct BagHighlightView: View {
    let size: CGSize
    @State private var opacity = 1.0

    var body: some View {
        RoundedRectangle(cornerRadius: 10)
            .stroke(Theme.accent, lineWidth: 3)
            .frame(width: size.width, height: size.height)
            .opacity(opacity)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onAppear {
                withAnimation(.easeOut(duration: BagBurst.highlightDuration)) {
                    opacity = 0
                }
            }
    }
}
